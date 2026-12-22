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
#include <dxgi1_2.h>
#include <objbase.h>
#include <powrprof.h>
#include <shellapi.h>
#include <shlobj.h>
#include <tlhelp32.h>
#include <wrl/client.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <cstring>
#include <ctime>
#include <fstream>
#include <mutex>
#include <set>
#include <sstream>
#include <string>
#include <thread>
#include <unordered_set>
#include <vector>

namespace game_boost {

struct BoostConfig {
    bool highPerfPower = true;
    bool monitorGames = true;
    bool autoRestoreOnGameExit = true;
    bool cleanCacheOnActivate = true;
    std::string profileMode = "balanced"; // "balanced" | "ultra"
    std::vector<std::string> closeAppKeys;
};

struct BoostLogEntry {
    int64_t tsMs = 0;
    std::wstring level; // L"info", L"ok", L"warn"
    std::wstring message;
};

struct BoostStatus {
    bool active = false;
    bool powerPlanChanged = false;
    std::wstring activePowerPlanName;
    std::wstring detectedGame;
    bool monitorGames = true;
    bool autoRestoreOnGameExit = true;
    int closedAppsCount = 0;
    std::vector<BoostLogEntry> logs;
};

struct CleanCacheResult {
    int filesDeleted = 0;
    uint64_t freedBytes = 0;
};

struct TrimRamResult {
    int trimmedProcesses = 0;
    int freedMb = 0;
};

struct GpuOptimizeResult {
    bool appliedNative = false;
    bool openedPanel = false;
    std::wstring vendor;
    std::wstring message;
};

struct HardwareInfo {
    std::wstring cpuName;
    int cpuCores = 0;
    std::wstring gpuName;
    std::wstring gpuVendor; // L"nvidia", L"amd", L"intel", L"other"
    int gpuVramMb = 0;
    int ramTotalGb = 0;
    int ramUsagePct = 0;
    int ramSpeedMhz = 0;
    int ramMaxSpeedMhz = 0;
    int ramSticks = 0;
};

class GameBoostService {
public:
    GameBoostService() = default;

    ~GameBoostService() {
        Restore(L"BananaLab encerrado — estado normal restaurado.");
    }

    // Call once on app startup: recovers original power plan if the app closed unexpectedly while active.
    void StartupRecovery() {
        std::wstring savedGuid = ReadPersistedOriginalGuid();
        if (savedGuid.empty()) return;

        GUID g{};
        if (SUCCEEDED(CLSIDFromString(savedGuid.c_str(), &g))) {
            if (PowerSetActiveScheme(nullptr, &g) == ERROR_SUCCESS) {
                AddLog(L"ok", L"Recuperação automática: plano de energia original restaurado após fechamento anterior.");
            }
        }
        DeletePersistedGuid();
    }

    BoostStatus Activate(const BoostConfig& cfg) {
        std::lock_guard<std::mutex> lock(m_mutex);
        StopMonitorUnlocked();

        m_config = cfg;
        m_active = true;
        m_sawGameRunning = false;
        m_detectedGame.clear();
        m_boostedPids.clear();
        m_closedAppsCount = 0;

        AddLog(L"info", L"Ativando Modo Jogo — Whitelist de proteção ativa (Discord, Steam, NVIDIA, BananaLab).");

        // 0. Clean temporary & DirectX cache immediately on activation when enabled
        if (cfg.cleanCacheOnActivate) {
            CleanCacheResult cRes{};
            CleanCacheFilesOnly(cRes);
            if (cRes.filesDeleted > 0) {
                double mb = static_cast<double>(cRes.freedBytes) / (1024.0 * 1024.0);
                wchar_t mbBuf[64]{};
                swprintf_s(mbBuf, L"%.1f MB", mb);
                AddLog(L"ok", L"Cache limpo automaticamente (" + std::to_wstring(cRes.filesDeleted) +
                                  L" arquivos · " + std::wstring(mbBuf) + L" liberados).");
            }
        }

        // 1. Switch Power Plan safely with persisted original GUID for crash recovery
        if (cfg.highPerfPower) {
            if (!m_hasOriginalPowerGuid) {
                GUID* activeScheme = nullptr;
                if (PowerGetActiveScheme(nullptr, &activeScheme) == ERROR_SUCCESS && activeScheme) {
                    m_originalPowerGuid = *activeScheme;
                    m_hasOriginalPowerGuid = true;
                    LocalFree(activeScheme);
                    PersistOriginalGuid(m_originalPowerGuid);
                }
            }

            // Try Ultimate Performance first, then High Performance
            GUID ultimate{};
            GUID highPerf{};
            CLSIDFromString(L"{e9a42b02-d5df-448d-aa00-03f14749eb61}", &ultimate);
            CLSIDFromString(L"{8c5e7fda-e8bf-4a9a-9a85-a6e23a8c635c}", &highPerf);

            if (PowerSetActiveScheme(nullptr, &ultimate) == ERROR_SUCCESS) {
                m_powerPlanChanged = true;
                m_activePowerPlanName = L"Desempenho Máximo";
                AddLog(L"ok", L"Plano de energia alterado para Desempenho Máximo (original salvo para reversão).");
            } else if (PowerSetActiveScheme(nullptr, &highPerf) == ERROR_SUCCESS) {
                m_powerPlanChanged = true;
                m_activePowerPlanName = L"Alto Desempenho";
                AddLog(L"ok", L"Plano de energia alterado para Alto Desempenho (original salvo para reversão).");
            } else {
                m_powerPlanChanged = false;
                m_activePowerPlanName = L"Padrão do Windows";
                AddLog(L"warn", L"Não foi possível trocar o plano de energia neste PC (mantido o atual).");
            }
        } else {
            m_activePowerPlanName = GetCurrentPowerPlanFriendlyName();
        }

        // 2. Close only user-selected optional background apps (never anything on the fixed Whitelist!)
        if (!cfg.closeAppKeys.empty()) {
            bool valorantRunning = IsProcessRunning(L"valorant-win64-shipping.exe");
            int closed = CloseOptionalAppsUnlocked(cfg.closeAppKeys, valorantRunning);
            m_closedAppsCount = closed;
            if (closed > 0) {
                AddLog(L"ok", L"Encerrados " + std::to_wstring(closed) + L" processo(s) opcional(is) em segundo plano.");
            } else {
                AddLog(L"info", L"Nenhum dos apps opcionais selecionados estava aberto.");
            }
        }

        // 3. Start background game monitor (~3s) for CS2 and Valorant
        if (cfg.monitorGames) {
            m_stopMonitor.store(false);
            m_monitorThread = std::thread([this]() { MonitorLoop(); });
            AddLog(L"ok", L"Monitorando CS2 e Valorant a cada 3s (prioridade Alta — nunca Tempo Real).");
        }

        return BuildStatusUnlocked();
    }

