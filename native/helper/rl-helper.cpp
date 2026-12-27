// rl-helper: native pieces of DemoLab's clip recorder. Long-running modes end when stdin closes, so the helper
// never outlives DemoLab and always undoes what it changed. "-" as a device means the default playback device.
//   loopback <device>     WASAPI loopback of a playback device as interleaved float32 PCM on stdout. First stderr
//                         line: "<rate> <channels>". Silence is written while nothing plays (loopback delivers no
//                         packets then), so the stream keeps real time.
//   devices               Active playback devices, one "<deviceId>\t<friendly name>" line each.
//   game-device <exe>     Playback endpoint for the named program's active Windows audio session.
//   mute <device>         Mutes the device for the listener ("muted"), restores its mute state when stdin closes.
//                         Loopback capture is taken before the endpoint mute, so a muted device still records.
//   mute-game <exe>       Reports "watching", then mutes the endpoint of the program's first active audio session as
//                         soon as it appears ("muted-game <device>"); restores its mute state when stdin closes.
//   tone <device> <sec>   Diagnostic: a quiet 440 Hz tone on the device.
//   desktop <name> <bakkes> <game> [args...]  Starts both on an inactive desktop until stdin closes.
//   bury <exe>...         Keeps windows of those programs behind all other windows and hands the focus back to the
//                         user's window, unless the user switched to them (input in the last 400 ms).
#include <windows.h>
#include <mmdeviceapi.h>
#include <endpointvolume.h>
#include <audioclient.h>
#include <audiopolicy.h>
#include <wrl/client.h>
#include <functiondiscoverykeys_devpkey.h>
#include <cmath>
#include <cstdio>
#include <map>
#include <string>
#include <vector>

static int fail(const char* what, HRESULT hr) { fprintf(stderr, "error %s 0x%08lx\n", what, static_cast<unsigned long>(hr)); return 1; }

// Blocks until stdin reaches end of file.
static void waitStdinClosed() {
    HANDLE in = GetStdHandle(STD_INPUT_HANDLE);
    char buf[256]; DWORD n = 0;
    while (ReadFile(in, buf, sizeof buf, &n, nullptr) && n) {}
}

static bool writeAll(HANDLE out, const void* data, DWORD bytes) {
    const char* p = static_cast<const char*>(data);
    while (bytes) {
        DWORD n = 0;
        if (!WriteFile(out, p, bytes, &n, nullptr) || !n) return false;
        p += n; bytes -= n;
    }
    return true;
}

static HRESULT openDevice(const wchar_t* deviceId, IMMDevice** device) {
    IMMDeviceEnumerator* enumerator = nullptr;
    HRESULT hr = CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL, __uuidof(IMMDeviceEnumerator), reinterpret_cast<void**>(&enumerator));
    if (FAILED(hr)) return hr;
    hr = wcscmp(deviceId, L"-") ? enumerator->GetDevice(deviceId, device) : enumerator->GetDefaultAudioEndpoint(eRender, eConsole, device);
    enumerator->Release();
    return hr;
}

