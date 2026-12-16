#pragma once

#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif

#include <windows.h>
#include <shlobj.h>
#include <wincrypt.h>

#include "dxgi_capture.h"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <cwctype>
#include <fstream>
#include <mutex>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace macacodesk {

struct ScanKey {
    WORD scanCode;
    bool extended;
};

inline const std::unordered_map<std::wstring, ScanKey>& KeyCodeTable() {
    static const std::unordered_map<std::wstring, ScanKey> kTable = {
        {L"Escape", {0x01, false}},
        {L"Digit1", {0x02, false}},
        {L"Digit2", {0x03, false}},
        {L"Digit3", {0x04, false}},
        {L"Digit4", {0x05, false}},
        {L"Digit5", {0x06, false}},
        {L"Digit6", {0x07, false}},
        {L"Digit7", {0x08, false}},
        {L"Digit8", {0x09, false}},
        {L"Digit9", {0x0A, false}},
        {L"Digit0", {0x0B, false}},
        {L"Minus", {0x0C, false}},
        {L"Equal", {0x0D, false}},
        {L"Backspace", {0x0E, false}},
        {L"Tab", {0x0F, false}},
        {L"KeyQ", {0x10, false}},
        {L"KeyW", {0x11, false}},
        {L"KeyE", {0x12, false}},
        {L"KeyR", {0x13, false}},
        {L"KeyT", {0x14, false}},
        {L"KeyY", {0x15, false}},
        {L"KeyU", {0x16, false}},
        {L"KeyI", {0x17, false}},
        {L"KeyO", {0x18, false}},
        {L"KeyP", {0x19, false}},
        {L"BracketLeft", {0x1A, false}},
        {L"BracketRight", {0x1B, false}},
        {L"Enter", {0x1C, false}},
        {L"ControlLeft", {0x1D, false}},
        {L"KeyA", {0x1E, false}},
        {L"KeyS", {0x1F, false}},
        {L"KeyD", {0x20, false}},
        {L"KeyF", {0x21, false}},
        {L"KeyG", {0x22, false}},
        {L"KeyH", {0x23, false}},
        {L"KeyJ", {0x24, false}},
        {L"KeyK", {0x25, false}},
        {L"KeyL", {0x26, false}},
        {L"Semicolon", {0x27, false}},
        {L"Quote", {0x28, false}},
        {L"Backquote", {0x29, false}},
        {L"ShiftLeft", {0x2A, false}},
        {L"Backslash", {0x2B, false}},
        {L"KeyZ", {0x2C, false}},
        {L"KeyX", {0x2D, false}},
        {L"KeyC", {0x2E, false}},
        {L"KeyV", {0x2F, false}},
        {L"KeyB", {0x30, false}},
        {L"KeyN", {0x31, false}},
        {L"KeyM", {0x32, false}},
        {L"Comma", {0x33, false}},
        {L"Period", {0x34, false}},
        {L"Slash", {0x35, false}},
        {L"ShiftRight", {0x36, false}},
        {L"NumpadMultiply", {0x37, false}},
        {L"AltLeft", {0x38, false}},
        {L"Space", {0x39, false}},
        {L"CapsLock", {0x3A, false}},
        {L"F1", {0x3B, false}},
        {L"F2", {0x3C, false}},
        {L"F3", {0x3D, false}},
        {L"F4", {0x3E, false}},
        {L"F5", {0x3F, false}},
        {L"F6", {0x40, false}},
        {L"F7", {0x41, false}},
        {L"F8", {0x42, false}},
        {L"F9", {0x43, false}},
        {L"F10", {0x44, false}},
        {L"NumLock", {0x45, true}},
        {L"ScrollLock", {0x46, false}},
        {L"Numpad7", {0x47, false}},
        {L"Numpad8", {0x48, false}},
        {L"Numpad9", {0x49, false}},
        {L"NumpadSubtract", {0x4A, false}},
        {L"Numpad4", {0x4B, false}},
        {L"Numpad5", {0x4C, false}},
        {L"Numpad6", {0x4D, false}},
        {L"NumpadAdd", {0x4E, false}},
        {L"Numpad1", {0x4F, false}},
        {L"Numpad2", {0x50, false}},
        {L"Numpad3", {0x51, false}},
        {L"Numpad0", {0x52, false}},
        {L"NumpadDecimal", {0x53, false}},
        // ABNT2 specific keys
        {L"IntlBackslash", {0x56, false}},
        {L"F11", {0x57, false}},
        {L"F12", {0x58, false}},
        {L"IntlRo", {0x73, false}},
        {L"NumpadComma", {0x7E, false}},
        // Extended keys
        {L"NumpadEnter", {0x1C, true}},
        {L"ControlRight", {0x1D, true}},
        {L"NumpadDivide", {0x35, true}},
        {L"PrintScreen", {0x37, true}},
        {L"AltRight", {0x38, true}},
        {L"Home", {0x47, true}},
        {L"ArrowUp", {0x48, true}},
        {L"PageUp", {0x49, true}},
        {L"ArrowLeft", {0x4B, true}},
        {L"ArrowRight", {0x4D, true}},
        {L"End", {0x4F, true}},
        {L"ArrowDown", {0x50, true}},
        {L"PageDown", {0x51, true}},
        {L"Insert", {0x52, true}},
        {L"Delete", {0x53, true}},
        {L"MetaLeft", {0x5B, true}},
        {L"MetaRight", {0x5C, true}},
        {L"ContextMenu", {0x5D, true}},
    };
    return kTable;
}