    BoostStatus Restore(const std::wstring& reason = L"Modo normal restaurado pelo usuário.") {
        {
            std::lock_guard<std::mutex> lock(m_mutex);
            StopMonitorUnlocked();
            RestorePowerPlanUnlocked();
            m_active = false;
            m_sawGameRunning = false;
            m_detectedGame.clear();
            m_boostedPids.clear();
            m_activePowerPlanName = GetCurrentPowerPlanFriendlyName();
            if (!reason.empty()) {
                AddLog(L"ok", reason);
            }
            return BuildStatusUnlocked();
        }
    }

    BoostStatus GetStatus() {
        std::lock_guard<std::mutex> lock(m_mutex);
        if (m_activePowerPlanName.empty()) {
            m_activePowerPlanName = GetCurrentPowerPlanFriendlyName();
        }
        return BuildStatusUnlocked();
    }

    static bool OpenTaskManager() {
        HINSTANCE r = ShellExecuteW(nullptr, L"open", L"taskmgr.exe", nullptr, nullptr, SW_SHOWNORMAL);
        return reinterpret_cast<INT_PTR>(r) > 32;
    }

    // Safe cache cleanup: ONLY user %TEMP% (excluding our own boost state file) and DirectX shader cache (%LOCALAPPDATA%\D3DSCache).
    // Never touches system files, saves, or files currently in use.
    CleanCacheResult CleanSafeCache() {
        CleanCacheResult res{};
        CleanCacheFilesOnly(res);

        {
            std::lock_guard<std::mutex> lock(m_mutex);
            double mb = static_cast<double>(res.freedBytes) / (1024.0 * 1024.0);
            wchar_t mbBuf[64]{};
            swprintf_s(mbBuf, L"%.1f MB", mb);
            AddLog(L"ok", L"Cache temporário limpo: " + std::to_wstring(res.filesDeleted) +
                              L" arquivo(s) removidos (" + std::wstring(mbBuf) + L" liberados).");
        }
        return res;
    }

    static bool OpenGpuControlPanel(const std::wstring& vendor) {
        if (vendor == L"nvidia") {
            HINSTANCE r = ShellExecuteW(nullptr, L"open", L"nvcplui.exe", nullptr, nullptr, SW_SHOWNORMAL);
            if (reinterpret_cast<INT_PTR>(r) > 32) return true;
            r = ShellExecuteW(
                nullptr,
                L"open",
                L"explorer.exe",
                L"shell:AppsFolder\\NVIDIACorp.NVIDIAControlPanel_56jybvy8sckqj!NVIDIACorp.NVIDIAControlPanel",
                nullptr,
                SW_SHOWNORMAL);
            return reinterpret_cast<INT_PTR>(r) > 32;
        }
        if (vendor == L"amd") {
            const wchar_t* amdPaths[] = {
                L"C:\\Program Files\\AMD\\CNext\\CNext\\RadeonSoftware.exe",
                L"C:\\Program Files\\AMD\\CNext\\CNext\\CNCmd.exe",
            };
            for (const wchar_t* p : amdPaths) {
                if (GetFileAttributesW(p) != INVALID_FILE_ATTRIBUTES) {
                    HINSTANCE r = ShellExecuteW(nullptr, L"open", p, nullptr, nullptr, SW_SHOWNORMAL);
                    if (reinterpret_cast<INT_PTR>(r) > 32) return true;
                }
            }
            HINSTANCE r = ShellExecuteW(
                nullptr,
                L"open",
                L"explorer.exe",
                L"shell:AppsFolder\\AdvancedMicroDevicesInc-2.AMDRadeonSoftware_0a9344xs7nr4m!AMDRadeonSoftware",
                nullptr,
                SW_SHOWNORMAL);
            return reinterpret_cast<INT_PTR>(r) > 32;
        }
        return false;
    }

