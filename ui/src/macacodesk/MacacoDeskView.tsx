import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardCopy,
  ClipboardPaste,
  Clock,
  Copy,
  Download,
  Eye,
  EyeOff,
  Globe,
  Hand,
  Headset,
  History,
  Keyboard,
  Laptop,
  LoaderCircle,
  Lock,
  LogOut,
  Maximize2,
  Minimize2,
  Monitor,
  MousePointer,
  MousePointerClick,
  Pause,
  Pin,
  PinOff,
  Play,
  Power,
  RefreshCw,
  RotateCw,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  TriangleAlert,
  Upload,
  Volume2,
  VolumeX,
  Wifi,
  X,
  ZoomIn,
} from 'lucide-react';
import { deskBridge } from './deskBridge';
import { DESK_APP_VERSION, MacacoDeskClient, MacacoDeskHost } from './deskEngine';
import {
  acquireAccountDeskBus,
  formatSupportCode,
  generateSupportCode,
  getOrCreateDeskDeviceId,
  loadAccessLog,
  loadClientPreset,
  loadDeskHostPrefs,
  loadDeskTurnConfig,
  loadSavedDevicePins,
  loadTrustedDevices,
  normalizeSupportCodeDigits,
  saveClientPreset,
  saveDeskHostPrefs,
  saveDeskTurnConfig,
  saveDevicePin,
  setDeviceRevoked,
} from './deskSignaling';
import {
  DESK_PRESETS,
  type DeskAccessLogEntry,
  type DeskAudioOption,
  type DeskConnectStage,
  type DeskFileProgress,
  type DeskHostSessionInfo,
  type DeskMonitorInfo,
  type DeskOnlineHost,
  type DeskPresetKey,
  type DeskStats,
  type DeskSupportRequest,
  type DeskTrustedDevice,
  type DeskTurnConfig,
} from './deskTypes';
import './macacodesk.css';

interface MacacoDeskViewProps {
  user: User | null;
  nickname: string;
  onBack: () => void;
}

function getVideoContentRect(video: HTMLVideoElement): {
  left: number;
  top: number;
  width: number;
  height: number;
} {
  const rect = video.getBoundingClientRect();
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh || !rect.width || !rect.height) {
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  }
  const videoAspect = vw / vh;
  const boxAspect = rect.width / rect.height;
  if (videoAspect > boxAspect) {
    const height = rect.width / videoAspect;
    return {
      left: rect.left,
      top: rect.top + (rect.height - height) / 2,
      width: rect.width,
      height,
    };
  }
  const width = rect.height * videoAspect;
  return {
    left: rect.left + (rect.width - width) / 2,
    top: rect.top,
    width,
    height: rect.height,
  };
}