static int loopback(const wchar_t* deviceId) {
    IMMDevice* device = nullptr; IAudioClient* client = nullptr; IAudioCaptureClient* capture = nullptr; WAVEFORMATEX* format = nullptr;
    HRESULT hr = openDevice(deviceId, &device);
    if (FAILED(hr)) return fail("open device", hr);
    hr = device->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr, reinterpret_cast<void**>(&client));
    if (FAILED(hr)) return fail("Activate", hr);
    hr = client->GetMixFormat(&format);
    if (FAILED(hr)) return fail("GetMixFormat", hr);
    bool isFloat = format->wFormatTag == WAVE_FORMAT_IEEE_FLOAT ||
        (format->wFormatTag == WAVE_FORMAT_EXTENSIBLE && reinterpret_cast<WAVEFORMATEXTENSIBLE*>(format)->SubFormat == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT);
    bool isPcm16 = !isFloat && format->wBitsPerSample == 16;
    if (!(isFloat && format->wBitsPerSample == 32) && !isPcm16) return fail("unsupported mix format", E_FAIL);
    const UINT32 rate = format->nSamplesPerSec, channels = format->nChannels;
    hr = client->Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK, 2000000, 0, format, nullptr);
    if (FAILED(hr)) return fail("Initialize", hr);
    hr = client->GetService(__uuidof(IAudioCaptureClient), reinterpret_cast<void**>(&capture));
    if (FAILED(hr)) return fail("GetService", hr);
    hr = client->Start();
    if (FAILED(hr)) return fail("Start", hr);
    fprintf(stderr, "%u %u\n", rate, channels); fflush(stderr);

    HANDLE out = GetStdHandle(STD_OUTPUT_HANDLE);
    LARGE_INTEGER freq, t0, now; QueryPerformanceFrequency(&freq); QueryPerformanceCounter(&t0);
    unsigned long long written = 0;  // frames
    std::vector<float> buf;
    for (;;) {
        Sleep(5);
        bool gotData = false;
        UINT32 packet = 0;
        while (SUCCEEDED(capture->GetNextPacketSize(&packet)) && packet) {
            BYTE* data = nullptr; UINT32 frames = 0; DWORD flags = 0;
            if (FAILED(capture->GetBuffer(&data, &frames, &flags, nullptr, nullptr))) return fail("GetBuffer", E_FAIL);
            buf.assign(static_cast<size_t>(frames) * channels, 0.0f);
            if (!(flags & AUDCLNT_BUFFERFLAGS_SILENT)) {
                if (isFloat) memcpy(buf.data(), data, buf.size() * sizeof(float));
                else for (size_t i = 0; i < buf.size(); i++) buf[i] = reinterpret_cast<const short*>(data)[i] / 32768.0f;
            }
            capture->ReleaseBuffer(frames);
            if (!writeAll(out, buf.data(), static_cast<DWORD>(buf.size() * sizeof(float)))) return 0;
            written += frames; gotData = true;
        }
        if (gotData) continue;
        // Nothing playing: fill the gap with silence once it is longer than 20 ms.
        QueryPerformanceCounter(&now);
        unsigned long long expected = static_cast<unsigned long long>((now.QuadPart - t0.QuadPart) * static_cast<double>(rate) / freq.QuadPart);
        if (expected > written + rate / 50) {
            buf.assign(static_cast<size_t>(expected - written) * channels, 0.0f);
            if (!writeAll(out, buf.data(), static_cast<DWORD>(buf.size() * sizeof(float)))) return 0;
            written = expected;
        }
    }
}

static int devices() {
    IMMDeviceEnumerator* enumerator = nullptr; IMMDeviceCollection* list = nullptr;
    HRESULT hr = CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL, __uuidof(IMMDeviceEnumerator), reinterpret_cast<void**>(&enumerator));
    if (FAILED(hr)) return fail("MMDeviceEnumerator", hr);
    hr = enumerator->EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE, &list);
    if (FAILED(hr)) return fail("EnumAudioEndpoints", hr);
    UINT count = 0; list->GetCount(&count);
    HANDLE out = GetStdHandle(STD_OUTPUT_HANDLE);
    for (UINT i = 0; i < count; i++) {
        IMMDevice* device = nullptr; IPropertyStore* props = nullptr; LPWSTR id = nullptr;
        if (FAILED(list->Item(i, &device)) || FAILED(device->GetId(&id))) continue;
        std::wstring line = id; line += L"\t";
        PROPVARIANT name; PropVariantInit(&name);
        if (SUCCEEDED(device->OpenPropertyStore(STGM_READ, &props)) && SUCCEEDED(props->GetValue(PKEY_Device_FriendlyName, &name)) && name.vt == VT_LPWSTR) line += name.pwszVal;
        line += L"\n";
        int bytes = WideCharToMultiByte(CP_UTF8, 0, line.c_str(), -1, nullptr, 0, nullptr, nullptr);
        std::string utf8(bytes - 1, '\0');
        WideCharToMultiByte(CP_UTF8, 0, line.c_str(), -1, utf8.data(), bytes, nullptr, nullptr);
        writeAll(out, utf8.data(), static_cast<DWORD>(utf8.size()));
        PropVariantClear(&name); CoTaskMemFree(id);
    }
    return 0;
}

