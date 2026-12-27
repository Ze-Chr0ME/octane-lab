#include "DemoLabBridge.h"

#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <Windows.h>
#include <ShlObj.h>
#include "ReplayVideo.h"
#include <imgui.h>

#include <bakkesmod/wrappers/Engine/UnrealStringWrapper.h>
#include <bakkesmod/wrappers/GameEvent/GameSettingPlaylistWrapper.h>
#include <bakkesmod/wrappers/GameEvent/ReplayDirectorWrapper.h>
#include <bakkesmod/wrappers/GameEvent/ReplaySoccarWrapper.h>
#include <bakkesmod/wrappers/GameEvent/ServerWrapper.h>
#include <bakkesmod/wrappers/GameEvent/ReplayWrapper.h>
#include <bakkesmod/wrappers/PlayerControllerWrapper.h>
#include <bakkesmod/wrappers/ReplayServerWrapper.h>
#include <bakkesmod/wrappers/SpectatorHUDWrapper.h>
#include <bakkesmod/wrappers/UniqueIDWrapper.h>

#include <chrono>
#include <cmath>
#include <fstream>
#include <limits>
#include <locale>
#include <sstream>
#include <type_traits>

BAKKESMOD_PLUGIN(DemoLabBridge, "DemoLabBridge", "1.0.0",
                 PLUGINTYPE_FREEPLAY | PLUGINTYPE_REPLAY | PLUGINTYPE_SPECTATOR)

namespace {

namespace json = bridge_json;

std::wstring ToWide(std::string_view text)
{
    if (text.empty()) return {};
    const auto size = static_cast<int>(text.size());
    const int length = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text.data(), size, nullptr, 0);
    if (!length) throw std::invalid_argument("Invalid UTF-8");
    std::wstring wide(length, L'\0');
    if (!MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text.data(), size, wide.data(), length))
        throw std::invalid_argument("Invalid UTF-8");
    return wide;
}

std::optional<std::string> ToUtf8(UnrealStringWrapper value)
{
    if (value.IsNull()) return std::nullopt;
    const auto wide = value.ToWideString();
    if (wide.empty()) return std::string{};
    const auto size = static_cast<int>(wide.size());
    const int length = WideCharToMultiByte(CP_UTF8, 0, wide.data(), size, nullptr, 0, nullptr, nullptr);
    if (!length) return std::nullopt;
    std::string text(length, '\0');
    if (!WideCharToMultiByte(CP_UTF8, 0, wide.data(), size, text.data(), length, nullptr, nullptr))
        return std::nullopt;
    return text;
}

bool EqualIgnoringCase(std::wstring_view a, std::wstring_view b)
{
    return CompareStringOrdinal(a.data(), static_cast<int>(a.size()), b.data(),
                                static_cast<int>(b.size()), TRUE) == CSTR_EQUAL;
}

template<typename T>
const T* OptionalField(const json::Object& object, const char* key)
{
    const auto it = object.find(key);
    if (it == object.end()) return nullptr;
    if (auto value = std::get_if<T>(&it->second)) return value;
    throw std::invalid_argument(std::string("Invalid field: ") + key);
}

std::optional<std::string> ReadCommandFile(const std::filesystem::path& path)
{
    const HANDLE file = CreateFileW(path.c_str(), GENERIC_READ,
                                    FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                                    nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) return std::nullopt;
    const std::unique_ptr<void, decltype(&CloseHandle)> handle(file, CloseHandle);

    LARGE_INTEGER size{};
    if (!GetFileSizeEx(file, &size)) return std::nullopt;
    if (size.QuadPart <= 0 || size.QuadPart > 64 * 1024) return std::nullopt;
    // Read one extra byte to detect a file that grew after the size check.
    std::string content(static_cast<std::size_t>(size.QuadPart) + 1, '\0');
    DWORD read = 0;
    if (!ReadFile(file, content.data(), static_cast<DWORD>(content.size()), &read, nullptr) ||
        read != content.size() - 1) {
        return std::nullopt;
    }
    content.resize(read);
    return content;
}

void WriteStatusFile(const std::filesystem::path& path, const std::filesystem::path& tmp,
                     const std::string& status)
{
    std::ofstream file(tmp, std::ios::binary | std::ios::trunc);
    file.write(status.data(), static_cast<std::streamsize>(status.size()));
    file.close();
    // A reader may briefly hold the destination open. Retry on the next tick.
    if (file) MoveFileExW(tmp.c_str(), path.c_str(), MOVEFILE_REPLACE_EXISTING);
}

ReplayServerWrapper RequireReplay(GameWrapper& game)
{
    if (!game.IsInReplay()) throw std::runtime_error("Not in a replay");
    auto replay = game.GetGameEventAsReplay();
    if (replay.IsNull()) throw std::runtime_error("Replay server unavailable");
    return replay;
}

std::optional<SpectatorHUDWrapper> GetSpectatorHud(GameWrapper& game)
{
    auto controller = game.GetPlayerController();
    if (controller.IsNull()) return std::nullopt;
    auto hud = controller.GetSpectatorHud();
    if (hud.IsNull()) return std::nullopt;
    return hud;
}

std::optional<std::string> GetFocusName(SpectatorHUDWrapper& hud)
{
    auto car = hud.GetFocusCar();
    if (car.IsNull()) return std::nullopt;
    auto pri = car.GetPRI();
    if (pri.IsNull()) return std::nullopt;
    return ToUtf8(pri.GetPlayerName());
}

struct Player {
    std::string name;
    std::string id;
    int team;
};

std::vector<Player> GetPlayers(ReplayServerWrapper& replay)
{
    std::vector<Player> result;
    auto pris = replay.GetPRIs();
    if (pris.IsNull()) return result;
    for (int i = 0, count = pris.Count(); i < count; ++i) {
        auto pri = pris.Get(i);
        if (pri.IsNull()) continue;
        auto name = ToUtf8(pri.GetPlayerName());
        if (name) {
            result.push_back({std::move(*name), pri.GetUniqueIdWrapper().GetIdString(), pri.GetTeamNum()});
        }
    }
    return result;
}

