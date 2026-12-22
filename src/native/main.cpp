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
#include <dwmapi.h>
#include <shellapi.h>
#include <shlobj.h>
#include <shlwapi.h>
#include <wrl.h>

#include "WebView2.h"
#include "WebView2EnvironmentOptions.h"
#include "audio_loopback.h"
#include "dxgi_capture.h"
#include "embedded_assets.h"
#include "game_boost.h"
#include "macacodesk_input.h"
#include "preview_capture.h"
#include "updater.h"

#include <cstdlib>
#include <cwctype>
#include <memory>
#include <queue>
#include <string>
#include <thread>
#include <unordered_map>
#include <vector>

using Microsoft::WRL::Callback;
using Microsoft::WRL::ComPtr;
using Microsoft::WRL::Make;

static constexpr UINT WM_APP_AUDIO_STATUS = WM_APP + 10;
static constexpr UINT WM_APP_POST_JSON    = WM_APP + 11;
static constexpr UINT WM_APP_CLOSE_NOW    = WM_APP + 12;
static constexpr UINT WM_APP_TRAY_ICON    = WM_APP + 13;
static constexpr UINT ID_TRAY_OPEN        = 4001;
static constexpr UINT ID_TRAY_EXIT        = 4002;

namespace perf_boost {

inline void DisableEcoQoSAndSetPriority(HANDLE hProcess, DWORD priorityClass) {
    if (!hProcess) return;
    PROCESS_POWER_THROTTLING_STATE pts{};
    pts.Version = PROCESS_POWER_THROTTLING_CURRENT_VERSION;
    pts.ControlMask = PROCESS_POWER_THROTTLING_EXECUTION_SPEED;
    pts.StateMask = 0; // Explicitly disable Windows 11 Efficiency Mode (EcoQoS)
    SetProcessInformation(hProcess, ProcessPowerThrottling, &pts, sizeof(pts));
    SetPriorityClass(hProcess, priorityClass);
}

inline void BoostProcessTree(bool /*streamingActive*/) {
    DWORD selfPid = GetCurrentProcessId();
    // Keep NORMAL_PRIORITY_CLASS for WebView2 children so it never steals CPU from games like Valorant on weaker PCs,
    // while strictly disabling Windows 11 Efficiency Mode (EcoQoS) so Windows doesn't throttle encoding!
    DisableEcoQoSAndSetPriority(GetCurrentProcess(), NORMAL_PRIORITY_CLASS);

    HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snap == INVALID_HANDLE_VALUE) return;

    std::unordered_map<DWORD, std::vector<DWORD>> children;
    PROCESSENTRY32W pe{};
    pe.dwSize = sizeof(pe);
    if (Process32FirstW(snap, &pe)) {
        do {
            children[pe.th32ParentProcessID].push_back(pe.th32ProcessID);
        } while (Process32NextW(snap, &pe));
    }
    CloseHandle(snap);

    // BFS over all child/grandchild msedgewebview2.exe processes spawned by MacacoLive
    std::queue<DWORD> q;
    q.push(selfPid);
    while (!q.empty()) {
        DWORD cur = q.front();
        q.pop();
        auto it = children.find(cur);
        if (it == children.end()) continue;
        for (DWORD childPid : it->second) {
            q.push(childPid);
            HANDLE hChild = OpenProcess(PROCESS_SET_INFORMATION, FALSE, childPid);
            if (hChild) {
                DisableEcoQoSAndSetPriority(hChild, NORMAL_PRIORITY_CLASS);
                CloseHandle(hChild);
            }
        }
    }
}

} // namespace perf_boost

namespace json_mini {

inline std::wstring JsonEscape(const std::wstring& s) {
    std::wstring out;
    out.reserve(s.size() + 8);
    for (wchar_t ch : s) {
        switch (ch) {
            case L'\"': out += L"\\\""; break;
            case L'\\': out += L"\\\\"; break;
            case L'\n': out += L"\\n"; break;
            case L'\r': out += L"\\r"; break;
            case L'\t': out += L"\\t"; break;
            default:
                if (ch >= 0x20) out.push_back(ch);
                break;
        }
    }
    return out;
}

inline std::wstring ExtractString(const std::wstring& json, const std::wstring& key) {
    std::wstring needle = L"\"" + key + L"\"";
    size_t pos = json.find(needle);
    if (pos == std::wstring::npos) return L"";
    pos = json.find(L':', pos + needle.size());
    if (pos == std::wstring::npos) return L"";
    pos = json.find(L'\"', pos + 1);
    if (pos == std::wstring::npos) return L"";
    ++pos;

    std::wstring val;
    while (pos < json.size()) {
        wchar_t c = json[pos++];
        if (c == L'\\' && pos < json.size()) {
            wchar_t esc = json[pos++];
            switch (esc) {
                case L'\"': val.push_back(L'\"'); break;
                case L'\\': val.push_back(L'\\'); break;
                case L'/':  val.push_back(L'/'); break;
                case L'n':  val.push_back(L'\n'); break;
                case L'r':  val.push_back(L'\r'); break;
                case L't':  val.push_back(L'\t'); break;
                case L'u': {
                    if (pos + 4 <= json.size()) {
                        wchar_t hexBuf[5] = {json[pos], json[pos + 1], json[pos + 2], json[pos + 3], L'\0'};
                        wchar_t* endPtr = nullptr;
                        unsigned long cp = std::wcstoul(hexBuf, &endPtr, 16);
                        if (endPtr == hexBuf + 4) {
                            val.push_back(static_cast<wchar_t>(cp));
                            pos += 4;
                            break;
                        }
                    }
                    val.push_back(L'u');
                    break;
                }
                default:    val.push_back(esc); break;
            }
        } else if (c == L'\"') {
            break;
        } else {
            val.push_back(c);
        }
    }
    return val;
}

inline int ExtractInt(const std::wstring& json, const std::wstring& key, int fallback = 0) {
    std::wstring needle = L"\"" + key + L"\"";
    size_t pos = json.find(needle);
    if (pos == std::wstring::npos) return fallback;
    pos = json.find(L':', pos + needle.size());
    if (pos == std::wstring::npos) return fallback;
    ++pos;
    while (pos < json.size() && std::iswspace(json[pos])) ++pos;

    bool neg = false;
    if (pos < json.size() && json[pos] == L'-') {
        neg = true;
        ++pos;
    }
    if (pos >= json.size() || !std::iswdigit(json[pos])) return fallback;
    int val = 0;
    while (pos < json.size() && std::iswdigit(json[pos])) {
        val = val * 10 + (json[pos] - L'0');
        ++pos;
    }
    return neg ? -val : val;
}

inline double ExtractDouble(const std::wstring& json, const std::wstring& key, double fallback = 0.0) {
    std::wstring needle = L"\"" + key + L"\"";
    size_t pos = json.find(needle);
    if (pos == std::wstring::npos) return fallback;
    pos = json.find(L':', pos + needle.size());
    if (pos == std::wstring::npos) return fallback;
    ++pos;
    while (pos < json.size() && std::iswspace(json[pos])) ++pos;
    if (pos >= json.size()) return fallback;
    const wchar_t* start = json.c_str() + pos;
    wchar_t* endPtr = nullptr;
    double val = std::wcstod(start, &endPtr);
    if (endPtr == start) return fallback;
    return val;
}

inline bool ExtractBool(const std::wstring& json, const std::wstring& key, bool fallback = false) {
    std::wstring needle = L"\"" + key + L"\"";
    size_t pos = json.find(needle);
    if (pos == std::wstring::npos) return fallback;
    pos = json.find(L':', pos + needle.size());
    if (pos == std::wstring::npos) return fallback;
    ++pos;
    while (pos < json.size() && std::iswspace(json[pos])) ++pos;
    if (json.compare(pos, 4, L"true") == 0) return true;
    if (json.compare(pos, 5, L"false") == 0) return false;
    return fallback;
}

} // namespace json_mini