static bool activeSession(IAudioSessionControl* session, const wchar_t* executable) {
    using Microsoft::WRL::ComPtr;
    AudioSessionState state;
    ComPtr<IAudioSessionControl2> control;
    DWORD pid = 0;
    if (FAILED(session->GetState(&state)) || state != AudioSessionStateActive ||
        FAILED(session->QueryInterface(IID_PPV_ARGS(&control))) || control->GetProcessId(&pid) != S_OK || !pid) return false;
    HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!process) return false;
    wchar_t path[32768];
    DWORD length = ARRAYSIZE(path);
    const BOOL found = QueryFullProcessImageNameW(process, 0, path, &length);
    CloseHandle(process);
    if (!found) return false;
    const wchar_t* slash = wcsrchr(path, L'\\');
    return _wcsicmp(slash ? slash + 1 : path, executable) == 0;
}

// Endpoint id of the named program's active audio session, or an empty string.
static std::wstring findGameDevice(const wchar_t* executable, HRESULT* error = nullptr) {
    using Microsoft::WRL::ComPtr;
    ComPtr<IMMDeviceEnumerator> enumerator;
    ComPtr<IMMDeviceCollection> devices;
    HRESULT hr = CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL, IID_PPV_ARGS(&enumerator));
    if (SUCCEEDED(hr)) hr = enumerator->EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE, &devices);
    if (error) *error = hr;
    if (FAILED(hr)) return {};
    UINT count = 0;
    devices->GetCount(&count);
    for (UINT i = 0; i < count; ++i) {
        ComPtr<IMMDevice> device;
        ComPtr<IAudioSessionManager2> manager;
        ComPtr<IAudioSessionEnumerator> sessions;
        if (FAILED(devices->Item(i, &device)) ||
            FAILED(device->Activate(__uuidof(IAudioSessionManager2), CLSCTX_ALL, nullptr, reinterpret_cast<void**>(manager.GetAddressOf()))) ||
            FAILED(manager->GetSessionEnumerator(&sessions))) continue;
        int sessionCount = 0;
        sessions->GetCount(&sessionCount);
        for (int j = 0; j < sessionCount; ++j) {
            ComPtr<IAudioSessionControl> session;
            if (FAILED(sessions->GetSession(j, &session)) || !activeSession(session.Get(), executable)) continue;
            LPWSTR id = nullptr;
            if (FAILED(device->GetId(&id))) continue;
            std::wstring result(id);
            CoTaskMemFree(id);
            return result;
        }
    }
    return {};
}

static int gameDevice(const wchar_t* executable) {
    HRESULT hr = S_OK;
    const auto id = findGameDevice(executable, &hr);
    if (FAILED(hr)) return fail("EnumAudioEndpoints", hr);
    if (id.empty()) {
        fprintf(stderr, "No active game audio session. Check Rocket League's Audio > Mute on Unfocused setting.\n");
        return 1;
    }
    printf("%ls\n", id.c_str());
    return 0;
}

static DWORD WINAPI signalStdinClosed(LPVOID event) {
    waitStdinClosed();
    SetEvent(static_cast<HANDLE>(event));
    return 0;
}

// Watches for the program's first sound and mutes that endpoint within ~50 ms, so a game started for recording
// never plays its intro at full volume. Restores the mute state when stdin closes.
static int muteGame(const wchar_t* executable) {
    HANDLE closed = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    if (!closed || !CreateThread(nullptr, 0, signalStdinClosed, closed, 0, nullptr)) return fail("watch stdin", HRESULT_FROM_WIN32(GetLastError()));
    fprintf(stderr, "watching\n"); fflush(stderr);
    std::wstring id;
    while (WaitForSingleObject(closed, 50) == WAIT_TIMEOUT) {
        if ((id = findGameDevice(executable)).empty()) continue;
        IMMDevice* device = nullptr; IAudioEndpointVolume* volume = nullptr;
        BOOL was = FALSE;
        HRESULT hr = openDevice(id.c_str(), &device);
        if (SUCCEEDED(hr)) hr = device->Activate(__uuidof(IAudioEndpointVolume), CLSCTX_ALL, nullptr, reinterpret_cast<void**>(&volume));
        if (SUCCEEDED(hr)) hr = volume->GetMute(&was);
        if (SUCCEEDED(hr)) hr = volume->SetMute(TRUE, nullptr);
        if (FAILED(hr)) return fail("mute", hr);
        fprintf(stderr, "muted-game %ls\n", id.c_str()); fflush(stderr);
        WaitForSingleObject(closed, INFINITE);
        volume->SetMute(was, nullptr);
        fprintf(stderr, "unmuted\n");
        return 0;
    }
    return 0;
}