std::string ResolveCamera(ReplayViewerDataWrapper& viewer, const std::string& name)
{
    if (name.empty()) return viewer.GetDefaultCameraMode();

    const auto modes = viewer.GetCameraModes();
    for (const auto& mode : modes) {
        if (mode.name == name) return mode.name;
    }
    const auto needle = ToWide(name);
    for (const auto& mode : modes) {
        const auto candidate = ToWide(mode.name);
        if (FindNLSStringEx(LOCALE_NAME_INVARIANT, FIND_FROMSTART | NORM_IGNORECASE,
                            candidate.data(), static_cast<int>(candidate.size()),
                            needle.data(), static_cast<int>(needle.size()),
                            nullptr, nullptr, nullptr, 0) >= 0) {
            return mode.name;
        }
    }
    throw std::runtime_error("Unknown camera mode: " + name);
}

const Player& FindPlayer(const std::vector<Player>& players, const std::string& name)
{
    for (const auto& player : players) {
        if (player.name == name) return player;
    }
    const auto wideName = ToWide(name);
    for (const auto& player : players) {
        if (EqualIgnoringCase(ToWide(player.name), wideName)) return player;
    }
    throw std::runtime_error("Player not found: " + name);
}

template<typename T>
void WriteOptional(std::ostream& out, const std::optional<T>& value)
{
    if (!value) out << "null";
    else if constexpr (std::is_same_v<T, std::string>) json::WriteString(out, *value);
    else out << *value;
}

constexpr const char* kMatchEnded = "Function TAGame.GameEvent_Soccar_TA.EventMatchEnded";

// The folder Rocket League lists saved replays from, honouring a redirected Documents folder.
std::filesystem::path DefaultReplayFolder(bool epic)
{
    PWSTR documents = nullptr;
    if (FAILED(SHGetKnownFolderPath(FOLDERID_Documents, 0, nullptr, &documents))) {
        CoTaskMemFree(documents);
        throw std::runtime_error("Documents folder not found");
    }
    std::filesystem::path folder(documents);
    CoTaskMemFree(documents);
    return folder / L"My Games" / L"Rocket League" / L"TAGame" / (epic ? L"DemosEpic" : L"Demos");
}

// Rocket League names saved replays after their id, so a manual save overwrites rather than duplicates.
std::wstring ReplayFileName(ReplaySoccarWrapper& replay)
{
    std::wstring id;
    if (auto raw = replay.GetId(); !raw.IsNull()) id = raw.ToWideString();
    std::erase_if(id, [](wchar_t c) { return !iswxdigit(c); });
    if (id.size() < 16) {
        SYSTEMTIME now{};
        GetLocalTime(&now);
        wchar_t stamp[32];
        swprintf_s(stamp, L"DemoLab_%04u%02u%02u_%02u%02u%02u", now.wYear, now.wMonth, now.wDay,
                   now.wHour, now.wMinute, now.wSecond);
        id = stamp;
    }
    return id + L".replay";
}

std::string DefaultReplayName(ServerWrapper& server)
{
    SYSTEMTIME now{};
    GetLocalTime(&now);
    char stamp[32];
    sprintf_s(stamp, "%04u-%02u-%02u %02u.%02u", now.wYear, now.wMonth, now.wDay, now.wHour, now.wMinute);
    std::string name = stamp;
    auto playlist = server.GetPlaylist();
    if (!playlist.IsNull()) {
        if (auto title = ToUtf8(playlist.GetTitle()); title && !title->empty()) name += " " + *title;
    }
    return name;
}

} // namespace

void DemoLabBridge::HookAutoSave()
{
    const std::weak_ptr<int> active = active_;
    gameWrapper->HookEventWithCallerPost<ServerWrapper>(kMatchEnded,
        [this, active](ServerWrapper server, void*, std::string) {
            if (active.expired()) return;
            try {
                AutoSaveReplay(server);
            } catch (const std::exception& ex) {
                Log(std::string("Replay auto-save failed: ") + ex.what());
            } catch (...) {
                Log("Replay auto-save failed");
            }
        });
}

void DemoLabBridge::AutoSaveReplay(ServerWrapper server)
{
    if (!cvarManager || !cvarManager->getCvar("demolab_autosave").getBoolValue()) return;
    if (server.IsNull() || gameWrapper->IsInReplay() || gameWrapper->IsInFreeplay()) return;
    // EventMatchEnded can fire more than once for the same match.
    if (server.memory_address == lastSavedMatch_) return;

    auto director = server.GetReplayDirector();
    if (director.IsNull()) throw std::runtime_error("No replay director");
    auto replay = director.GetReplay();
    if (replay.IsNull()) throw std::runtime_error("No replay recorded");

    std::filesystem::path folder;
    const auto custom = cvarManager->getCvar("demolab_autosave_dir").getStringValue();
    folder = custom.empty() ? DefaultReplayFolder(gameWrapper->IsUsingEpicVersion())
                            : std::filesystem::path(ToWide(custom));
    std::filesystem::create_directories(folder);

    replay.StopRecord();
    if (auto name = ToUtf8(replay.GetReplayName()); !name || name->empty())
        replay.SetReplayName(DefaultReplayName(server));
    const auto path = folder / ReplayFileName(replay);
    replay.ExportReplay(path);
    lastSavedMatch_ = server.memory_address;

    std::error_code ec;
    if (!std::filesystem::exists(path, ec)) throw std::runtime_error("Export wrote no file");
    const auto& u8 = path.u8string();
    Log("Replay saved to " + std::string(u8.begin(), u8.end()));
    if (cvarManager->getCvar("demolab_autosave_toast").getBoolValue())
        gameWrapper->Toast("Octane Lab", "Replay saved", "default", 3.5f);
}

