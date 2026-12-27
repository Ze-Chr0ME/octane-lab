#pragma once
// Minimal reader for Rocket League's Unreal Engine 3 object and name tables. The BakkesMod SDK has no way to list
// or call arbitrary game functions, so the bridge finds GObjects and GNames itself. It searches the game module's
// writable sections for the two arrays instead of using fixed offsets, which change with every game update.
// Field offsets follow RLSDK-Generator's UObject layout (stable across RL builds); every read is checked.

#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <Windows.h>

#include <algorithm>
#include <cstdint>
#include <cwctype>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace unreal {

constexpr std::uintptr_t kObjectIndex = 0x38;  // int32 ObjectInternalInteger
constexpr std::uintptr_t kOuter = 0x40;        // UObject*
constexpr std::uintptr_t kName = 0x48;         // FName { int32 index, int32 instance }
constexpr std::uintptr_t kClass = 0x50;        // UClass*

inline bool Read(std::uintptr_t address, void* out, std::size_t size)
{
    SIZE_T read = 0;
    return address >= 0x10000 &&
           ReadProcessMemory(GetCurrentProcess(), reinterpret_cast<LPCVOID>(address), out, size, &read) && read == size;
}

template<typename T>
std::optional<T> Get(std::uintptr_t address)
{
    T value{};
    if (!Read(address, &value, sizeof value)) return std::nullopt;
    return value;
}

struct Array {
    std::uintptr_t data;
    std::int32_t count;
    std::int32_t max;
};

class Tables {
public:
    // `known`: address of any live UObject (BakkesMod wrappers expose it as memory_address).
    bool Init(std::uintptr_t known, std::string& error)
    {
        if (objects_ && names_) return true;
        const auto index = Get<std::int32_t>(known + kObjectIndex);
        if (!index || *index < 0) { error = "Known object unreadable"; return false; }
        for (const auto& [begin, end] : WritableSections()) {
            std::vector<std::uintptr_t> block((end - begin) / sizeof(std::uintptr_t));
            for (std::size_t offset = 0; offset < block.size(); offset += 0x2000) {
                const auto count = std::min<std::size_t>(0x2000, block.size() - offset);
                if (!Read(begin + offset * sizeof(std::uintptr_t), block.data() + offset, count * sizeof(std::uintptr_t)))
                    std::fill_n(block.data() + offset, count, 0);
            }
            for (std::size_t i = 0; i + 1 < block.size() && !(objects_ && names_); ++i) {
                const auto at = begin + i * sizeof(std::uintptr_t);
                const Array array{block[i], static_cast<std::int32_t>(block[i + 1]), static_cast<std::int32_t>(block[i + 1] >> 32)};
                if (array.data < 0x10000 || array.data & 7 || array.count <= 0 || array.count > array.max || array.max > 20000000) continue;
                if (!objects_ && array.count > *index && Get<std::uintptr_t>(array.data + *index * 8ull) == known) objects_ = at;
                else if (!names_ && array.count > 1000) TryNames(at, array);
            }
            if (objects_ && names_) return true;
        }
        error = objects_ ? "GNames not found" : names_ ? "GObjects not found" : "GObjects and GNames not found";
        return false;
    }

    std::int32_t Count() const
    {
        const auto array = Get<Array>(objects_);
        return array ? array->count : 0;
    }

    std::uintptr_t At(std::int32_t index) const
    {
        const auto array = Get<Array>(objects_);
        if (!array || index < 0 || index >= array->count) return 0;
        return Get<std::uintptr_t>(array->data + index * 8ull).value_or(0);
    }

    std::string NameOf(std::int32_t index) const
    {
        const auto array = Get<Array>(names_);
        if (!array || index < 0 || index >= array->count) return {};
        const auto entry = Get<std::uintptr_t>(array->data + index * 8ull).value_or(0);
        wchar_t text[128]{};
        if (!entry || !Read(entry + nameOffset_, text, sizeof text - sizeof(wchar_t))) return {};
        std::string result;
        for (const wchar_t* c = text; *c; ++c) result += *c < 0x80 ? static_cast<char>(*c) : '?';
        return result;
    }