class MacacoAppWindow {
public:
    bool Create(HINSTANCE hInst, int nCmdShow, bool startInTray = false) {
        m_hInst = hInst;
        m_startInTray = startInTray;
        HICON appIcon = LoadIconW(hInst, MAKEINTRESOURCEW(101));

        WNDCLASSEXW wc{};
        wc.cbSize = sizeof(wc);
        wc.style = CS_HREDRAW | CS_VREDRAW;
        wc.lpfnWndProc = &MacacoAppWindow::WndProcSetup;
        wc.hInstance = hInst;
        wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
        wc.hIcon = appIcon;
        wc.hIconSm = appIcon;
        wc.hbrBackground = CreateSolidBrush(RGB(20, 17, 13));
        wc.lpszClassName = L"MacacoLiveNativeWindow";

        RegisterClassExW(&wc);

        int screenW = GetSystemMetrics(SM_CXSCREEN);
        int screenH = GetSystemMetrics(SM_CYSCREEN);
        int winW = 1280;
        int winH = 780;
        int posX = std::max(0, (screenW - winW) / 2);
        int posY = std::max(0, (screenH - winH) / 2);

        m_hwnd = CreateWindowExW(
            0,
            wc.lpszClassName,
            L"BananaLab",
            WS_OVERLAPPEDWINDOW,
            posX,
            posY,
            winW,
            winH,
            nullptr,
            nullptr,
            hInst,
            this);

        if (!m_hwnd) return false;

        ApplyDarkWindowChrome();
        m_gameBoost.StartupRecovery();
        ShowWindow(m_hwnd, nCmdShow);
        UpdateWindow(m_hwnd);
        InitWebView();
        return true;
    }

private:
    void ApplyDarkWindowChrome() {
        BOOL useDark = TRUE;
        DwmSetWindowAttribute(m_hwnd, 20, &useDark, sizeof(useDark));
        COLORREF captionColor = RGB(20, 17, 13);
        DwmSetWindowAttribute(m_hwnd, 35, &captionColor, sizeof(captionColor));
        COLORREF textColor = RGB(244, 237, 225);
        DwmSetWindowAttribute(m_hwnd, 36, &textColor, sizeof(textColor));
    }

    static bool IsProfileLocked(const std::wstring& profileDir) {
        // Check WebView2's live OS file lock on lockfile (survives crashes cleanly unlike file existence checks)
        std::wstring lockFile = profileDir + L"\\EBWebView\\lockfile";
        HANDLE h = CreateFileW(
            lockFile.c_str(),
            GENERIC_READ | GENERIC_WRITE,
            0,
            nullptr,
            OPEN_EXISTING,
            FILE_ATTRIBUTE_NORMAL,
            nullptr);
        if (h != INVALID_HANDLE_VALUE) {
            CloseHandle(h);
            return false;
        }
        DWORD err = GetLastError();
        if (err == ERROR_SHARING_VIOLATION || err == ERROR_LOCK_VIOLATION || err == ERROR_ACCESS_DENIED) {
            return true;
        }
        // Fallback check if EBWebView hasn't finished creating lockfile during handoff
        std::wstring singletonLock = profileDir + L"\\EBWebView\\SingletonLock";
        if (GetFileAttributesW(singletonLock.c_str()) != INVALID_FILE_ATTRIBUTES) {
            return true;
        }
        return false;
    }