// Discovery tools for driving Match History: the SDK has no wrapper for it, so its functions are found by name.
bool DemoLabBridge::InitTables()
{
    std::string error;
    auto engine = gameWrapper->GetEngine();
    if (engine.IsNull()) throw std::runtime_error("Engine unavailable");
    if (!tables_.Init(engine.memory_address, error)) throw std::runtime_error(error);
    return true;
}

namespace {
std::string Lower(std::string text)
{
    for (auto& c : text) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    return text;
}
std::vector<std::string> MatchingFunctions(unreal::Tables& tables, const std::string& text, std::ofstream* out)
{
    const auto needle = Lower(text);
    std::vector<std::string> result;
    for (std::int32_t i = 0, count = tables.Count(); i < count; ++i) {
        const auto object = tables.At(i);
        if (!object) continue;
        const auto className = tables.ObjectName(tables.ClassOf(object));
        if (className != "Function" && className != "Class") continue;
        const auto name = tables.FullName(object);
        if (Lower(name).find(needle) == std::string::npos) continue;
        if (out) {
            *out << name;
            if (className == "Function") {
                *out << " (";
                const auto params = tables.Children(object);
                for (std::size_t p = 0; p < params.size(); ++p) *out << (p ? ", " : "") << params[p];
                *out << ")";
            }
            *out << '\n';
        }
        if (className == "Function") result.push_back(name);
    }
    return result;
}
} // namespace

void DemoLabBridge::Find(const std::string& text)
{
    InitTables();
    const auto path = gameWrapper->GetDataFolder() / "demolab" / "find.txt";
    std::ofstream out(path, std::ios::trunc);
    const auto found = MatchingFunctions(tables_, text, &out);
    Log("demolab_find: " + std::to_string(found.size()) + " functions, " + std::to_string(tables_.Count()) +
        " objects scanned; list in data/demolab/find.txt");
}

void DemoLabBridge::Trace(const std::string& text)
{
    InitTables();
    Untrace();
    auto names = MatchingFunctions(tables_, text, nullptr);
    if (names.size() > 3000) throw std::runtime_error("Too many matches (" + std::to_string(names.size()) + "), narrow the filter");
    const auto path = gameWrapper->GetDataFolder() / "demolab" / "trace.txt";
    std::ofstream(path, std::ios::trunc) << "# trace " << text << '\n';
    const std::weak_ptr<int> active = active_;
    for (const auto& name : names) {
        gameWrapper->HookEventWithCaller<ActorWrapper>(name, [this, active, path](ActorWrapper caller, void*, std::string event) {
            if (active.expired()) return;
            std::ofstream out(path, std::ios::app);
            out << GetTickCount64() << ' ' << event << " <- " << (caller.memory_address ? tables_.FullName(caller.memory_address) : "null") << '\n';
        });
        traced_.push_back(name);
    }
    Log("demolab_trace: hooked " + std::to_string(traced_.size()) + " functions; calls go to data/demolab/trace.txt");
}

void DemoLabBridge::Untrace()
{
    for (const auto& name : traced_) gameWrapper->UnhookEvent(name);
    traced_.clear();
}

namespace {
constexpr const char* kMatchHistoryManager = "GFxData_MatchHistoryManager_TA";
constexpr const char* kMatchHistoryEntry = "GFxData_MatchHistory_TA";
constexpr const char* kGetMetrics = "Function TAGame.GFxData_MatchHistoryManager_TA.GetMatchHistoryMetrics";
constexpr const char* kGetGuid = "Function TAGame.GFxData_MatchHistory_TA.GetMatchGUID";
constexpr const char* kDownload = "Function TAGame.GFxData_MatchHistoryManager_TA.DownloadMatchReplay";
} // namespace

// A UI data singleton of the live UI shell (e.g. the Match History manager), created the way the Replays menu
// creates it when missing.
std::uintptr_t DemoLabBridge::UiObject(const std::string& className)
{
    const auto cls = tables_.Find("Class TAGame." + className);
    const auto getObject = tables_.Find("Function ProjectX.GFxDataStore_X.GetObject");
    const auto createObject = tables_.Find("Function ProjectX.GFxDataStore_X.CreateObject");
    if (!cls || !getObject || !createObject) throw std::runtime_error(className + " or data store functions not found");
    for (const auto store : tables_.Instances("GFxDataStore_X")) {
        if (tables_.FullName(tables_.OuterOf(store)).find("Default__") != std::string::npos) continue;
        if (tables_.ObjectName(tables_.ClassOf(tables_.OuterOf(store))) != "GFxShell_TA") continue;
        if (tables_.ObjectName(tables_.OuterOf(store)).rfind("GFxShell_TA_", 0) != 0) continue;
        struct { std::uintptr_t cls; std::int32_t row; std::int32_t placedRow; std::uintptr_t result; std::uintptr_t pad[6]; } params{};
        params.cls = cls;
        if (!unreal::CallFunction(store, getObject, &params)) throw std::runtime_error("GetObject failed");
        if (params.result) return params.result;
        params = {};
        params.cls = cls;
        if (!unreal::CallFunction(store, createObject, &params) || !params.result) throw std::runtime_error("CreateObject failed");
        return params.result;
    }
    throw std::runtime_error("Live UI data store not found");
}

namespace {
constexpr const char* kEntryInit = "Function TAGame.GFxData_MatchHistory_TA.Init";
constexpr const char* kSyncCompleted = "Function TAGame.GFxData_MatchHistoryManager_TA.HandleMatchHistorySyncCompleted";
constexpr const char* kSync = "Function TAGame.GFxData_MatchHistoryManager_TA.SyncNewMatches";
constexpr const char* kExported = "Function TAGame.GFxData_ReplayManager_TA.HandleReplayExported";
constexpr const char* kBroken = "Function TAGame.ReplayMetrics_TA.BrokenMatchHistoryDownload";
constexpr const char* kSavedReplay = "Function TAGame.GFxData_ReplayManager_TA.GetReplayForMatchHistoryEntry";

unreal::FString MakeFString(std::wstring& text)
{
    return { text.data(), static_cast<std::int32_t>(text.size() + 1), static_cast<std::int32_t>(text.size() + 1) };
}

std::wstring Widen(const std::string& text) { return std::wstring(text.begin(), text.end()); }
} // namespace