    // Applies official driver-level GPU settings via NVAPI DRS (NVIDIA) or opens AMD Adrenalin.
    // 100% safe for VAC & Vanguard (never touches game files or memory).
    GpuOptimizeResult OptimizeGpu(const std::string& mode) {
        GpuOptimizeResult out{};
        auto hw = ReadHardwareInfo();
        out.vendor = hw.gpuVendor;
        const bool isUltra = (mode == "ultra");

        if (hw.gpuVendor == L"nvidia") {
            if (ApplyNvidiaDrsProfile(isUltra)) {
                out.appliedNative = true;
                out.message = isUltra
                                  ? L"Perfil NVIDIA Ultra FPS aplicado no driver (Energia Máxima, Baixa Latência Ultra, Textura Alto Desempenho, V-Sync Off)."
                                  : L"Perfil NVIDIA Equilibrado aplicado no driver (Energia Máxima, Baixa Latência On, Textura Desempenho, V-Sync Off).";
                std::lock_guard<std::mutex> lock(m_mutex);
                AddLog(L"ok", out.message);
                return out;
            }
            out.openedPanel = OpenGpuControlPanel(L"nvidia");
            out.message = out.openedPanel
                              ? L"Painel de Controle NVIDIA aberto! Aplique Energia: Desempenho Máximo e Baixa Latência: Ligado."
                              : L"Driver NVIDIA detectado. Abra o Painel NVIDIA para aplicar Desempenho Máximo e Baixa Latência.";
            std::lock_guard<std::mutex> lock(m_mutex);
            AddLog(L"info", out.message);
            return out;
        }

        if (hw.gpuVendor == L"amd") {
            out.openedPanel = OpenGpuControlPanel(L"amd");
            out.message = out.openedPanel
                              ? L"AMD Adrenalin aberto! Ative Anti-Lag, Filtragem de Textura em Desempenho e ajuste Nitidez conforme o perfil."
                              : L"Placa AMD detectada. Abra o AMD Software: Adrenalin e ative Anti-Lag + Filtragem em Desempenho.";
            std::lock_guard<std::mutex> lock(m_mutex);
            AddLog(L"info", out.message);
            return out;
        }

        out.message = L"Placa integrada/genérica detectada — o Modo Jogo já prioriza CPU e energia sem mexer na GPU.";
        std::lock_guard<std::mutex> lock(m_mutex);
        AddLog(L"info", out.message);
        return out;
    }

    // Safe RAM trim: asks non-whitelisted background processes to release idle working set pages.
    TrimRamResult TrimIdleRam() {
        TrimRamResult res{};
        MEMORYSTATUSEX before{};
        before.dwLength = sizeof(before);
        GlobalMemoryStatusEx(&before);

        DWORD selfPid = GetCurrentProcessId();
        HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if (snap != INVALID_HANDLE_VALUE) {
            PROCESSENTRY32W pe{};
            pe.dwSize = sizeof(pe);
            if (Process32FirstW(snap, &pe)) {
                do {
                    if (pe.th32ProcessID == selfPid || pe.th32ProcessID <= 4) continue;
                    if (IsWhitelistedProcess(pe.szExeFile)) continue;
                    HANDLE hProc = OpenProcess(PROCESS_SET_QUOTA | PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pe.th32ProcessID);
                    if (hProc) {
                        if (SetProcessWorkingSetSizeEx(hProc, static_cast<SIZE_T>(-1), static_cast<SIZE_T>(-1), 0)) {
                            ++res.trimmedProcesses;
                        }
                        CloseHandle(hProc);
                    }
                } while (Process32NextW(snap, &pe));
            }
            CloseHandle(snap);
        }

        Sleep(150);
        MEMORYSTATUSEX after{};
        after.dwLength = sizeof(after);
        GlobalMemoryStatusEx(&after);
        if (after.ullAvailPhys > before.ullAvailPhys) {
            res.freedMb = static_cast<int>((after.ullAvailPhys - before.ullAvailPhys) / (1024ULL * 1024ULL));
        }

        {
            std::lock_guard<std::mutex> lock(m_mutex);
            AddLog(L"ok", L"RAM otimizada (" + std::to_wstring(res.trimmedProcesses) +
                              L" processos, ~" + std::to_wstring(res.freedMb) + L" MB liberados).");
        }
        return res;
    }

