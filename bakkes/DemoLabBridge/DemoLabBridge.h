#pragma once

#include <atomic>
#include <condition_variable>
#include <cstdint>
#include <filesystem>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <thread>
#include <unordered_map>
#include <vector>

#include <bakkesmod/plugin/bakkesmodplugin.h>
#include <bakkesmod/wrappers/GameEvent/ServerWrapper.h>

#include "BridgeJson.h"
#include "Unreal.h"

#include <bakkesmod/plugin/PluginWindow.h>
class ReplayVideo;

class DemoLabBridge : public BakkesMod::Plugin::BakkesModPlugin, public BakkesMod::Plugin::PluginWindow {
public:
    void Render() override;
    void SetImGuiContext(uintptr_t ctx) override;
    std::string GetMenuName() override { return "demolabcapture"; }
    std::string GetMenuTitle() override { return "DemoLab capture"; }
    bool ShouldBlockInput() override { return false; }
    bool IsActiveOverlay() override { return true; }
    void OnOpen() override {}
    void OnClose() override {}
    void onLoad() override;
    void onUnload() override;

private:
    std::string desktop_;
    std::shared_ptr<ReplayVideo> video_;
    bool openVideo_ = false;
    struct Command {
        std::uint64_t seq;
        bridge_json::Object fields;
    };

    struct FocusCheck {
        std::string name;
        int attemptsLeft;
    };

    void RegisterCommands();
    void HookAutoSave();
    void RegisterDiscovery();
    bool InitTables();
    void Find(const std::string& text);
    void Trace(const std::string& text);
    void Untrace();
    void MatchHistory(const std::string& args);
    std::uintptr_t UiObject(const std::string& className);
    void StartHistoryJob();
    void TickHistoryJob();
    void EndHistoryJob(const std::string& state, const std::string& error = {});

    // Saves every Match History replay not already saved, one download at a time (driven from Tick).
    struct HistoryJob {
        std::string state = "idle";  // idle | syncing | saving | done | error
        std::string error;
        std::vector<std::pair<int, std::string>> entries;  // Match History index, MatchGUID
        std::size_t next = 0;
        int saved = 0, skipped = 0, failed = 0;
        bool waiting = false, syncDone = false, exported = false, broken = false;
        std::chrono::steady_clock::time_point deadline;
        std::unordered_map<std::uintptr_t, int> indexOf;  // GFxData_MatchHistory_TA -> index, from Init
        std::uintptr_t manager = 0, replayManager = 0;
    };
    HistoryJob history_;
    std::vector<std::string> historyHooks_;
    void AutoSaveReplay(ServerWrapper server);
    void ScheduleTick();
    void Tick();
    void RunFileWorker(std::filesystem::path folder) noexcept;
    void PollCommand(const std::filesystem::path& path);
    void Dispatch(const bridge_json::Object& command, const std::string& op);
    void Seek(int frame);
    void ApplyView(const bridge_json::Object& command);
    void ScheduleFocusCheck(const std::string& name, int attemptsLeft, float delay);
    std::string MakeStatus();
    void Log(const std::string& message) noexcept;

    std::thread fileWorker_;
    std::atomic_bool stopping_{false};
    std::condition_variable workerWake_;
    std::mutex mailboxMutex_;
    std::vector<Command> commandInbox_;
    std::string pendingStatus_;

    std::uint64_t lastSeq_ = 0;
    std::optional<std::string> error_;
    std::shared_ptr<int> active_;
    std::shared_ptr<const FocusCheck> focusCheck_;
    std::uintptr_t lastSavedMatch_ = 0;
    unreal::Tables tables_;
    std::vector<std::string> traced_;
};