void DemoLabBridge::StartHistoryJob()
{
    if (history_.state == "syncing" || history_.state == "saving") throw std::runtime_error("Match History job already running");
    InitTables();
    history_ = {};
    history_.manager = UiObject(kMatchHistoryManager);
    history_.replayManager = UiObject("GFxData_ReplayManager_TA");
    const std::weak_ptr<int> active = active_;
    const auto hook = [&](const char* name, std::function<void(ActorWrapper, void*)> run) {
        gameWrapper->HookEventWithCallerPost<ActorWrapper>(name, [active, run](ActorWrapper caller, void* params, std::string) {
            if (!active.expired()) run(caller, params);
        });
        historyHooks_.emplace_back(name);
    };
    hook(kEntryInit, [this](ActorWrapper caller, void* params) {
        if (params) history_.indexOf[caller.memory_address] = *static_cast<const std::int32_t*>(params);
    });
    hook(kSyncCompleted, [this](ActorWrapper, void*) { history_.syncDone = true; });
    hook(kExported, [this](ActorWrapper, void*) { history_.exported = true; });
    hook(kBroken, [this](ActorWrapper, void*) { history_.broken = true; });
    history_.state = "syncing";
    history_.deadline = std::chrono::steady_clock::now() + std::chrono::seconds(30);
    std::uintptr_t params[8]{};
    if (!unreal::CallFunction(history_.manager, tables_.Find(kSync), params)) EndHistoryJob("error", "Match History sync call failed");
}

void DemoLabBridge::EndHistoryJob(const std::string& state, const std::string& error)
{
    for (const auto& name : historyHooks_) gameWrapper->UnhookEventPost(name);
    historyHooks_.clear();
    history_.state = state;
    history_.error = error;
    history_.waiting = false;
    Log("Match History job " + state + (error.empty() ? "" : ": " + error) + " (saved " + std::to_string(history_.saved) +
        ", already saved " + std::to_string(history_.skipped) + ", failed " + std::to_string(history_.failed) + ")");
}

void DemoLabBridge::TickHistoryJob()
{
    using clock = std::chrono::steady_clock;
    auto& job = history_;
    if (job.state == "syncing") {
        if (!job.syncDone && clock::now() < job.deadline) return;
        const auto getGuid = tables_.Find(kGetGuid);
        for (const auto entry : tables_.Instances(kMatchHistoryEntry)) {
            int index = -1;
            if (const auto it = job.indexOf.find(entry); it != job.indexOf.end()) index = it->second;
            if (index < 0) {
                // Entries synced before the job: the game numbers them in Match History order (_0 is the newest).
                const auto instance = unreal::Get<std::int32_t>(entry + unreal::kName + 4).value_or(0);
                if (instance > 0) index = instance - 1;
            }
            struct { unreal::FString result; std::uintptr_t pad[6]; } params{};
            if (index < 0 || !unreal::CallFunction(entry, getGuid, &params)) continue;
            const auto guid = unreal::ReadString(params.result);
            if (!guid.empty()) job.entries.emplace_back(index, guid);
        }
        std::sort(job.entries.begin(), job.entries.end());
        job.entries.erase(std::unique(job.entries.begin(), job.entries.end(),
                                      [](const auto& a, const auto& b) { return a.first == b.first; }), job.entries.end());
        if (job.entries.empty()) return EndHistoryJob("error", job.syncDone ? "Match History is empty" : "Match History did not load");
        job.state = "saving";
        return;
    }
    if (job.state != "saving") return;
    if (job.waiting) {
        if (job.exported) ++job.saved;
        else if (job.broken || clock::now() >= job.deadline) ++job.failed;
        else return;
        job.waiting = false;
    }
    while (job.next < job.entries.size()) {
        const auto [index, guid] = job.entries[job.next++];
        std::wstring wideGuid = Widen(guid);
        struct { unreal::FString guid; std::int32_t result; std::int32_t pad0; std::uintptr_t pad[8]; } check{};
        check.guid = MakeFString(wideGuid);
        check.result = -1;
        if (unreal::CallFunction(job.replayManager, tables_.Find(kSavedReplay), &check) && check.result >= 0) {
            ++job.skipped;
            continue;
        }
        static std::wstring name;
        name = L"Match " + wideGuid.substr(0, 8);
        struct { std::int32_t selected; std::int32_t pad0; unreal::FString saveName; std::uintptr_t pad[8]; } params{};
        params.selected = index;
        params.saveName = MakeFString(name);
        job.exported = job.broken = false;
        if (!unreal::CallFunction(job.manager, tables_.Find(kDownload), &params)) { ++job.failed; continue; }
        job.waiting = true;
        job.deadline = clock::now() + std::chrono::seconds(90);
        return;
    }
    EndHistoryJob("done");
}