    std::wstring ResolveProfileFolder() {
        PWSTR localAppData = nullptr;
        std::wstring base = L".";
        if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, nullptr, &localAppData)) && localAppData) {
            base = localAppData;
            CoTaskMemFree(localAppData);
        }
        // Preserve existing MacacoLive WebView2 profile on upgrade so users stay signed in;
        // fresh installations use %LOCALAPPDATA%\BananaLive.
        std::wstring legacyBase = base + L"\\MacacoLive";
        std::wstring bananaBase = base + L"\\BananaLive";
        if (GetFileAttributesW((legacyBase + L"\\WebView2Profile").c_str()) != INVALID_FILE_ATTRIBUTES &&
            GetFileAttributesW((bananaBase + L"\\WebView2Profile").c_str()) == INVALID_FILE_ATTRIBUTES) {
            base = legacyBase;
        } else {
            base = bananaBase;
        }
        CreateDirectoryW(base.c_str(), nullptr);

        std::wstring profile = base + L"\\WebView2Profile";
        // Wait briefly during auto-update or rapid reopen so the exiting instance releases the shared profile
        for (int i = 0; i < 25 && IsProfileLocked(profile); ++i) {
            Sleep(100);
        }
        if (IsProfileLocked(profile)) {
            profile = base + L"\\WebView2Profile_" + std::to_wstring(GetCurrentProcessId());
        }
        return profile;
    }

    void InitWebView() {
        auto options = Make<CoreWebView2EnvironmentOptions>();
        // Key flags for games & multi-hour streaming:
        // - Keep AllowWgcScreenCapturer ENABLED (Windows 10/11 WGC handles fullscreen/MPO games without freezing!),
        //   only disable AllowWgcZeroHz so capture never drops to 0fps.
        // - Enable MediaFoundationD3D11VideoCapture for GPU-accelerated video encoding/capture.
        // - Disable UseEcoQoSForBackgroundProcess so Windows 11 never throttles behind games.
        options->put_AdditionalBrowserArguments(
            L"--disable-background-timer-throttling "
            L"--disable-renderer-backgrounding "
            L"--disable-backgrounding-occluded-windows "
            L"--enable-features=MediaFoundationD3D11VideoCapture,MediaFoundationD3D11VideoCaptureZeroCopy "
            L"--disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling,WebRtcHideLocalIpsWithMdns,UseEcoQoSForBackgroundProcess,WGCScreenCapture "
            L"--autoplay-policy=no-user-gesture-required "
            L"--enable-gpu-rasterization "
            L"--enable-zero-copy "
            L"--ignore-gpu-blocklist "
            L"--force_high_performance_gpu");

        std::wstring userDataFolder = ResolveProfileFolder();

        HRESULT hr = CreateCoreWebView2EnvironmentWithOptions(
            nullptr,
            userDataFolder.c_str(),
            options.Get(),
            Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
                [this](HRESULT result, ICoreWebView2Environment* env) -> HRESULT {
                    if (FAILED(result) || !env) {
                        MessageBoxW(
                            m_hwnd,
                            L"Não foi possível abrir o BananaLive.\nVerifique se o Microsoft Edge WebView2 Runtime está instalado.",
                            L"BananaLive",
                            MB_OK | MB_ICONERROR);
                        return result;
                    }
                    m_env = env;
                    return env->CreateCoreWebView2Controller(
                        m_hwnd,
                        Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
                            [this](HRESULT ctrlHr, ICoreWebView2Controller* controller) -> HRESULT {
                                if (FAILED(ctrlHr) || !controller) return ctrlHr;
                                OnControllerReady(controller);
                                return S_OK;
                            })
                            .Get());
                })
                .Get());

        if (FAILED(hr)) {
            MessageBoxW(
                m_hwnd,
                L"O Microsoft Edge WebView2 Runtime não foi encontrado neste Windows.\nBaixe gratuitamente no site da Microsoft e tente abrir novamente.",
                L"BananaLive",
                MB_OK | MB_ICONERROR);
        }
    }

    void PostJsonFromBackgroundThread(const std::wstring& json) {
        if (!m_hwnd) return;
        auto* copy = new std::wstring(json);
        if (!PostMessageW(m_hwnd, WM_APP_POST_JSON, 0, reinterpret_cast<LPARAM>(copy))) {
            delete copy;
        }
    }

    void OnControllerReady(ICoreWebView2Controller* controller) {
        m_controller = controller;

        ComPtr<ICoreWebView2Controller2> ctrl2;
        if (SUCCEEDED(m_controller.As(&ctrl2))) {
            COREWEBVIEW2_COLOR bg{255, 20, 17, 13};
            ctrl2->put_DefaultBackgroundColor(bg);
        }

        ResizeWebView();
        m_controller->get_CoreWebView2(&m_webview);
        if (!m_webview) return;

        // Immediately disable EcoQoS on spawned WebView2 GPU/renderer child processes
        perf_boost::BoostProcessTree(false);

        // Handle F11 and Escape at the WebView2 controller level so fullscreen never gets stuck
        m_controller->add_AcceleratorKeyPressed(
            Callback<ICoreWebView2AcceleratorKeyPressedEventHandler>(
                [this](ICoreWebView2Controller*, ICoreWebView2AcceleratorKeyPressedEventArgs* args) -> HRESULT {
                    COREWEBVIEW2_KEY_EVENT_KIND kind{};
                    UINT key = 0;
                    args->get_KeyEventKind(&kind);
                    args->get_VirtualKey(&key);
                    if (kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN || kind == COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN) {
                        if (key == VK_F11) {
                            SetBorderlessFullscreen(!m_isFullscreen);
                            NotifyFullscreenState();
                            args->put_Handled(TRUE);
                        } else if (key == VK_ESCAPE && m_isFullscreen && !m_deskSuppressEscape) {
                            SetBorderlessFullscreen(false);
                            NotifyFullscreenState();
                            args->put_Handled(TRUE);
                        }
                    }
                    return S_OK;
                })
                .Get(),
            nullptr);

        ComPtr<ICoreWebView2Settings> settings;
        if (SUCCEEDED(m_webview->get_Settings(&settings)) && settings) {
            settings->put_AreDefaultContextMenusEnabled(FALSE);
            settings->put_IsStatusBarEnabled(FALSE);
            settings->put_IsZoomControlEnabled(FALSE);
            ComPtr<ICoreWebView2Settings3> settings3;
            if (SUCCEEDED(settings.As(&settings3))) {
                settings3->put_AreBrowserAcceleratorKeysEnabled(FALSE);
            }
        }

        m_webview->add_PermissionRequested(
            Callback<ICoreWebView2PermissionRequestedEventHandler>(
                [](ICoreWebView2*, ICoreWebView2PermissionRequestedEventArgs* args) -> HRESULT {
                    args->put_State(COREWEBVIEW2_PERMISSION_STATE_ALLOW);
                    return S_OK;
                })
                .Get(),
            nullptr);

        // Allocate shared ring buffer for 48kHz stereo PCM audio and double-buffered GPU NV12 video
        ComPtr<ICoreWebView2Environment12> env12;
        if (SUCCEEDED(m_env.As(&env12))) {
            if (SUCCEEDED(env12->CreateSharedBuffer(AudioLoopbackService::SharedBufferTotalBytes, &m_sharedBuffer)) && m_sharedBuffer) {
                BYTE* rawBuf = nullptr;
                if (SUCCEEDED(m_sharedBuffer->get_Buffer(&rawBuf)) && rawBuf) {
                    HWND hwnd = m_hwnd;
                    m_audioService = std::make_unique<AudioLoopbackService>(rawBuf, [hwnd](const std::wstring& msg) {
                        auto* heapCopy = new std::wstring(msg);
                        if (!PostMessageW(hwnd, WM_APP_AUDIO_STATUS, 0, reinterpret_cast<LPARAM>(heapCopy))) {
                            delete heapCopy;
                        }
                    });
                }
            }

            if (SUCCEEDED(env12->CreateSharedBuffer(DxgiCaptureService::SharedBufferTotalBytes, &m_videoSharedBuffer)) && m_videoSharedBuffer) {
                BYTE* rawVid = nullptr;
                if (SUCCEEDED(m_videoSharedBuffer->get_Buffer(&rawVid)) && rawVid) {
                    m_dxgiService = std::make_unique<DxgiCaptureService>(rawVid);
                }
            }
        }

        // Serve embedded React/Vite assets directly from memory on https://app.macacolive/*
        m_webview->AddWebResourceRequestedFilter(
            L"https://app.macacolive/*",
            COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL);

        m_webview->add_WebResourceRequested(
            Callback<ICoreWebView2WebResourceRequestedEventHandler>(
                [this](ICoreWebView2*, ICoreWebView2WebResourceRequestedEventArgs* args) -> HRESULT {
                    return HandleResourceRequest(args);
                })
                .Get(),
            nullptr);

        // S6: Lock navigation strictly to our embedded app origin; open external https links in system browser
        m_webview->add_NavigationStarting(
            Callback<ICoreWebView2NavigationStartingEventHandler>(
                [](ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs* args) -> HRESULT {
                    LPWSTR uriRaw = nullptr;
                    if (SUCCEEDED(args->get_Uri(&uriRaw)) && uriRaw) {
                        std::wstring uri(uriRaw);
                        CoTaskMemFree(uriRaw);
                        bool allowed =
                            uri.rfind(L"https://app.macacolive/", 0) == 0 ||
                            uri == L"https://app.macacolive" ||
                            uri == L"about:blank";
                        if (!allowed) {
                            args->put_Cancel(TRUE);
                            if (uri.rfind(L"https://", 0) == 0 || uri.rfind(L"http://", 0) == 0) {
                                ShellExecuteW(nullptr, L"open", uri.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
                            }
                        }
                    }
                    return S_OK;
                })
                .Get(),
            nullptr);

        m_webview->add_NewWindowRequested(
            Callback<ICoreWebView2NewWindowRequestedEventHandler>(
                [](ICoreWebView2*, ICoreWebView2NewWindowRequestedEventArgs* args) -> HRESULT {
                    args->put_Handled(TRUE);
                    LPWSTR uriRaw = nullptr;
                    if (SUCCEEDED(args->get_Uri(&uriRaw)) && uriRaw) {
                        std::wstring uri(uriRaw);
                        CoTaskMemFree(uriRaw);
                        if (uri.rfind(L"https://", 0) == 0 || uri.rfind(L"http://", 0) == 0) {
                            ShellExecuteW(nullptr, L"open", uri.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
                        }
                    }
                    return S_OK;
                })
                .Get(),
            nullptr);

        // R5: Crash watchdog — automatically reload embedded app if WebView2 renderer ever crashes
        m_webview->add_ProcessFailed(
            Callback<ICoreWebView2ProcessFailedEventHandler>(
                [this](ICoreWebView2*, ICoreWebView2ProcessFailedEventArgs* args) -> HRESULT {
                    COREWEBVIEW2_PROCESS_FAILED_KIND kind{};
                    if (SUCCEEDED(args->get_ProcessFailedKind(&kind))) {
                        if (kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED ||
                            kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE) {
                            if (m_webview) {
                                m_webview->Navigate(L"https://app.macacolive/index.html");
                            }
                        }
                    }
                    return S_OK;
                })
                .Get(),
            nullptr);

        m_webview->add_NavigationCompleted(
            Callback<ICoreWebView2NavigationCompletedEventHandler>(
                [this](ICoreWebView2*, ICoreWebView2NavigationCompletedEventArgs*) -> HRESULT {
                    PostAllSharedBuffers();
                    if (m_startInTray && !m_initialTrayApplied) {
                        m_initialTrayApplied = true;
                        MinimizeToTray();
                    } else if (m_controller && !m_trayActive) {
                        m_controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
                    }
                    return S_OK;
                })
                .Get(),
            nullptr);

        m_webview->add_WebMessageReceived(
            Callback<ICoreWebView2WebMessageReceivedEventHandler>(
                [this](ICoreWebView2* sender, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
                    // S6: Strictly verify sender origin before dispatching ANY native command!
                    LPWSTR srcRaw = nullptr;
                    if (!sender || FAILED(sender->get_Source(&srcRaw)) || !srcRaw) {
                        return S_OK;
                    }
                    std::wstring src(srcRaw);
                    CoTaskMemFree(srcRaw);
                    if (src.rfind(L"https://app.macacolive/", 0) != 0 && src != L"https://app.macacolive") {
                        return S_OK;
                    }

                    LPWSTR raw = nullptr;
                    if (SUCCEEDED(args->TryGetWebMessageAsString(&raw)) && raw) {
                        std::wstring msg(raw);
                        CoTaskMemFree(raw);
                        HandleWebMessage(msg);
                    }
                    return S_OK;
                })
                .Get(),
            nullptr);

        m_webview->Navigate(L"https://app.macacolive/index.html");
    }

    HRESULT HandleResourceRequest(ICoreWebView2WebResourceRequestedEventArgs* args) {
        ComPtr<ICoreWebView2WebResourceRequest> req;
        if (FAILED(args->get_Request(&req)) || !req) return S_OK;

        LPWSTR uriRaw = nullptr;
        if (FAILED(req->get_Uri(&uriRaw)) || !uriRaw) return S_OK;
        std::wstring uri(uriRaw);
        CoTaskMemFree(uriRaw);

        const std::wstring origin = L"https://app.macacolive";
        if (uri.rfind(origin, 0) != 0) return S_OK;

        std::wstring path = uri.substr(origin.size());
        size_t qPos = path.find_first_of(L"?#");
        if (qPos != std::wstring::npos) path.resize(qPos);
        if (path.empty() || path == L"/") path = L"/index.html";

        const EmbeddedAsset* found = nullptr;
        for (size_t i = 0; i < kEmbeddedAssetCount; ++i) {
            if (_wcsicmp(path.c_str(), kEmbeddedAssets[i].path) == 0) {
                found = &kEmbeddedAssets[i];
                break;
            }
        }

        if (!found) {
            ComPtr<ICoreWebView2WebResourceResponse> notFound;
            if (SUCCEEDED(m_env->CreateWebResourceResponse(nullptr, 404, L"Not Found", L"", &notFound))) {
                args->put_Response(notFound.Get());
            }
            return S_OK;
        }

        ComPtr<IStream> stream;
        stream.Attach(SHCreateMemStream(found->data, found->size));
        std::wstring headers = std::wstring(L"Content-Type: ") + found->mime +
                               L"\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store";

        ComPtr<ICoreWebView2WebResourceResponse> resp;
        if (SUCCEEDED(m_env->CreateWebResourceResponse(stream.Get(), 200, L"OK", headers.c_str(), &resp))) {
            args->put_Response(resp.Get());
        }
        return S_OK;
    }

    void PostAllSharedBuffers() {
        if (!m_webview) return;
        ComPtr<ICoreWebView2_17> wv17;
        if (FAILED(m_webview.As(&wv17)) || !wv17) return;
        if (m_sharedBuffer) {
            wv17->PostSharedBufferToScript(
                m_sharedBuffer.Get(),
                COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY,
                L"{\"kind\":\"audio\"}");
        }
        if (m_videoSharedBuffer) {
            wv17->PostSharedBufferToScript(
                m_videoSharedBuffer.Get(),
                COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY,
                L"{\"kind\":\"video\"}");
        }
    }

    void HandleWebMessage(const std::wstring& json) {
        std::wstring cmd = json_mini::ExtractString(json, L"cmd");
        std::wstring reqId = json_mini::ExtractString(json, L"requestId");

        if (cmd == L"requestSharedBuffer") {
            PostAllSharedBuffers();
            ReplySuccess(reqId, L"{\"ok\":true}");
            return;
        }

        if (cmd == L"listMonitors") {
            auto mons = DxgiCaptureService::ListMonitors();
            std::wstring data = L"{\"monitors\":[";
            for (size_t i = 0; i < mons.size(); ++i) {
                if (i > 0) data += L",";
                data += L"{\"index\":" + std::to_wstring(mons[i].index) +
                        L",\"name\":\"" + json_mini::JsonEscape(mons[i].name) +
                        L"\",\"width\":" + std::to_wstring(mons[i].width) +
                        L",\"height\":" + std::to_wstring(mons[i].height) +
                        L",\"left\":" + std::to_wstring(mons[i].left) +
                        L",\"top\":" + std::to_wstring(mons[i].top) +
                        L",\"primary\":" + (mons[i].primary ? L"true" : L"false") + L"}";
            }
            data += L"]}";
            ReplySuccess(reqId, data);
            return;
        }

        if (cmd == L"listCapturePreviews") {
            std::thread([this, reqId]() {
                auto mons = preview_helper::CaptureMonitorPreviews();
                auto wins = preview_helper::CaptureWindowPreviews();
                std::wstring data = L"{\"monitors\":[";
                for (size_t i = 0; i < mons.size(); ++i) {
                    if (i > 0) data += L",";
                    data += L"{\"index\":" + std::to_wstring(mons[i].index) +
                            L",\"name\":\"" + json_mini::JsonEscape(mons[i].name) +
                            L"\",\"width\":" + std::to_wstring(mons[i].width) +
                            L",\"height\":" + std::to_wstring(mons[i].height) +
                            L",\"primary\":" + (mons[i].primary ? L"true" : L"false") +
                            L",\"thumbDataUrl\":\"" + json_mini::JsonEscape(mons[i].thumbDataUrl) + L"\"}";
                }
                data += L"],\"windows\":[";
                for (size_t i = 0; i < wins.size(); ++i) {
                    if (i > 0) data += L",";
                    data += L"{\"pid\":" + std::to_wstring(wins[i].pid) +
                            L",\"name\":\"" + json_mini::JsonEscape(wins[i].name) +
                            L"\",\"title\":\"" + json_mini::JsonEscape(wins[i].title) +
                            L"\",\"iconDataUrl\":\"" + json_mini::JsonEscape(wins[i].iconDataUrl) + L"\"}";
                }
                data += L"]}";
                std::wstring msg = L"{\"requestId\":\"" + json_mini::JsonEscape(reqId) +
                                   L"\",\"data\":" + data + L"}";
                PostJsonFromBackgroundThread(msg);
            }).detach();
            return;
        }

        if (cmd == L"startDxgiCapture") {
            if (!m_dxgiService) {
                ReplyError(reqId, L"Captura DXGI não inicializada.");
                return;
            }
            int monitorIndex = json_mini::ExtractInt(json, L"monitorIndex", 0);
            int maxWidth = json_mini::ExtractInt(json, L"maxWidth", 1920);
            int maxHeight = json_mini::ExtractInt(json, L"maxHeight", 1080);
            int fps = json_mini::ExtractInt(json, L"fps", 60);
            if (m_dxgiService->Start(monitorIndex, maxWidth, maxHeight, fps)) {
                ReplySuccess(reqId, L"{\"ok\":true}");
            } else {
                ReplyError(reqId, L"Não foi possível iniciar captura DXGI neste monitor.");
            }
            return;
        }

        if (cmd == L"updateDxgiCapture") {
            if (m_dxgiService) {
                int maxWidth = json_mini::ExtractInt(json, L"maxWidth", 1920);
                int maxHeight = json_mini::ExtractInt(json, L"maxHeight", 1080);
                int fps = json_mini::ExtractInt(json, L"fps", 60);
                m_dxgiService->UpdateSettings(maxWidth, maxHeight, fps);
            }
            ReplySuccess(reqId, L"{\"ok\":true}");
            return;
        }

        if (cmd == L"stopDxgiCapture") {
            if (m_dxgiService) m_dxgiService->Stop();
            ReplySuccess(reqId, L"{\"ok\":true}");
            return;
        }

        if (cmd == L"setStreamingBoost") {
            bool active = json_mini::ExtractBool(json, L"active", false);
            perf_boost::BoostProcessTree(active);
            ReplySuccess(reqId, L"{\"ok\":true}");
            return;
        }

        if (cmd == L"checkUpdate") {
            std::thread([this, reqId]() {
                updater::UpdateInfo info = updater::CheckForUpdates();
                std::wstring data = std::wstring(L"{\"available\":") + (info.available ? L"true" : L"false") +
                                    L",\"currentVersion\":\"" + json_mini::JsonEscape(info.currentVersion) +
                                    L"\",\"latestVersion\":\"" + json_mini::JsonEscape(info.latestVersion) +
                                    L"\",\"downloadUrl\":\"" + json_mini::JsonEscape(info.downloadUrl) +
                                    L"\",\"notes\":\"" + json_mini::JsonEscape(info.notes) + L"\"}";
                std::wstring msg = L"{\"requestId\":\"" + json_mini::JsonEscape(reqId) +
                                   L"\",\"data\":" + data + L"}";
                PostJsonFromBackgroundThread(msg);
            }).detach();
            return;
        }

        if (cmd == L"installUpdate") {
            // S5: Always fetch official manifest & SHA-256 directly from C++ (never trust arbitrary JS URL)
            bool startInTray = m_trayActive;
            std::thread([this, reqId, startInTray]() {
                std::wstring err;
                bool ok = updater::DownloadAndApplyOfficialUpdate(startInTray, err);
                if (ok) {
                    std::wstring msg = L"{\"requestId\":\"" + json_mini::JsonEscape(reqId) +
                                       L"\",\"data\":{\"restarting\":true}}";
                    PostJsonFromBackgroundThread(msg);
                    Sleep(250);
                    if (m_hwnd) PostMessageW(m_hwnd, WM_APP_CLOSE_NOW, 0, 0);
                } else {
                    std::wstring msg = L"{\"requestId\":\"" + json_mini::JsonEscape(reqId) +
                                       L"\",\"error\":\"" + json_mini::JsonEscape(err) + L"\"}";
                    PostJsonFromBackgroundThread(msg);
                }
            }).detach();
            return;
        }

        if (cmd == L"listAudioApps") {
            std::vector<AudioAppItem> apps;
            bool discordRunning = false;
            DWORD discordPid = 0;
            AudioLoopbackService::ListAudioApplications(apps, discordRunning, discordPid);

            std::wstring data = L"{\"processes\":[";
            for (size_t i = 0; i < apps.size(); ++i) {
                if (i > 0) data += L",";
                data += L"{\"pid\":" + std::to_wstring(apps[i].pid) +
                        L",\"name\":\"" + json_mini::JsonEscape(apps[i].name) +
                        L"\",\"title\":\"" + json_mini::JsonEscape(apps[i].title) +
                        L"\",\"isDiscord\":false}";
            }
            data += L"],\"discordRunning\":";
            data += (discordRunning ? L"true" : L"false");
            data += L",\"discordPid\":" + std::to_wstring(discordPid) + L"}";
            ReplySuccess(reqId, data);
            return;
        }

        if (cmd == L"startAudioCapture") {
            if (!m_audioService) {
                ReplyError(reqId, L"Serviço de áudio indisponível.");
                return;
            }
            std::wstring mode = json_mini::ExtractString(json, L"mode");
            if (mode.empty()) mode = L"exclude-discord";
            int targetPid = json_mini::ExtractInt(json, L"targetPid", 0);

            std::wstring label = m_audioService->Start(mode, static_cast<DWORD>(std::max(0, targetPid)));
            std::wstring data = L"{\"activeMode\":\"" + json_mini::JsonEscape(mode) +
                                L"\",\"label\":\"" + json_mini::JsonEscape(label) + L"\"}";
            ReplySuccess(reqId, data);
            return;
        }

        if (cmd == L"stopAudioCapture") {
            if (m_audioService) m_audioService->Stop();
            ReplySuccess(reqId, L"{\"ok\":true}");
            return;
        }

        if (cmd == L"setFullscreen") {
            bool fs = json_mini::ExtractBool(json, L"fullscreen", false);
            SetBorderlessFullscreen(fs);
            ReplySuccess(reqId, std::wstring(L"{\"fullscreen\":") + (m_isFullscreen ? L"true" : L"false") + L"}");
            return;
        }

        if (cmd == L"setAlwaysOnTop") {
            bool top = json_mini::ExtractBool(json, L"alwaysOnTop", false);
            m_isAlwaysOnTop = top;
            SetWindowPos(
                m_hwnd,
                m_isAlwaysOnTop ? HWND_TOPMOST : HWND_NOTOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            ReplySuccess(reqId, std::wstring(L"{\"alwaysOnTop\":") + (m_isAlwaysOnTop ? L"true" : L"false") + L"}");
            return;
        }

        // ---------------- MacacoDesk Isolated Commands ----------------
        if (cmd == L"deskMouse") {
            std::wstring action = json_mini::ExtractString(json, L"action");
            int monIdx = json_mini::ExtractInt(json, L"monitorIndex", 0);
            double normX = json_mini::ExtractDouble(json, L"normX", 0.5);
            double normY = json_mini::ExtractDouble(json, L"normY", 0.5);
            int button = json_mini::ExtractInt(json, L"button", 0);
            double dx = json_mini::ExtractDouble(json, L"deltaX", 0.0);
            double dy = json_mini::ExtractDouble(json, L"deltaY", 0.0);
            m_deskInput.InjectMouse(action, monIdx, normX, normY, button, dx, dy);
            return;
        }

        if (cmd == L"deskKey") {
            std::wstring code = json_mini::ExtractString(json, L"code");
            bool down = json_mini::ExtractBool(json, L"down", true);
            m_deskInput.InjectKey(code, down);
            return;
        }

        if (cmd == L"deskTypeText") {
            std::wstring text = json_mini::ExtractString(json, L"text");
            m_deskInput.TypeText(text);
            return;
        }

        if (cmd == L"deskReleaseAll") {
            m_deskInput.ReleaseAll();
            ReplySuccess(reqId, L"{\"ok\":true}");
            return;
        }

        if (cmd == L"deskSwitchMonitor") {
            int monIdx = json_mini::ExtractInt(json, L"monitorIndex", 0);
            m_deskInput.RefreshMonitors();
            if (m_dxgiService) {
                m_dxgiService->SwitchMonitor(monIdx);
            }
            ReplySuccess(reqId, L"{\"monitorIndex\":" + std::to_wstring(std::max(0, monIdx)) + L"}");
            return;
        }

        if (cmd == L"deskGetMachineInfo") {
            auto mons = m_deskInput.RefreshMonitors();
            std::wstring name = m_deskInput.GetMachineName();
            std::wstring data = L"{\"machineName\":\"" + json_mini::JsonEscape(name) + L"\",\"monitors\":[";
            for (size_t i = 0; i < mons.size(); ++i) {
                if (i > 0) data += L",";
                data += L"{\"index\":" + std::to_wstring(mons[i].index) +
                        L",\"name\":\"" + json_mini::JsonEscape(mons[i].name) +
                        L"\",\"width\":" + std::to_wstring(mons[i].width) +
                        L",\"height\":" + std::to_wstring(mons[i].height) +
                        L",\"left\":" + std::to_wstring(mons[i].left) +
                        L",\"top\":" + std::to_wstring(mons[i].top) +
                        L",\"primary\":" + (mons[i].primary ? L"true" : L"false") + L"}";
            }
            data += L"]}";
            ReplySuccess(reqId, data);
            return;
        }

        if (cmd == L"deskGetClipboard") {
            std::wstring text = m_deskInput.GetClipboardText();
            ReplySuccess(reqId, L"{\"text\":\"" + json_mini::JsonEscape(text) + L"\"}");
            return;
        }

        if (cmd == L"deskSetClipboard") {
            std::wstring text = json_mini::ExtractString(json, L"text");
            bool ok = m_deskInput.SetClipboardText(text);
            ReplySuccess(reqId, std::wstring(L"{\"ok\":") + (ok ? L"true" : L"false") + L"}");
            return;
        }

        if (cmd == L"deskGetCursorShape") {
            std::wstring shape = m_deskInput.GetCursorShapeName();
            bool locked = m_deskInput.IsInputDesktopBlocked();
            ReplySuccess(
                reqId,
                L"{\"shape\":\"" + json_mini::JsonEscape(shape) +
                L"\",\"locked\":" + (locked ? L"true" : L"false") + L"}");
            return;
        }

        if (cmd == L"deskSetKeepAwake") {
            bool enable = json_mini::ExtractBool(json, L"enable", false);
            m_deskInput.SetKeepAwake(enable);
            ReplySuccess(reqId, std::wstring(L"{\"enable\":") + (enable ? L"true" : L"false") + L"}");
            return;
        }

        if (cmd == L"deskSetHostActive") {
            m_deskHostActive = json_mini::ExtractBool(json, L"active", false);
            ReplySuccess(reqId, std::wstring(L"{\"active\":") + (m_deskHostActive ? L"true" : L"false") + L"}");
            return;
        }

        if (cmd == L"deskSetInputCapture") {
            m_deskSuppressEscape = json_mini::ExtractBool(json, L"active", false);
            ReplySuccess(reqId, std::wstring(L"{\"active\":") + (m_deskSuppressEscape ? L"true" : L"false") + L"}");
            return;
        }

        if (cmd == L"deskMinimizeToTray") {
            MinimizeToTray();
            ReplySuccess(reqId, L"{\"ok\":true}");
            return;
        }

        if (cmd == L"deskSaveSecret") {
            std::wstring key = json_mini::ExtractString(json, L"key");
            std::wstring val = json_mini::ExtractString(json, L"value");
            bool ok = m_deskInput.SaveDpapiSecret(key, val);
            ReplySuccess(reqId, std::wstring(L"{\"ok\":") + (ok ? L"true" : L"false") + L"}");
            return;
        }

        if (cmd == L"deskLoadSecret") {
            std::wstring key = json_mini::ExtractString(json, L"key");
            std::wstring val = m_deskInput.LoadDpapiSecret(key);
            ReplySuccess(reqId, L"{\"value\":\"" + json_mini::JsonEscape(val) + L"\"}");
            return;
        }

        if (cmd == L"deskDeleteSecret") {
            std::wstring key = json_mini::ExtractString(json, L"key");
            m_deskInput.DeleteDpapiSecret(key);
            ReplySuccess(reqId, L"{\"ok\":true}");
            return;
        }

        if (cmd == L"deskGetAutoStart") {
            bool enabled = m_deskInput.GetAutoStart();
            ReplySuccess(reqId, std::wstring(L"{\"enabled\":") + (enabled ? L"true" : L"false") + L"}");
            return;
        }

        if (cmd == L"deskSetAutoStart") {
            bool enable = json_mini::ExtractBool(json, L"enable", false);
            bool ok = m_deskInput.SetAutoStart(enable);
            ReplySuccess(reqId, std::wstring(L"{\"ok\":") + (ok ? L"true" : L"false") +
                                L",\"enabled\":" + (m_deskInput.GetAutoStart() ? L"true" : L"false") + L"}");
            return;
        }

        if (cmd == L"deskLockWorkstation") {
            bool ok = m_deskInput.LockWorkstationNow();
            ReplySuccess(reqId, std::wstring(L"{\"ok\":") + (ok ? L"true" : L"false") + L"}");
            return;
        }

        if (cmd == L"deskNotify") {
            std::wstring title = json_mini::ExtractString(json, L"title");
            std::wstring body = json_mini::ExtractString(json, L"body");
            std::wstring tip = json_mini::ExtractString(json, L"tooltip");
            bool warning = json_mini::ExtractBool(json, L"warning", false);
            ShowTrayNotification(title, body, tip, warning);
            ReplySuccess(reqId, L"{\"ok\":true}");
            return;
        }

        if (cmd == L"deskRestartApp") {
            bool inTray = m_trayActive;
            bool ok = updater::RestartSelf(inTray);
            ReplySuccess(reqId, std::wstring(L"{\"restarting\":") + (ok ? L"true" : L"false") + L"}");
            if (ok && m_hwnd) {
                std::thread([hwnd = m_hwnd]() {
                    Sleep(250);
                    PostMessageW(hwnd, WM_APP_CLOSE_NOW, 0, 0);
                }).detach();
            }
            return;
        }

        if (cmd == L"deskFileStart") {
            std::wstring tid = json_mini::ExtractString(json, L"transferId");
            std::wstring name = json_mini::ExtractString(json, L"name");
            std::wstring folder = json_mini::ExtractString(json, L"folder");
            if (folder != L"BananaDrop") folder = L"BananaDesk";
            double sizeD = json_mini::ExtractDouble(json, L"size", 0.0);
            uint64_t sz = sizeD > 0 ? static_cast<uint64_t>(sizeD) : 0ULL;
            std::wstring outPath;
            bool ok = m_deskInput.BeginReceiveFile(tid, name, sz, outPath, folder);
            if (ok) {
                ReplySuccess(reqId, L"{\"ok\":true,\"path\":\"" + json_mini::JsonEscape(outPath) + L"\"}");
            } else {
                ReplyError(reqId, L"Não foi possível preparar o arquivo no disco.");
            }
            return;
        }

        if (cmd == L"deskOpenFileFolder") {
            std::wstring folder = json_mini::ExtractString(json, L"folder");
            bool ok = m_deskInput.OpenDownloadsSubfolder(folder == L"BananaDrop" ? L"BananaDrop" : L"BananaDesk");
            ReplySuccess(reqId, std::wstring(L"{\"ok\":") + (ok ? L"true" : L"false") + L"}");
            return;
        }

        if (cmd == L"deskFileChunk") {
            std::wstring tid = json_mini::ExtractString(json, L"transferId");
            std::wstring b64 = json_mini::ExtractString(json, L"data");
            bool ok = m_deskInput.WriteReceiveFileChunk(tid, b64);
            if (ok) {
                ReplySuccess(reqId, L"{\"ok\":true}");
            } else {
                ReplyError(reqId, L"Erro ao gravar bloco do arquivo.");
            }
            return;
        }

        if (cmd == L"deskFileFinish") {
            std::wstring tid = json_mini::ExtractString(json, L"transferId");
            bool commit = json_mini::ExtractBool(json, L"commit", true);
            std::wstring finalPath;
            bool ok = m_deskInput.FinishReceiveFile(tid, commit, finalPath);
            if (ok) {
                ReplySuccess(reqId, L"{\"ok\":true,\"path\":\"" + json_mini::JsonEscape(finalPath) + L"\"}");
            } else {
                ReplyError(reqId, L"Erro ao finalizar arquivo recebido.");
            }
            return;
        }

        // ---------------- BananaBoost (Game Mode Optimization) ----------------
        if (cmd == L"boostGetStatus") {
            ReplySuccess(reqId, SerializeBoostStatus(m_gameBoost.GetStatus()));
            return;
        }

        if (cmd == L"boostActivate") {
            game_boost::BoostConfig cfg{};
            cfg.highPerfPower = json_mini::ExtractBool(json, L"highPerfPower", true);
            cfg.monitorGames = json_mini::ExtractBool(json, L"monitorGames", true);
            cfg.autoRestoreOnGameExit = json_mini::ExtractBool(json, L"autoRestoreOnGameExit", true);
            cfg.cleanCacheOnActivate = json_mini::ExtractBool(json, L"cleanCacheOnActivate", true);
            std::wstring modeW = json_mini::ExtractString(json, L"profileMode");
            cfg.profileMode = (modeW == L"ultra") ? "ultra" : "balanced";
            std::wstring appsCsv = json_mini::ExtractString(json, L"closeAppsCsv");
            if (!appsCsv.empty()) {
                std::wstring cur;
                for (size_t i = 0; i <= appsCsv.size(); ++i) {
                    if (i == appsCsv.size() || appsCsv[i] == L',') {
                        if (!cur.empty()) {
                            std::string narrow(cur.begin(), cur.end());
                            cfg.closeAppKeys.push_back(narrow);
                            cur.clear();
                        }
                    } else if (appsCsv[i] != L' ') {
                        cur.push_back(appsCsv[i]);
                    }
                }
            }
            std::thread([this, reqId, cfg]() {
                auto st = m_gameBoost.Activate(cfg);
                std::wstring msg = L"{\"requestId\":\"" + json_mini::JsonEscape(reqId) +
                                   L"\",\"data\":" + SerializeBoostStatus(st) + L"}";
                PostJsonFromBackgroundThread(msg);
            }).detach();
            return;
        }

        if (cmd == L"boostRestore") {
            std::thread([this, reqId]() {
                auto st = m_gameBoost.Restore(L"Modo normal restaurado — plano de energia original ativo.");
                std::wstring msg = L"{\"requestId\":\"" + json_mini::JsonEscape(reqId) +
                                   L"\",\"data\":" + SerializeBoostStatus(st) + L"}";
                PostJsonFromBackgroundThread(msg);
            }).detach();
            return;
        }

        if (cmd == L"boostGetHardwareInfo") {
            std::thread([this, reqId]() {
                auto hw = game_boost::GameBoostService::ReadHardwareInfo();
                std::wstring data =
                    L"{\"cpuName\":\"" + json_mini::JsonEscape(hw.cpuName) +
                    L"\",\"cpuCores\":" + std::to_wstring(hw.cpuCores) +
                    L",\"gpuName\":\"" + json_mini::JsonEscape(hw.gpuName) +
                    L"\",\"gpuVendor\":\"" + json_mini::JsonEscape(hw.gpuVendor) +
                    L"\",\"gpuVramMb\":" + std::to_wstring(hw.gpuVramMb) +
                    L",\"ramTotalGb\":" + std::to_wstring(hw.ramTotalGb) +
                    L",\"ramUsagePct\":" + std::to_wstring(hw.ramUsagePct) +
                    L",\"ramSpeedMhz\":" + std::to_wstring(hw.ramSpeedMhz) +
                    L",\"ramMaxSpeedMhz\":" + std::to_wstring(hw.ramMaxSpeedMhz) +
                    L",\"ramSticks\":" + std::to_wstring(hw.ramSticks) + L"}";
                std::wstring msg = L"{\"requestId\":\"" + json_mini::JsonEscape(reqId) +
                                   L"\",\"data\":" + data + L"}";
                PostJsonFromBackgroundThread(msg);
            }).detach();
            return;
        }

        if (cmd == L"boostOpenTaskManager") {
            bool ok = game_boost::GameBoostService::OpenTaskManager();
            ReplySuccess(reqId, std::wstring(L"{\"ok\":") + (ok ? L"true" : L"false") + L"}");
            return;
        }

        if (cmd == L"boostCleanCache") {
            std::thread([this, reqId]() {
                auto r = m_gameBoost.CleanSafeCache();
                double mb = static_cast<double>(r.freedBytes) / (1024.0 * 1024.0);
                wchar_t mbBuf[32]{};
                swprintf_s(mbBuf, L"%.1f", mb);
                std::wstring data =
                    L"{\"filesDeleted\":" + std::to_wstring(r.filesDeleted) +
                    L",\"freedMb\":" + std::wstring(mbBuf) + L"}";
                std::wstring msg = L"{\"requestId\":\"" + json_mini::JsonEscape(reqId) +
                                   L"\",\"data\":" + data + L"}";
                PostJsonFromBackgroundThread(msg);
            }).detach();
            return;
        }

        if (cmd == L"boostTrimRam") {
            std::thread([this, reqId]() {
                auto r = m_gameBoost.TrimIdleRam();
                std::wstring data =
                    L"{\"trimmedProcesses\":" + std::to_wstring(r.trimmedProcesses) +
                    L",\"freedMb\":" + std::to_wstring(r.freedMb) + L"}";
                std::wstring msg = L"{\"requestId\":\"" + json_mini::JsonEscape(reqId) +
                                   L"\",\"data\":" + data + L"}";
                PostJsonFromBackgroundThread(msg);
            }).detach();
            return;
        }

        if (cmd == L"boostQuickClean") {
            std::thread([this, reqId]() {
                auto c = m_gameBoost.CleanSafeCache();
                auto r = m_gameBoost.TrimIdleRam();
                double cacheMb = static_cast<double>(c.freedBytes) / (1024.0 * 1024.0);
                wchar_t mbBuf[32]{};
                swprintf_s(mbBuf, L"%.1f", cacheMb);
                std::wstring data =
                    L"{\"filesDeleted\":" + std::to_wstring(c.filesDeleted) +
                    L",\"cacheFreedMb\":" + std::wstring(mbBuf) +
                    L",\"ramFreedMb\":" + std::to_wstring(r.freedMb) +
                    L",\"trimmedProcesses\":" + std::to_wstring(r.trimmedProcesses) + L"}";
                std::wstring msg = L"{\"requestId\":\"" + json_mini::JsonEscape(reqId) +
                                   L"\",\"data\":" + data + L"}";
                PostJsonFromBackgroundThread(msg);
            }).detach();
            return;
        }

        if (cmd == L"boostOptimizeGpu") {
            std::wstring modeW = json_mini::ExtractString(json, L"mode");
            std::string mode = (modeW == L"ultra") ? "ultra" : "balanced";
            std::thread([this, reqId, mode]() {
                auto res = m_gameBoost.OptimizeGpu(mode);
                std::wstring data =
                    std::wstring(L"{\"appliedNative\":") + (res.appliedNative ? L"true" : L"false") +
                    L",\"openedPanel\":" + (res.openedPanel ? L"true" : L"false") +
                    L",\"vendor\":\"" + json_mini::JsonEscape(res.vendor) +
                    L"\",\"message\":\"" + json_mini::JsonEscape(res.message) + L"\"}";
                std::wstring msg = L"{\"requestId\":\"" + json_mini::JsonEscape(reqId) +
                                   L"\",\"data\":" + data + L"}";
                PostJsonFromBackgroundThread(msg);
            }).detach();
            return;
        }

        ReplyError(reqId, L"Comando desconhecido");
    }

    static std::wstring SerializeBoostStatus(const game_boost::BoostStatus& st) {
        std::wstring out =
            std::wstring(L"{\"active\":") + (st.active ? L"true" : L"false") +
            L",\"powerPlanChanged\":" + (st.powerPlanChanged ? L"true" : L"false") +
            L",\"activePowerPlanName\":\"" + json_mini::JsonEscape(st.activePowerPlanName) +
            L"\",\"detectedGame\":\"" + json_mini::JsonEscape(st.detectedGame) +
            L"\",\"monitorGames\":" + (st.monitorGames ? L"true" : L"false") +
            L",\"autoRestoreOnGameExit\":" + (st.autoRestoreOnGameExit ? L"true" : L"false") +
            L",\"closedAppsCount\":" + std::to_wstring(st.closedAppsCount) +
            L",\"logs\":[";
        for (size_t i = 0; i < st.logs.size(); ++i) {
            if (i > 0) out += L",";
            out += L"{\"ts\":" + std::to_wstring(st.logs[i].tsMs) +
                   L",\"level\":\"" + json_mini::JsonEscape(st.logs[i].level) +
                   L"\",\"message\":\"" + json_mini::JsonEscape(st.logs[i].message) + L"\"}";
        }
        out += L"]}";
        return out;
    }

    void NotifyFullscreenState() {
        if (!m_webview) return;
        std::wstring ev = std::wstring(L"{\"event\":\"fullscreen-changed\",\"fullscreen\":") +
                          (m_isFullscreen ? L"true" : L"false") + L"}";
        m_webview->PostWebMessageAsString(ev.c_str());
    }

    void ReplySuccess(const std::wstring& reqId, const std::wstring& dataObjectJson) {
        if (reqId.empty() || !m_webview) return;
        std::wstring msg = L"{\"requestId\":\"" + json_mini::JsonEscape(reqId) +
                           L"\",\"data\":" + dataObjectJson + L"}";
        m_webview->PostWebMessageAsString(msg.c_str());
    }

    void ReplyError(const std::wstring& reqId, const std::wstring& errText) {
        if (reqId.empty() || !m_webview) return;
        std::wstring msg = L"{\"requestId\":\"" + json_mini::JsonEscape(reqId) +
                           L"\",\"error\":\"" + json_mini::JsonEscape(errText) + L"\"}";
        m_webview->PostWebMessageAsString(msg.c_str());
    }

    void SetBorderlessFullscreen(bool enable) {
        if (enable == m_isFullscreen) return;

        if (enable) {
            m_savedStyle = static_cast<DWORD>(GetWindowLongPtrW(m_hwnd, GWL_STYLE));
            m_savedExStyle = static_cast<DWORD>(GetWindowLongPtrW(m_hwnd, GWL_EXSTYLE));
            m_savedPlacement.length = sizeof(m_savedPlacement);
            GetWindowPlacement(m_hwnd, &m_savedPlacement);

            MONITORINFO mi{};
            mi.cbSize = sizeof(mi);
            if (GetMonitorInfoW(MonitorFromWindow(m_hwnd, MONITOR_DEFAULTTONEAREST), &mi)) {
                DWORD fsStyle = m_savedStyle & ~(WS_OVERLAPPEDWINDOW | WS_MAXIMIZE | WS_MINIMIZE);
                fsStyle |= WS_POPUP | WS_VISIBLE;
                SetWindowLongPtrW(m_hwnd, GWL_STYLE, fsStyle);
                SetWindowLongPtrW(m_hwnd, GWL_EXSTYLE, m_savedExStyle & ~(WS_EX_DLGMODALFRAME | WS_EX_WINDOWEDGE | WS_EX_CLIENTEDGE | WS_EX_STATICEDGE));
                SetWindowPos(
                    m_hwnd,
                    HWND_TOP,
                    mi.rcMonitor.left,
                    mi.rcMonitor.top,
                    mi.rcMonitor.right - mi.rcMonitor.left,
                    mi.rcMonitor.bottom - mi.rcMonitor.top,
                    SWP_NOOWNERZORDER | SWP_FRAMECHANGED | SWP_SHOWWINDOW);
                m_isFullscreen = true;
                ResizeWebView();
            }
        } else {
            DWORD restoreStyle = (m_savedStyle ? m_savedStyle : WS_OVERLAPPEDWINDOW) & ~WS_MAXIMIZE;
            restoreStyle |= WS_OVERLAPPEDWINDOW | WS_VISIBLE;
            SetWindowLongPtrW(m_hwnd, GWL_STYLE, restoreStyle);
            SetWindowLongPtrW(m_hwnd, GWL_EXSTYLE, m_savedExStyle);
            SetWindowPlacement(m_hwnd, &m_savedPlacement);
            SetWindowPos(
                m_hwnd,
                m_isAlwaysOnTop ? HWND_TOPMOST : HWND_NOTOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOOWNERZORDER | SWP_FRAMECHANGED | SWP_SHOWWINDOW);
            m_isFullscreen = false;
            ResizeWebView();
        }
    }

    void ResizeWebView() {
        if (!m_controller || !m_hwnd) return;
        // Never shrink WebView2 bounds to 0x0 on minimize/hide — WebView2 suspends JS & WebMessage IPC when 0x0!
        if (IsIconic(m_hwnd) || m_trayActive) return;
        RECT bounds{};
        GetClientRect(m_hwnd, &bounds);
        if ((bounds.right - bounds.left) < 64 || (bounds.bottom - bounds.top) < 64) return;
        m_controller->put_Bounds(bounds);
    }

    void MinimizeToTray() {
        if (!m_hwnd || m_trayActive) return;
        if (IsIconic(m_hwnd)) {
            ShowWindow(m_hwnd, SW_RESTORE);
        }
        GetWindowRect(m_hwnd, &m_preTrayRect);
        m_preTrayExStyle = static_cast<DWORD>(GetWindowLongPtrW(m_hwnd, GWL_EXSTYLE));

        if (!m_trayIconVisible) {
            NOTIFYICONDATAW nid{};
            nid.cbSize = sizeof(nid);
            nid.hWnd = m_hwnd;
            nid.uID = 1;
            nid.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP;
            nid.uCallbackMessage = WM_APP_TRAY_ICON;
            nid.hIcon = LoadIconW(m_hInst, MAKEINTRESOURCEW(101));
            wcsncpy_s(nid.szTip, L"BananaLive / BananaDesk (Ativo em segundo plano)", _TRUNCATE);
            if (Shell_NotifyIconW(NIM_ADD, &nid)) {
                m_trayIconVisible = true;
            }
        }
        m_trayActive = true;

        // Park off-screen as a WS_EX_TOOLWINDOW instead of SW_HIDE!
        // Result: invisible on screen, removed from Taskbar & Alt-Tab, while WebView2 stays 100% VISIBLE & UNSUSPENDED
        // so WebMessage IPC (mouse/keyboard), DXGI video, and WASAPI audio NEVER freeze!
        DWORD toolEx = (m_preTrayExStyle | WS_EX_TOOLWINDOW) & ~WS_EX_APPWINDOW;
        SetWindowLongPtrW(m_hwnd, GWL_EXSTYLE, toolEx);
        int w = std::max(640, static_cast<int>(m_preTrayRect.right - m_preTrayRect.left));
        int h = std::max(400, static_cast<int>(m_preTrayRect.bottom - m_preTrayRect.top));
        SetWindowPos(
            m_hwnd,
            HWND_BOTTOM,
            -32000,
            -32000,
            w,
            h,
            SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_SHOWWINDOW);
        if (m_controller) {
            m_controller->put_IsVisible(TRUE);
        }
    }

    void RestoreFromTray() {
        if (!m_hwnd) return;
        bool wasTray = m_trayActive;
        RemoveTrayIcon();
        if (wasTray) {
            SetWindowLongPtrW(m_hwnd, GWL_EXSTYLE, m_preTrayExStyle);
            int w = std::max(640, static_cast<int>(m_preTrayRect.right - m_preTrayRect.left));
            int h = std::max(400, static_cast<int>(m_preTrayRect.bottom - m_preTrayRect.top));
            int x = m_preTrayRect.left;
            int y = m_preTrayRect.top;
            if (x < -10000 || y < -10000) {
                x = 120;
                y = 80;
            }
            SetWindowPos(
                m_hwnd,
                m_isAlwaysOnTop ? HWND_TOPMOST : HWND_TOP,
                x,
                y,
                w,
                h,
                SWP_FRAMECHANGED | SWP_SHOWWINDOW);
        }
        ShowWindow(m_hwnd, SW_SHOW);
        ShowWindow(m_hwnd, SW_RESTORE);
        SetForegroundWindow(m_hwnd);
        if (m_controller) {
            m_controller->put_IsVisible(TRUE);
        }
        ResizeWebView();
    }

    void RemoveTrayIcon() {
        m_trayActive = false;
        if (!m_trayIconVisible || !m_hwnd) return;
        NOTIFYICONDATAW nid{};
        nid.cbSize = sizeof(nid);
        nid.hWnd = m_hwnd;
        nid.uID = 1;
        Shell_NotifyIconW(NIM_DELETE, &nid);
        m_trayIconVisible = false;
    }

    void ShowTrayNotification(const std::wstring& title, const std::wstring& body, const std::wstring& tooltip, bool warning) {
        if (!m_hwnd) return;
        NOTIFYICONDATAW nid{};
        nid.cbSize = sizeof(nid);
        nid.hWnd = m_hwnd;
        nid.uID = 1;
        nid.uCallbackMessage = WM_APP_TRAY_ICON;
        nid.hIcon = LoadIconW(m_hInst, MAKEINTRESOURCEW(101));

        if (!m_trayIconVisible) {
            nid.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP;
            wcsncpy_s(nid.szTip, tooltip.empty() ? L"BananaLive / BananaDesk" : tooltip.c_str(), _TRUNCATE);
            if (Shell_NotifyIconW(NIM_ADD, &nid)) {
                m_trayIconVisible = true;
            }
        }

        nid.uFlags = NIF_TIP | NIF_INFO;
        wcsncpy_s(nid.szTip, tooltip.empty() ? L"BananaLive / BananaDesk (Ativo)" : tooltip.c_str(), _TRUNCATE);
        wcsncpy_s(nid.szInfoTitle, title.empty() ? L"BananaDesk" : title.c_str(), _TRUNCATE);
        wcsncpy_s(nid.szInfo, body.c_str(), _TRUNCATE);
        nid.dwInfoFlags = warning ? NIIF_WARNING : NIIF_INFO;
        Shell_NotifyIconW(NIM_MODIFY, &nid);
    }

    void ShowTrayMenu() {
        HMENU menu = CreatePopupMenu();
        if (!menu) return;
        AppendMenuW(menu, MF_STRING, ID_TRAY_OPEN, L"Abrir BananaLive / BananaDesk");
        AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);
        AppendMenuW(menu, MF_STRING, ID_TRAY_EXIT, L"Sair");
        POINT pt{};
        GetCursorPos(&pt);
        SetForegroundWindow(m_hwnd);
        TrackPopupMenu(menu, TPM_RIGHTBUTTON | TPM_BOTTOMALIGN, pt.x, pt.y, 0, m_hwnd, nullptr);
        PostMessageW(m_hwnd, WM_NULL, 0, 0);
        DestroyMenu(menu);
    }

    static LRESULT CALLBACK WndProcSetup(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
        if (msg == WM_NCCREATE) {
            auto* cs = reinterpret_cast<CREATESTRUCTW*>(lParam);
            auto* self = static_cast<MacacoAppWindow*>(cs->lpCreateParams);
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(self));
            SetWindowLongPtrW(hwnd, GWLP_WNDPROC, reinterpret_cast<LONG_PTR>(&MacacoAppWindow::WndProcThunk));
            self->m_hwnd = hwnd;
            return self->HandleMessage(msg, wParam, lParam);
        }
        return DefWindowProcW(hwnd, msg, wParam, lParam);
    }

    static LRESULT CALLBACK WndProcThunk(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
        auto* self = reinterpret_cast<MacacoAppWindow*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
        return self ? self->HandleMessage(msg, wParam, lParam) : DefWindowProcW(hwnd, msg, wParam, lParam);
    }

    LRESULT HandleMessage(UINT msg, WPARAM wParam, LPARAM lParam) {
        switch (msg) {
            case WM_SYSCOMMAND:
                // When MacacoDesk Host is active, intercept normal Minimize (_) and park in the non-suspended Tray
                // so Windows never iconic-minimizes the window and WebView2 IPC never freezes!
                if ((wParam & 0xFFF0) == SC_MINIMIZE && m_deskHostActive) {
                    MinimizeToTray();
                    return 0;
                }
                break;

            case WM_SETFOCUS:
                if (m_controller && !m_trayActive) {
                    m_controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
                }
                return 0;

            case WM_ACTIVATE:
                if (LOWORD(wParam) != WA_INACTIVE && m_controller && !m_trayActive) {
                    m_controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
                }
                break;

            case WM_SIZE:
                if (wParam != SIZE_MINIMIZED) {
                    ResizeWebView();
                }
                return 0;

            case WM_GETMINMAXINFO: {
                auto* mmi = reinterpret_cast<MINMAXINFO*>(lParam);
                mmi->ptMinTrackSize.x = 460;
                mmi->ptMinTrackSize.y = 300;
                return 0;
            }

            case WM_APP_AUDIO_STATUS: {
                auto* statusPtr = reinterpret_cast<std::wstring*>(lParam);
                if (statusPtr) {
                    if (m_webview) {
                        std::wstring ev = L"{\"event\":\"audio-status\",\"message\":\"" +
                                          json_mini::JsonEscape(*statusPtr) + L"\"}";
                        m_webview->PostWebMessageAsString(ev.c_str());
                    }
                    delete statusPtr;
                }
                return 0;
            }

            case WM_APP_POST_JSON: {
                auto* jsonPtr = reinterpret_cast<std::wstring*>(lParam);
                if (jsonPtr) {
                    if (m_webview) {
                        m_webview->PostWebMessageAsString(jsonPtr->c_str());
                    }
                    delete jsonPtr;
                }
                return 0;
            }

            case WM_APP_TRAY_ICON:
                if (lParam == WM_LBUTTONUP || lParam == WM_LBUTTONDBLCLK) {
                    RestoreFromTray();
                } else if (lParam == WM_RBUTTONUP || lParam == WM_CONTEXTMENU) {
                    ShowTrayMenu();
                }
                return 0;

            case WM_COMMAND:
                if (LOWORD(wParam) == ID_TRAY_OPEN) {
                    RestoreFromTray();
                    return 0;
                }
                if (LOWORD(wParam) == ID_TRAY_EXIT) {
                    RemoveTrayIcon();
                    DestroyWindow(m_hwnd);
                    return 0;
                }
                break;

            case WM_APP_CLOSE_NOW:
                DestroyWindow(m_hwnd);
                return 0;

            case WM_DESTROY:
                RemoveTrayIcon();
                m_deskInput.ReleaseAll();
                m_deskInput.SetKeepAwake(false);
                m_gameBoost.Restore(L"");
                if (m_dxgiService) {
                    m_dxgiService->Stop();
                    m_dxgiService.reset();
                }
                if (m_audioService) {
                    m_audioService->Stop();
                    m_audioService.reset();
                }
                m_videoSharedBuffer.Reset();
                m_sharedBuffer.Reset();
                m_webview.Reset();
                if (m_controller) {
                    m_controller->Close();
                    m_controller.Reset();
                }
                m_env.Reset();
                PostQuitMessage(0);
                return 0;
        }
        return DefWindowProcW(m_hwnd, msg, wParam, lParam);
    }

    HINSTANCE m_hInst = nullptr;
    HWND m_hwnd = nullptr;
    bool m_isFullscreen = false;
    bool m_isAlwaysOnTop = false;
    DWORD m_savedStyle = WS_OVERLAPPEDWINDOW;
    DWORD m_savedExStyle = 0;
    WINDOWPLACEMENT m_savedPlacement{sizeof(WINDOWPLACEMENT)};

    ComPtr<ICoreWebView2Environment> m_env;
    ComPtr<ICoreWebView2Controller> m_controller;
    ComPtr<ICoreWebView2> m_webview;
    ComPtr<ICoreWebView2SharedBuffer> m_sharedBuffer;
    ComPtr<ICoreWebView2SharedBuffer> m_videoSharedBuffer;
    std::unique_ptr<AudioLoopbackService> m_audioService;
    std::unique_ptr<DxgiCaptureService> m_dxgiService;
    macacodesk::MacacoDeskInputService m_deskInput;
    game_boost::GameBoostService m_gameBoost;
    bool m_deskSuppressEscape = false;
    bool m_deskHostActive = false;
    bool m_trayActive = false;
    bool m_trayIconVisible = false;
    bool m_startInTray = false;
    bool m_initialTrayApplied = false;
    RECT m_preTrayRect{120, 80, 1400, 860};
    DWORD m_preTrayExStyle = 0;
};

int WINAPI wWinMain(HINSTANCE hInstance, HINSTANCE, PWSTR lpCmdLine, int nCmdShow) {
    updater::CleanupOldBinary();
    perf_boost::DisableEcoQoSAndSetPriority(GetCurrentProcess(), NORMAL_PRIORITY_CLASS);
    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);

    bool startInTray = lpCmdLine && wcsstr(lpCmdLine, L"--tray") != nullptr;

    MacacoAppWindow app;
    if (!app.Create(hInstance, nCmdShow, startInTray)) {
        CoUninitialize();
        return 1;
    }

    MSG msg{};
    while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }

    CoUninitialize();
    return static_cast<int>(msg.wParam);
}
