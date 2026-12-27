#pragma once

#include <charconv>
#include <optional>
#include <ostream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <unordered_map>
#include <utility>
#include <variant>

namespace bridge_json {

struct Number {
    std::string text;
};

using Value = std::variant<std::string, Number, bool>;
using Object = std::unordered_map<std::string, Value>;

template<typename T>
std::optional<T> ParseNumber(std::string_view text)
{
    if (text.empty()) return std::nullopt;
    T value{};
    const auto end = text.data() + text.size();
    const auto result = std::from_chars(text.data(), end, value);
    if (result.ec != std::errc{} || result.ptr != end) return std::nullopt;
    return value;
}

class Reader {
public:
    explicit Reader(std::string_view input) : input_(input) {}

    Object ReadObject()
    {
        Object object;
        Require('{');
        if (!Take('}')) {
            do {
                Space();
                auto key = ReadString();
                Require(':');
                object.insert_or_assign(std::move(key), ReadValue());
            } while (Take(','));
            Require('}');
        }
        Space();
        if (pos_ != input_.size()) Invalid();
        return object;
    }

private:
    [[noreturn]] static void Invalid() { throw std::invalid_argument("Malformed JSON"); }

    char Peek() const { return pos_ < input_.size() ? input_[pos_] : '\0'; }

    void Space()
    {
        while (Peek() == ' ' || Peek() == '\t' || Peek() == '\n' || Peek() == '\r') ++pos_;
    }

    bool Take(char ch)
    {
        Space();
        if (Peek() != ch) return false;
        ++pos_;
        return true;
    }

    void Require(char ch)
    {
        if (!Take(ch)) Invalid();
    }

    unsigned ReadHex()
    {
        unsigned value = 0;
        for (int digit = 0; digit < 4; ++digit) {
            const char ch = Peek();
            value *= 16;
            if (ch >= '0' && ch <= '9') value += ch - '0';
            else if (ch >= 'a' && ch <= 'f') value += ch - 'a' + 10;
            else if (ch >= 'A' && ch <= 'F') value += ch - 'A' + 10;
            else Invalid();
            ++pos_;
        }
        return value;
    }

    unsigned ReadCodePoint()
    {
        const unsigned first = ReadHex();
        if (first >= 0xDC00 && first <= 0xDFFF) Invalid();
        if (first < 0xD800 || first > 0xDBFF) return first;
        if (input_.substr(pos_, 2) != "\\u") Invalid();
        pos_ += 2;
        const unsigned second = ReadHex();
        if (second < 0xDC00 || second > 0xDFFF) Invalid();
        return 0x10000 + ((first - 0xD800) << 10) + (second - 0xDC00);
    }

    static void AppendUtf8(std::string& text, unsigned codePoint)
    {
        if (codePoint <= 0x7F) {
            text += static_cast<char>(codePoint);
        } else if (codePoint <= 0x7FF) {
            text += static_cast<char>(0xC0 | (codePoint >> 6));
        } else if (codePoint <= 0xFFFF) {
            text += static_cast<char>(0xE0 | (codePoint >> 12));
        } else {
            text += static_cast<char>(0xF0 | (codePoint >> 18));
            text += static_cast<char>(0x80 | ((codePoint >> 12) & 0x3F));
        }
        if (codePoint > 0x7FF) text += static_cast<char>(0x80 | ((codePoint >> 6) & 0x3F));
        if (codePoint > 0x7F) text += static_cast<char>(0x80 | (codePoint & 0x3F));
    }

    std::string ReadString()
    {
        Require('"');
        std::string text;
        while (pos_ < input_.size()) {
            const char ch = input_[pos_++];
            if (ch == '"') return text;
            if (static_cast<unsigned char>(ch) < 0x20) Invalid();
            if (ch != '\\') {
                text += ch;
                continue;
            }
            if (pos_ == input_.size()) Invalid();
            switch (input_[pos_++]) {
            case '"': text += '"'; break;
            case '\\': text += '\\'; break;
            case '/': text += '/'; break;
            case 'b': text += '\b'; break;
            case 'f': text += '\f'; break;
            case 'n': text += '\n'; break;
            case 'r': text += '\r'; break;
            case 't': text += '\t'; break;
            case 'u': AppendUtf8(text, ReadCodePoint()); break;
            default: Invalid();
            }
        }
        Invalid();
    }

    void ReadDigits()
    {
        if (Peek() < '0' || Peek() > '9') Invalid();
        do {
            ++pos_;
        } while (Peek() >= '0' && Peek() <= '9');
    }

    Number ReadNumber()
    {
        const auto start = pos_;
        if (Peek() == '-') ++pos_;
        if (Peek() == '0') ++pos_;
        else ReadDigits();
        if (Peek() == '.') {
            ++pos_;
            ReadDigits();
        }
        if (Peek() == 'e' || Peek() == 'E') {
            ++pos_;
            if (Peek() == '+' || Peek() == '-') ++pos_;
            ReadDigits();
        }
        return {std::string(input_.substr(start, pos_ - start))};
    }

    Value ReadValue()
    {
        Space();
        if (Peek() == '"') return ReadString();
        if (input_.substr(pos_, 4) == "true") {
            pos_ += 4;
            return true;
        }
        if (input_.substr(pos_, 5) == "false") {
            pos_ += 5;
            return false;
        }
        return ReadNumber();
    }

    std::string_view input_;
    std::size_t pos_ = 0;
};

inline void WriteString(std::ostream& out, std::string_view text)
{
    out.put('"');
    for (const unsigned char ch : text) {
        switch (ch) {
        case '"': out << "\\\""; break;
        case '\\': out << "\\\\"; break;
        default:
            if (ch < 0x20) {
                constexpr char hex[] = "0123456789abcdef";
                out << "\\u00" << hex[ch >> 4] << hex[ch & 0xF];
            } else {
                out.put(static_cast<char>(ch));
            }
        }
    }
    out.put('"');
}

} // namespace bridge_json