void DemoLabBridge::MatchHistory(const std::string& args)
{
    if (args == "run") return StartHistoryJob();
    InitTables();
    const auto path = gameWrapper->GetDataFolder() / "demolab" / "history.txt";
    std::ofstream out(path, std::ios::trunc);
    std::vector<std::uintptr_t> managers;
    if (args != "create" && args != "test") managers.push_back(UiObject(kMatchHistoryManager));
    for (const auto m : tables_.Instances(kMatchHistoryManager)) out << "manager " << tables_.FullName(m) << '\n';
    out << "managers " << managers.size() << '\n';
    for (const auto manager : managers) out << "  " << tables_.FullName(manager) << '\n';
    if (args == "test") {
        // Harmless call that returns a string: proves ProcessEvent and the params layout before anything else.
        const auto shells = tables_.Instances("GFxShell_TA");
        if (shells.empty()) throw std::runtime_error("No GFxShell_TA");
        struct { unreal::FString result; std::uintptr_t pad[6]; } params{};
        const bool ok = unreal::CallFunction(shells.front(), tables_.Find("Function TAGame.GFxShell_TA.GetEULATitle"), &params);
        out << "test call " << (ok ? "ok" : "failed") << " result '" << unreal::ReadString(params.result) << "'\n";
    } else if (args == "create") {
        if (!managers.empty()) throw std::runtime_error("Manager already exists");
        const auto stores = tables_.Instances("GFxDataStore_X");
        const auto cls = tables_.Find(std::string("Class TAGame.") + kMatchHistoryManager);
        out << "stores " << stores.size() << " class " << (cls ? "found" : "missing") << '\n';
        if (stores.empty() || !cls) throw std::runtime_error("No data store or manager class");
        const auto getObject = tables_.Find("Function ProjectX.GFxDataStore_X.GetObject");
        const auto createObject = tables_.Find("Function ProjectX.GFxDataStore_X.CreateObject");
        out << "GetObject " << (getObject ? "found" : "missing") << " CreateObject " << (createObject ? "found" : "missing") << '\n';
        for (const auto store : stores) {
            out << "store " << tables_.FullName(store) << " outer " << tables_.FullName(tables_.OuterOf(store)) << '\n';
            struct { std::uintptr_t cls; std::int32_t row; std::int32_t pad0; std::uintptr_t result; std::uintptr_t pad[6]; } get{};
            get.cls = cls;
            const bool gotOk = unreal::CallFunction(store, getObject, &get);
            out << "  GetObject(row 0) " << (gotOk ? "ok" : "failed") << " -> " << (get.result ? tables_.FullName(get.result) : "null") << '\n';
            if (get.result) continue;
            struct { std::uintptr_t cls; std::int32_t row; std::int32_t placedRow; std::uintptr_t result; std::uintptr_t pad[6]; } create{};
            create.cls = cls;
            const bool createdOk = unreal::CallFunction(store, createObject, &create);
            out << "  CreateObject(row 0) " << (createdOk ? "ok" : "failed") << " -> " << (create.result ? tables_.FullName(create.result) : "null") << '\n';
            if (create.result) break;
        }
    } else if (args == "sync") {
        if (managers.empty()) throw std::runtime_error("No match history manager");
        std::uintptr_t params[8]{};
        const bool ok = unreal::CallFunction(managers.front(), tables_.Find("Function TAGame.GFxData_MatchHistoryManager_TA.SyncNewMatches"), params);
        out << "sync " << (ok ? "called" : "failed") << '\n';
    } else if (args == "list") {
        const auto getGuid = tables_.Find(kGetGuid);
        for (const auto entry : tables_.Instances(kMatchHistoryEntry)) {
            struct { unreal::FString result; std::uintptr_t pad[6]; } params{};
            const bool ok = unreal::CallFunction(entry, getGuid, &params);
            out << "entry " << tables_.FullName(entry) << " guid " << (ok ? unreal::ReadString(params.result) : "<call failed>") << '\n';
        }
    } else if (args.rfind("save ", 0) == 0) {
        const auto index = json::ParseNumber<int>(args.substr(5));
        if (!index || *index < 0) throw std::invalid_argument("Usage: demolab_history save <index>");
        if (managers.empty()) throw std::runtime_error("No match history manager");
        struct { std::int32_t selected; std::int32_t pad0; unreal::FString saveName; std::uintptr_t pad[8]; } params{};
        params.selected = *index;
        // The game rejects an empty save name (ReplayManager_TA.IsValidFilename). Kept alive across the call; the
        // game copies it.
        static std::wstring name;
        name = L"DemoLab " + std::to_wstring(*index);
        params.saveName = { name.data(), static_cast<std::int32_t>(name.size() + 1), static_cast<std::int32_t>(name.size() + 1) };
        out << "replay manager " << tables_.FullName(UiObject("GFxData_ReplayManager_TA")) << '\n';
        const bool ok = unreal::CallFunction(managers.front(), tables_.Find(kDownload), &params);
        out << "save " << *index << ' ' << (ok ? "called" : "failed") << '\n';
    }
    Log("demolab_history " + args + ": see data/demolab/history.txt");
}

void DemoLabBridge::RegisterDiscovery()
{
    const std::weak_ptr<int> active = active_;
    const auto command = [this, active](void (DemoLabBridge::*run)(const std::string&), const char* usage) {
        return [this, active, run, usage](std::vector<std::string> args) {
            if (active.expired()) return;
            try {
                if (args.size() < 2) throw std::invalid_argument(usage);
                std::string text = args[1];
                for (std::size_t i = 2; i < args.size(); ++i) text += " " + args[i];
                (this->*run)(text);
            } catch (const std::exception& ex) {
                Log(ex.what());
            }
        };
    };
    cvarManager->registerNotifier("demolab_find", command(&DemoLabBridge::Find, "Usage: demolab_find <text>"),
                                  "List game functions and classes whose name contains <text>", PERMISSION_ALL);
    cvarManager->registerNotifier("demolab_trace", command(&DemoLabBridge::Trace, "Usage: demolab_trace <text>"),
                                  "Log every call to game functions whose name contains <text>", PERMISSION_ALL);
    cvarManager->registerNotifier("demolab_history", command(&DemoLabBridge::MatchHistory, "Usage: demolab_history test|list|save <index>"),
                                  "Inspect or save Match History replays", PERMISSION_ALL);
    cvarManager->registerNotifier("demolab_untrace", [this, active](std::vector<std::string>) {
        if (!active.expired()) { Untrace(); Log("demolab_trace: stopped"); }
    }, "Stop demolab_trace", PERMISSION_ALL);
}