    static HardwareInfo ReadHardwareInfo() {
        HardwareInfo info{};

        // 1. CPU Name (read-only registry hardware description)
        wchar_t cpuBuf[256]{};
        DWORD cpuSize = sizeof(cpuBuf);
        if (RegGetValueW(
                HKEY_LOCAL_MACHINE,
                L"HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0",
                L"ProcessorNameString",
                RRF_RT_REG_SZ,
                nullptr,
                cpuBuf,
                &cpuSize) == ERROR_SUCCESS) {
            info.cpuName = TrimWide(cpuBuf);
        } else {
            info.cpuName = L"Processador x64";
        }
        SYSTEM_INFO si{};
        GetNativeSystemInfo(&si);
        info.cpuCores = static_cast<int>(si.dwNumberOfProcessors);

        // 2. GPU Name + VRAM via DXGI (largest dedicated VRAM hardware adapter)
        Microsoft::WRL::ComPtr<IDXGIFactory1> factory;
        if (SUCCEEDED(CreateDXGIFactory1(__uuidof(IDXGIFactory1), reinterpret_cast<void**>(factory.GetAddressOf())))) {
            SIZE_T bestVram = 0;
            for (UINT i = 0;; ++i) {
                Microsoft::WRL::ComPtr<IDXGIAdapter1> adapter;
                if (factory->EnumAdapters1(i, &adapter) == DXGI_ERROR_NOT_FOUND) break;
                DXGI_ADAPTER_DESC1 desc{};
                if (SUCCEEDED(adapter->GetDesc1(&desc))) {
                    if (desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE) continue;
                    if (info.gpuName.empty() || desc.DedicatedVideoMemory > bestVram) {
                        bestVram = desc.DedicatedVideoMemory;
                        info.gpuName = TrimWide(desc.Description);
                        info.gpuVramMb = static_cast<int>(desc.DedicatedVideoMemory / (1024ULL * 1024ULL));
                        if (desc.VendorId == 0x10DE) info.gpuVendor = L"nvidia";
                        else if (desc.VendorId == 0x1002 || desc.VendorId == 0x1022) info.gpuVendor = L"amd";
                        else if (desc.VendorId == 0x8086) info.gpuVendor = L"intel";
                        else info.gpuVendor = L"other";
                    }
                }
            }
        }
        if (info.gpuName.empty()) {
            info.gpuName = L"GPU padrão do Windows";
            info.gpuVendor = L"other";
        }

        // 3. RAM Total & Live Usage via GlobalMemoryStatusEx
        MEMORYSTATUSEX ms{};
        ms.dwLength = sizeof(ms);
        if (GlobalMemoryStatusEx(&ms)) {
            double gb = static_cast<double>(ms.ullTotalPhys) / (1024.0 * 1024.0 * 1024.0);
            info.ramTotalGb = static_cast<int>(gb + 0.5);
            info.ramUsagePct = static_cast<int>(ms.dwMemoryLoad);
        }

        // 4. RAM Current Speed (MHz) via SMBIOS Type 17 (read-only firmware table, 0ms, no BIOS changes)
        ReadSmbiosRamSpeed(info.ramSpeedMhz, info.ramMaxSpeedMhz, info.ramSticks);

        return info;
    }