export const MacacoDeskView: React.FC<MacacoDeskViewProps> = ({ user, nickname, onBack }) => {
  const isDesktop = deskBridge.isDesktopApp;
  const deviceIdRef = useRef<string>(getOrCreateDeskDeviceId());

  // Host state
  const [monitors, setMonitors] = useState<DeskMonitorInfo[]>([]);
  const [machineName, setMachineName] = useState<string>(() => loadDeskHostPrefs().machineName);
  const [hostPin, setHostPin] = useState<string>(() => loadDeskHostPrefs().pin);
  const [pinLoaded, setPinLoaded] = useState<boolean>(() => !deskBridge.isDesktopApp);
  const [showHostPin, setShowHostPin] = useState(false);
  const [audioMode, setAudioMode] = useState<DeskAudioOption>(() => loadDeskHostPrefs().audioMode);
  const [keepAwake, setKeepAwake] = useState<boolean>(() => loadDeskHostPrefs().keepAwake);
  const [autoHost, setAutoHost] = useState<boolean>(() => loadDeskHostPrefs().autoHost);
  const [autoStartWin, setAutoStartWin] = useState<boolean>(false);
  const [idleTimeoutMin, setIdleTimeoutMin] = useState<number>(() => loadDeskHostPrefs().idleTimeoutMin);
  const [lockOnDisconnect, setLockOnDisconnect] = useState<boolean>(() => loadDeskHostPrefs().lockOnDisconnect);
  const [hostAccountActive, setHostAccountActive] = useState(false);
  const [hostBusy, setHostBusy] = useState(false);
  const [hostError, setHostError] = useState('');
  const [securityAlert, setSecurityAlert] = useState('');
  const [hostSession, setHostSession] = useState<DeskHostSessionInfo | null>(null);
  const [isPrivateChannel, setIsPrivateChannel] = useState(false);
  const [accessLog, setAccessLog] = useState<DeskAccessLogEntry[]>(() => loadAccessLog());
  const [trustedDevices, setTrustedDevices] = useState<DeskTrustedDevice[]>(() => loadTrustedDevices());
  const [historyOpen, setHistoryOpen] = useState(false);
  const autoHostTriggeredRef = useRef(false);

  // Support host state
  const [supportHostCode, setSupportHostCode] = useState('');
  const [supportExpiresAt, setSupportExpiresAt] = useState<number | null>(null);
  const [supportRemainSec, setSupportRemainSec] = useState(0);
  const [supportHostBusy, setSupportHostBusy] = useState(false);
  const [copiedSupportCode, setCopiedSupportCode] = useState(false);
  const [supportRequest, setSupportRequest] = useState<DeskSupportRequest | null>(null);

  // Client discovery & connect state
  const [onlineHosts, setOnlineHosts] = useState<DeskOnlineHost[]>([]);
  const [selectedHostId, setSelectedHostId] = useState<string | null>(null);
  const [connectPin, setConnectPin] = useState('');
  // S7: Default rememberPin to FALSE on web browsers (shared/office PC safety)
  const [rememberPin, setRememberPin] = useState(() => deskBridge.isDesktopApp);
  const [savedPins, setSavedPins] = useState<Record<string, string>>(() => loadSavedDevicePins());
  const [clientPreset, setClientPreset] = useState<DeskPresetKey>(() => loadClientPreset());
  const [supportCodeInput, setSupportCodeInput] = useState('');
  const [clientError, setClientError] = useState('');

  // TURN 443 config
  const [turnOpen, setTurnOpen] = useState(false);
  const [turnConfig, setTurnConfig] = useState<DeskTurnConfig>(() => loadDeskTurnConfig());
  const [showTurnCred, setShowTurnCred] = useState(false);

  // Active client remote session state
  const [sessionActive, setSessionActive] = useState(false);
  const [sessionMode, setSessionMode] = useState<'account' | 'support'>('account');
  const [sessionTargetName, setSessionTargetName] = useState('');
  const [sessionStatus, setSessionStatus] = useState<
    'idle' | 'authenticating' | 'waiting-approval' | 'connecting' | 'reconnecting' | 'connected'
  >('idle');
  const [sessionStatusText, setSessionStatusText] = useState('');
  const [connectStage, setConnectStage] = useState<DeskConnectStage>('signaling');
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [remoteMonitors, setRemoteMonitors] = useState<DeskMonitorInfo[]>([]);
  const [activeRemoteMon, setActiveRemoteMon] = useState(0);
  const [remoteCursor, setRemoteCursor] = useState('default');
  const [hostInputPaused, setHostInputPaused] = useState(false);
  const [hostDesktopLocked, setHostDesktopLocked] = useState(false);
  const [hostMeta, setHostMeta] = useState<{ appVersion?: string; updateAvailable?: boolean }>({});
  const [viewOnly, setViewOnly] = useState(false);
  const [autoQuality, setAutoQuality] = useState(false);
  const [activePreset, setActivePreset] = useState<DeskPresetKey>(clientPreset);
  const [stats, setStats] = useState<DeskStats | null>(null);
  const [frozenSeconds, setFrozenSeconds] = useState(0);
  const [dragOverFile, setDragOverFile] = useState(false);
  const [fileProgress, setFileProgress] = useState<DeskFileProgress | null>(null);
  const [muted, setMuted] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hudPinned, setHudPinned] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const [toastMsg, setToastMsg] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Mobile / Touch Remote Control State
  const [isTouchUI, setIsTouchUI] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.matchMedia('(pointer: coarse)').matches ||
      (window.innerWidth <= 900 && navigator.maxTouchPoints > 0)
    );
  });
  const [touchMode, setTouchMode] = useState<'trackpad' | 'direct'>('trackpad');
  const [dragLock, setDragLock] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [mobileDockOpen, setMobileDockOpen] = useState(true);
  const [mobileKbOpen, setMobileKbOpen] = useState(false);
  const [mobileKbText, setMobileKbText] = useState('');
  const [virtualCursorScreen, setVirtualCursorScreen] = useState<{ x: number; y: number } | null>(null);

  const hostRef = useRef<MacacoDeskHost | null>(null);
  const clientRef = useRef<MacacoDeskClient | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const mobileKbInputRef = useRef<HTMLInputElement | null>(null);
  const mobileComposingRef = useRef(false);

  const virtualCursorRef = useRef<{ x: number; y: number }>({ x: 0.5, y: 0.5 });
  const zoomRef = useRef(1);
  const panRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const touchPointersRef = useRef<
    Map<
      number,
      {
        x: number;
        y: number;
        lastX: number;
        lastY: number;
        startX: number;
        startY: number;
        startTime: number;
      }
    >
  >(new Map());
  const gestureRef = useRef<{
    kind: 'none' | 'single' | 'two' | 'longpress-done';
    initDist: number;
    initZoom: number;
    initPanX: number;
    initPanY: number;
    initMidX: number;
    initMidY: number;
    lastMidX: number;
    lastMidY: number;
    startTime: number;
    twoMoved: boolean;
    longPressTimer: number | null;
  }>({
    kind: 'none',
    initDist: 0,
    initZoom: 1,
    initPanX: 0,
    initPanY: 0,
    initMidX: 0,
    initMidY: 0,
    lastMidX: 0,
    lastMidY: 0,
    startTime: 0,
    twoMoved: false,
    longPressTimer: null,
  });

  const pendingMoveRef = useRef<{ x: number; y: number } | null>(null);
  const rafMoveRef = useRef<number | null>(null);
  const hudHideTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const updateTouch = () => {
      const coarse = window.matchMedia('(pointer: coarse)').matches;
      setIsTouchUI(coarse || (window.innerWidth <= 900 && navigator.maxTouchPoints > 0));
    };
    window.addEventListener('resize', updateTouch);
    return () => window.removeEventListener('resize', updateTouch);
  }, []);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  useEffect(() => {
    panRef.current = pan;
  }, [pan]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(''), 2200);
  }, []);

  // Load local machine info & monitors on desktop
  const refreshMachineInfo = useCallback(async () => {
    if (!isDesktop) return;
    try {
      const info = await deskBridge.getMachineInfo();
      setMonitors(info.monitors || []);
      if (info.machineName) {
        const stored = loadDeskHostPrefs(info.machineName);
        if (!stored.machineName || stored.machineName === 'Meu PC') {
          setMachineName(info.machineName);
        }
      }
      if (hostRef.current && info.monitors?.length) {
        await hostRef.current.updateConfig({ monitors: info.monitors });
      }
    } catch {}
  }, [isDesktop]);

  useEffect(() => {
    void refreshMachineInfo();
  }, [refreshMachineInfo]);

  // S7 + R4: Load DPAPI-encrypted Host PIN (auto-migrating any legacy plaintext PIN) & Windows auto-start state
  useEffect(() => {
    if (!isDesktop) return;
    let alive = true;
    (async () => {
      try {
        const [dpapiPin, winAuto] = await Promise.all([
          deskBridge.loadSecret('host_pin'),
          deskBridge.getAutoStart(),
        ]);
        if (!alive) return;
        setAutoStartWin(winAuto);
        if (dpapiPin) {
          setHostPin(dpapiPin);
        } else {
          const legacy = loadDeskHostPrefs().pin;
          if (legacy && legacy.trim().length >= 4) {
            await deskBridge.saveSecret('host_pin', legacy.trim());
            saveDeskHostPrefs({ ...loadDeskHostPrefs(), pin: '', hasSavedPin: true }, true);
          }
        }
      } finally {
        if (alive) setPinLoaded(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [isDesktop]);

  // Persist host prefs (strip plaintext PIN from localStorage on Desktop .exe and store in DPAPI!)
  useEffect(() => {
    if (!pinLoaded) return;
    saveDeskHostPrefs(
      {
        machineName,
        pin: hostPin,
        hasSavedPin: hostPin.trim().length >= 4,
        audioMode,
        keepAwake,
        autoHost,
        idleTimeoutMin,
        lockOnDisconnect,
      },
      isDesktop
    );
    if (isDesktop) {
      if (hostPin.trim()) {
        void deskBridge.saveSecret('host_pin', hostPin.trim());
      } else {
        void deskBridge.deleteSecret('host_pin');
      }
    }
    if (hostRef.current) {
      void hostRef.current.updateConfig({
        machineName,
        audioMode,
        turnConfig,
        idleTimeoutMin,
        lockOnDisconnect,
      });
    }
  }, [
    pinLoaded,
    isDesktop,
    machineName,
    hostPin,
    audioMode,
    keepAwake,
    autoHost,
    idleTimeoutMin,
    lockOnDisconnect,
    turnConfig,
  ]);

  // Persist TURN config
  useEffect(() => {
    saveDeskTurnConfig(turnConfig);
  }, [turnConfig]);

  // Keep awake + non-suspended minimize-to-tray guard when Host is active
  useEffect(() => {
    if (!isDesktop) return;
    const active = hostAccountActive || Boolean(supportHostCode);
    void deskBridge.setHostActive(active);
    void deskBridge.setKeepAwake(keepAwake && active);
  }, [isDesktop, keepAwake, hostAccountActive, supportHostCode]);

  // Support code live expiry countdown (S8)
  useEffect(() => {
    if (!supportExpiresAt || !supportHostCode) {
      setSupportRemainSec(0);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.ceil((supportExpiresAt - Date.now()) / 1000));
      setSupportRemainSec(rem);
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [supportExpiresAt, supportHostCode]);

  // Subscribe to account online hosts list + channel privacy status
  useEffect(() => {
    if (!user) {
      setOnlineHosts([]);
      setIsPrivateChannel(false);
      return;
    }
    const bus = acquireAccountDeskBus(user.id);
    const unsubHosts = bus.onHosts((hosts) => {
      setOnlineHosts(hosts);
    });
    const unsubPriv = bus.onPrivacy((priv) => {
      setIsPrivateChannel(priv);
    });
    return () => {
      unsubHosts();
      unsubPriv();
      bus.release();
    };
  }, [user?.id]);

  // R2: Detect frozen video stream (fps === 0 for >= 4s while connected)
  useEffect(() => {
    if (!sessionActive || sessionStatus !== 'connected' || !remoteStream) {
      setFrozenSeconds(0);
      return;
    }
    if (stats && stats.fps === 0 && !hostDesktopLocked) {
      setFrozenSeconds((s) => s + 1);
    } else if (stats && stats.fps > 0) {
      setFrozenSeconds(0);
    }
  }, [stats, sessionActive, sessionStatus, remoteStream, hostDesktopLocked]);

  // Cleanup everything on unmount
  useEffect(() => {
    return () => {
      if (rafMoveRef.current) cancelAnimationFrame(rafMoveRef.current);
      if (hudHideTimerRef.current) window.clearTimeout(hudHideTimerRef.current);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      try {
        (navigator as any).keyboard?.unlock?.();
      } catch {}
      void deskBridge.setInputCapture(false);
      void deskBridge.setHostActive(false);
      void deskBridge.setKeepAwake(false);
      void clientRef.current?.disconnect('Saiu do BananaDesk.', true);
      void hostRef.current?.destroy();
    };
  }, []);

  const ensureHostInstance = useCallback(() => {
    if (!hostRef.current) {
      hostRef.current = new MacacoDeskHost(
        {
          deviceId: deviceIdRef.current,
          machineName: machineName.trim() || 'Meu PC',
          audioMode,
          turnConfig,
          monitors,
          idleTimeoutMin,
          lockOnDisconnect,
        },
        {
          onSessionChanged: (sess) => {
            setHostSession(sess);
            setTrustedDevices(loadTrustedDevices());
          },
          onSupportRequest: setSupportRequest,
          onSupportExpired: () => {
            setSupportHostCode('');
            setSupportExpiresAt(null);
            showToast('Código de suporte expirou após 10 min.');
          },
          onSecurityAlert: (msg) => setSecurityAlert(msg),
          onAccessLogUpdated: (log) => {
            setAccessLog(log);
            setTrustedDevices(loadTrustedDevices());
          },
        }
      );
    }
    return hostRef.current;
  }, [machineName, audioMode, turnConfig, monitors, idleTimeoutMin, lockOnDisconnect, showToast]);

  const handleToggleAccountHost = async () => {
    if (!isDesktop) return;
    setHostError('');
    if (hostAccountActive) {
      setHostBusy(true);
      try {
        await hostRef.current?.stopAccountStandby();
        setHostAccountActive(false);
        setAutoHost(false);
      } finally {
        setHostBusy(false);
      }
      return;
    }

    if (!user) {
      setHostError('Entre na sua conta no lobby do BananaLive para ativar o modo "Meus PCs".');
      return;
    }
    if (hostPin.trim().length < 4) {
      setHostError('Defina um PIN de pelo menos 4 caracteres antes de ativar.');
      return;
    }

    setHostBusy(true);
    try {
      const host = ensureHostInstance();
      await host.updateConfig({
        machineName: machineName.trim() || 'Meu PC',
        audioMode,
        turnConfig,
        monitors,
      });
      await host.startAccountStandby(user.id, hostPin.trim());
      setHostAccountActive(true);
      setAutoHost(true);
    } catch (err: any) {
      setHostError(err?.message || 'Não foi possível ativar o acesso remoto.');
    } finally {
      setHostBusy(false);
    }
  };

  // Keyboard shortcut: Ctrl+Enter activates BananaDesk Host immediately on Desktop
  useEffect(() => {
    if (!isDesktop) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.altKey && !e.metaKey && e.key === 'Enter') {
        if (clientRef.current) return;
        e.preventDefault();
        if (!hostAccountActive && !hostBusy) {
          void handleToggleAccountHost();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isDesktop, hostAccountActive, hostBusy, handleToggleAccountHost]);

  // Auto-activate Host on launch once DPAPI PIN has loaded
  useEffect(() => {
    if (!isDesktop || !pinLoaded || !user || !autoHost || hostAccountActive || hostBusy) return;
    if (autoHostTriggeredRef.current) return;
    if (hostPin.trim().length < 4) return;
    autoHostTriggeredRef.current = true;

    let cancelled = false;
    (async () => {
      setHostBusy(true);
      try {
        let detectedMonitors = monitors;
        let detectedName = machineName.trim();
        try {
          const info = await deskBridge.getMachineInfo();
          if (info.monitors?.length) {
            detectedMonitors = info.monitors;
            if (!cancelled) setMonitors(info.monitors);
          }
          if ((!detectedName || detectedName === 'Meu PC') && info.machineName) {
            detectedName = info.machineName;
            if (!cancelled) setMachineName(info.machineName);
          }
        } catch {}
        if (cancelled) return;
        const host = ensureHostInstance();
        await host.updateConfig({
          machineName: detectedName || 'Meu PC',
          audioMode,
          turnConfig,
          monitors: detectedMonitors,
          idleTimeoutMin,
          lockOnDisconnect,
        });
        await host.startAccountStandby(user.id, hostPin.trim());
        if (!cancelled) {
          setHostAccountActive(true);
        }
      } catch (err: any) {
        if (!cancelled) {
          setHostError(err?.message || 'Não foi possível reativar o acesso remoto.');
        }
      } finally {
        if (!cancelled) setHostBusy(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isDesktop, pinLoaded, user?.id, autoHost, hostPin]);

  const handleToggleSupportHost = async () => {
    if (!isDesktop) return;
    setHostError('');
    if (supportHostCode) {
      setSupportHostBusy(true);
      try {
        await hostRef.current?.stopSupportStandby();
        setSupportHostCode('');
        setSupportExpiresAt(null);
      } finally {
        setSupportHostBusy(false);
      }
      return;
    }

    setSupportHostBusy(true);
    try {
      const code = generateSupportCode();
      const host = ensureHostInstance();
      await host.updateConfig({
        machineName: machineName.trim() || 'Meu PC',
        audioMode,
        turnConfig,
        monitors,
        idleTimeoutMin,
        lockOnDisconnect,
      });
      const exp = await host.startSupportStandby(code);
      setSupportHostCode(code);
      setSupportExpiresAt(exp);
    } catch (err: any) {
      setHostError(err?.message || 'Não foi possível abrir o código de suporte.');
    } finally {
      setSupportHostBusy(false);
    }
  };

  const copySupportCode = async () => {
    if (!supportHostCode) return;
    try {
      await navigator.clipboard.writeText(supportHostCode);
      setCopiedSupportCode(true);
      window.setTimeout(() => setCopiedSupportCode(false), 1800);
    } catch {}
  };

  const handleMinimizeToTray = async () => {
    try {
      await deskBridge.minimizeToTray();
    } catch (err: any) {
      setHostError(err?.message || 'Não foi possível minimizar para a bandeja.');
    }
  };

  // ---------------- Client session lifecycle ----------------
  const closeClientSession = useCallback(async (reason?: string) => {
    const cli = clientRef.current;
    clientRef.current = null;
    if (cli) {
      await cli.disconnect(reason || 'Sessão encerrada.', true);
    }
    setSessionActive(false);
    setSessionStatus('idle');
    setSessionStatusText('');
    setRemoteStream(null);
    setStats(null);
    setRemoteCursor('default');
    setHostInputPaused(false);
    setHostDesktopLocked(false);
    setHostMeta({});
    setViewOnly(false);
    setAutoQuality(false);
    setFrozenSeconds(0);
    setFileProgress(null);
    setDragOverFile(false);
    setAutoplayBlocked(false);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setDragLock(false);
    setMobileKbOpen(false);
    setMobileKbText('');
    setVirtualCursorScreen(null);
    touchPointersRef.current.clear();
    try {
      (navigator as any).keyboard?.unlock?.();
    } catch {}
    void deskBridge.setInputCapture(false);
    if (isFullscreen) {
      setIsFullscreen(false);
      void deskBridge.setFullscreen(false);
    }
  }, [isFullscreen]);

  const startClientSession = useCallback(
    async (
      targetLabel: string,
      preset: DeskPresetKey,
      mode: 'account' | 'support',
      starter: (cli: MacacoDeskClient) => Promise<void>
    ) => {
      setClientError('');
      await closeClientSession();

      setSessionTargetName(targetLabel);
      setSessionMode(mode);
      setActivePreset(preset);
      setSessionActive(true);
      setSessionStatus('authenticating');
      setConnectStage('signaling');
      setSessionStatusText('Iniciando conexão segura (porta 443)...');
      setHudVisible(true);

      const cli = new MacacoDeskClient(turnConfig, {
        onStatus: (st, text) => {
          if (st === 'closed') return;
          setSessionStatus(st);
          setSessionStatusText(text);
        },
        onStage: (stage, detail) => {
          setConnectStage(stage);
          if (detail) setSessionStatusText(detail);
        },
        onRemoteStream: (stream) => {
          setRemoteStream(stream);
        },
        onMonitors: (list, active) => {
          setRemoteMonitors(list);
          setActiveRemoteMon(active);
        },
        onCursorShape: setRemoteCursor,
        onHostState: (paused, nextPreset, locked, meta) => {
          setHostInputPaused(paused);
          if (typeof locked === 'boolean') setHostDesktopLocked(locked);
          if (nextPreset) setActivePreset(nextPreset);
          if (meta) setHostMeta(meta);
        },
        onClipboardData: async (text) => {
          try {
            if (deskBridge.isDesktopApp) {
              await deskBridge.setClipboard(text);
            } else {
              await navigator.clipboard.writeText(text);
            }
            showToast(text ? 'Área de transferência puxada do PC remoto!' : 'Área de transferência remota vazia.');
          } catch {
            showToast('Não foi possível gravar na área de transferência local.');
          }
        },
        onFileAck: (transferId, ok, path, error) => {
          setFileProgress((cur) => {
            if (!cur || cur.transferId !== transferId) return cur;
            if (!ok) {
              showToast(error || 'Falha ao salvar arquivo no PC remoto.');
              return { ...cur, status: 'error', error };
            }
            if (cur.sentBytes >= cur.size) {
              showToast(`Arquivo salvo em ${path || 'Downloads\\BananaDesk'}`);
              window.setTimeout(() => setFileProgress(null), 3200);
              return { ...cur, status: 'done', savedPath: path };
            }
            return cur;
          });
        },
        onStats: setStats,
        onDisconnected: (reason) => {
          clientRef.current = null;
          setSessionActive(false);
          setSessionStatus('idle');
          setRemoteStream(null);
          setStats(null);
          setRemoteCursor('default');
          setHostInputPaused(false);
          setHostDesktopLocked(false);
          setFrozenSeconds(0);
          try {
            (navigator as any).keyboard?.unlock?.();
          } catch {}
          void deskBridge.setInputCapture(false);
          if (reason && reason !== 'Sessão encerrada.') {
            setClientError(reason);
          }
        },
      });
      clientRef.current = cli;

      try {
        await starter(cli);
      } catch (err: any) {
        const msg = err?.message || 'Não foi possível conectar ao PC remoto.';
        setClientError(msg);
        await closeClientSession();
      }
    },
    [closeClientSession, showToast, turnConfig]
  );

  const handleConnectAccountHost = async (host: DeskOnlineHost) => {
    if (!user) return;
    if (!connectPin.trim()) {
      setClientError('Digite o PIN configurado nesse PC.');
      return;
    }
    if (rememberPin) {
      saveDevicePin(host.deviceId, connectPin.trim());
      setSavedPins(loadSavedDevicePins());
    } else {
      saveDevicePin(host.deviceId, null);
      setSavedPins(loadSavedDevicePins());
    }
    await startClientSession(host.machineName, clientPreset, 'account', (cli) =>
      cli.connectAccountHost({
        userId: user.id,
        targetDeviceId: host.deviceId,
        pin: connectPin.trim(),
        clientName: nickname.trim() || user.email || 'Cliente',
        preset: clientPreset,
      })
    );
  };

  const handleConnectSupport = async (e: React.FormEvent) => {
    e.preventDefault();
    const digits = normalizeSupportCodeDigits(supportCodeInput);
    if (digits.length !== 6) {
      setClientError('Digite o código de suporte completo com 6 dígitos.');
      return;
    }
    await startClientSession(`Suporte ${formatSupportCode(digits)}`, clientPreset, 'support', (cli) =>
      cli.connectSupportCode({
        code: digits,
        clientName: nickname.trim() || user?.email || 'Suporte',
        preset: clientPreset,
      })
    );
  };

  const handleSendFiles = async (files: FileList | File[] | null) => {
    if (!files || !clientRef.current) return;
    const list = Array.from(files);
    for (const f of list) {
      try {
        await clientRef.current.sendFile(f, (p) => setFileProgress(p));
      } catch (err: any) {
        showToast(err?.message || 'Erro ao enviar arquivo.');
        setFileProgress(null);
        break;
      }
    }
  };

  const toggleFullscreenWithKbLock = async () => {
    const next = !isFullscreen;
    setIsFullscreen(next);
    await deskBridge.setFullscreen(next, videoRef.current);
    try {
      if (next && !isDesktop) {
        await (navigator as any).keyboard?.lock?.(['Escape', 'Tab', 'AltLeft', 'MetaLeft']);
      } else {
        (navigator as any).keyboard?.unlock?.();
      }
    } catch {}
  };

  // Attach MediaStream to <video>
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.srcObject = remoteStream;
    if (!remoteStream) {
      setAutoplayBlocked(false);
      return;
    }
    el.volume = 1.0;
    el.muted = muted;
    el.play()
      .then(() => setAutoplayBlocked(false))
      .catch(() => {
        el.muted = true;
        el.play().catch(() => {});
        setAutoplayBlocked(true);
      });
  }, [remoteStream]);

  useEffect(() => {
    if (videoRef.current && remoteStream) {
      videoRef.current.volume = 1.0;
      videoRef.current.muted = muted;
    }
  }, [muted, remoteStream]);

  // Capture Escape in fullscreen + handle remote keyboard & local MacacoDesk shortcuts
  useEffect(() => {
    if (!sessionActive) {
      void deskBridge.setInputCapture(false);
      return;
    }
    void deskBridge.setInputCapture(true);

    const onKeyDown = (e: KeyboardEvent) => {
      if (!clientRef.current) return;
      if (e.target === mobileKbInputRef.current) return;

      // Local MacacoDesk shortcuts (intercepted before host)
      if (e.ctrlKey && e.altKey) {
        if (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3') {
          e.preventDefault();
          const idx = Number(e.code.slice(-1)) - 1;
          if (idx < remoteMonitors.length) {
            setActiveRemoteMon(idx);
            clientRef.current.switchMonitor(idx);
            showToast(`Monitor M${idx + 1}`);
          }
          return;
        }
        if (e.code === 'KeyF') {
          e.preventDefault();
          const next = !isFullscreen;
          setIsFullscreen(next);
          void deskBridge.setFullscreen(next, videoRef.current);
          return;
        }
        if (e.code === 'Pause') {
          e.preventDefault();
          void closeClientSession('Sessão encerrada pelo atalho Ctrl+Alt+Pause.');
          return;
        }
      }

      if (viewOnly) return;
      e.preventDefault();
      if (e.repeat) return;
      clientRef.current.sendKey(e.code, true);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (!clientRef.current) return;
      if (e.target === mobileKbInputRef.current) return;
      if (e.ctrlKey && e.altKey && (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3' || e.code === 'KeyF' || e.code === 'Pause')) {
        e.preventDefault();
        return;
      }
      if (viewOnly) return;
      e.preventDefault();
      clientRef.current.sendKey(e.code, false);
    };

    const onBlur = () => {
      clientRef.current?.releaseAll();
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onBlur);
      void deskBridge.setInputCapture(false);
    };
  }, [sessionActive, remoteMonitors.length, isFullscreen, closeClientSession, showToast, viewOnly]);

  // Non-passive wheel listener so Ctrl+Scroll zooms CapCut instead of browser zoom
  useEffect(() => {
    const el = stageRef.current;
    if (!sessionActive || !el) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const video = videoRef.current;
      if (!video || !clientRef.current) return;
      const content = getVideoContentRect(video);
      const nx = Math.max(0, Math.min(1, (e.clientX - content.left) / Math.max(1, content.width)));
      const ny = Math.max(0, Math.min(1, (e.clientY - content.top) / Math.max(1, content.height)));

      const scale = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 360 : 1.2;
      clientRef.current.sendWheel(nx, ny, e.deltaX * scale, e.deltaY * scale);
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [sessionActive]);

  // Auto-hide HUD when not pinned
  const revealHudTemporarily = useCallback(() => {
    setHudVisible(true);
    if (hudHideTimerRef.current) window.clearTimeout(hudHideTimerRef.current);
    if (!hudPinned) {
      hudHideTimerRef.current = window.setTimeout(() => setHudVisible(false), 2000);
    }
  }, [hudPinned]);

  useEffect(() => {
    if (!sessionActive) return;
    if (hudPinned) {
      if (hudHideTimerRef.current) window.clearTimeout(hudHideTimerRef.current);
      setHudVisible(true);
    } else {
      revealHudTemporarily();
    }
  }, [sessionActive, hudPinned, revealHudTemporarily]);

  const computeNormCoords = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const video = videoRef.current;
    if (!video) return null;
    const content = getVideoContentRect(video);
    if (content.width <= 0 || content.height <= 0) return null;
    return {
      x: Math.max(0, Math.min(1, (clientX - content.left) / content.width)),
      y: Math.max(0, Math.min(1, (clientY - content.top) / content.height)),
    };
  };

  const clampPanForZoom = useCallback((nextX: number, nextY: number, z: number) => {
    if (z <= 1.01) return { x: 0, y: 0 };
    const stage = stageRef.current;
    const w = stage?.clientWidth || window.innerWidth;
    const h = stage?.clientHeight || window.innerHeight;
    const maxX = ((z - 1) * w) / 2;
    const maxY = ((z - 1) * h) / 2;
    return {
      x: Math.max(-maxX, Math.min(maxX, nextX)),
      y: Math.max(-maxY, Math.min(maxY, nextY)),
    };
  }, []);

  const syncVirtualCursorOverlay = useCallback(() => {
    const video = videoRef.current;
    const stage = stageRef.current;
    if (!video || !stage) return;
    const stageRect = stage.getBoundingClientRect();
    const content = getVideoContentRect(video);
    if (content.width <= 0 || content.height <= 0) return;
    const cur = virtualCursorRef.current;
    setVirtualCursorScreen({
      x: content.left - stageRect.left + cur.x * content.width,
      y: content.top - stageRect.top + cur.y * content.height,
    });
  }, []);

  useEffect(() => {
    if (!sessionActive || !remoteStream || !isTouchUI) {
      setVirtualCursorScreen(null);
      return;
    }
    const raf = requestAnimationFrame(syncVirtualCursorOverlay);
    window.addEventListener('resize', syncVirtualCursorOverlay);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', syncVirtualCursorOverlay);
    };
  }, [sessionActive, remoteStream, isTouchUI, zoom, pan, syncVirtualCursorOverlay]);

  const queueMouseMove = useCallback(
    (pt: { x: number; y: number }) => {
      if (viewOnly) return;
      pendingMoveRef.current = pt;
      if (rafMoveRef.current === null) {
        rafMoveRef.current = requestAnimationFrame(() => {
          rafMoveRef.current = null;
          const next = pendingMoveRef.current;
          pendingMoveRef.current = null;
          if (next && clientRef.current) {
            clientRef.current.sendMouseMove(next.x, next.y);
          }
        });
      }
    },
    [viewOnly]
  );

  const sendClickAt = useCallback(
    (button: number, pt: { x: number; y: number }) => {
      if (viewOnly || !clientRef.current) return;
      clientRef.current.sendMouseButton(true, button, pt.x, pt.y);
      window.setTimeout(() => {
        clientRef.current?.sendMouseButton(false, button, pt.x, pt.y);
      }, 28);
    },
    [viewOnly]
  );

  const sendQuickCombo = useCallback((codes: string[]) => {
    const cli = clientRef.current;
    if (!cli || codes.length === 0) return;
    for (const c of codes) cli.sendKey(c, true);
    window.setTimeout(() => {
      for (let i = codes.length - 1; i >= 0; i--) {
        cli.sendKey(codes[i], false);
      }
    }, 35);
  }, []);

  const handleCycleZoom = () => {
    const next = zoom < 1.5 ? 2 : zoom < 2.6 ? 3 : 1;
    setZoom(next);
    setPan(next === 1 ? { x: 0, y: 0 } : clampPanForZoom(pan.x, pan.y, next));
    showToast(next === 1 ? 'Zoom 1x' : `Zoom ${next}x (arraste 2 dedos para mover)`);
  };

  const handleToggleMobileKb = () => {
    const next = !mobileKbOpen;
    setMobileKbOpen(next);
    if (next) {
      window.setTimeout(() => {
        mobileKbInputRef.current?.focus();
      }, 40);
    } else {
      mobileKbInputRef.current?.blur();
      setMobileKbText('');
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') {
      const map = touchPointersRef.current;
      const rec = map.get(e.pointerId);
      if (!rec) return;
      const stepX = e.clientX - rec.x;
      const stepY = e.clientY - rec.y;
      rec.lastX = rec.x;
      rec.lastY = rec.y;
      rec.x = e.clientX;
      rec.y = e.clientY;

      const g = gestureRef.current;
      if (map.size === 1 && g.kind === 'single') {
        const totalDist = Math.hypot(rec.x - rec.startX, rec.y - rec.startY);
        if (totalDist > 10 && g.longPressTimer !== null) {
          window.clearTimeout(g.longPressTimer);
          g.longPressTimer = null;
        }
        if (touchMode === 'trackpad') {
          const video = videoRef.current;
          const content = video ? getVideoContentRect(video) : null;
          const baseW = Math.max(220, content?.width || window.innerWidth);
          const baseH = Math.max(160, content?.height || window.innerHeight);
          const cur = virtualCursorRef.current;
          const next = {
            x: Math.max(0, Math.min(1, cur.x + (stepX / baseW) * 1.45)),
            y: Math.max(0, Math.min(1, cur.y + (stepY / baseH) * 1.45)),
          };
          virtualCursorRef.current = next;
          queueMouseMove(next);
          syncVirtualCursorOverlay();
        } else {
          const pt = computeNormCoords(e.clientX, e.clientY);
          if (pt) {
            virtualCursorRef.current = pt;
            queueMouseMove(pt);
            syncVirtualCursorOverlay();
          }
        }
      } else if (map.size === 2 && g.kind === 'two') {
        const pts = Array.from(map.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const midX = (pts[0].x + pts[1].x) / 2;
        const midY = (pts[0].y + pts[1].y) / 2;
        const midStepX = midX - g.lastMidX;
        const midStepY = midY - g.lastMidY;
        g.lastMidX = midX;
        g.lastMidY = midY;

        const distDelta = Math.abs(dist - g.initDist);
        const midTotal = Math.hypot(midX - g.initMidX, midY - g.initMidY);
        if (distDelta > 12 || midTotal > 10) {
          g.twoMoved = true;
        }

        if (distDelta > 16 && g.initDist > 10) {
          const nextZoom = Math.max(1, Math.min(4, g.initZoom * (dist / g.initDist)));
          const nextPan = clampPanForZoom(
            g.initPanX + (midX - g.initMidX),
            g.initPanY + (midY - g.initMidY),
            nextZoom
          );
          setZoom(nextZoom);
          setPan(nextPan);
        } else if (zoomRef.current > 1.05) {
          const nextPan = clampPanForZoom(
            panRef.current.x + midStepX,
            panRef.current.y + midStepY,
            zoomRef.current
          );
          setPan(nextPan);
        } else if (Math.abs(midStepY) > 1.5 || Math.abs(midStepX) > 1.5) {
          const cur = virtualCursorRef.current;
          clientRef.current?.sendWheel(cur.x, cur.y, -midStepX * 2.4, -midStepY * 2.4);
        }
      }
      return;
    }

    if (e.clientY <= 10) {
      revealHudTemporarily();
    }
    const pt = computeNormCoords(e.clientX, e.clientY);
    if (!pt || !clientRef.current) return;
    queueMouseMove(pt);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (autoplayBlocked && !muted && videoRef.current) {
      videoRef.current.muted = false;
      videoRef.current.volume = 1.0;
      videoRef.current
        .play()
        .then(() => setAutoplayBlocked(false))
        .catch(() => {});
    }
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}

    if (e.pointerType === 'touch') {
      if (!isTouchUI) setIsTouchUI(true);
      const map = touchPointersRef.current;
      map.set(e.pointerId, {
        x: e.clientX,
        y: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        startX: e.clientX,
        startY: e.clientY,
        startTime: Date.now(),
      });

      const g = gestureRef.current;
      if (g.longPressTimer !== null) {
        window.clearTimeout(g.longPressTimer);
        g.longPressTimer = null;
      }

      if (map.size === 1) {
        g.kind = 'single';
        g.startTime = Date.now();
        if (touchMode === 'direct') {
          const pt = computeNormCoords(e.clientX, e.clientY);
          if (pt) {
            virtualCursorRef.current = pt;
            syncVirtualCursorOverlay();
            if (dragLock) {
              clientRef.current?.sendMouseButton(true, 0, pt.x, pt.y);
            } else {
              g.longPressTimer = window.setTimeout(() => {
                g.longPressTimer = null;
                g.kind = 'longpress-done';
                sendClickAt(2, pt);
                showToast('Clique direito');
              }, 430);
            }
          }
        } else if (dragLock) {
          const cur = virtualCursorRef.current;
          clientRef.current?.sendMouseButton(true, 0, cur.x, cur.y);
        }
      } else if (map.size === 2) {
        const pts = Array.from(map.values());
        g.kind = 'two';
        g.startTime = Date.now();
        g.initDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        g.initZoom = zoomRef.current;
        g.initPanX = panRef.current.x;
        g.initPanY = panRef.current.y;
        g.initMidX = (pts[0].x + pts[1].x) / 2;
        g.initMidY = (pts[0].y + pts[1].y) / 2;
        g.lastMidX = g.initMidX;
        g.lastMidY = g.initMidY;
        g.twoMoved = false;
      }
      return;
    }

    if (viewOnly) return;
    const pt = computeNormCoords(e.clientX, e.clientY);
    if (!pt || !clientRef.current) return;
    clientRef.current.sendMouseButton(true, e.button, pt.x, pt.y);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {}

    if (e.pointerType === 'touch') {
      const map = touchPointersRef.current;
      const rec = map.get(e.pointerId);
      const g = gestureRef.current;
      if (g.longPressTimer !== null) {
        window.clearTimeout(g.longPressTimer);
        g.longPressTimer = null;
      }

      if (rec) {
        const elapsed = Date.now() - rec.startTime;
        const moved = Math.hypot(e.clientX - rec.startX, e.clientY - rec.startY);

        if (g.kind === 'single' && map.size === 1) {
          if (dragLock) {
            const cur = virtualCursorRef.current;
            clientRef.current?.sendMouseButton(false, 0, cur.x, cur.y);
          } else if (elapsed < 270 && moved < 14) {
            if (touchMode === 'trackpad') {
              sendClickAt(0, virtualCursorRef.current);
            } else {
              const pt = computeNormCoords(e.clientX, e.clientY);
              if (pt) {
                virtualCursorRef.current = pt;
                syncVirtualCursorOverlay();
                sendClickAt(0, pt);
              }
            }
          }
        } else if (g.kind === 'two' && map.size === 2 && !g.twoMoved && Date.now() - g.startTime < 280) {
          sendClickAt(2, virtualCursorRef.current);
          showToast('Clique direito');
          g.kind = 'longpress-done';
        }
      }

      map.delete(e.pointerId);
      if (map.size === 0) {
        g.kind = 'none';
      }
      return;
    }

    const pt = computeNormCoords(e.clientX, e.clientY);
    if (!pt || !clientRef.current) return;
    clientRef.current.sendMouseButton(false, e.button, pt.x, pt.y);
  };

  const handlePushClipboard = async () => {
    try {
      const text = deskBridge.isDesktopApp
        ? await deskBridge.getClipboard()
        : await navigator.clipboard.readText();
      if (!text) {
        showToast('Área de transferência local vazia.');
        return;
      }
      clientRef.current?.pushClipboard(text);
      showToast('Texto enviado para o PC remoto!');
    } catch {
      showToast('Permita acesso à área de transferência no navegador.');
    }
  };

  const handlePullClipboard = () => {
    clientRef.current?.pullClipboard();
  };

  const handleSwitchRemoteMonitor = (idx: number) => {
    setActiveRemoteMon(idx);
    clientRef.current?.switchMonitor(idx);
    showToast(`Monitor M${idx + 1}`);
  };

  const handleChangeRemotePreset = (preset: DeskPresetKey) => {
    setActivePreset(preset);
    clientRef.current?.changePreset(preset);
    showToast(`Qualidade: ${DESK_PRESETS[preset].shortLabel}`);
  };

  /* ======================= Active Client Viewport ======================= */
  if (sessionActive) {
    const mobileQuickKeys: { label: string; codes: string[] }[] = [
      { label: 'Esc', codes: ['Escape'] },
      { label: 'Tab', codes: ['Tab'] },
      { label: 'Ctrl+C', codes: ['ControlLeft', 'KeyC'] },
      { label: 'Ctrl+V', codes: ['ControlLeft', 'KeyV'] },
      { label: 'Ctrl+Z', codes: ['ControlLeft', 'KeyZ'] },
      { label: 'Ctrl+A', codes: ['ControlLeft', 'KeyA'] },
      { label: 'Espaço', codes: ['Space'] },
      { label: 'Enter', codes: ['Enter'] },
      { label: '⌫', codes: ['Backspace'] },
      { label: 'Del', codes: ['Delete'] },
      { label: 'Win', codes: ['MetaLeft'] },
      { label: '◀', codes: ['ArrowLeft'] },
      { label: '▼', codes: ['ArrowDown'] },
      { label: '▲', codes: ['ArrowUp'] },
      { label: '▶', codes: ['ArrowRight'] },
    ];

    return (
      <div className={`mdesk-viewport ${isTouchUI ? 'is-touch' : ''}`}>
        <div className="mdesk-hud-hotspot" onMouseEnter={revealHudTemporarily} />

        {/* Always-reachable mobile HUD toggle pill when HUD is hidden */}
        {isTouchUI && !hudVisible && !hudPinned && (
          <button
            type="button"
            className="mdesk-mobile-menu-pill"
            onClick={() => {
              setHudVisible(true);
              setHudPinned(true);
            }}
            aria-label="Mostrar barra de controle"
          >
            <SlidersHorizontal size={14} color="var(--banana)" />
            <span>M{activeRemoteMon + 1}</span>
            {stats ? <span className="num">{stats.rttMs}ms</span> : null}
          </button>
        )}

        <header
          className={`mdesk-hud ${hudVisible || hudPinned ? 'visible' : ''}`}
          onMouseEnter={() => {
            if (hudHideTimerRef.current) window.clearTimeout(hudHideTimerRef.current);
            setHudVisible(true);
          }}
          onMouseLeave={() => {
            if (!hudPinned && !isTouchUI) revealHudTemporarily();
          }}
        >
          <div className="mdesk-hud-group">
            <span className="mdesk-live-dot" />
            <strong className="mdesk-hud-title truncate">{sessionTargetName}</strong>
            {stats && (
              <span
                className={`mdesk-route-pill num ${stats.routeType === 'TURN Relay 443' ? 'relay' : ''}`}
                title={`Codec: ${stats.codec} · Perda: ${stats.packetLossPct}%`}
              >
                {stats.routeType === 'TURN Relay 443' ? 'TURN 443' : 'P2P'} · {stats.rttMs} ms ·{' '}
                {stats.fps} fps · {stats.bitrateMbps.toFixed(1)} Mb/s
              </span>
            )}
            {hostInputPaused && (
              <span className="mdesk-paused-pill">Controle pausado pelo dono</span>
            )}
            {hostDesktopLocked && (
              <span className="mdesk-paused-pill">Windows bloqueado (Lock Screen / UAC)</span>
            )}
          </div>

          <div className="mdesk-hud-group">
            {remoteMonitors.length > 1 && (
              <div className="mdesk-mon-switch" role="group" aria-label="Trocar monitor">
                {remoteMonitors.map((m, idx) => (
                  <button
                    key={m.index}
                    type="button"
                    className={`mdesk-mon-btn ${activeRemoteMon === m.index ? 'active' : ''}`}
                    onClick={() => handleSwitchRemoteMonitor(m.index)}
                    title={`${m.name} (Atalho: Ctrl+Alt+${idx + 1})`}
                  >
                    M{idx + 1}
                  </button>
                ))}
              </div>
            )}

            <div className="mdesk-preset-switch" role="group" aria-label="Qualidade">
              <button
                type="button"
                className={`mdesk-preset-btn ${autoQuality ? 'active' : ''}`}
                onClick={() => {
                  const next = !autoQuality;
                  setAutoQuality(next);
                  clientRef.current?.setAutoQuality(next);
                  showToast(next ? 'Qualidade adaptativa (Auto) ativada' : 'Qualidade manual');
                }}
                title="Ajusta qualidade automaticamente conforme RTT e perda de pacotes"
              >
                Auto
              </button>
              {(['capcut', 'balanced', 'office'] as DeskPresetKey[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  className={`mdesk-preset-btn ${!autoQuality && activePreset === key ? 'active' : ''}`}
                  onClick={() => {
                    setAutoQuality(false);
                    clientRef.current?.setAutoQuality(false);
                    handleChangeRemotePreset(key);
                  }}
                  title={DESK_PRESETS[key].label}
                >
                  {DESK_PRESETS[key].shortLabel}
                </button>
              ))}
            </div>

            <button
              type="button"
              className={`mdesk-hud-btn ${viewOnly ? 'active' : ''}`}
              onClick={() => {
                const next = !viewOnly;
                setViewOnly(next);
                if (next) clientRef.current?.releaseAll();
                showToast(next ? 'Modo só visualização (cliques bloqueados)' : 'Controle reativado');
              }}
              title="Alternar modo só visualização (evita cliques acidentais)"
            >
              <Eye size={14} /> <span className="mdesk-hud-label">{viewOnly ? 'Só ver' : 'Controle'}</span>
            </button>

            <input
              ref={fileInputRef}
              type="file"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => {
                void handleSendFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              className="mdesk-hud-btn"
              onClick={() => fileInputRef.current?.click()}
              title="Enviar arquivo para Downloads\\BananaDesk no PC remoto (ou arraste e solte na tela)"
            >
              <Upload size={14} /> <span className="mdesk-hud-label">Arquivo</span>
            </button>

            <button
              type="button"
              className="mdesk-hud-btn"
              onClick={() => void handlePushClipboard()}
              title="Enviar texto copiado daqui para o PC remoto"
            >
              <ClipboardPaste size={14} /> <span className="mdesk-hud-label">Enviar</span>
            </button>
            <button
              type="button"
              className="mdesk-hud-btn"
              onClick={handlePullClipboard}
              title="Puxar texto copiado do PC remoto para cá"
            >
              <ClipboardCopy size={14} /> <span className="mdesk-hud-label">Puxar</span>
            </button>

            {sessionMode === 'account' && hostMeta.updateAvailable && (
              <button
                type="button"
                className="mdesk-hud-btn accent"
                onClick={() => {
                  clientRef.current?.requestRemoteHostUpdate();
                  showToast('Atualizando e reiniciando Host remoto...');
                }}
                title="Baixar e aplicar atualização oficial no PC remoto (reinicia mantendo o Host ativo)"
              >
                <Download size={14} /> <span className="mdesk-hud-label">Atualizar Host</span>
              </button>
            )}
            {sessionMode === 'account' && (
              <>
                <button
                  type="button"
                  className="mdesk-hud-icon"
                  onClick={() => {
                    clientRef.current?.requestRemoteHostRestart();
                    showToast('Reiniciando BananaLive no PC remoto...');
                  }}
                  title="Reiniciar BananaLive no PC remoto"
                  aria-label="Reiniciar Host remoto"
                >
                  <RotateCw size={14} />
                </button>
                <button
                  type="button"
                  className="mdesk-hud-icon"
                  onClick={() => {
                    const ok = window.confirm(
                      'Bloquear o Windows (Win+L) do PC remoto?\n\nAtenção: o Windows bloqueia mouse e teclado de apps portáteis na tela de senha — depois de bloquear, você só conseguirá desbloquear fisicamente no PC.'
                    );
                    if (!ok) return;
                    clientRef.current?.requestRemoteHostLock();
                    showToast('Tela do PC remoto bloqueada (Win+L).');
                  }}
                  title="Bloquear Windows do PC remoto (só desbloqueia fisicamente no PC)"
                  aria-label="Bloquear PC remoto"
                >
                  <Lock size={14} />
                </button>
              </>
            )}

            <button
              type="button"
              className="mdesk-hud-icon"
              onClick={() => setMuted((m) => !m)}
              title={muted ? 'Ativar áudio' : 'Silenciar áudio'}
              aria-label={muted ? 'Ativar áudio' : 'Silenciar áudio'}
            >
              {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
            </button>
            <button
              type="button"
              className="mdesk-hud-icon"
              onClick={() => void toggleFullscreenWithKbLock()}
              title="Tela cheia com captura de Alt+Tab/Esc (Ctrl+Alt+F)"
              aria-label="Alternar tela cheia"
            >
              {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
            {isTouchUI ? (
              <button
                type="button"
                className="mdesk-hud-icon"
                onClick={() => {
                  setHudPinned(false);
                  setHudVisible(false);
                }}
                title="Recolher barra"
                aria-label="Recolher barra"
              >
                <ChevronUp size={15} />
              </button>
            ) : (
              <button
                type="button"
                className={`mdesk-hud-icon ${hudPinned ? 'active' : ''}`}
                onClick={() => setHudPinned((v) => !v)}
                title={hudPinned ? 'Desafixar barra' : 'Fixar barra no topo'}
                aria-label="Fixar barra"
              >
                {hudPinned ? <PinOff size={15} /> : <Pin size={15} />}
              </button>
            )}
            <button
              type="button"
              className="mdesk-hud-btn danger"
              onClick={() => void closeClientSession('Sessão encerrada.')}
              title="Encerrar sessão (Ctrl+Alt+Pause)"
            >
              <LogOut size={14} /> Sair
            </button>
          </div>
        </header>

        <div
          ref={stageRef}
          className="mdesk-stage"
          style={{ cursor: hostInputPaused || viewOnly ? 'default' : remoteCursor }}
          onPointerMove={handlePointerMove}
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerCancel={(e) => {
            touchPointersRef.current.delete(e.pointerId);
            if (touchPointersRef.current.size === 0) {
              gestureRef.current.kind = 'none';
            }
            clientRef.current?.releaseAll();
          }}
          onDragOver={(e) => {
            if (e.dataTransfer?.types?.includes('Files')) {
              e.preventDefault();
              setDragOverFile(true);
            }
          }}
          onDragLeave={() => setDragOverFile(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOverFile(false);
            if (e.dataTransfer?.files?.length) {
              void handleSendFiles(e.dataTransfer.files);
            }
          }}
          onContextMenu={(e) => e.preventDefault()}
        >
          {remoteStream ? (
            <div
              className="mdesk-video-layer"
              style={{
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
              }}
            >
              <video
                ref={videoRef}
                className="mdesk-video"
                playsInline
                autoPlay
                onLoadedMetadata={syncVirtualCursorOverlay}
              />
            </div>
          ) : (
            <div className="mdesk-connecting">
              <LoaderCircle size={26} className="spin" color="var(--banana)" />
              <h2>{sessionTargetName}</h2>
              <p>{sessionStatusText || 'Conectando...'}</p>
              <div className="mdesk-steps" aria-label="Etapas da conexão">
                {(
                  [
                    { id: 'signaling', label: 'Sinalização 443' },
                    { id: 'auth', label: sessionMode === 'account' ? 'PIN PBKDF2' : 'Aprovação' },
                    { id: 'webrtc', label: 'Rota P2P/TURN' },
                    { id: 'media', label: 'Vídeo e Áudio' },
                  ] as { id: DeskConnectStage; label: string }[]
                ).map((st, idx) => {
                  const order: DeskConnectStage[] = ['signaling', 'auth', 'webrtc', 'media'];
                  const curIdx = order.indexOf(connectStage);
                  const state = idx < curIdx ? 'done' : idx === curIdx ? 'active' : 'pending';
                  return (
                    <span key={st.id} className={`mdesk-step-pill ${state}`}>
                      {state === 'done' ? <Check size={11} /> : null}
                      {st.label}
                    </span>
                  );
                })}
              </div>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void closeClientSession('Conexão cancelada.')}
              >
                Cancelar
              </button>
            </div>
          )}

          {sessionStatus === 'reconnecting' && remoteStream && (
            <div className="mdesk-status-banner" role="status">
              <LoaderCircle size={15} className="spin" color="var(--banana)" />
              <span>Sinal instável — reconectando rota WebRTC (ICE Restart)...</span>
            </div>
          )}

          {frozenSeconds >= 4 && sessionStatus === 'connected' && remoteStream && (
            <div className="mdesk-status-banner" role="status">
              <TriangleAlert size={15} color="var(--banana)" />
              <span>Sem novos quadros de vídeo há {frozenSeconds}s.</span>
              <button
                type="button"
                className="btn btn-primary"
                style={{ height: 28, padding: '0 10px', fontSize: 12 }}
                onClick={() => {
                  clientRef.current?.requestKeyframe();
                  setFrozenSeconds(0);
                  showToast('Solicitando atualização de tela ao PC remoto...');
                }}
              >
                <RefreshCw size={12} /> Atualizar tela
              </button>
            </div>
          )}

          {dragOverFile && remoteStream && (
            <div className="mdesk-drop-overlay">
              <Upload size={32} color="var(--banana)" />
              <strong>Solte para enviar ao PC remoto</strong>
              <span>Será salvo em Downloads\BananaDesk</span>
            </div>
          )}

          {fileProgress && (
            <div className="mdesk-file-progress" role="status">
              <div className="mdesk-file-progress-head">
                <strong className="truncate">{fileProgress.name}</strong>
                <span className="num">
                  {fileProgress.status === 'done'
                    ? 'Salvo!'
                    : fileProgress.status === 'error'
                      ? 'Erro'
                      : `${Math.min(100, Math.round((fileProgress.sentBytes / Math.max(1, fileProgress.size)) * 100))}%`}
                </span>
              </div>
              <div className="mdesk-file-bar">
                <div
                  className="mdesk-file-bar-fill"
                  style={{
                    width: `${Math.min(100, Math.round((fileProgress.sentBytes / Math.max(1, fileProgress.size)) * 100))}%`,
                  }}
                />
              </div>
            </div>
          )}

          {/* Virtual cursor indicator for mobile Trackpad / Touch */}
          {isTouchUI && remoteStream && virtualCursorScreen && (
            <span
              className={`mdesk-virtual-cursor ${dragLock ? 'dragging' : ''}`}
              style={{
                transform: `translate3d(${virtualCursorScreen.x}px, ${virtualCursorScreen.y}px, 0)`,
              }}
              aria-hidden="true"
            />
          )}

          {autoplayBlocked && remoteStream && (
            <button
              type="button"
              className="mdesk-audio-pill"
              onClick={() => {
                setMuted(false);
                setAutoplayBlocked(false);
                if (videoRef.current) {
                  videoRef.current.muted = false;
                  videoRef.current.play().catch(() => {});
                }
              }}
            >
              <Volume2 size={15} /> Toque para ativar o áudio
            </button>
          )}

          {toastMsg && (
            <div className="mdesk-toast" role="status">
              {toastMsg}
            </div>
          )}
        </div>

        {/* Mobile Virtual Keyboard Bar + Quick Special Keys */}
        {isTouchUI && remoteStream && mobileKbOpen && (
          <div className="mdesk-mobile-kb-wrap" onPointerDown={(e) => e.stopPropagation()}>
            <div className="mdesk-quick-keys">
              {mobileQuickKeys.map((k) => (
                <button
                  key={k.label}
                  type="button"
                  className="mdesk-qkey-btn"
                  onClick={() => sendQuickCombo(k.codes)}
                >
                  {k.label}
                </button>
              ))}
            </div>
            <div className="mdesk-mobile-kb-row">
              <input
                ref={mobileKbInputRef}
                type="text"
                className="mdesk-mobile-kb-input"
                placeholder="Digite aqui para enviar ao PC..."
                value={mobileKbText}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                onCompositionStart={() => {
                  mobileComposingRef.current = true;
                }}
                onCompositionEnd={(e) => {
                  mobileComposingRef.current = false;
                  const val = e.currentTarget.value;
                  if (val) {
                    clientRef.current?.sendText(val);
                    setMobileKbText('');
                  }
                }}
                onChange={(e) => {
                  const val = e.target.value;
                  if (mobileComposingRef.current) {
                    setMobileKbText(val);
                    return;
                  }
                  if (val) {
                    clientRef.current?.sendText(val);
                    setMobileKbText('');
                  } else {
                    setMobileKbText('');
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Backspace' && !mobileKbText) {
                    e.preventDefault();
                    sendQuickCombo(['Backspace']);
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    if (mobileKbText) {
                      clientRef.current?.sendText(mobileKbText);
                      setMobileKbText('');
                    }
                    sendQuickCombo(['Enter']);
                  }
                }}
              />
              <button
                type="button"
                className="mdesk-dock-btn"
                onClick={() => sendQuickCombo(['Backspace'])}
                aria-label="Apagar"
              >
                ⌫
              </button>
              <button
                type="button"
                className="mdesk-dock-btn"
                onClick={() => {
                  setMobileKbOpen(false);
                  mobileKbInputRef.current?.blur();
                }}
                aria-label="Fechar teclado"
              >
                <X size={15} />
              </button>
            </div>
          </div>
        )}

        {/* Mobile Bottom Touch Action Dock */}
        {isTouchUI && remoteStream && (
          <div className="mdesk-mobile-dock-shell" onPointerDown={(e) => e.stopPropagation()}>
            {mobileDockOpen ? (
              <div className="mdesk-mobile-dock">
                <button
                  type="button"
                  className={`mdesk-dock-btn ${mobileKbOpen ? 'active' : ''}`}
                  onClick={handleToggleMobileKb}
                >
                  <Keyboard size={15} />
                  <span>Teclado</span>
                </button>
                <button
                  type="button"
                  className={`mdesk-dock-btn ${touchMode === 'trackpad' ? 'active' : ''}`}
                  onClick={() => {
                    const next = touchMode === 'trackpad' ? 'direct' : 'trackpad';
                    setTouchMode(next);
                    showToast(
                      next === 'trackpad'
                        ? 'Modo Trackpad (arraste 1 dedo · toque p/ clicar)'
                        : 'Modo Toque Direto (toque onde quiser clicar)'
                    );
                  }}
                >
                  {touchMode === 'trackpad' ? <MousePointer size={15} /> : <Hand size={15} />}
                  <span>{touchMode === 'trackpad' ? 'Trackpad' : 'Toque'}</span>
                </button>
                <button
                  type="button"
                  className="mdesk-dock-btn"
                  onClick={() => {
                    sendClickAt(2, virtualCursorRef.current);
                    showToast('Clique direito');
                  }}
                >
                  <MousePointerClick size={15} />
                  <span>Dir.</span>
                </button>
                <button
                  type="button"
                  className={`mdesk-dock-btn ${dragLock ? 'active' : ''}`}
                  onClick={() => {
                    const next = !dragLock;
                    setDragLock(next);
                    if (!next) clientRef.current?.releaseAll();
                    showToast(next ? 'Arrastar ativado (1 dedo segura e move)' : 'Arrastar desativado');
                  }}
                >
                  <Hand size={15} />
                  <span>Arrastar</span>
                </button>
                <button
                  type="button"
                  className={`mdesk-dock-btn ${zoom > 1.05 ? 'active' : ''}`}
                  onClick={handleCycleZoom}
                >
                  <ZoomIn size={15} />
                  <span className="num">{zoom.toFixed(zoom % 1 === 0 ? 0 : 1)}x</span>
                </button>
                <button
                  type="button"
                  className="mdesk-dock-icon"
                  onClick={() => setMobileDockOpen(false)}
                  aria-label="Recolher controles"
                  title="Recolher controles"
                >
                  <ChevronDown size={15} />
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="mdesk-mobile-dock-pill"
                onClick={() => setMobileDockOpen(true)}
                aria-label="Mostrar controles touch"
              >
                <Keyboard size={14} color="var(--banana)" />
                <span>Controles</span>
                <ChevronUp size={14} />
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  /* ======================= Dashboard (Host + Client) ======================= */
  return (
    <div className="mdesk-shell view-enter">
      <header className="mdesk-topbar">
        <div className="mdesk-topbar-left">
          <button
            type="button"
            className="btn btn-secondary"
            style={{ height: 34, padding: '0 12px', fontSize: 13 }}
            onClick={onBack}
          >
            <ArrowLeft size={14} /> Voltar
          </button>
          <div className="mdesk-brand">
            <span className="mdesk-brand-icon">
              <MousePointerClick size={16} />
            </span>
            <div>
              <strong>BananaDesk</strong>
              <span>Controle remoto · Porta 443 · Sem limite</span>
            </div>
          </div>
        </div>

        <div className="mdesk-topbar-right">
          {user ? (
            <span className="mdesk-user-chip">
              <ShieldCheck size={13} color="var(--leaf)" />
              <span className="truncate">{nickname || user.email}</span>
            </span>
          ) : (
            <span className="mdesk-user-chip muted">Modo visitante (Suporte rápido)</span>
          )}
        </div>
      </header>

      {hostSession && (
        <div className="mdesk-session-banner" role="status">
          <div className="mdesk-session-banner-info">
            <span className="mdesk-live-dot" />
            <span>
              <strong>{hostSession.clientName}</strong> está controlando este PC · Monitor{' '}
              <strong>M{hostSession.monitorIndex + 1}</strong> (
              {DESK_PRESETS[hostSession.preset]?.shortLabel || 'CapCut'})
              {hostSession.inputPaused ? ' · Controle pausado' : ''}
            </span>
          </div>
          <div className="mdesk-session-banner-actions">
            <button
              type="button"
              className="btn btn-secondary"
              style={{ height: 32, padding: '0 10px', fontSize: 12 }}
              onClick={() => void hostRef.current?.setInputPaused(!hostSession.inputPaused)}
            >
              {hostSession.inputPaused ? (
                <>
                  <Play size={13} /> Retomar controle
                </>
              ) : (
                <>
                  <Pause size={13} /> Pausar controle
                </>
              )}
            </button>
            <button
              type="button"
              className="btn btn-danger"
              style={{ height: 32, padding: '0 12px', fontSize: 12 }}
              onClick={() => void hostRef.current?.endActiveSession('Encerrado pelo dono do PC.')}
            >
              <Power size={13} /> Encerrar
            </button>
          </div>
        </div>
      )}

      <main className="mdesk-main">
        <div className={`mdesk-grid ${!isDesktop ? 'client-first' : ''}`}>
          {/* LEFT COLUMN — HOST */}
          <section className="mdesk-card mdesk-card-host">
            <header className="mdesk-card-head">
              <div className="mdesk-card-title">
                <Monitor size={17} color="var(--banana)" />
                <div>
                  <h2>Este PC (Host)</h2>
                  <p>Deixe em stand-by com 0% de GPU até alguém autenticar.</p>
                </div>
              </div>
              {hostAccountActive && <span className="mdesk-badge-on">Online</span>}
            </header>

            {isDesktop ? (
              <div className="mdesk-stack">
                <div className="mdesk-monitors-block">
                  <div className="mdesk-subhead">
                    <span>Monitores detectados ({monitors.length})</span>
                    <button
                      type="button"
                      className="mdesk-mini-link"
                      onClick={() => void refreshMachineInfo()}
                    >
                      <RefreshCw size={12} /> Atualizar
                    </button>
                  </div>
                  <div className="mdesk-monitor-chips">
                    {monitors.length === 0 ? (
                      <span className="field-hint">Detectando monitores...</span>
                    ) : (
                      monitors.map((m, idx) => (
                        <span
                          key={m.index}
                          className={`mdesk-mon-chip num ${m.primary ? 'primary' : ''}`}
                        >
                          <strong>M{idx + 1}</strong> {m.width}×{m.height}
                          {m.primary ? ' · Principal' : ''}
                        </span>
                      ))
                    )}
                  </div>
                </div>

                <label className="field">
                  <span className="field-label">Nome deste PC</span>
                  <input
                    className="input"
                    value={machineName}
                    onChange={(e) => setMachineName(e.target.value)}
                    placeholder="Ex: PC Casa (CapCut)"
                    maxLength={40}
                  />
                </label>

                <label className="field">
                  <span className="field-label">
                    PIN de acesso pessoal
                    <span className="field-hint">
                      {hostPin.trim().length >= 6
                        ? 'PBKDF2 120k + DPAPI Windows'
                        : hostPin.trim().length >= 4
                          ? 'Recomendado 6+ caracteres'
                          : 'Protegido por DPAPI + PBKDF2'}
                    </span>
                  </span>
                  <div className="input-row">
                    <input
                      type={showHostPin ? 'text' : 'password'}
                      className="input"
                      value={hostPin}
                      onChange={(e) => setHostPin(e.target.value)}
                      placeholder="Recomendado 6+ caracteres"
                      maxLength={32}
                    />
                    <button
                      type="button"
                      className="btn btn-secondary btn-icon"
                      style={{ width: 40, height: 40 }}
                      onClick={() => setShowHostPin((v) => !v)}
                      aria-label={showHostPin ? 'Ocultar PIN' : 'Mostrar PIN'}
                    >
                      {showHostPin ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </label>

                <div className="mdesk-two-col">
                  <label className="field">
                    <span className="field-label">Áudio enviado na sessão</span>
                    <select
                      className="input"
                      value={audioMode}
                      onChange={(e) => setAudioMode(e.target.value as DeskAudioOption)}
                    >
                      <option value="system-all">Todo o áudio (CapCut + Windows)</option>
                      <option value="exclude-discord">Áudio do PC sem Discord</option>
                      <option value="none">Sem áudio (somente vídeo)</option>
                    </select>
                  </label>

                  <label className="field">
                    <span className="field-label">Timeout por inatividade</span>
                    <select
                      className="input"
                      value={idleTimeoutMin}
                      onChange={(e) => setIdleTimeoutMin(Number(e.target.value))}
                    >
                      <option value={0}>Desligado</option>
                      <option value={15}>15 minutos</option>
                      <option value={30}>30 minutos</option>
                      <option value={60}>60 minutos</option>
                    </select>
                  </label>
                </div>

                <label className="mdesk-check">
                  <input
                    type="checkbox"
                    checked={keepAwake}
                    onChange={(e) => setKeepAwake(e.target.checked)}
                  />
                  <span>Impedir monitor/PC de suspender ou bloquear automaticamente</span>
                </label>

                <label className="mdesk-check">
                  <input
                    type="checkbox"
                    checked={autoHost}
                    onChange={(e) => setAutoHost(e.target.checked)}
                  />
                  <span>Ativar acesso remoto automaticamente ao abrir o BananaLive</span>
                </label>

                <label className="mdesk-check">
                  <input
                    type="checkbox"
                    checked={autoStartWin}
                    onChange={async (e) => {
                      const next = e.target.checked;
                      const applied = await deskBridge.setAutoStart(next);
                      setAutoStartWin(applied);
                      showToast(
                        applied
                          ? 'BananaLive iniciará na bandeja junto com o Windows.'
                          : 'Inicialização com o Windows desativada.'
                      );
                    }}
                  />
                  <span>Iniciar na bandeja automaticamente com o Windows</span>
                </label>

                <label className="mdesk-check">
                  <input
                    type="checkbox"
                    checked={lockOnDisconnect}
                    onChange={(e) => setLockOnDisconnect(e.target.checked)}
                  />
                  <span>
                    Bloquear Windows (Win+L) ao encerrar sessão remota{' '}
                    <small style={{ color: lockOnDisconnect ? 'var(--banana)' : 'var(--text-3)' }}>
                      (só desbloqueia fisicamente no PC)
                    </small>
                  </span>
                </label>

                {lockOnDisconnect && (
                  <div className="mdesk-security-note" role="note">
                    <TriangleAlert size={14} style={{ flexShrink: 0, color: 'var(--banana)', marginTop: 1 }} />
                    <span>
                      <strong>Atenção:</strong> o Windows bloqueia mouse e teclado de apps portáteis
                      na tela de senha. Se essa opção ficar marcada, após encerrar a sessão você não
                      conseguirá desbloquear o PC remotamente até voltar a ele.
                    </span>
                  </div>
                )}

                {securityAlert && (
                  <div className="inline-error" role="alert">
                    <TriangleAlert size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                    <span style={{ flex: 1 }}>{securityAlert}</span>
                    <button
                      type="button"
                      className="mdesk-mini-link"
                      onClick={() => setSecurityAlert('')}
                      aria-label="Fechar alerta"
                    >
                      <X size={13} />
                    </button>
                  </div>
                )}

                {hostError && (
                  <div className="inline-error" role="alert">
                    <TriangleAlert size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                    <span>{hostError}</span>
                  </div>
                )}

                <div className="mdesk-btn-row">
                  <button
                    type="button"
                    className={`btn ${hostAccountActive ? 'btn-danger' : 'btn-primary'} btn-lg`}
                    style={{ flex: 1 }}
                    disabled={hostBusy}
                    onClick={() => void handleToggleAccountHost()}
                  >
                    {hostBusy ? (
                      <>
                        <LoaderCircle size={15} className="spin" /> Aguarde...
                      </>
                    ) : hostAccountActive ? (
                      <>
                        <Power size={15} /> Desativar acesso
                      </>
                    ) : (
                      <>
                        <Shield size={15} /> Ativar acesso na minha conta
                      </>
                    )}
                  </button>

                  {(hostAccountActive || Boolean(supportHostCode)) && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-lg"
                      onClick={() => void handleMinimizeToTray()}
                      title="Ocultar janela na bandeja do Windows mantendo o Host ativo"
                    >
                      Minimizar para bandeja
                    </button>
                  )}
                </div>

                {/* Support quick code card */}
                <div className="mdesk-subcard">
                  <div className="mdesk-subcard-head">
                    <div>
                      <strong>
                        <Headset size={14} color="var(--banana)" /> Suporte rápido (código único)
                      </strong>
                      <p>Você sempre precisa clicar em Aceitar controle antes de liberar o PC.</p>
                    </div>
                  </div>

                  {supportHostCode ? (
                    <>
                      <div className="mdesk-support-code-row">
                        <span className="mdesk-code-pill num">{supportHostCode}</span>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          style={{ height: 34, padding: '0 10px', fontSize: 12 }}
                          onClick={() => void copySupportCode()}
                        >
                          {copiedSupportCode ? (
                            <>
                              <Check size={13} color="var(--leaf)" /> Copiado
                            </>
                          ) : (
                            <>
                              <Copy size={13} /> Copiar
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger"
                          style={{ height: 34, padding: '0 10px', fontSize: 12 }}
                          disabled={supportHostBusy}
                          onClick={() => void handleToggleSupportHost()}
                        >
                          Fechar
                        </button>
                      </div>
                      {supportRemainSec > 0 && (
                        <span className="field-hint num">
                          <Clock size={11} style={{ display: 'inline', verticalAlign: '-1px' }} /> Expira em{' '}
                          {Math.floor(supportRemainSec / 60)}:
                          {String(supportRemainSec % 60).padStart(2, '0')} · máx. 3 pedidos
                        </span>
                      )}
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-secondary btn-block"
                      disabled={supportHostBusy}
                      onClick={() => void handleToggleSupportHost()}
                    >
                      {supportHostBusy ? 'Gerando código...' : 'Gerar código de suporte (XXX-XXX)'}
                    </button>
                  )}
                </div>

                {/* S9: Access History & Trusted Devices */}
                <div className="mdesk-subcard">
                  <button
                    type="button"
                    className="mdesk-collapse-btn"
                    onClick={() => setHistoryOpen((v) => !v)}
                    aria-expanded={historyOpen}
                  >
                    <span>
                      <History size={14} color="var(--banana)" /> Histórico & Dispositivos ({trustedDevices.length})
                    </span>
                    {historyOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                  </button>

                  {historyOpen && (
                    <div className="mdesk-turn-body">
                      {trustedDevices.length > 0 && (
                        <div className="mdesk-log-list">
                          {trustedDevices.map((d) => (
                            <div key={d.clientId} className="mdesk-log-item">
                              <div className="mdesk-host-meta">
                                <strong>
                                  {d.clientName}
                                  {d.revoked && <span className="mdesk-busy-tag">Revogado</span>}
                                </strong>
                                <span className="num">
                                  Último acesso: {new Date(d.lastSeenAt).toLocaleString('pt-BR')}
                                </span>
                              </div>
                              <button
                                type="button"
                                className={`btn ${d.revoked ? 'btn-secondary' : 'btn-danger'}`}
                                style={{ height: 28, padding: '0 9px', fontSize: 11.5 }}
                                onClick={() => {
                                  const next = setDeviceRevoked(d.clientId, !d.revoked);
                                  setTrustedDevices(next);
                                  showToast(
                                    !d.revoked
                                      ? `Dispositivo "${d.clientName}" revogado.`
                                      : `Dispositivo "${d.clientName}" liberado.`
                                  );
                                }}
                              >
                                {d.revoked ? 'Liberar' : 'Revogar'}
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      {accessLog.length === 0 ? (
                        <p className="field-hint">Nenhum acesso registrado neste PC ainda.</p>
                      ) : (
                        <div className="mdesk-log-list">
                          {accessLog.slice(0, 8).map((ev) => (
                            <div key={ev.id} className="mdesk-log-item compact">
                              <span>
                                <strong>{ev.clientName}</strong> ·{' '}
                                {ev.outcome === 'connected'
                                  ? 'Conectado'
                                  : ev.outcome === 'locked-out'
                                    ? 'Bloqueado (PIN)'
                                    : ev.outcome === 'denied-pin'
                                      ? 'PIN errado'
                                      : 'Recusado'}
                              </span>
                              <span className="field-hint num">
                                {new Date(ev.startedAt).toLocaleTimeString('pt-BR', {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="mdesk-browser-notice">
                <Globe size={22} color="var(--banana)" />
                <h3>Modo Cliente no navegador</h3>
                <p>
                  Pelo navegador você conecta e controla seus PCs à distância (inclusive do
                  escritório sem instalar nada).
                </p>
                <p>
                  Para receber acesso neste computador (ser <strong>Host</strong>), abra o{' '}
                  <strong>BananaLive.exe</strong> no Windows de casa e ative o BananaDesk por lá.
                </p>
              </div>
            )}
          </section>

          {/* RIGHT COLUMN — CLIENT */}
          <section className="mdesk-card mdesk-card-client">
            <header className="mdesk-card-head">
              <div className="mdesk-card-title">
                <Laptop size={17} color="var(--banana)" />
                <div>
                  <h2>Conectar a um PC (Cliente)</h2>
                  <p>Funciona pelo .exe portátil ou direto no navegador.</p>
                </div>
              </div>
            </header>

            <div className="mdesk-stack">
              {/* Preset selector */}
              <div className="field">
                <span className="field-label">
                  Qualidade inicial
                  <span className="field-hint">{DESK_PRESETS[clientPreset].description}</span>
                </span>
                <div className="segmented" role="group" aria-label="Preset de qualidade">
                  {(['capcut', 'balanced', 'office'] as DeskPresetKey[]).map((k) => (
                    <button
                      key={k}
                      type="button"
                      className="seg"
                      aria-pressed={clientPreset === k}
                      onClick={() => {
                        setClientPreset(k);
                        saveClientPreset(k);
                      }}
                    >
                      {k === 'office' ? 'Rede Fraca' : DESK_PRESETS[k].shortLabel}
                    </button>
                  ))}
                </div>
              </div>

              {clientError && (
                <div className="inline-error" role="alert">
                  <TriangleAlert size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>{clientError}</span>
                </div>
              )}

              {/* My Online PCs */}
              <div className="mdesk-subcard">
                <div className="mdesk-subhead">
                  <span>Meus PCs online ({onlineHosts.length})</span>
                  <span
                    className={`field-hint ${isPrivateChannel ? 'mdesk-priv-ok' : ''}`}
                    title={
                      isPrivateChannel
                        ? 'Canal privado Supabase Realtime com RLS ativo'
                        : 'Sinalização porta 443 + PIN PBKDF2 + HMAC'
                    }
                  >
                    {isPrivateChannel ? 'Canal privado · 443' : 'Porta 443 · HMAC'}
                  </span>
                </div>

                {!user ? (
                  <p className="field-hint">
                    Entre na sua conta no lobby para ver e conectar automaticamente nos seus PCs
                    salvos.
                  </p>
                ) : onlineHosts.length === 0 ? (
                  <p className="field-hint">
                    Nenhum PC seu está online no BananaDesk agora. Deixe o BananaLive.exe aberto em
                    casa com o acesso ativado.
                  </p>
                ) : (
                  <div className="mdesk-host-list">
                    {onlineHosts.map((host) => {
                      const isSelf = isDesktop && host.deviceId === deviceIdRef.current;
                      const isSelected = selectedHostId === host.deviceId;
                      const onlineMin = host.startedAt
                        ? Math.max(0, Math.round((Date.now() - host.startedAt) / 60_000))
                        : null;
                      const outdated =
                        Boolean(host.updateAvailable) ||
                        (host.appVersion && host.appVersion !== DESK_APP_VERSION);
                      return (
                        <div key={host.deviceId} className="mdesk-host-item">
                          <div className="mdesk-host-row">
                            <span className="mdesk-live-dot" />
                            <div className="mdesk-host-meta">
                              <strong>
                                {host.machineName}
                                {isSelf && <span className="mdesk-self-tag">Este PC</span>}
                                {host.busy && <span className="mdesk-busy-tag">Em uso</span>}
                                {host.locked && <span className="mdesk-busy-tag">Bloqueado</span>}
                                {outdated && (
                                  <span className="mdesk-self-tag">
                                    v{host.appVersion || '?'} · Atualizar
                                  </span>
                                )}
                              </strong>
                              <span className="num">
                                {host.monitors.length > 0
                                  ? `${host.monitors.length} ${host.monitors.length === 1 ? 'monitor' : 'monitores'} (${host.monitors
                                      .map((m) => `${m.width}×${m.height}`)
                                      .slice(0, 3)
                                      .join(' · ')})`
                                  : 'Pronto para conectar'}
                                {onlineMin !== null
                                  ? onlineMin < 1
                                    ? ' · online agora'
                                    : onlineMin < 60
                                      ? ` · online há ${onlineMin} min`
                                      : ` · online há ${Math.floor(onlineMin / 60)}h`
                                  : ''}
                              </span>
                            </div>
                            <button
                              type="button"
                              className="btn btn-primary"
                              style={{ height: 32, padding: '0 12px', fontSize: 12 }}
                              disabled={host.busy}
                              onClick={() => {
                                setClientError('');
                                if (isSelected) {
                                  setSelectedHostId(null);
                                } else {
                                  setSelectedHostId(host.deviceId);
                                  setConnectPin(savedPins[host.deviceId] || '');
                                  setRememberPin(isDesktop || Boolean(savedPins[host.deviceId]));
                                }
                              }}
                            >
                              {isSelected ? 'Fechar' : 'Conectar'}
                            </button>
                          </div>

                          {isSelected && (
                            <form
                              className="mdesk-pin-inline"
                              onSubmit={(e) => {
                                e.preventDefault();
                                void handleConnectAccountHost(host);
                              }}
                            >
                              <div className="input-row">
                                <input
                                  type="password"
                                  className="input"
                                  style={{ height: 36 }}
                                  placeholder="Digite o PIN deste PC"
                                  value={connectPin}
                                  onChange={(e) => setConnectPin(e.target.value)}
                                  autoFocus
                                  required
                                />
                                <button
                                  type="submit"
                                  className="btn btn-primary"
                                  style={{ height: 36, padding: '0 14px', fontSize: 13 }}
                                >
                                  <Lock size={13} /> Entrar
                                </button>
                              </div>
                              <label className="mdesk-check" style={{ fontSize: 12 }}>
                                <input
                                  type="checkbox"
                                  checked={rememberPin}
                                  onChange={(e) => setRememberPin(e.target.checked)}
                                />
                                <span>
                                  Lembrar PIN neste dispositivo
                                  {!isDesktop ? ' (evite em PC compartilhado / da empresa)' : ''}
                                </span>
                              </label>
                            </form>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Support code connect */}
              <form className="mdesk-subcard" onSubmit={(e) => void handleConnectSupport(e)}>
                <div className="mdesk-subhead">
                  <span>Conectar por código de suporte</span>
                </div>
                <div className="input-row">
                  <input
                    className="input num"
                    inputMode="numeric"
                    placeholder="XXX-XXX"
                    value={supportCodeInput}
                    onChange={(e) => setSupportCodeInput(formatSupportCode(e.target.value))}
                    maxLength={7}
                  />
                  <button
                    type="submit"
                    className="btn btn-secondary"
                    style={{ height: 40, padding: '0 14px', flexShrink: 0 }}
                    disabled={normalizeSupportCodeDigits(supportCodeInput).length !== 6}
                  >
                    Pedir controle
                  </button>
                </div>
              </form>

              {/* Collapsible TURN 443 Firewall Config */}
              <div className="mdesk-subcard">
                <button
                  type="button"
                  className="mdesk-collapse-btn"
                  onClick={() => setTurnOpen((v) => !v)}
                  aria-expanded={turnOpen}
                >
                  <span>
                    <Wifi size={14} color="var(--banana)" /> Rede do escritório / Firewall (TURN 443
                    opcional)
                  </span>
                  {turnOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                </button>

                {turnOpen && (
                  <div className="mdesk-turn-body">
                    <p className="field-hint">
                      Se o firewall corporativo bloquear WebRTC P2P direto, configure um servidor
                      TURN sobre TLS na porta 443 (ex: Cloudflare Calls TURN).
                    </p>

                    <label className="mdesk-check">
                      <input
                        type="checkbox"
                        checked={turnConfig.enabled}
                        onChange={(e) =>
                          setTurnConfig((c) => ({ ...c, enabled: e.target.checked }))
                        }
                      />
                      <span>Ativar TURN 443 personalizado</span>
                    </label>

                    <label className="field">
                      <span className="field-label">URLs TURN (separadas por vírgula)</span>
                      <input
                        className="input"
                        value={turnConfig.urls}
                        onChange={(e) => setTurnConfig((c) => ({ ...c, urls: e.target.value }))}
                        placeholder="turns:turn.cloudflare.com:443?transport=tcp"
                      />
                    </label>

                    <div className="mdesk-two-col">
                      <label className="field">
                        <span className="field-label">Username</span>
                        <input
                          className="input"
                          value={turnConfig.username}
                          onChange={(e) =>
                            setTurnConfig((c) => ({ ...c, username: e.target.value }))
                          }
                          placeholder="Usuário TURN"
                        />
                      </label>
                      <label className="field">
                        <span className="field-label">Credential</span>
                        <div className="input-row">
                          <input
                            type={showTurnCred ? 'text' : 'password'}
                            className="input"
                            value={turnConfig.credential}
                            onChange={(e) =>
                              setTurnConfig((c) => ({ ...c, credential: e.target.value }))
                            }
                            placeholder="Token / senha"
                          />
                          <button
                            type="button"
                            className="btn btn-secondary btn-icon"
                            style={{ width: 38, height: 38 }}
                            onClick={() => setShowTurnCred((v) => !v)}
                            aria-label="Mostrar credential"
                          >
                            {showTurnCred ? <EyeOff size={14} /> : <Eye size={14} />}
                          </button>
                        </div>
                      </label>
                    </div>

                    <label className="mdesk-check">
                      <input
                        type="checkbox"
                        checked={turnConfig.forceRelay}
                        onChange={(e) =>
                          setTurnConfig((c) => ({ ...c, forceRelay: e.target.checked }))
                        }
                      />
                      <span>Forçar sempre via TURN Relay 443</span>
                    </label>
                  </div>
                )}
              </div>

              <div className="mdesk-shortcuts-hint">
                {isTouchUI ? (
                  <span>
                    No celular: <strong>1 dedo</strong> move o cursor · <strong>toque</strong>{' '}
                    clica · <strong>2 dedos</strong> clique direito / scroll · <strong>pinça</strong>{' '}
                    dá zoom
                  </span>
                ) : (
                  <span>
                    Atalhos na sessão: <strong>Ctrl+Alt+1/2/3</strong> trocar monitor ·{' '}
                    <strong>Ctrl+Alt+F</strong> tela cheia · <strong>Ctrl+Alt+Pause</strong> sair
                  </span>
                )}
              </div>
            </div>
          </section>
        </div>
      </main>

      {/* Support Explicit Approval Modal */}
      {supportRequest && (
        <div className="modal-backdrop">
          <div className="modal-card modal-compact" role="dialog" aria-modal="true">
            <div className="modal-body">
              <div className="mdesk-modal-badge">
                <Headset size={15} /> Pedido de suporte remoto
              </div>
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 19 }}>
                {supportRequest.clientName} quer controlar este PC
              </h2>
              <p className="field-hint" style={{ fontSize: 13.5, lineHeight: 1.5 }}>
                Ao aceitar, esta pessoa verá sua tela e poderá usar mouse e teclado. Você pode
                pausar o controle ou encerrar a qualquer momento.
              </p>
              <div
                className="modal-foot"
                style={{ padding: 0, borderTop: 'none', background: 'transparent' }}
              >
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void hostRef.current?.rejectSupportRequest()}
                >
                  <X size={14} /> Recusar
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void hostRef.current?.acceptSupportRequest()}
                >
                  <Check size={14} /> Aceitar controle
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