class MacacoDeskInputService {
public:
    MacacoDeskInputService() = default;

    ~MacacoDeskInputService() {
        ReleaseAll();
        SetKeepAwake(false);
    }

    std::vector<MonitorItem> RefreshMonitors() {
        auto mons = DxgiCaptureService::ListMonitors();
        std::lock_guard<std::mutex> lock(m_mutex);
        m_monitors = mons;
        return mons;
    }

    void InjectMouse(
        const std::wstring& action,
        int monitorIndex,
        double normX,
        double normY,
        int button,
        double deltaX,
        double deltaY) {
        MonitorItem mon{};
        {
            std::lock_guard<std::mutex> lock(m_mutex);
            if (m_monitors.empty()) {
                m_monitors = DxgiCaptureService::ListMonitors();
            }
            if (m_monitors.empty()) return;
            int clampedIdx = std::clamp(monitorIndex, 0, static_cast<int>(m_monitors.size()) - 1);
            mon = m_monitors[clampedIdx];
        }

        int vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
        int vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
        int vw = std::max(1, GetSystemMetrics(SM_CXVIRTUALSCREEN));
        int vh = std::max(1, GetSystemMetrics(SM_CYVIRTUALSCREEN));

        double cx = std::clamp(normX, 0.0, 1.0);
        double cy = std::clamp(normY, 0.0, 1.0);
        double px = mon.left + cx * std::max(1, mon.width - 1);
        double py = mon.top + cy * std::max(1, mon.height - 1);

        LONG absX = std::clamp<LONG>(std::lround(((px - vx) * 65535.0) / std::max(1, vw - 1)), 0, 65535);
        LONG absY = std::clamp<LONG>(std::lround(((py - vy) * 65535.0) / std::max(1, vh - 1)), 0, 65535);

        if (action == L"move") {
            INPUT inp{};
            inp.type = INPUT_MOUSE;
            inp.mi.dx = absX;
            inp.mi.dy = absY;
            inp.mi.dwFlags = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK;
            SendInput(1, &inp, sizeof(INPUT));
            return;
        }

        if (action == L"down" || action == L"up") {
            bool isDown = (action == L"down");
            DWORD btnFlag = 0;
            DWORD mouseData = 0;
            switch (button) {
                case 0: btnFlag = isDown ? MOUSEEVENTF_LEFTDOWN : MOUSEEVENTF_LEFTUP; break;
                case 1: btnFlag = isDown ? MOUSEEVENTF_MIDDLEDOWN : MOUSEEVENTF_MIDDLEUP; break;
                case 2: btnFlag = isDown ? MOUSEEVENTF_RIGHTDOWN : MOUSEEVENTF_RIGHTUP; break;
                case 3:
                    btnFlag = isDown ? MOUSEEVENTF_XDOWN : MOUSEEVENTF_XUP;
                    mouseData = XBUTTON1;
                    break;
                case 4:
                    btnFlag = isDown ? MOUSEEVENTF_XDOWN : MOUSEEVENTF_XUP;
                    mouseData = XBUTTON2;
                    break;
                default:
                    return;
            }

            {
                std::lock_guard<std::mutex> lock(m_mutex);
                if (isDown) m_pressedButtons.insert(button);
                else m_pressedButtons.erase(button);
            }

            INPUT inputs[2]{};
            inputs[0].type = INPUT_MOUSE;
            inputs[0].mi.dx = absX;
            inputs[0].mi.dy = absY;
            inputs[0].mi.dwFlags = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK;

            inputs[1].type = INPUT_MOUSE;
            inputs[1].mi.dx = absX;
            inputs[1].mi.dy = absY;
            inputs[1].mi.mouseData = mouseData;
            inputs[1].mi.dwFlags = btnFlag | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK;

            SendInput(2, inputs, sizeof(INPUT));
            return;
        }

        if (action == L"wheel") {
            std::vector<INPUT> batch;
            batch.reserve(3);

            INPUT mv{};
            mv.type = INPUT_MOUSE;
            mv.mi.dx = absX;
            mv.mi.dy = absY;
            mv.mi.dwFlags = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK;
            batch.push_back(mv);

            int32_t wy = static_cast<int32_t>(std::lround(-deltaY));
            if (wy != 0) {
                INPUT w{};
                w.type = INPUT_MOUSE;
                w.mi.mouseData = static_cast<DWORD>(wy);
                w.mi.dwFlags = MOUSEEVENTF_WHEEL;
                batch.push_back(w);
            }

            int32_t wx = static_cast<int32_t>(std::lround(deltaX));
            if (wx != 0) {
                INPUT hw{};
                hw.type = INPUT_MOUSE;
                hw.mi.mouseData = static_cast<DWORD>(wx);
                hw.mi.dwFlags = MOUSEEVENTF_HWHEEL;
                batch.push_back(hw);
            }

            if (!batch.empty()) {
                SendInput(static_cast<UINT>(batch.size()), batch.data(), sizeof(INPUT));
            }
        }
    }

