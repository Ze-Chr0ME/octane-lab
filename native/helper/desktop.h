#pragma once
// Each invocation owns a job. Closing the last handle (including a helper crash)
// ends only its children. Start suspended so no child runs outside the job.
static std::wstring quotedArg(const std::wstring& arg) {
    std::wstring out = L"\"";
    size_t slashes = 0;
    for (auto c : arg) {
        if (c == L'\\') { ++slashes; continue; }
        out.append(c == L'"' ? 2 * slashes + 1 : slashes, L'\\');
        slashes = 0;
        out += c;
    }
    return out.append(2 * slashes, L'\\') + L"\"";
}

// ClipCursor confines the real cursor even when the caller runs on an inactive desktop, so Rocket League would trap
// the user's mouse. Each process in the job gets these functions replaced with "return TRUE" as soon as user32 is
// mapped, long before the game creates its window. SwitchDesktop goes too: it would show the hidden desktop. user32 has the same address in every x64 process until reboot.
static bool disableCursorCalls(HANDLE process) {
    static const BYTE returnTrue[] = { 0xB8, 1, 0, 0, 0, 0xC3 };
    static const HMODULE user32 = GetModuleHandleW(L"user32.dll");
    for (auto name : { "ClipCursor", "SetCursorPos", "SetPhysicalCursorPos", "SwitchDesktop" }) {
        auto address = reinterpret_cast<void*>(GetProcAddress(user32, name));
        BYTE code[sizeof returnTrue];
        SIZE_T n = 0;
        if (!address || !ReadProcessMemory(process, address, code, sizeof code, &n) || n != sizeof code) return false;
        if (!memcmp(code, returnTrue, sizeof code)) continue;
        if (memcmp(code, address, sizeof code) || !WriteProcessMemory(process, address, returnTrue, sizeof returnTrue, &n)) return false;
        FlushInstructionCache(process, address, sizeof returnTrue);
    }
    return true;
}
static DWORD WINAPI guardCursor(void* job) {
    std::map<DWORD, ULONGLONG> seen; // first sighting per process, 0 once protected
    std::vector<BYTE> buffer(sizeof(JOBOBJECT_BASIC_PROCESS_ID_LIST) + 256 * sizeof(ULONG_PTR));
    auto list = reinterpret_cast<JOBOBJECT_BASIC_PROCESS_ID_LIST*>(buffer.data());
    for (;; Sleep(5)) {
        if (!QueryInformationJobObject(job, JobObjectBasicProcessIdList, list, static_cast<DWORD>(buffer.size()), nullptr)) continue;
        std::map<DWORD, ULONGLONG> current;
        for (DWORD i = 0; i < list->NumberOfProcessIdsInList; ++i) {
            const auto pid = static_cast<DWORD>(list->ProcessIdList[i]);
            const auto known = seen.find(pid);
            auto& since = current[pid] = known == seen.end() ? GetTickCount64() : known->second;
            if (!since) continue;
            HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_VM_OPERATION | PROCESS_VM_READ | PROCESS_VM_WRITE, FALSE, pid);
            if (process && disableCursorCalls(process)) since = 0;
            else if (GetTickCount64() - since > 3000) {
                // Processes without user32 are harmless. Never leave the game running with cursor access.
                wchar_t path[MAX_PATH] = L"";
                DWORD size = MAX_PATH;
                if (!process || !QueryFullProcessImageNameW(process, 0, path, &size) || std::wstring(path).ends_with(L"\\RocketLeague.exe")) {
                    DWORD exit = STILL_ACTIVE;
                    if (!process || (GetExitCodeProcess(process, &exit) && exit == STILL_ACTIVE)) {
                        fprintf(stderr, "error cursor isolation\n"); fflush(stderr);
                        TerminateJobObject(job, 1);
                        ExitProcess(1);
                    }
                }
            }
            if (process) CloseHandle(process);
        }
        seen.swap(current);
    }
}

static int hiddenDesktop(int argc, wchar_t** argv) {
    std::wstring name = argv[2];
    const bool history = name.starts_with(L"DemoLab-History-");
    const std::wstring prefix = history ? L"DemoLab-History-" : L"DemoLab-";
    if (name.size() != prefix.size() + 32 || !name.starts_with(prefix) ||
        name.find_first_not_of(L"0123456789abcdef", prefix.size()) != std::wstring::npos) return 2;
    HDESK desktop = CreateDesktopW(name.c_str(), nullptr, nullptr, 0, GENERIC_ALL, nullptr);
    if (!desktop) return fail("hidden desktop", GetLastError());
    HANDLE job = CreateJobObjectW(nullptr, nullptr);
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    JOBOBJECT_BASIC_UI_RESTRICTIONS ui{ JOB_OBJECT_UILIMIT_DESKTOP };
    // Epic's launcher v2 is a WebView2 app. Chromium's sandbox creates a desktop of its own, and under this limit every
    // page process crashes, so Epic never gets far enough to start the game.
    if (!job || !SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits, sizeof limits)
             || (!history && !SetInformationJobObject(job, JobObjectBasicUIRestrictions, &ui, sizeof ui)))
        return fail("isolation job", GetLastError());

    auto launch = [&](int first, int end) -> int {
        std::wstring cmd, exe = argv[first];
        for (int i = first; i < end; i++) cmd += (i == first ? L"" : L" ") + quotedArg(argv[i]);
        std::wstring cwd = exe.substr(0, exe.find_last_of(L"\\/"));
        STARTUPINFOW si{ sizeof si };
        si.lpDesktop = name.data();
        PROCESS_INFORMATION pi{};
        if (!CreateProcessW(exe.c_str(), cmd.data(), nullptr, nullptr, FALSE, CREATE_SUSPENDED | CREATE_NO_WINDOW,
                            nullptr, cwd.c_str(), &si, &pi))
            return fail("hidden process launch", GetLastError());
        if (!AssignProcessToJobObject(job, pi.hProcess) || ResumeThread(pi.hThread) == DWORD(-1)) {
            DWORD error = GetLastError();
            TerminateProcess(pi.hProcess, 1);
            return fail("isolate process", error);
        }
        CloseHandle(pi.hThread);
        CloseHandle(pi.hProcess);
        return 0;
    };
    HANDLE guard = CreateThread(nullptr, 0, guardCursor, job, 0, nullptr);
    if (!guard) return fail("cursor isolation", GetLastError());
    CloseHandle(guard);
    if (launch(3, 4) || launch(4, argc)) return 1;
    fprintf(stderr, "isolated\n"); fflush(stderr);
    waitStdinClosed();
    TerminateJobObject(job, 0);
    JOBOBJECT_BASIC_ACCOUNTING_INFORMATION info{};
    for (int i = 0; i < 100 && QueryInformationJobObject(job, JobObjectBasicAccountingInformation, &info, sizeof info, nullptr)
        && info.ActiveProcesses; ++i) Sleep(20);
    CloseHandle(job);
    CloseDesktop(desktop);
    return 0;
}