static int mute(const wchar_t* deviceId) {
    IMMDevice* device = nullptr; IAudioEndpointVolume* volume = nullptr;
    HRESULT hr = openDevice(deviceId, &device);
    if (FAILED(hr) || FAILED(hr = device->Activate(__uuidof(IAudioEndpointVolume), CLSCTX_ALL, nullptr, reinterpret_cast<void**>(&volume)))) return fail("mute", hr);
    BOOL was = FALSE;
    if (FAILED(hr = volume->GetMute(&was))) return fail("read mute state", hr);
    if (FAILED(hr = volume->SetMute(TRUE, nullptr))) return fail("mute", hr);
    fprintf(stderr, "muted\n"); fflush(stderr);
    waitStdinClosed();
    volume->SetMute(was, nullptr);
    fprintf(stderr, "unmuted\n");
    return 0;
}

static int tone(const wchar_t* deviceId, double seconds) {
    IMMDevice* device = nullptr; IAudioClient* client = nullptr; IAudioRenderClient* render = nullptr; WAVEFORMATEX* format = nullptr;
    HRESULT hr = openDevice(deviceId, &device);
    if (FAILED(hr) ||
        FAILED(hr = device->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr, reinterpret_cast<void**>(&client))) ||
        FAILED(hr = client->GetMixFormat(&format)) ||
        FAILED(hr = client->Initialize(AUDCLNT_SHAREMODE_SHARED, 0, 2000000, 0, format, nullptr)) ||
        FAILED(hr = client->GetService(__uuidof(IAudioRenderClient), reinterpret_cast<void**>(&render)))) return fail("tone", hr);
    if (format->wBitsPerSample != 32) return fail("tone: mix format is not float32", E_FAIL);
    UINT32 size = 0; client->GetBufferSize(&size);
    const UINT32 rate = format->nSamplesPerSec, channels = format->nChannels;
    const unsigned long long total = static_cast<unsigned long long>(rate * seconds);
    unsigned long long n = 0;
    client->Start();
    while (n < total) {
        UINT32 padding = 0; client->GetCurrentPadding(&padding);
        UINT32 frames = size - padding;
        BYTE* data = nullptr;
        if (frames && SUCCEEDED(render->GetBuffer(frames, &data))) {
            float* f = reinterpret_cast<float*>(data);
            for (UINT32 i = 0; i < frames; i++, n++)
                for (UINT32 c = 0; c < channels; c++) f[i * channels + c] = 0.05f * static_cast<float>(sin(n * 2 * 3.14159265 * 440 / rate));
            render->ReleaseBuffer(frames, 0);
        }
        Sleep(10);
    }
    Sleep(200);
    client->Stop();
    return 0;
}

// --- bury ---
static std::vector<std::wstring> g_exes;
static HWND g_userWindow = nullptr;