    void InjectKey(const std::wstring& code, bool down) {
        const auto& table = KeyCodeTable();
        auto it = table.find(code);
        if (it == table.end()) return;

        ScanKey sk = it->second;
        uint32_t keyId = (sk.extended ? 0x10000u : 0u) | static_cast<uint32_t>(sk.scanCode);
        {
            std::lock_guard<std::mutex> lock(m_mutex);
            if (down) m_pressedKeys.insert(keyId);
            else m_pressedKeys.erase(keyId);
        }

        INPUT inp{};
        inp.type = INPUT_KEYBOARD;
        inp.ki.wScan = sk.scanCode;
        inp.ki.dwFlags = KEYEVENTF_SCANCODE;
        if (sk.extended) inp.ki.dwFlags |= KEYEVENTF_EXTENDEDKEY;
        if (!down) inp.ki.dwFlags |= KEYEVENTF_KEYUP;
        SendInput(1, &inp, sizeof(INPUT));
    }

    void TypeText(const std::wstring& text) {
        if (text.empty()) return;
        size_t limit = std::min<size_t>(text.size(), 512);
        std::vector<INPUT> batch;
        batch.reserve(limit * 2);

        for (size_t i = 0; i < limit; ++i) {
            wchar_t ch = text[i];
            if (ch == L'\r') continue;
            if (ch == L'\n') {
                INPUT dn{}, up{};
                dn.type = INPUT_KEYBOARD;
                dn.ki.wVk = VK_RETURN;
                up.type = INPUT_KEYBOARD;
                up.ki.wVk = VK_RETURN;
                up.ki.dwFlags = KEYEVENTF_KEYUP;
                batch.push_back(dn);
                batch.push_back(up);
                continue;
            }
            if (ch == L'\b') {
                INPUT dn{}, up{};
                dn.type = INPUT_KEYBOARD;
                dn.ki.wVk = VK_BACK;
                up.type = INPUT_KEYBOARD;
                up.ki.wVk = VK_BACK;
                up.ki.dwFlags = KEYEVENTF_KEYUP;
                batch.push_back(dn);
                batch.push_back(up);
                continue;
            }
            if (ch == L'\t') {
                INPUT dn{}, up{};
                dn.type = INPUT_KEYBOARD;
                dn.ki.wVk = VK_TAB;
                up.type = INPUT_KEYBOARD;
                up.ki.wVk = VK_TAB;
                up.ki.dwFlags = KEYEVENTF_KEYUP;
                batch.push_back(dn);
                batch.push_back(up);
                continue;
            }
            INPUT dn{}, up{};
            dn.type = INPUT_KEYBOARD;
            dn.ki.wScan = static_cast<WORD>(ch);
            dn.ki.dwFlags = KEYEVENTF_UNICODE;
            up.type = INPUT_KEYBOARD;
            up.ki.wScan = static_cast<WORD>(ch);
            up.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;
            batch.push_back(dn);
            batch.push_back(up);
        }

        if (!batch.empty()) {
            SendInput(static_cast<UINT>(batch.size()), batch.data(), sizeof(INPUT));
        }
    }