    // "Name" or "Name_N" for an object, as the editor shows it.
    std::string ObjectName(std::uintptr_t object) const
    {
        const auto name = Get<std::int32_t>(object + kName), instance = Get<std::int32_t>(object + kName + 4);
        if (!name) return {};
        auto text = NameOf(*name);
        if (instance && *instance > 0) text += "_" + std::to_string(*instance - 1);
        return text;
    }

    // "Function TAGame.Class_TA.Name", the form BakkesMod's HookEvent expects.
    std::string FullName(std::uintptr_t object) const
    {
        const auto cls = Get<std::uintptr_t>(object + kClass).value_or(0);
        if (!cls) return {};
        std::string path = ObjectName(object);
        auto outer = Get<std::uintptr_t>(object + kOuter).value_or(0);
        for (int depth = 0; outer && depth < 16; ++depth) {
            path = ObjectName(outer) + "." + path;
            outer = Get<std::uintptr_t>(outer + kOuter).value_or(0);
        }
        return ObjectName(cls) + " " + path;
    }

    // Live (non-template) objects whose class is exactly `className`.
    std::vector<std::uintptr_t> Instances(std::string_view className) const
    {
        std::vector<std::uintptr_t> result;
        for (std::int32_t i = 0, count = Count(); i < count; ++i) {
            const auto object = At(i);
            if (!object || ObjectName(ClassOf(object)) != className) continue;
            if (ObjectName(object).rfind("Default__", 0) == 0) continue;
            result.push_back(object);
        }
        return result;
    }

    // An object by its full name ("Function TAGame.Class_TA.Name"), cached after the first lookup.
    std::uintptr_t Find(const std::string& fullName)
    {
        for (const auto& [name, object] : found_) if (name == fullName) return object;
        for (std::int32_t i = 0, count = Count(); i < count; ++i) {
            const auto object = At(i);
            if (object && FullName(object) == fullName) {
                found_.emplace_back(fullName, object);
                return object;
            }
        }
        return 0;
    }

    std::uintptr_t ClassOf(std::uintptr_t object) const { return Get<std::uintptr_t>(object + kClass).value_or(0); }
    std::uintptr_t OuterOf(std::uintptr_t object) const { return Get<std::uintptr_t>(object + kOuter).value_or(0); }

    bool IsPropertyOf(std::uintptr_t property, std::uintptr_t owner) const
    {
        if (!property || OuterOf(property) != owner) return false;
        const auto name = ObjectName(ClassOf(property));
        return name.size() > 8 && name.compare(name.size() - 8, 8, "Property") == 0;
    }

