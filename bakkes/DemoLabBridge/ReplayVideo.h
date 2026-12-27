#pragma once
#include <d3d11.h>
#include <wrl/client.h>
#include <atomic>
#include <string>
#include <vector>

// Called on the DX11 rendering thread. Never wait for the encoder or queue
// unbounded frames. One overlapped write owns pixels_ until it completes.
class ReplayVideo {
    using Texture = Microsoft::WRL::ComPtr<ID3D11Texture2D>;
    HANDLE pipe_ = INVALID_HANDLE_VALUE;
    OVERLAPPED io_{};
    bool pending_ = false, connecting_ = false;
    Texture staging_;
    std::vector<unsigned char> pixels_;
    ULONGLONG last_ = 0;
    void listen() {
        DisconnectNamedPipe(pipe_);
        connecting_ = true;
        pending_ = false;
        io_ = {};
        if (ConnectNamedPipe(pipe_, &io_)) connecting_ = false;
        else {
            const auto error = GetLastError();
            pending_ = error == ERROR_IO_PENDING;
            connecting_ = error != ERROR_PIPE_CONNECTED;
        }
    }
public:
    std::atomic_uint width{}, height{}, frames{};
    std::atomic_bool rgba{};
    ReplayVideo() = default;
    ReplayVideo(const ReplayVideo&) = delete;
    ~ReplayVideo() {
        if (pipe_ == INVALID_HANDLE_VALUE) return;
        if (pending_) {
            CancelIoEx(pipe_, &io_);
            DWORD bytes;
            GetOverlappedResult(pipe_, &io_, &bytes, TRUE);
        }
        CloseHandle(pipe_);
    }
    bool open(const std::string& desktop) {
        pipe_ = CreateNamedPipeA(("\\\\.\\pipe\\" + desktop).c_str(),
            PIPE_ACCESS_OUTBOUND | FILE_FLAG_OVERLAPPED | FILE_FLAG_FIRST_PIPE_INSTANCE,
            PIPE_TYPE_BYTE | PIPE_REJECT_REMOTE_CLIENTS, 1, 65536, 0, 0, nullptr);
        if (pipe_ == INVALID_HANDLE_VALUE) return false;
        listen();
        return true;
    }
    void render(ID3D11Device* device) {
        using Microsoft::WRL::ComPtr;
        if (pipe_ == INVALID_HANDLE_VALUE) return;
        if (pending_) {
            DWORD bytes;
            if (GetOverlappedResult(pipe_, &io_, &bytes, FALSE)) {
                if (!connecting_ && bytes != pixels_.size()) { listen(); return; }
                connecting_ = pending_ = false;
            } else if (GetLastError() != ERROR_IO_INCOMPLETE) { listen(); return; }
        }
        if (connecting_ && !pending_) { listen(); return; }
        if (pending_ && width) return;
        const auto now = GetTickCount64();
        if (now == last_) return;
        last_ = now;
        ComPtr<ID3D11DeviceContext> context;
        device->GetImmediateContext(&context);
        ComPtr<ID3D11RenderTargetView> target;
        context->OMGetRenderTargets(1, &target, nullptr);
        if (!target) return;
        ComPtr<ID3D11Resource> resource;
        target->GetResource(&resource);
        Texture source;
        if (FAILED(resource.As(&source))) return;
        D3D11_TEXTURE2D_DESC desc{};
        source->GetDesc(&desc);
        if (desc.SampleDesc.Count != 1 || desc.ArraySize != 1 || desc.MipLevels != 1 ||
            desc.Width < 100 || desc.Height < 100 || desc.Width > 8192 || desc.Height > 8192) return;
        const auto f = desc.Format;
        const bool red = f == DXGI_FORMAT_R8G8B8A8_UNORM || f == DXGI_FORMAT_R8G8B8A8_UNORM_SRGB ||
            f == DXGI_FORMAT_R8G8B8A8_TYPELESS;
        if (!red && f != DXGI_FORMAT_B8G8R8A8_UNORM && f != DXGI_FORMAT_B8G8R8A8_UNORM_SRGB &&
            f != DXGI_FORMAT_B8G8R8A8_TYPELESS) return;
        if (!width) {
            rgba = red;
            height = desc.Height;
            width = desc.Width;
        }
        if (pending_) return;
        if (desc.Width != width || desc.Height != height || red != rgba) { listen(); return; }
        if (!staging_) {
            desc.Usage = D3D11_USAGE_STAGING;
            desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
            desc.BindFlags = desc.MiscFlags = 0;
            if (FAILED(device->CreateTexture2D(&desc, nullptr, &staging_))) return;
        }
        const UINT stride = desc.Width * 4;
        pixels_.resize(stride * desc.Height);
        context->CopyResource(staging_.Get(), source.Get());
        D3D11_MAPPED_SUBRESOURCE mapped{};
        if (FAILED(context->Map(staging_.Get(), 0, D3D11_MAP_READ, 0, &mapped))) return;
        for (UINT y = 0; y < desc.Height; ++y)
            memcpy(pixels_.data() + y * stride, static_cast<BYTE*>(mapped.pData) + y * mapped.RowPitch, stride);
        context->Unmap(staging_.Get(), 0);
        io_ = {};
        DWORD bytes;
        if (!WriteFile(pipe_, pixels_.data(), static_cast<DWORD>(pixels_.size()), &bytes, &io_)) {
            if (GetLastError() != ERROR_IO_PENDING) { listen(); return; }
            pending_ = true;
        } else if (bytes != pixels_.size()) { listen(); return; }
        ++frames;
    }
};