    void ReleaseAll() {
        std::vector<uint32_t> keys;
        std::vector<int> buttons;
        {
            std::lock_guard<std::mutex> lock(m_mutex);
            keys.assign(m_pressedKeys.begin(), m_pressedKeys.end());
            buttons.assign(m_pressedButtons.begin(), m_pressedButtons.end());
            m_pressedKeys.clear();
            m_pressedButtons.clear();
        }

        std::vector<INPUT> batch;
        batch.reserve(keys.size() + buttons.size());

        for (uint32_t keyId : keys) {
            INPUT inp{};
            inp.type = INPUT_KEYBOARD;
            inp.ki.wScan = static_cast<WORD>(keyId & 0xFFFFu);
            inp.ki.dwFlags = KEYEVENTF_SCANCODE | KEYEVENTF_KEYUP;
            if (keyId & 0x10000u) inp.ki.dwFlags |= KEYEVENTF_EXTENDEDKEY;
            batch.push_back(inp);
        }

        for (int btn : buttons) {
            INPUT inp{};
            inp.type = INPUT_MOUSE;
            switch (btn) {
                case 0: inp.mi.dwFlags = MOUSEEVENTF_LEFTUP; break;
                case 1: inp.mi.dwFlags = MOUSEEVENTF_MIDDLEUP; break;
                case 2: inp.mi.dwFlags = MOUSEEVENTF_RIGHTUP; break;
                case 3:
                    inp.mi.dwFlags = MOUSEEVENTF_XUP;
                    inp.mi.mouseData = XBUTTON1;
                    break;
                case 4:
                    inp.mi.dwFlags = MOUSEEVENTF_XUP;
                    inp.mi.mouseData = XBUTTON2;
                    break;
                default:
                    continue;
            }
            batch.push_back(inp);
        }

        if (!batch.empty()) {
            SendInput(static_cast<UINT>(batch.size()), batch.data(), sizeof(INPUT));
        }
    }

    std::wstring GetClipboardText() const {
        if (!OpenClipboardWithRetry()) return L"";
        std::wstring result;
        HANDLE hData = GetClipboardData(CF_UNICODETEXT);
        if (hData) {
            const wchar_t* raw = static_cast<const wchar_t*>(GlobalLock(hData));
            if (raw) {
                constexpr size_t kMaxChars = 131072;
                size_t len = wcsnlen(raw, kMaxChars);
                result.assign(raw, len);
                GlobalUnlock(hData);
            }
        }
        CloseClipboard();
        return result;
    }

    bool SetClipboardText(const std::wstring& text) const {
        constexpr size_t kMaxChars = 131072;
        size_t len = std::min(text.size(), kMaxChars);
        if (!OpenClipboardWithRetry()) return false;
        EmptyClipboard();
        HGLOBAL hMem = GlobalAlloc(GMEM_MOVEABLE, (len + 1) * sizeof(wchar_t));
        if (!hMem) {
            CloseClipboard();
            return false;
        }
        wchar_t* dst = static_cast<wchar_t*>(GlobalLock(hMem));
        if (!dst) {
            GlobalFree(hMem);
            CloseClipboard();
            return false;
        }
        if (len > 0) {
            std::memcpy(dst, text.data(), len * sizeof(wchar_t));
        }
        dst[len] = L'\0';
        GlobalUnlock(hMem);
        if (!SetClipboardData(CF_UNICODETEXT, hMem)) {
            GlobalFree(hMem);
            CloseClipboard();
            return false;
        }
        CloseClipboard();
        return true;
    }