    // Parameters and locals of a function (UStruct::Children, then UField::Next), as "Type Name".
    // The two field offsets are found on first use by looking for a pointer to a property owned by the struct.
    std::vector<std::string> Children(std::uintptr_t owner)
    {
        std::vector<std::string> result;
        if (!childrenOffset_) {
            for (std::uintptr_t offset = 0x60; offset < 0x140 && !childrenOffset_; offset += 8)
                if (IsPropertyOf(Get<std::uintptr_t>(owner + offset).value_or(0), owner)) childrenOffset_ = offset;
            if (!childrenOffset_) return result;
        }
        auto field = Get<std::uintptr_t>(owner + childrenOffset_).value_or(0);
        for (int guard = 0; IsPropertyOf(field, owner) && guard < 64; ++guard) {
            result.push_back(ObjectName(ClassOf(field)) + " " + ObjectName(field));
            if (!nextOffset_) {
                for (std::uintptr_t offset = 0x58; offset < 0x80 && !nextOffset_; offset += 8)
                    if (IsPropertyOf(Get<std::uintptr_t>(field + offset).value_or(0), owner)) nextOffset_ = offset;
                if (!nextOffset_) break;
            }
            field = Get<std::uintptr_t>(field + nextOffset_).value_or(0);
        }
        return result;
    }

private:
    static std::vector<std::pair<std::uintptr_t, std::uintptr_t>> WritableSections()
    {
        std::vector<std::pair<std::uintptr_t, std::uintptr_t>> result;
        const auto base = reinterpret_cast<std::uintptr_t>(GetModuleHandleW(nullptr));
        const auto dos = reinterpret_cast<const IMAGE_DOS_HEADER*>(base);
        const auto nt = reinterpret_cast<const IMAGE_NT_HEADERS*>(base + dos->e_lfanew);
        auto section = IMAGE_FIRST_SECTION(nt);
        for (WORD i = 0; i < nt->FileHeader.NumberOfSections; ++i, ++section) {
            if (!(section->Characteristics & IMAGE_SCN_MEM_WRITE)) continue;
            const auto begin = base + section->VirtualAddress;
            result.emplace_back(begin, begin + (section->Misc.VirtualSize & ~std::uintptr_t{7}));
        }
        return result;
    }

    // GNames starts with "None", "ByteProperty", "IntProperty".
    void TryNames(std::uintptr_t at, const Array& array)
    {
        const auto first = Get<std::uintptr_t>(array.data).value_or(0);
        const auto second = Get<std::uintptr_t>(array.data + 8).value_or(0);
        if (!first || !second) return;
        for (std::uintptr_t offset = 0x8; offset <= 0x28; offset += 4) {
            wchar_t a[5]{}, b[13]{};
            if (!Read(first + offset, a, sizeof a) || std::wstring_view(a, 5) != std::wstring_view(L"None\0", 5)) continue;
            if (!Read(second + offset, b, sizeof b) || std::wstring_view(b, 13) != std::wstring_view(L"ByteProperty\0", 13)) continue;
            names_ = at;
            nameOffset_ = offset;
            return;
        }
    }

    std::uintptr_t objects_ = 0;
    std::uintptr_t names_ = 0;
    std::uintptr_t nameOffset_ = 0;
    std::uintptr_t childrenOffset_ = 0;
    std::uintptr_t nextOffset_ = 0;
    std::vector<std::pair<std::string, std::uintptr_t>> found_;
};

// UObject::ProcessEvent, vtable slot 67 in RLSDK-Generator's Rocket League config. Runs a script function on
// `object` with a params buffer laid out like the function's parameters. Must run on the game thread.
constexpr std::size_t kProcessEventIndex = 67;
using ProcessEventFn = void (*)(std::uintptr_t object, std::uintptr_t function, void* params);

inline bool CallFunction(std::uintptr_t object, std::uintptr_t function, void* params)
{
    if (!object || !function) return false;
    const auto vtable = Get<std::uintptr_t>(object).value_or(0);
    const auto entry = vtable ? Get<std::uintptr_t>(vtable + kProcessEventIndex * sizeof(std::uintptr_t)).value_or(0) : 0;
    if (!entry) return false;
    __try {
        reinterpret_cast<ProcessEventFn>(entry)(object, function, params);
        return true;
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        return false;
    }
}

// FString as UE3 lays it out: wide data, count including the terminator, capacity.
struct FString {
    wchar_t* data;
    std::int32_t count;
    std::int32_t max;
};

inline std::string ReadString(const FString& value)
{
    if (!value.data || value.count <= 0 || value.count > 4096) return {};
    std::wstring wide(static_cast<std::size_t>(value.count), L'\0');
    if (!Read(reinterpret_cast<std::uintptr_t>(value.data), wide.data(), wide.size() * sizeof(wchar_t))) return {};
    std::string result;
    for (wchar_t c : wide) { if (!c) break; result += c < 0x80 ? static_cast<char>(c) : '?'; }
    return result;
}

} // namespace unreal