void DemoLabBridge::SetImGuiContext(uintptr_t ctx) {
    ImGui::SetCurrentContext(reinterpret_cast<ImGuiContext*>(ctx));
}

void DemoLabBridge::Render() {
    if (!video_ || !ImGui::GetCurrentContext()) return;
    // The SDK's DX11 backend exposes the font atlas as a shader resource view.
    // Read the active target before the first overlay is drawn.
    auto list = ImGui::GetBackgroundDrawList();
    list->AddCallback([](const ImDrawList*, const ImDrawCmd* cmd) {
        auto atlas = static_cast<ID3D11ShaderResourceView*>(ImGui::GetIO().Fonts->TexID);
        if (!atlas) return;
        Microsoft::WRL::ComPtr<ID3D11Device> device;
        atlas->GetDevice(&device);
        try { static_cast<ReplayVideo*>(cmd->UserCallbackData)->render(device.Get()); }
        catch (...) { /* Drop a frame on allocation failure. */ }
    }, video_.get());
    // ImGui omits draw lists without vertices. This triangle is outside the viewport.
    list->AddTriangleFilled({-4,-4}, {-4,-2}, {-2,-2}, 0xffffffff);
}

void DemoLabBridge::onLoad()
{
    try {
        if (!gameWrapper) return;
        auto folder = gameWrapper->GetDataFolder() / "demolab";
        stopping_ = false;
        lastSeq_ = 0;
        error_.reset();
        active_ = std::make_shared<int>(0);
        desktop_.clear();
        video_.reset();
        openVideo_ = false;
        char name[64]{};
        DWORD length;
        if (GetUserObjectInformationA(GetThreadDesktop(GetCurrentThreadId()), UOI_NAME, name, sizeof name, &length)) {
            std::string desktop(name);
            if (desktop.size() == 48 && desktop.starts_with("DemoLab-History-") &&
                desktop.find_first_not_of("0123456789abcdef", 16) == std::string::npos) {
                // Downloads only need the bridge. Do not initialize the video pipe or overlay.
                desktop_ = desktop;
            } else if (desktop.size() == 40 && desktop.starts_with("DemoLab-") &&
                desktop.find_first_not_of("0123456789abcdef", 8) == std::string::npos) {
                auto video = std::make_shared<ReplayVideo>();
                if (video->open(desktop)) {
                    desktop_ = desktop;
                    video_ = std::move(video);
                    openVideo_ = true;
                }
            }
        }
        RegisterCommands();
        HookAutoSave();
        RegisterDiscovery();
        fileWorker_ = std::thread(&DemoLabBridge::RunFileWorker, this, std::move(folder));
        ScheduleTick();
    } catch (const std::exception& ex) {
        onUnload();
        Log(ex.what());
    } catch (...) {
        onUnload();
        Log("Plugin initialization failed");
    }
}

void DemoLabBridge::onUnload()
{
    // BakkesMod serializes loading, unloading, console commands and timeouts on the game thread.
    active_.reset();
    focusCheck_.reset();
    if (gameWrapper) {
        gameWrapper->UnhookEventPost(kMatchEnded);
        Untrace();
        for (const auto& name : historyHooks_) gameWrapper->UnhookEventPost(name);
        historyHooks_.clear();
    }
    {
        std::lock_guard lock(mailboxMutex_);
        stopping_ = true;
    }
    workerWake_.notify_one();
    if (fileWorker_.joinable()) fileWorker_.join();
    commandInbox_.clear();
    pendingStatus_.clear();
    // BakkesMod clears the registered notifiers on unload.
}

void DemoLabBridge::Log(const std::string& message) noexcept
{
    try {
        if (cvarManager) cvarManager->log("[DemoLabBridge] " + message);
    } catch (...) {
    }
}

void DemoLabBridge::RegisterCommands()
{
    if (!cvarManager) return;
    cvarManager->registerCvar("demolab_autosave", "1", "Save every finished match replay automatically",
                              true, true, 0, true, 1);
    cvarManager->registerCvar("demolab_autosave_dir", "",
                              "Folder for auto-saved replays (empty: the game's own replay folder)");
    cvarManager->registerCvar("demolab_autosave_toast", "1", "Show a notification when a replay is saved",
                              true, true, 0, true, 1);
    const std::weak_ptr<int> active = active_;
    cvarManager->registerNotifier("demolab_status", [this, active](std::vector<std::string>) {
        if (active.expired()) return;
        try {
            Log(MakeStatus());
        } catch (const std::exception& ex) {
            Log(ex.what());
        } catch (...) {
            Log("Could not read replay status");
        }
    }, "Log the current DemoLab bridge status", PERMISSION_ALL);

    cvarManager->registerNotifier("demolab_seek", [this, active](std::vector<std::string> args) {
        if (active.expired()) return;
        try {
            const auto frame = args.size() == 2 ? json::ParseNumber<int>(args[1]) : std::nullopt;
            if (!frame || *frame < 0) throw std::invalid_argument("Usage: demolab_seek <frame>");
            Seek(*frame);
        } catch (const std::exception& ex) {
            Log(ex.what());
        } catch (...) {
            Log("Replay seek failed");
        }
    }, "Seek to a replay frame", PERMISSION_REPLAY);
}

void DemoLabBridge::ScheduleTick()
{
    const std::weak_ptr<int> active = active_;
    gameWrapper->SetTimeout([this, active](GameWrapper* game) {
        if (active.expired() || !game) return;
        try {
            ScheduleTick();
            Tick();
        } catch (const std::exception& ex) {
            Log(ex.what());
        } catch (...) {
            Log("Bridge tick failed");
        }
    }, 0.05f);
}