    std::wstring GetCursorShapeName() const {
        CURSORINFO ci{};
        ci.cbSize = sizeof(ci);
        if (!GetCursorInfo(&ci) || !(ci.flags & CURSOR_SHOWING) || !ci.hCursor) {
            return L"default";
        }

        static const HCURSOR hIbeam = LoadCursorW(nullptr, IDC_IBEAM);
        static const HCURSOR hHand = LoadCursorW(nullptr, IDC_HAND);
        static const HCURSOR hSizeWE = LoadCursorW(nullptr, IDC_SIZEWE);
        static const HCURSOR hSizeNS = LoadCursorW(nullptr, IDC_SIZENS);
        static const HCURSOR hSizeNWSE = LoadCursorW(nullptr, IDC_SIZENWSE);
        static const HCURSOR hSizeNESW = LoadCursorW(nullptr, IDC_SIZENESW);
        static const HCURSOR hSizeAll = LoadCursorW(nullptr, IDC_SIZEALL);
        static const HCURSOR hCross = LoadCursorW(nullptr, IDC_CROSS);
        static const HCURSOR hWait = LoadCursorW(nullptr, IDC_WAIT);
        static const HCURSOR hAppStart = LoadCursorW(nullptr, IDC_APPSTARTING);
        static const HCURSOR hNo = LoadCursorW(nullptr, IDC_NO);

        if (ci.hCursor == hIbeam) return L"text";
        if (ci.hCursor == hHand) return L"pointer";
        if (ci.hCursor == hSizeWE) return L"ew-resize";
        if (ci.hCursor == hSizeNS) return L"ns-resize";
        if (ci.hCursor == hSizeNWSE) return L"nwse-resize";
        if (ci.hCursor == hSizeNESW) return L"nesw-resize";
        if (ci.hCursor == hSizeAll) return L"move";
        if (ci.hCursor == hCross) return L"crosshair";
        if (ci.hCursor == hWait || ci.hCursor == hAppStart) return L"wait";
        if (ci.hCursor == hNo) return L"not-allowed";
        return L"default";
    }