    // Fixed inviolable whitelist (lowercase without or with .exe)
    static bool IsWhitelistedProcess(const std::wstring& exeName) {
        std::wstring low = ToLowerWide(exeName);
        if (low.size() > 4 && low.rfind(L".exe") == low.size() - 4) {
            low.resize(low.size() - 4);
        }

        static const std::unordered_set<std::wstring> kWhitelist = {
            // Mandatory user-specified apps & services
            L"discord",
            L"discordptb",
            L"discordcanary",
            L"steam",
            L"steamwebhelper",
            L"steamservice",
            L"macacolive",
            L"bananalive",
            L"bananalab",
            L"cs2",
            L"valorant-win64-shipping",
            L"audiodg",
            L"explorer",
            L"dwm",
            L"nvcontainer",
            L"nvdisplay.container",
            L"nvidia share",
            L"nvidia web helper",
            L"nvtelemetrycontainer",
            // WebView2 runtime used by BananaLab itself
            L"msedgewebview2",
            // Critical Windows OS processes
            L"system",
            L"registry",
            L"smss",
            L"csrss",
            L"wininit",
            L"winlogon",
            L"services",
            L"lsass",
            L"svchost",
            L"sihost",
            L"ctfmon",
            L"taskmgr",
            L"taskhostw",
            L"fontdrvhost",
            L"runtimebroker",
            L"searchhost",
            L"startmenuexperiencehost",
            L"shellexperiencehost",
            L"securityhealthservice",
            L"securityhealthsystray",
            L"msmpeng",
            L"nissrv",
            L"vgc",
            L"vgtray",
        };
        if (kWhitelist.count(low) > 0) return true;
        // Also protect renamed copies like "bananalive (1)" or "bananalab_v230"
        if (low.rfind(L"bananalive", 0) == 0 ||
            low.rfind(L"bananalab", 0) == 0 ||
            low.rfind(L"macacolive", 0) == 0) {
            return true;
        }
        return false;
    }

private:
    static void CleanCacheFilesOnly(CleanCacheResult& res) {
        wchar_t tmp[MAX_PATH]{};
        DWORD len = GetTempPathW(MAX_PATH, tmp);
        if (len > 0 && len < MAX_PATH) {
            CleanDirectorySafe(std::wstring(tmp, len), res, 0, L"bananalab_boost_state.txt");
        }

        PWSTR localApp = nullptr;
        if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, nullptr, &localApp)) && localApp) {
            std::wstring d3dCache = std::wstring(localApp) + L"\\D3DSCache";
            CoTaskMemFree(localApp);
            if (GetFileAttributesW(d3dCache.c_str()) != INVALID_FILE_ATTRIBUTES) {
                CleanDirectorySafe(d3dCache, res, 0, L"");
            }
        }
    }

    // Dynamic NVAPI DRS loader — zero external SDK/DLL requirement, gracefully falls back if unavailable.
    static bool ApplyNvidiaDrsProfile(bool ultraMode) {
        HMODULE hNv = LoadLibraryW(L"nvapi64.dll");
        if (!hNv) return false;

        using QueryInterfaceFn = void*(__cdecl*)(uint32_t);
        auto query = reinterpret_cast<QueryInterfaceFn>(GetProcAddress(hNv, "nvapi_QueryInterface"));
        if (!query) {
            FreeLibrary(hNv);
            return false;
        }

        using InitFn = int(__cdecl*)();
        using CreateSessionFn = int(__cdecl*)(void**);
        using LoadSettingsFn = int(__cdecl*)(void*);
        using GetBaseProfileFn = int(__cdecl*)(void*, void**);
        using SetSettingFn = int(__cdecl*)(void*, void*, void*);
        using SaveSettingsFn = int(__cdecl*)(void*);
        using DestroySessionFn = int(__cdecl*)(void*);

        auto fnInit = reinterpret_cast<InitFn>(query(0x0150E828));
        auto fnCreate = reinterpret_cast<CreateSessionFn>(query(0x0694D52E));
        auto fnLoad = reinterpret_cast<LoadSettingsFn>(query(0x375DBD6B));
        auto fnGetBase = reinterpret_cast<GetBaseProfileFn>(query(0xDA8466A0));
        auto fnSet = reinterpret_cast<SetSettingFn>(query(0x577DD202));
        auto fnSave = reinterpret_cast<SaveSettingsFn>(query(0xFCBC7E14));
        auto fnDestroy = reinterpret_cast<DestroySessionFn>(query(0xDAD9CFF8));

        if (!fnInit || !fnCreate || !fnLoad || !fnGetBase || !fnSet || !fnSave || !fnDestroy) {
            FreeLibrary(hNv);
            return false;
        }

        bool ok = false;
        if (fnInit() == 0) {
            void* hSession = nullptr;
            void* hProfile = nullptr;
            if (fnCreate(&hSession) == 0 && hSession) {
                if (fnLoad(hSession) == 0 && fnGetBase(hSession, &hProfile) == 0 && hProfile) {
                    // NVDRS_SETTING_V1 layout (4108 bytes on x64, version = sizeof | (1 << 16))
                    #pragma pack(push, 8)
                    struct NvDrsSettingV1 {
                        uint32_t version;
                        uint16_t settingName[2048];
                        uint32_t settingId;
                        uint32_t settingType;      // 0 = DWORD
                        uint32_t settingLocation;  // 0 = current profile
                        uint32_t isCurrentPredefined;
                        uint32_t isPredefinedValid;
                        uint32_t u32PredefinedValue;
                        uint32_t u32CurrentValue;
                    };
                    #pragma pack(pop)

                    auto setDword = [&](uint32_t settingId, uint32_t value) {
                        NvDrsSettingV1 s{};
                        s.version = static_cast<uint32_t>(sizeof(NvDrsSettingV1)) | (1u << 16);
                        s.settingId = settingId;
                        s.settingType = 0; // NVDRS_DWORD_TYPE
                        s.u32CurrentValue = value;
                        fnSet(hSession, hProfile, &s);
                    };

                    // Power Management Mode: Prefer Maximum Performance (1)
                    setDword(0x1057EB71u, 1u);
                    // Low Latency Mode (Max Prerendered Frames / Ultra): 1 = On, 2 = Ultra
                    setDword(0x007BA09Eu, ultraMode ? 2u : 1u);
                    // Texture Filtering Quality: 10 = Performance, 20 = High Performance
                    setDword(0x00CE2691u, ultraMode ? 20u : 10u);
                    // Vertical Sync: Force Off (0x08416747)
                    setDword(0x00A879CFu, 0x08416747u);

                    if (fnSave(hSession) == 0) {
                        ok = true;
                    }
                }
                fnDestroy(hSession);
            }
        }

        FreeLibrary(hNv);
        return ok;
    }

    static void CleanDirectorySafe(
        const std::wstring& dir,
        CleanCacheResult& out,
        int depth,
        const std::wstring& skipFileName) {
        if (depth > 3) return;
        std::wstring base = dir;
        while (!base.empty() && (base.back() == L'\\' || base.back() == L'/')) base.pop_back();
        if (base.empty()) return;

        WIN32_FIND_DATAW fd{};
        HANDLE hFind = FindFirstFileW((base + L"\\*").c_str(), &fd);
        if (hFind == INVALID_HANDLE_VALUE) return;

        do {
            std::wstring name(fd.cFileName);
            if (name == L"." || name == L"..") continue;
            if (!skipFileName.empty() && ToLowerWide(name) == ToLowerWide(skipFileName)) continue;

            std::wstring full = base + L"\\" + name;
            if (fd.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) continue;

            if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) {
                CleanDirectorySafe(full, out, depth + 1, L"");
                RemoveDirectoryW(full.c_str()); // only succeeds if empty
            } else {
                uint64_t fsize = (static_cast<uint64_t>(fd.nFileSizeHigh) << 32) | fd.nFileSizeLow;
                if (DeleteFileW(full.c_str())) {
                    ++out.filesDeleted;
                    out.freedBytes += fsize;
                }
            }
        } while (FindNextFileW(hFind, &fd));

        FindClose(hFind);
    }

    static std::wstring ToLowerWide(std::wstring s) {
        for (auto& c : s) c = static_cast<wchar_t>(towlower(c));
        return s;
    }

    static std::wstring TrimWide(const std::wstring& s) {
        size_t a = 0;
        while (a < s.size() && (s[a] == L' ' || s[a] == L'\t' || s[a] == L'\r' || s[a] == L'\n')) ++a;
        size_t b = s.size();
        while (b > a && (s[b - 1] == L' ' || s[b - 1] == L'\t' || s[b - 1] == L'\r' || s[b - 1] == L'\n')) --b;
        return s.substr(a, b - a);
    }

    static int64_t NowMs() {
        return std::chrono::duration_cast<std::chrono::milliseconds>(
                   std::chrono::system_clock::now().time_since_epoch())
            .count();
    }

    static std::wstring GetStateFilePath() {
        wchar_t tmp[MAX_PATH]{};
        DWORD len = GetTempPathW(MAX_PATH, tmp);
        if (len == 0 || len >= MAX_PATH) return L"";
        return std::wstring(tmp, len) + L"bananalab_boost_state.txt";
    }

    static void PersistOriginalGuid(const GUID& g) {
        std::wstring path = GetStateFilePath();
        if (path.empty()) return;
        wchar_t guidStr[64]{};
        if (StringFromGUID2(g, guidStr, 64) <= 0) return;
        HANDLE h = CreateFileW(path.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
        if (h == INVALID_HANDLE_VALUE) return;
        int utf8Len = WideCharToMultiByte(CP_UTF8, 0, guidStr, -1, nullptr, 0, nullptr, nullptr);
        if (utf8Len > 1) {
            std::string utf8(static_cast<size_t>(utf8Len - 1), '\0');
            WideCharToMultiByte(CP_UTF8, 0, guidStr, -1, utf8.data(), utf8Len - 1, nullptr, nullptr);
            DWORD written = 0;
            WriteFile(h, utf8.data(), static_cast<DWORD>(utf8.size()), &written, nullptr);
        }
        CloseHandle(h);
    }

    static std::wstring ReadPersistedOriginalGuid() {
        std::wstring path = GetStateFilePath();
        if (path.empty()) return L"";
        HANDLE h = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
        if (h == INVALID_HANDLE_VALUE) return L"";
        char buf[128]{};
        DWORD readBytes = 0;
        BOOL ok = ReadFile(h, buf, sizeof(buf) - 1, &readBytes, nullptr);
        CloseHandle(h);
        if (!ok || readBytes == 0) return L"";
        std::string s(buf, readBytes);
        int wLen = MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), nullptr, 0);
        if (wLen <= 0) return L"";
        std::wstring w(static_cast<size_t>(wLen), L'\0');
        MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), w.data(), wLen);
        return TrimWide(w);
    }

    static void DeletePersistedGuid() {
        std::wstring path = GetStateFilePath();
        if (!path.empty()) DeleteFileW(path.c_str());
    }

    static std::wstring GetCurrentPowerPlanFriendlyName() {
        GUID* active = nullptr;
        if (PowerGetActiveScheme(nullptr, &active) != ERROR_SUCCESS || !active) {
            return L"Padrão do Windows";
        }
        DWORD bufSize = 0;
        std::wstring name = L"Padrão do Windows";
        if (PowerReadFriendlyName(nullptr, active, nullptr, nullptr, nullptr, &bufSize) == ERROR_SUCCESS && bufSize > 0 && bufSize < 2048) {
            std::vector<BYTE> buf(bufSize, 0);
            if (PowerReadFriendlyName(nullptr, active, nullptr, nullptr, buf.data(), &bufSize) == ERROR_SUCCESS) {
                name = reinterpret_cast<const wchar_t*>(buf.data());
            }
        }
        LocalFree(active);
        return name;
    }

    static bool IsProcessRunning(const std::wstring& targetLowerExe) {
        HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if (snap == INVALID_HANDLE_VALUE) return false;
        PROCESSENTRY32W pe{};
        pe.dwSize = sizeof(pe);
        bool found = false;
        if (Process32FirstW(snap, &pe)) {
            do {
                if (ToLowerWide(pe.szExeFile) == targetLowerExe) {
                    found = true;
                    break;
                }
            } while (Process32NextW(snap, &pe));
        }
        CloseHandle(snap);
        return found;
    }

    static void CloseWindowsForPid(DWORD pid) {
        struct EnumCtx {
            DWORD targetPid;
        } ctx{pid};
        EnumWindows(
            [](HWND hwnd, LPARAM lp) -> BOOL {
                auto* c = reinterpret_cast<EnumCtx*>(lp);
                DWORD wPid = 0;
                GetWindowThreadProcessId(hwnd, &wPid);
                if (wPid == c->targetPid && IsWindowVisible(hwnd)) {
                    PostMessageW(hwnd, WM_CLOSE, 0, 0);
                }
                return TRUE;
            },
            reinterpret_cast<LPARAM>(&ctx));
    }

    int CloseOptionalAppsUnlocked(const std::vector<std::string>& keys, bool valorantRunning) {
        std::unordered_set<std::wstring> targets;
        for (const auto& k : keys) {
            if (k == "chrome") {
                targets.insert(L"chrome.exe");
            } else if (k == "edge") {
                // Only Edge browser, NEVER msedgewebview2.exe!
                targets.insert(L"msedge.exe");
            } else if (k == "opera") {
                targets.insert(L"opera.exe");
                targets.insert(L"opera_gx.exe");
            } else if (k == "brave_firefox") {
                targets.insert(L"brave.exe");
                targets.insert(L"firefox.exe");
            } else if (k == "spotify") {
                targets.insert(L"spotify.exe");
            } else if (k == "onedrive") {
                targets.insert(L"onedrive.exe");
            } else if (k == "launchers") {
                targets.insert(L"epicgameslauncher.exe");
                targets.insert(L"battle.net.exe");
            } else if (k == "riot_client") {
                if (valorantRunning) {
                    AddLog(L"warn", L"Riot Client mantido aberto porque Valorant está em execução.");
                } else {
                    targets.insert(L"riotclientservices.exe");
                    targets.insert(L"riotclientux.exe");
                    targets.insert(L"riotclientuxrender.exe");
                }
            } else if (k == "teams") {
                targets.insert(L"ms-teams.exe");
                targets.insert(L"teams.exe");
            } else if (k == "wallpaper_engine") {
                targets.insert(L"wallpaper32.exe");
                targets.insert(L"wallpaper64.exe");
            }
        }

        if (targets.empty()) return 0;

        DWORD selfPid = GetCurrentProcessId();
        std::vector<std::pair<DWORD, std::wstring>> toClose;

        HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if (snap == INVALID_HANDLE_VALUE) return 0;

        PROCESSENTRY32W pe{};
        pe.dwSize = sizeof(pe);
        if (Process32FirstW(snap, &pe)) {
            do {
                if (pe.th32ProcessID == selfPid || pe.th32ProcessID <= 4) continue;
                std::wstring low = ToLowerWide(pe.szExeFile);
                if (targets.count(low) == 0) continue;
                // Double-check inviolable whitelist
                if (IsWhitelistedProcess(low)) continue;
                toClose.emplace_back(pe.th32ProcessID, pe.szExeFile);
            } while (Process32NextW(snap, &pe));
        }
        CloseHandle(snap);

        if (toClose.empty()) return 0;

        for (const auto& item : toClose) {
            CloseWindowsForPid(item.first);
        }
        Sleep(350);

        int closedCount = 0;
        for (const auto& item : toClose) {
            HANDLE hProc = OpenProcess(PROCESS_TERMINATE | SYNCHRONIZE, FALSE, item.first);
            if (!hProc) continue;
            if (WaitForSingleObject(hProc, 0) == WAIT_OBJECT_0) {
                ++closedCount;
            } else if (TerminateProcess(hProc, 0)) {
                ++closedCount;
            }
            CloseHandle(hProc);
        }
        return closedCount;
    }

    void RestorePowerPlanUnlocked() {
        if (m_hasOriginalPowerGuid) {
            PowerSetActiveScheme(nullptr, &m_originalPowerGuid);
            m_hasOriginalPowerGuid = false;
            m_powerPlanChanged = false;
        } else {
            std::wstring saved = ReadPersistedOriginalGuid();
            if (!saved.empty()) {
                GUID g{};
                if (SUCCEEDED(CLSIDFromString(saved.c_str(), &g))) {
                    PowerSetActiveScheme(nullptr, &g);
                }
            }
            m_powerPlanChanged = false;
        }
        DeletePersistedGuid();
    }

    void StopMonitorUnlocked() {
        m_stopMonitor.store(true);
        if (m_monitorThread.joinable()) {
            // Release lock while joining to avoid deadlock with MonitorLoop
            std::thread t = std::move(m_monitorThread);
            m_mutex.unlock();
            t.join();
            m_mutex.lock();
        }
    }

    void MonitorLoop() {
        while (!m_stopMonitor.load()) {
            for (int i = 0; i < 30 && !m_stopMonitor.load(); ++i) {
                Sleep(100);
            }
            if (m_stopMonitor.load()) break;

            std::vector<std::pair<DWORD, std::wstring>> runningGames;
            HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if (snap != INVALID_HANDLE_VALUE) {
                PROCESSENTRY32W pe{};
                pe.dwSize = sizeof(pe);
                if (Process32FirstW(snap, &pe)) {
                    do {
                        std::wstring low = ToLowerWide(pe.szExeFile);
                        if (low == L"cs2.exe") {
                            runningGames.emplace_back(pe.th32ProcessID, L"CS2");
                        } else if (low == L"valorant-win64-shipping.exe") {
                            runningGames.emplace_back(pe.th32ProcessID, L"Valorant");
                        }
                    } while (Process32NextW(snap, &pe));
                }
                CloseHandle(snap);
            }

            std::lock_guard<std::mutex> lock(m_mutex);
            if (!m_active || m_stopMonitor.load()) break;

            if (!runningGames.empty()) {
                m_sawGameRunning = true;
                m_detectedGame = runningGames[0].second;
                for (const auto& g : runningGames) {
                    if (m_boostedPids.insert(g.first).second) {
                        HANDLE hProc = OpenProcess(PROCESS_SET_INFORMATION | PROCESS_QUERY_LIMITED_INFORMATION, FALSE, g.first);
                        if (hProc) {
                            // HIGH_PRIORITY_CLASS only — NEVER REALTIME_PRIORITY_CLASS!
                            if (SetPriorityClass(hProc, HIGH_PRIORITY_CLASS)) {
                                AddLog(L"ok", g.second + L" detectado (PID " + std::to_wstring(g.first) + L") — prioridade de CPU ajustada para Alta.");
                            }
                            CloseHandle(hProc);
                        }
                    }
                }
            } else if (m_sawGameRunning && m_config.autoRestoreOnGameExit) {
                std::wstring prevGame = m_detectedGame.empty() ? L"Jogo" : m_detectedGame;
                RestorePowerPlanUnlocked();
                m_active = false;
                m_sawGameRunning = false;
                m_detectedGame.clear();
                m_boostedPids.clear();
                m_activePowerPlanName = GetCurrentPowerPlanFriendlyName();
                AddLog(L"ok", prevGame + L" encerrado — plano de energia original restaurado automaticamente.");
                m_stopMonitor.store(true);
                break;
            } else {
                m_detectedGame.clear();
            }
        }
    }

    static void ReadSmbiosRamSpeed(int& outCurrentMhz, int& outMaxMhz, int& outSticks) {
        outCurrentMhz = 0;
        outMaxMhz = 0;
        outSticks = 0;

        UINT needed = GetSystemFirmwareTable('RSMB', 0, nullptr, 0);
        if (needed == 0 || needed > 4 * 1024 * 1024) return;
        std::vector<uint8_t> buf(needed);
        if (GetSystemFirmwareTable('RSMB', 0, buf.data(), needed) != needed) return;
        if (needed < 8) return;

        // RawSMBIOSData header is 8 bytes: Used20CallingMethod(1), Major(1), Minor(1), DmiRevision(1), Length(4)
        uint32_t tableLen = 0;
        std::memcpy(&tableLen, buf.data() + 4, sizeof(uint32_t));
        size_t pos = 8;
        size_t end = std::min(buf.size(), pos + static_cast<size_t>(tableLen));

        while (pos + 4 <= end) {
            uint8_t type = buf[pos];
            uint8_t len = buf[pos + 1];
            if (len < 4 || pos + len > end) break;

            // SMBIOS Type 17: Memory Device
            if (type == 17 && len >= 0x17) {
                uint16_t sizeField = 0;
                std::memcpy(&sizeField, buf.data() + pos + 0x0C, sizeof(uint16_t));
                bool populated = (sizeField != 0 && sizeField != 0xFFFF);
                if (populated) {
                    ++outSticks;
                    uint16_t maxSpd = 0;
                    std::memcpy(&maxSpd, buf.data() + pos + 0x15, sizeof(uint16_t));
                    uint32_t speedVal = (maxSpd != 0xFFFF) ? maxSpd : 0;

                    uint32_t cfgSpd = 0;
                    if (len >= 0x22) {
                        uint16_t c16 = 0;
                        std::memcpy(&c16, buf.data() + pos + 0x20, sizeof(uint16_t));
                        if (c16 != 0 && c16 != 0xFFFF) cfgSpd = c16;
                    }
                    if (len >= 0x5C && cfgSpd == 0) {
                        uint32_t extCfg = 0;
                        std::memcpy(&extCfg, buf.data() + pos + 0x58, sizeof(uint32_t));
                        if (extCfg > 0 && extCfg < 30000) cfgSpd = extCfg;
                    }

                    int cur = static_cast<int>(cfgSpd > 0 ? cfgSpd : speedVal);
                    int mx = static_cast<int>(speedVal > 0 ? speedVal : cfgSpd);
                    if (cur > 0 && (outCurrentMhz == 0 || cur < outCurrentMhz)) {
                        outCurrentMhz = cur;
                    }
                    if (mx > outMaxMhz) {
                        outMaxMhz = mx;
                    }
                }
            }

            // Skip formatted area + unformatted double-null-terminated string set
            size_t next = pos + len;
            while (next + 1 < end && !(buf[next] == 0 && buf[next + 1] == 0)) {
                ++next;
            }
            pos = next + 2;
            if (type == 127) break; // End-of-table
        }
    }

    void AddLog(const std::wstring& level, const std::wstring& message) {
        m_logs.push_back({NowMs(), level, message});
        if (m_logs.size() > 60) {
            m_logs.erase(m_logs.begin(), m_logs.begin() + static_cast<ptrdiff_t>(m_logs.size() - 60));
        }
    }

    BoostStatus BuildStatusUnlocked() const {
        BoostStatus s{};
        s.active = m_active;
        s.powerPlanChanged = m_powerPlanChanged;
        s.activePowerPlanName = m_activePowerPlanName;
        s.detectedGame = m_detectedGame;
        s.monitorGames = m_config.monitorGames;
        s.autoRestoreOnGameExit = m_config.autoRestoreOnGameExit;
        s.closedAppsCount = m_closedAppsCount;
        s.logs = m_logs;
        return s;
    }

    mutable std::mutex m_mutex;
    BoostConfig m_config{};
    bool m_active = false;
    bool m_powerPlanChanged = false;
    bool m_hasOriginalPowerGuid = false;
    GUID m_originalPowerGuid{};
    std::wstring m_activePowerPlanName;
    bool m_sawGameRunning = false;
    std::wstring m_detectedGame;
    std::set<DWORD> m_boostedPids;
    int m_closedAppsCount = 0;
    std::vector<BoostLogEntry> m_logs;
    std::atomic<bool> m_stopMonitor{true};
    std::thread m_monitorThread;
};

} // namespace game_boost