void DemoLabBridge::Tick()
{
    if (openVideo_) {
        openVideo_ = false;
        cvarManager->executeCommand("openmenu demolabcapture", false);
    }
    std::vector<Command> commands;
    {
        std::lock_guard lock(mailboxMutex_);
        commands.swap(commandInbox_);
    }
    for (const auto& command : commands) {
        if (command.seq <= lastSeq_) continue;
        lastSeq_ = command.seq;
        focusCheck_.reset();
        error_.reset();
        try {
            Dispatch(command.fields, std::get<std::string>(command.fields.at("op")));
        } catch (const std::exception& ex) {
            error_ = ex.what();
        } catch (...) {
            error_ = "Command failed";
        }
    }
    try {
        TickHistoryJob();
    } catch (const std::exception& ex) {
        EndHistoryJob("error", ex.what());
    }
    auto status = MakeStatus();
    std::lock_guard lock(mailboxMutex_);
    pendingStatus_ = std::move(status);
}

void DemoLabBridge::RunFileWorker(std::filesystem::path folder) noexcept
{
    using namespace std::chrono;
    try {
        const auto commandPath = folder / "command.json";
        const auto statusPath = folder / "status.json";
        const auto statusTmp = folder / "status.json.tmp";
        bool folderReady = false;
        while (!stopping_) {
            const auto nextPoll = steady_clock::now() + milliseconds(50);
            try {
                if (!folderReady) {
                    std::error_code ec;
                    std::filesystem::create_directories(folder, ec);
                    folderReady = !ec;
                }
                PollCommand(commandPath);
            } catch (...) {
                // Retry on the next poll.
            }

            std::string status;
            {
                std::lock_guard lock(mailboxMutex_);
                status.swap(pendingStatus_);
            }
            if (stopping_) break;
            try {
                if (!status.empty()) WriteStatusFile(statusPath, statusTmp, status);
            } catch (...) {
                // A fresh status will be handed off by the next game tick.
            }

            std::unique_lock lock(mailboxMutex_);
            workerWake_.wait_until(lock, nextPoll, [this] { return stopping_.load(); });
        }
    } catch (...) {
        // No exceptions may escape the worker thread.
    }
}

void DemoLabBridge::PollCommand(const std::filesystem::path& path)
{
    const auto content = ReadCommandFile(path);
    if (!content) return;
    const auto length = static_cast<int>(content->size());
    if (!MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, content->data(), length, nullptr, 0))
        return;

    try {
        auto command = json::Reader(*content).ReadObject();
        const auto number = OptionalField<json::Number>(command, "seq");
        const auto seq = number ? json::ParseNumber<std::uint64_t>(number->text) : std::nullopt;
        if (!seq || !OptionalField<std::string>(command, "op")) return;

        std::lock_guard lock(mailboxMutex_);
        if (stopping_) return;
        // Avoid queuing repeated reads of the same command between ticks.
        if (!commandInbox_.empty() && commandInbox_.back().seq == *seq) return;
        commandInbox_.push_back({*seq, std::move(command)});
    } catch (const std::invalid_argument&) {
        // Malformed commands are ignored.
    }
}

void DemoLabBridge::Dispatch(const json::Object& command, const std::string& op)
{
    if (op == "ping") return;
    if (op == "load") {
        const auto path = OptionalField<std::string>(command, "path");
        if (!path || path->find('\0') != std::string::npos)
            throw std::invalid_argument("Missing or invalid replay path");
        const auto wide = ToWide(*path);
        if (!std::filesystem::path(wide).is_absolute())
            throw std::invalid_argument("Replay path must be absolute");
        gameWrapper->PlayReplay(wide);
    } else if (op == "seek") {
        const auto field = OptionalField<json::Number>(command, "frame");
        const auto frame = field ? json::ParseNumber<int>(field->text) : std::nullopt;
        if (!frame || *frame < 0) throw std::invalid_argument("Missing or invalid frame");
        Seek(*frame);
    } else if (op == "view") {
        ApplyView(command);
    } else if (op == "exit") {
        gameWrapper->ExecuteUnrealCommand("disconnect");
    } else if (op == "history") {
        const auto expected = OptionalField<std::string>(command, "desktop");
        if (expected && *expected != desktop_) throw std::invalid_argument("Wrong Match History desktop");
        // A job already running is joined rather than refused; the caller follows status.history either way.
        if (history_.state != "syncing" && history_.state != "saving") StartHistoryJob();
    } else if (op == "console") {
        // Only the bridge's own console commands, so command.json cannot run arbitrary BakkesMod commands.
        const auto line = OptionalField<std::string>(command, "command");
        if (!line || line->rfind("demolab_", 0) != 0 || line->find_first_of(";\r\n") != std::string::npos)
            throw std::invalid_argument("Only single demolab_ commands are allowed");
        cvarManager->executeCommand(*line, false);
    } else {
        throw std::invalid_argument("Unknown command: " + op);
    }
}

void DemoLabBridge::Seek(int frame)
{
    auto replay = RequireReplay(*gameWrapper);
    replay.SkipToFrame(frame);
}

void DemoLabBridge::ApplyView(const json::Object& command)
{
    auto replay = RequireReplay(*gameWrapper);
    auto hud = GetSpectatorHud(*gameWrapper);
    if (!hud) throw std::runtime_error("Spectator HUD unavailable");
    auto viewer = hud->GetViewerData();
    if (viewer.IsNull()) throw std::runtime_error("Replay viewer data unavailable");

    const auto camera = OptionalField<std::string>(command, "camera");
    const auto focus = OptionalField<std::string>(command, "focus");
    const auto showHud = OptionalField<bool>(command, "hud");
    const auto matchInfo = OptionalField<bool>(command, "matchInfo");
    const auto names = OptionalField<bool>(command, "names");
    const auto slomo = OptionalField<json::Number>(command, "slomo");
    const auto speed = slomo ? json::ParseNumber<float>(slomo->text) : std::nullopt;
    if (slomo && !speed) throw std::invalid_argument("Invalid field: slomo");

    const auto mode = camera ? std::optional(ResolveCamera(viewer, *camera)) : std::nullopt;
    std::optional<Player> target;
    if (focus) {
        const auto players = GetPlayers(replay);
        target = FindPlayer(players, *focus);
    }

    if (mode) viewer.SetCameraMode(*mode);
    if (showHud) viewer.SetShowReplayHUD(*showHud);
    if (matchInfo) viewer.SetShowMatchInfoHUD(*matchInfo);
    if (names) viewer.SetShowPlayerNames(*names);
    if (speed) viewer.SetSlomo(*speed);
    if (target) {
        viewer.SetFocusActorString(target->id);
        ScheduleFocusCheck(target->name, 8, 0.3f);
    }
}