    void SetKeepAwake(bool enable) {
        if (enable) {
            // ES_DISPLAY_REQUIRED prevents both monitor DPMS sleep AND automatic screen lock while Host is active
            SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED);
        } else {
            SetThreadExecutionState(ES_CONTINUOUS);
        }
    }

    bool IsInputDesktopBlocked() const {
        HDESK hDesk = OpenInputDesktop(0, FALSE, DESKTOP_READOBJECTS);
        if (!hDesk) {
            // Secure desktop (Windows Lock Screen / UAC) denies OpenInputDesktop from standard user processes
            return true;
        }
        wchar_t name[128]{};
        DWORD needed = 0;
        bool blocked = false;
        if (GetUserObjectInformationW(hDesk, UOI_NAME, name, sizeof(name), &needed)) {
            if (_wcsicmp(name, L"Default") != 0) {
                blocked = true;
            }
        }
        CloseDesktop(hDesk);
        return blocked;
    }

    std::wstring GetMachineName() const {
        wchar_t buf[MAX_COMPUTERNAME_LENGTH + 1]{};
        DWORD sz = MAX_COMPUTERNAME_LENGTH + 1;
        if (GetComputerNameW(buf, &sz) && sz > 0) {
            return std::wstring(buf, sz);
        }
        return L"Meu PC";
    }

    // ---------------- DPAPI Secret Storage (Bound to Current Windows User) ----------------
    bool SaveDpapiSecret(const std::wstring& keyName, const std::wstring& plainValue) const {
        std::wstring path = GetSecretFilePath(keyName);
        if (path.empty()) return false;
        if (plainValue.empty()) {
            DeleteFileW(path.c_str());
            return true;
        }

        int utf8Len = WideCharToMultiByte(CP_UTF8, 0, plainValue.data(), static_cast<int>(plainValue.size()), nullptr, 0, nullptr, nullptr);
        if (utf8Len <= 0) return false;
        std::string utf8(static_cast<size_t>(utf8Len), '\0');
        WideCharToMultiByte(CP_UTF8, 0, plainValue.data(), static_cast<int>(plainValue.size()), utf8.data(), utf8Len, nullptr, nullptr);

        DATA_BLOB inBlob{};
        inBlob.pbData = reinterpret_cast<BYTE*>(utf8.data());
        inBlob.cbData = static_cast<DWORD>(utf8.size());

        DATA_BLOB outBlob{};
        if (!CryptProtectData(&inBlob, L"BananaDeskSecret", nullptr, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &outBlob)) {
            return false;
        }

        HANDLE h = CreateFileW(path.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_HIDDEN, nullptr);
        bool ok = false;
        if (h != INVALID_HANDLE_VALUE) {
            DWORD written = 0;
            ok = WriteFile(h, outBlob.pbData, outBlob.cbData, &written, nullptr) && written == outBlob.cbData;
            CloseHandle(h);
        }
        LocalFree(outBlob.pbData);
        return ok;
    }

    std::wstring LoadDpapiSecret(const std::wstring& keyName) const {
        std::wstring path = GetSecretFilePath(keyName, false);
        if (path.empty()) return L"";
        HANDLE h = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
        if (h == INVALID_HANDLE_VALUE) {
            // Backward-compatible fallback for secrets created before BananaLive rebrand
            std::wstring legacy = GetSecretFilePath(keyName, true);
            if (!legacy.empty()) {
                h = CreateFileW(legacy.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
            }
        }
        if (h == INVALID_HANDLE_VALUE) return L"";

        DWORD fileSize = GetFileSize(h, nullptr);
        if (fileSize == INVALID_FILE_SIZE || fileSize == 0 || fileSize > 65536) {
            CloseHandle(h);
            return L"";
        }
        std::vector<BYTE> cipher(fileSize);
        DWORD readBytes = 0;
        BOOL readOk = ReadFile(h, cipher.data(), fileSize, &readBytes, nullptr);
        CloseHandle(h);
        if (!readOk || readBytes != fileSize) return L"";

        DATA_BLOB inBlob{fileSize, cipher.data()};
        DATA_BLOB outBlob{};
        if (!CryptUnprotectData(&inBlob, nullptr, nullptr, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &outBlob)) {
            return L"";
        }

        std::wstring result;
        if (outBlob.pbData && outBlob.cbData > 0) {
            int wLen = MultiByteToWideChar(CP_UTF8, 0, reinterpret_cast<const char*>(outBlob.pbData), static_cast<int>(outBlob.cbData), nullptr, 0);
            if (wLen > 0) {
                result.resize(static_cast<size_t>(wLen));
                MultiByteToWideChar(CP_UTF8, 0, reinterpret_cast<const char*>(outBlob.pbData), static_cast<int>(outBlob.cbData), result.data(), wLen);
            }
        }
        SecureZeroMemory(outBlob.pbData, outBlob.cbData);
        LocalFree(outBlob.pbData);
        return result;
    }

    void DeleteDpapiSecret(const std::wstring& keyName) const {
        std::wstring path = GetSecretFilePath(keyName, false);
        if (!path.empty()) DeleteFileW(path.c_str());
        std::wstring legacy = GetSecretFilePath(keyName, true);
        if (!legacy.empty()) DeleteFileW(legacy.c_str());
    }

    // ---------------- Windows Auto-Start (HKCU Run, No Admin Needed) ----------------
    bool GetAutoStart() const {
        HKEY hKey = nullptr;
        if (RegOpenKeyExW(HKEY_CURRENT_USER, L"Software\\Microsoft\\Windows\\CurrentVersion\\Run", 0, KEY_READ, &hKey) != ERROR_SUCCESS) {
            return false;
        }
        DWORD type = 0;
        DWORD size = 0;
        LSTATUS st = RegQueryValueExW(hKey, L"BananaLive", nullptr, &type, nullptr, &size);
        if (st != ERROR_SUCCESS) {
            st = RegQueryValueExW(hKey, L"MacacoLive", nullptr, &type, nullptr, &size);
        }
        RegCloseKey(hKey);
        return st == ERROR_SUCCESS && (type == REG_SZ || type == REG_EXPAND_SZ) && size > 2;
    }

    bool SetAutoStart(bool enable) const {
        HKEY hKey = nullptr;
        if (RegOpenKeyExW(HKEY_CURRENT_USER, L"Software\\Microsoft\\Windows\\CurrentVersion\\Run", 0, KEY_SET_VALUE, &hKey) != ERROR_SUCCESS) {
            return false;
        }
        bool ok = false;
        if (enable) {
            wchar_t exeBuf[MAX_PATH]{};
            DWORD len = GetModuleFileNameW(nullptr, exeBuf, MAX_PATH);
            if (len > 0) {
                std::wstring cmd = L"\"" + std::wstring(exeBuf, len) + L"\" --tray";
                DWORD bytes = static_cast<DWORD>((cmd.size() + 1) * sizeof(wchar_t));
                ok = RegSetValueExW(hKey, L"BananaLive", 0, REG_SZ, reinterpret_cast<const BYTE*>(cmd.c_str()), bytes) == ERROR_SUCCESS;
                RegDeleteValueW(hKey, L"MacacoLive");
            }
        } else {
            LSTATUS st1 = RegDeleteValueW(hKey, L"BananaLive");
            LSTATUS st2 = RegDeleteValueW(hKey, L"MacacoLive");
            ok = (st1 == ERROR_SUCCESS || st1 == ERROR_FILE_NOT_FOUND) &&
                 (st2 == ERROR_SUCCESS || st2 == ERROR_FILE_NOT_FOUND);
        }
        RegCloseKey(hKey);
        return ok;
    }

    bool LockWorkstationNow() const {
        return LockWorkStation() != FALSE;
    }

    // ---------------- Safe File Receiver (Downloads\BananaDesk\ or Downloads\BananaDrop\) ----------------
    bool BeginReceiveFile(
        const std::wstring& transferId,
        const std::wstring& rawFileName,
        uint64_t expectedSize,
        std::wstring& outDisplayPath,
        const std::wstring& folderName = L"BananaDesk") {
        const bool isDrop = (folderName == L"BananaDrop");
        const uint64_t maxFileBytes = isDrop
            ? (64ULL * 1024ULL * 1024ULL * 1024ULL) // 64 GB streaming for BananaDrop
            : (2ULL * 1024ULL * 1024ULL * 1024ULL); // 2 GB for BananaDesk
        if (transferId.empty() || expectedSize > maxFileBytes) return false;

        std::wstring dir = GetDownloadsSubDir(isDrop ? L"BananaDrop" : L"BananaDesk");
        if (dir.empty()) return false;
        std::wstring cleanName = SanitizeFileName(rawFileName);
        if (cleanName.empty()) cleanName = L"arquivo_recebido.bin";

        std::wstring targetPath = MakeUniqueFilePath(dir, cleanName);
        std::wstring partPath = targetPath + L".part";

        HANDLE h = CreateFileW(partPath.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
        if (h == INVALID_HANDLE_VALUE) return false;

        std::lock_guard<std::mutex> lock(m_fileMutex);
        auto it = m_activeFiles.find(transferId);
        if (it != m_activeFiles.end()) {
            if (it->second.handle != INVALID_HANDLE_VALUE) CloseHandle(it->second.handle);
            DeleteFileW(it->second.partPath.c_str());
            m_activeFiles.erase(it);
        }

        m_activeFiles[transferId] = ActiveFileTransfer{h, partPath, targetPath, 0, maxFileBytes};
        outDisplayPath = targetPath;
        return true;
    }

    bool OpenDownloadsSubfolder(const std::wstring& folderName) const {
        std::wstring dir = GetDownloadsSubDir(folderName == L"BananaDrop" ? L"BananaDrop" : L"BananaDesk");
        if (dir.empty()) return false;
        HINSTANCE res = ShellExecuteW(nullptr, L"open", dir.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
        return reinterpret_cast<INT_PTR>(res) > 32;
    }

    bool WriteReceiveFileChunk(const std::wstring& transferId, const std::wstring& base64Data) {
        if (transferId.empty() || base64Data.empty()) return false;
        DWORD binLen = 0;
        if (!CryptStringToBinaryW(base64Data.c_str(), static_cast<DWORD>(base64Data.size()), CRYPT_STRING_BASE64, nullptr, &binLen, nullptr, nullptr)) {
            return false;
        }
        if (binLen == 0) return true;
        std::vector<BYTE> bytes(binLen);
        if (!CryptStringToBinaryW(base64Data.c_str(), static_cast<DWORD>(base64Data.size()), CRYPT_STRING_BASE64, bytes.data(), &binLen, nullptr, nullptr)) {
            return false;
        }

        std::lock_guard<std::mutex> lock(m_fileMutex);
        auto it = m_activeFiles.find(transferId);
        if (it == m_activeFiles.end() || it->second.handle == INVALID_HANDLE_VALUE) return false;
        if (it->second.writtenBytes + binLen > it->second.maxBytes) return false;

        DWORD written = 0;
        if (!WriteFile(it->second.handle, bytes.data(), binLen, &written, nullptr) || written != binLen) {
            return false;
        }
        it->second.writtenBytes += written;
        return true;
    }

    bool FinishReceiveFile(const std::wstring& transferId, bool commit, std::wstring& outFinalPath) {
        ActiveFileTransfer tx{};
        {
            std::lock_guard<std::mutex> lock(m_fileMutex);
            auto it = m_activeFiles.find(transferId);
            if (it == m_activeFiles.end()) return false;
            tx = it->second;
            m_activeFiles.erase(it);
        }
        if (tx.handle != INVALID_HANDLE_VALUE) {
            CloseHandle(tx.handle);
        }
        if (!commit) {
            DeleteFileW(tx.partPath.c_str());
            return true;
        }
        if (!MoveFileExW(tx.partPath.c_str(), tx.finalPath.c_str(), MOVEFILE_REPLACE_EXISTING)) {
            DeleteFileW(tx.partPath.c_str());
            return false;
        }
        outFinalPath = tx.finalPath;
        return true;
    }

private:
    struct ActiveFileTransfer {
        HANDLE handle = INVALID_HANDLE_VALUE;
        std::wstring partPath;
        std::wstring finalPath;
        uint64_t writtenBytes = 0;
        uint64_t maxBytes = 0;
    };

    static std::wstring SanitizeKeyName(const std::wstring& raw) {
        std::wstring out;
        for (wchar_t c : raw) {
            if (std::iswalnum(c) || c == L'_' || c == L'-') out.push_back(c);
            if (out.size() >= 48) break;
        }
        return out;
    }

    static std::wstring GetSecretFilePath(const std::wstring& rawKey, bool legacy = false) {
        std::wstring key = SanitizeKeyName(rawKey);
        if (key.empty()) return L"";
        PWSTR localAppData = nullptr;
        if (FAILED(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, nullptr, &localAppData)) || !localAppData) {
            return L"";
        }
        std::wstring dir = std::wstring(localAppData) + (legacy ? L"\\MacacoLive" : L"\\BananaLive");
        CoTaskMemFree(localAppData);
        if (!legacy) {
            CreateDirectoryW(dir.c_str(), nullptr);
            dir += L"\\secrets";
            CreateDirectoryW(dir.c_str(), nullptr);
        } else {
            dir += L"\\secrets";
        }
        return dir + L"\\" + key + L".dpapi";
    }

    static std::wstring GetDownloadsSubDir(const std::wstring& subName) {
        PWSTR dlDir = nullptr;
        if (FAILED(SHGetKnownFolderPath(FOLDERID_Downloads, 0, nullptr, &dlDir)) || !dlDir) {
            return L"";
        }
        std::wstring dir = std::wstring(dlDir) + L"\\" + subName;
        CoTaskMemFree(dlDir);
        CreateDirectoryW(dir.c_str(), nullptr);
        return dir;
    }

    static std::wstring SanitizeFileName(const std::wstring& raw) {
        // Strip any directory prefix
        size_t sep = raw.find_last_of(L"\\/");
        std::wstring base = (sep == std::wstring::npos) ? raw : raw.substr(sep + 1);
        std::wstring out;
        out.reserve(base.size());
        for (wchar_t c : base) {
            if (c < 0x20 || c == L'<' || c == L'>' || c == L':' || c == L'"' ||
                c == L'/' || c == L'\\' || c == L'|' || c == L'?' || c == L'*') {
                out.push_back(L'_');
            } else {
                out.push_back(c);
            }
            if (out.size() >= 140) break;
        }
        while (!out.empty() && (out.front() == L'.' || out.front() == L' ')) out.erase(out.begin());
        while (!out.empty() && (out.back() == L'.' || out.back() == L' ')) out.pop_back();
        return out;
    }

    static std::wstring MakeUniqueFilePath(const std::wstring& dir, const std::wstring& name) {
        std::wstring full = dir + L"\\" + name;
        if (GetFileAttributesW(full.c_str()) == INVALID_FILE_ATTRIBUTES) return full;
        size_t dot = name.rfind(L'.');
        std::wstring stem = (dot == std::wstring::npos) ? name : name.substr(0, dot);
        std::wstring ext = (dot == std::wstring::npos) ? L"" : name.substr(dot);
        for (int i = 1; i < 1000; ++i) {
            std::wstring cand = dir + L"\\" + stem + L" (" + std::to_wstring(i) + L")" + ext;
            if (GetFileAttributesW(cand.c_str()) == INVALID_FILE_ATTRIBUTES) return cand;
        }
        return dir + L"\\" + stem + L"_" + std::to_wstring(GetTickCount64()) + ext;
    }

    static bool OpenClipboardWithRetry() {
        for (int i = 0; i < 4; ++i) {
            if (OpenClipboard(nullptr)) return true;
            Sleep(10);
        }
        return false;
    }

    std::mutex m_mutex;
    std::mutex m_fileMutex;
    std::vector<MonitorItem> m_monitors;
    std::unordered_set<uint32_t> m_pressedKeys;
    std::unordered_set<int> m_pressedButtons;
    std::unordered_map<std::wstring, ActiveFileTransfer> m_activeFiles;
};

} // namespace macacodesk
