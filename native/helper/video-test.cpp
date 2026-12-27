#include "ReplayVideo.h"
#include <cstdio>
int main() {
    char name[64]{}; DWORD len;
    if (!GetUserObjectInformationA(GetThreadDesktop(GetCurrentThreadId()), UOI_NAME, name, sizeof name, &len) ||
        !std::string(name).starts_with("DemoLab-")) return 1;
    using Microsoft::WRL::ComPtr;
    ComPtr<ID3D11Device> device;
    ComPtr<ID3D11DeviceContext> context;
    if (FAILED(D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, 0, nullptr, 0,
        D3D11_SDK_VERSION, &device, nullptr, &context))) return 2;
    D3D11_TEXTURE2D_DESC desc{};
    desc.Width = 1920; desc.Height = 1080; desc.ArraySize = desc.MipLevels = desc.SampleDesc.Count = 1;
    desc.Format = DXGI_FORMAT_R8G8B8A8_UNORM; desc.BindFlags = D3D11_BIND_RENDER_TARGET;
    ComPtr<ID3D11Texture2D> texture;
    ComPtr<ID3D11RenderTargetView> target;
    if (FAILED(device->CreateTexture2D(&desc, nullptr, &texture)) ||
        FAILED(device->CreateRenderTargetView(texture.Get(), nullptr, &target))) return 3;
    context->OMSetRenderTargets(1,target.GetAddressOf(),nullptr);
    ReplayVideo video;
    if (!video.open(name)) return 4;
    for (int i=0;i<4000;++i) {
        float color[] = { (i % 200)/200.f, 0.2f, (i%37)/37.f, 1 };
        context->ClearRenderTargetView(target.Get(),color);
        video.render(device.Get());
        Sleep(5);
    }
}