void DemoLabBridge::ScheduleFocusCheck(const std::string& name, int attemptsLeft, float delay)
{
    // This token expires when the game thread handles a newer command or unloads.
    focusCheck_ = std::make_shared<const FocusCheck>(FocusCheck{name, attemptsLeft});
    const std::weak_ptr<const FocusCheck> pending = focusCheck_;
    gameWrapper->SetTimeout([this, pending](GameWrapper* game) {
        const auto check = pending.lock();
        if (!check || !game) return;
        focusCheck_.reset();
        try {
            if (!game->IsInReplay()) throw std::runtime_error("Replay ended before focus was confirmed");
            auto hud = GetSpectatorHud(*game);
            if (!hud) throw std::runtime_error("Spectator HUD unavailable during focus check");

            if (GetFocusName(*hud) == check->name) return;
            if (check->attemptsLeft == 0)
                throw std::runtime_error("Could not focus player: " + check->name);
            hud->ViewNext();
            ScheduleFocusCheck(check->name, check->attemptsLeft - 1, 0.15f);
        } catch (const std::exception& ex) {
            error_ = ex.what();
        } catch (...) {
            error_ = "Replay focus check failed";
        }
    }, delay);
}

std::string DemoLabBridge::MakeStatus()
{
    using namespace std::chrono;
    const auto now = duration_cast<milliseconds>(system_clock::now().time_since_epoch()).count();
    const bool inReplay = gameWrapper->IsInReplay();

    std::optional<int> frame, fps, numFrames;
    std::optional<float> time;
    std::optional<std::string> replayId, cameraMode, focus, focusName;
    std::vector<LocalizedCameraMode> modes;
    std::vector<Player> players;

    if (inReplay) {
        auto replay = gameWrapper->GetGameEventAsReplay();
        if (!replay.IsNull()) {
            frame = replay.GetCurrentReplayFrame();
            const auto elapsed = replay.GetReplayTimeElapsed();
            if (std::isfinite(elapsed)) time = elapsed;
            fps = replay.GetReplayFPS();
            auto info = replay.GetReplay();
            if (!info.IsNull()) {
                replayId = ToUtf8(info.GetId());
                numFrames = info.GetNumFrames();
            }
            players = GetPlayers(replay);
        }

        auto hud = GetSpectatorHud(*gameWrapper);
        if (hud) {
            focusName = GetFocusName(*hud);
            auto viewer = hud->GetViewerData();
            if (!viewer.IsNull()) {
                cameraMode = viewer.GetCameraMode();
                focus = viewer.GetFocusActorString();
                modes = viewer.GetCameraModes();
            }
        }
    }

    std::ostringstream out;
    out.imbue(std::locale::classic());
    out.precision(std::numeric_limits<float>::max_digits10);
    out << R"({"plugin":"DemoLabBridge","version":1,"seq":)" << lastSeq_ << R"(,"error":)";
    WriteOptional(out, error_);
    out << R"(,"now":)" << now << R"(,"inReplay":)" << std::boolalpha << inReplay;
    if (!desktop_.empty()) out << R"(,"desktop":")" << desktop_ << '"';
    if (video_ && video_->width.load()) {
        out << R"(,"video":{"desktop":")" << desktop_ << R"(","size":")"
            << video_->width.load() << 'x' << video_->height.load() << R"(","format":")"
            << (video_->rgba ? "rgba" : "bgra") << R"(","frames":)" << video_->frames.load() << '}';
    }
    out << R"(,"replayId":)";
    WriteOptional(out, replayId);
    out << R"(,"frame":)";
    WriteOptional(out, frame);
    out << R"(,"time":)";
    WriteOptional(out, time);
    out << R"(,"fps":)";
    WriteOptional(out, fps);
    out << R"(,"numFrames":)";
    WriteOptional(out, numFrames);
    out << R"(,"cameraMode":)";
    WriteOptional(out, cameraMode);
    out << R"(,"focus":)";
    WriteOptional(out, focus);
    out << R"(,"focusName":)";
    WriteOptional(out, focusName);
    out << R"(,"history":{"state":)";
    json::WriteString(out, history_.state);
    out << R"(,"total":)" << history_.entries.size() << R"(,"done":)" << history_.next << R"(,"saved":)" << history_.saved
        << R"(,"skipped":)" << history_.skipped << R"(,"failed":)" << history_.failed << R"(,"error":)";
    if (history_.error.empty()) out << "null";
    else json::WriteString(out, history_.error);
    out << '}';

    if (!inReplay) {
        out << R"(,"cameraModes":null,"players":null})";
        return out.str();
    }

    out << R"(,"cameraModes":[)";
    for (std::size_t i = 0; i < modes.size(); ++i) {
        if (i != 0) out << ',';
        json::WriteString(out, modes[i].name);
    }
    out << R"(],"players":[)";
    for (std::size_t i = 0; i < players.size(); ++i) {
        if (i != 0) out << ',';
        const auto& player = players[i];
        out << R"({"name":)";
        json::WriteString(out, player.name);
        out << R"(,"id":)";
        json::WriteString(out, player.id);
        out << R"(,"team":)" << player.team << '}';
    }
    out << "]}";
    return out.str();
}