static bool isTarget(HWND hwnd) {
    DWORD pid = 0; GetWindowThreadProcessId(hwnd, &pid);
    HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!process) return false;
    wchar_t path[MAX_PATH]; DWORD size = MAX_PATH;
    bool match = false;
    if (QueryFullProcessImageNameW(process, 0, path, &size)) {
        const wchar_t* base = wcsrchr(path, L'\\'); base = base ? base + 1 : path;
        for (const auto& exe : g_exes) match |= _wcsicmp(base, exe.c_str()) == 0;
    }
    CloseHandle(process);
    return match;
}
static bool userActedRecently() {
    LASTINPUTINFO info{ sizeof info };
    return GetLastInputInfo(&info) && GetTickCount() - info.dwTime < 400;
}
static void sendToBottom(HWND hwnd) {
    SetWindowPos(hwnd, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
}
static void giveFocusBack() {
    if (!g_userWindow || !IsWindow(g_userWindow)) return;
    // Only the foreground thread may hand the focus on, so borrow its input state for the call.
    DWORD self = GetCurrentThreadId(), fg = GetWindowThreadProcessId(GetForegroundWindow(), nullptr);
    if (fg && fg != self) AttachThreadInput(self, fg, TRUE);
    SetForegroundWindow(g_userWindow);
    if (fg && fg != self) AttachThreadInput(self, fg, FALSE);
}
static void CALLBACK onEvent(HWINEVENTHOOK, DWORD event, HWND hwnd, LONG idObject, LONG, DWORD, DWORD) {
    if (!hwnd || idObject != OBJID_WINDOW || GetAncestor(hwnd, GA_ROOT) != hwnd) return;
    bool target = isTarget(hwnd);
    if (event == EVENT_SYSTEM_FOREGROUND) {
        if (!target) { g_userWindow = hwnd; return; }
        if (userActedRecently()) return;
        sendToBottom(hwnd);
        giveFocusBack();
    } else if (target && IsWindowVisible(hwnd) && GetForegroundWindow() != hwnd) {
        sendToBottom(hwnd);
    }
}
static DWORD WINAPI stdinWatcher(LPVOID mainThread) {
    waitStdinClosed();
    PostThreadMessageW(static_cast<DWORD>(reinterpret_cast<UINT_PTR>(mainThread)), WM_QUIT, 0, 0);
    return 0;
}
static BOOL CALLBACK buryExisting(HWND hwnd, LPARAM) {
    if (IsWindowVisible(hwnd) && isTarget(hwnd)) sendToBottom(hwnd);
    return TRUE;
}
static int bury(int count, wchar_t** exes) {
    for (int i = 0; i < count; i++) g_exes.emplace_back(exes[i]);
    HWND fg = GetForegroundWindow();
    if (fg && !isTarget(fg)) g_userWindow = fg;
    MSG msg; PeekMessageW(&msg, nullptr, 0, 0, PM_NOREMOVE);  // creates the message queue before the watcher posts
    SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, nullptr, onEvent, 0, 0, WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS);
    SetWinEventHook(EVENT_OBJECT_SHOW, EVENT_OBJECT_SHOW, nullptr, onEvent, 0, 0, WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS);
    EnumWindows(buryExisting, 0);
    CreateThread(nullptr, 0, stdinWatcher, reinterpret_cast<LPVOID>(static_cast<UINT_PTR>(GetCurrentThreadId())), 0, nullptr);
    fprintf(stderr, "burying\n"); fflush(stderr);
    while (GetMessageW(&msg, nullptr, 0, 0) > 0) DispatchMessageW(&msg);
    return 0;
}

#include "desktop.h"

int wmain(int argc, wchar_t** argv) {
    HRESULT hr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    if (FAILED(hr)) return fail("CoInitializeEx", hr);
    std::wstring mode = argc > 1 ? argv[1] : L"";
    if (mode == L"desktop" && argc >= 5) return hiddenDesktop(argc, argv);
    if (mode == L"loopback" && argc == 3) return loopback(argv[2]);
    if (mode == L"devices") return devices();
    if (mode == L"game-device" && argc == 3) return gameDevice(argv[2]);
    if (mode == L"mute" && argc == 3) return mute(argv[2]);
    if (mode == L"mute-game" && argc == 3) return muteGame(argv[2]);
    if (mode == L"tone" && argc == 4) return tone(argv[2], _wtof(argv[3]));
    if (mode == L"bury" && argc > 2) return bury(argc - 2, argv + 2);
    fprintf(stderr, "usage: rl-helper loopback <device> | devices | game-device <exe> | mute <device> | mute-game <exe> | tone <device> <seconds> | bury <exe>...\n");
    return 2;
}
