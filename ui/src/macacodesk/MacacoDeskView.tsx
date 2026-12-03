import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardCopy,
  ClipboardPaste,
  Copy,
  Eye,
  EyeOff,
  Globe,
  Headset,
  Laptop,
  LoaderCircle,
  Lock,
  LogOut,
  Maximize2,
  Minimize2,
  Monitor,
  MousePointerClick,
  Pause,
  Pin,
  PinOff,
  Play,
  Power,
  RefreshCw,
  Shield,
  ShieldCheck,
  TriangleAlert,
  Volume2,
  VolumeX,
  Wifi,
  X,
} from 'lucide-react';
import { deskBridge } from './deskBridge';
import { MacacoDeskClient, MacacoDeskHost } from './deskEngine';
import {
  acquireAccountDeskBus,
  formatSupportCode,
  generateSupportCode,
  getOrCreateDeskDeviceId,
  loadClientPreset,
  loadDeskHostPrefs,
  loadDeskTurnConfig,
  loadSavedDevicePins,
  normalizeSupportCodeDigits,
  saveClientPreset,
  saveDeskHostPrefs,
  saveDeskTurnConfig,
  saveDevicePin,
} from './deskSignaling';
import {
  DESK_PRESETS,
  type DeskAudioOption,
  type DeskHostSessionInfo,
  type DeskMonitorInfo,
  type DeskOnlineHost,
  type DeskPresetKey,
  type DeskStats,
  type DeskSupportRequest,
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
  const [showHostPin, setShowHostPin] = useState(false);
  const [audioMode, setAudioMode] = useState<DeskAudioOption>(() => loadDeskHostPrefs().audioMode);
  const [keepAwake, setKeepAwake] = useState<boolean>(() => loadDeskHostPrefs().keepAwake);
  const [hostAccountActive, setHostAccountActive] = useState(false);
  const [hostBusy, setHostBusy] = useState(false);
  const [hostError, setHostError] = useState('');
  const [hostSession, setHostSession] = useState<DeskHostSessionInfo | null>(null);

  // Support host state
  const [supportHostCode, setSupportHostCode] = useState('');
  const [supportHostBusy, setSupportHostBusy] = useState(false);
  const [copiedSupportCode, setCopiedSupportCode] = useState(false);
  const [supportRequest, setSupportRequest] = useState<DeskSupportRequest | null>(null);

  // Client discovery & connect state
  const [onlineHosts, setOnlineHosts] = useState<DeskOnlineHost[]>([]);
  const [selectedHostId, setSelectedHostId] = useState<string | null>(null);
  const [connectPin, setConnectPin] = useState('');
  const [rememberPin, setRememberPin] = useState(true);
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
  const [sessionTargetName, setSessionTargetName] = useState('');
  const [sessionStatus, setSessionStatus] = useState<
    'idle' | 'authenticating' | 'waiting-approval' | 'connecting' | 'connected'
  >('idle');
  const [sessionStatusText, setSessionStatusText] = useState('');
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [remoteMonitors, setRemoteMonitors] = useState<DeskMonitorInfo[]>([]);
  const [activeRemoteMon, setActiveRemoteMon] = useState(0);
  const [remoteCursor, setRemoteCursor] = useState('default');
  const [hostInputPaused, setHostInputPaused] = useState(false);
  const [activePreset, setActivePreset] = useState<DeskPresetKey>(clientPreset);
  const [stats, setStats] = useState<DeskStats | null>(null);
  const [muted, setMuted] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hudPinned, setHudPinned] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const [toastMsg, setToastMsg] = useState('');

  const hostRef = useRef<MacacoDeskHost | null>(null);
  const clientRef = useRef<MacacoDeskClient | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const pendingMoveRef = useRef<{ x: number; y: number } | null>(null);
  const rafMoveRef = useRef<number | null>(null);
  const hudHideTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);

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

  // Persist host prefs
  useEffect(() => {
    saveDeskHostPrefs({ machineName, pin: hostPin, audioMode, keepAwake });
    if (hostRef.current) {
      void hostRef.current.updateConfig({ machineName, audioMode, turnConfig });
    }
  }, [machineName, hostPin, audioMode, keepAwake, turnConfig]);

  // Persist TURN config
  useEffect(() => {
    saveDeskTurnConfig(turnConfig);
  }, [turnConfig]);

  // Keep awake enforcement when Host is active
  useEffect(() => {
    if (!isDesktop) return;
    const shouldStayAwake = keepAwake && (hostAccountActive || Boolean(supportHostCode));
    void deskBridge.setKeepAwake(shouldStayAwake);
  }, [isDesktop, keepAwake, hostAccountActive, supportHostCode]);

  // Subscribe to account online hosts list (uses shared AccountDeskBus -> zero duplicate joins!)
  useEffect(() => {
    if (!user) {
      setOnlineHosts([]);
      return;
    }
    const bus = acquireAccountDeskBus(user.id);
    const unsub = bus.onHosts((hosts) => {
      setOnlineHosts(hosts);
    });
    return () => {
      unsub();
      bus.release();
    };
  }, [user?.id]);

  // Cleanup everything on unmount
  useEffect(() => {
    return () => {
      if (rafMoveRef.current) cancelAnimationFrame(rafMoveRef.current);
      if (hudHideTimerRef.current) window.clearTimeout(hudHideTimerRef.current);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      void deskBridge.setInputCapture(false);
      void deskBridge.setKeepAwake(false);
      void clientRef.current?.disconnect('Saiu do MacacoDesk.', true);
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
        },
        {
          onSessionChanged: setHostSession,
          onSupportRequest: setSupportRequest,
        }
      );
    }
    return hostRef.current;
  }, [machineName, audioMode, turnConfig, monitors]);

  const handleToggleAccountHost = async () => {
    if (!isDesktop) return;
    setHostError('');
    if (hostAccountActive) {
      setHostBusy(true);
      try {
        await hostRef.current?.stopAccountStandby();
        setHostAccountActive(false);
      } finally {
        setHostBusy(false);
      }
      return;
    }

    if (!user) {
      setHostError('Entre na sua conta no lobby do MacacoLive para ativar o modo "Meus PCs".');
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
    } catch (err: any) {
      setHostError(err?.message || 'Não foi possível ativar o acesso remoto.');
    } finally {
      setHostBusy(false);
    }
  };

  const handleToggleSupportHost = async () => {
    if (!isDesktop) return;
    setHostError('');
    if (supportHostCode) {
      setSupportHostBusy(true);
      try {
        await hostRef.current?.stopSupportStandby();
        setSupportHostCode('');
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
      });
      await host.startSupportStandby(code);
      setSupportHostCode(code);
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
    setAutoplayBlocked(false);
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
      starter: (cli: MacacoDeskClient) => Promise<void>
    ) => {
      setClientError('');
      await closeClientSession();

      setSessionTargetName(targetLabel);
      setActivePreset(preset);
      setSessionActive(true);
      setSessionStatus('authenticating');
      setSessionStatusText('Iniciando conexão segura (porta 443)...');
      setHudVisible(true);

      const cli = new MacacoDeskClient(turnConfig, {
        onStatus: (st, text) => {
          if (st === 'closed') return;
          setSessionStatus(st);
          setSessionStatusText(text);
        },
        onRemoteStream: (stream) => {
          setRemoteStream(stream);
        },
        onMonitors: (list, active) => {
          setRemoteMonitors(list);
          setActiveRemoteMon(active);
        },
        onCursorShape: setRemoteCursor,
        onHostState: (paused, nextPreset) => {
          setHostInputPaused(paused);
          if (nextPreset) setActivePreset(nextPreset);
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
        onStats: setStats,
        onDisconnected: (reason) => {
          clientRef.current = null;
          setSessionActive(false);
          setSessionStatus('idle');
          setRemoteStream(null);
          setStats(null);
          setRemoteCursor('default');
          setHostInputPaused(false);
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
    await startClientSession(host.machineName, clientPreset, (cli) =>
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
    await startClientSession(`Suporte ${formatSupportCode(digits)}`, clientPreset, (cli) =>
      cli.connectSupportCode({
        code: digits,
        clientName: nickname.trim() || user?.email || 'Suporte',
        preset: clientPreset,
      })
    );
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

      e.preventDefault();
      if (e.repeat) return;
      clientRef.current.sendKey(e.code, true);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (!clientRef.current) return;
      if (e.ctrlKey && e.altKey && (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3' || e.code === 'KeyF' || e.code === 'Pause')) {
        e.preventDefault();
        return;
      }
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
  }, [sessionActive, remoteMonitors.length, isFullscreen, closeClientSession, showToast]);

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

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.clientY <= 10) {
      revealHudTemporarily();
    }
    const pt = computeNormCoords(e.clientX, e.clientY);
    if (!pt || !clientRef.current) return;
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
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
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
    return (
      <div className="mdesk-viewport">
        <div className="mdesk-hud-hotspot" onMouseEnter={revealHudTemporarily} />

        <header
          className={`mdesk-hud ${hudVisible || hudPinned ? 'visible' : ''}`}
          onMouseEnter={() => {
            if (hudHideTimerRef.current) window.clearTimeout(hudHideTimerRef.current);
            setHudVisible(true);
          }}
          onMouseLeave={() => {
            if (!hudPinned) revealHudTemporarily();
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
              {(['capcut', 'balanced', 'office'] as DeskPresetKey[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  className={`mdesk-preset-btn ${activePreset === key ? 'active' : ''}`}
                  onClick={() => handleChangeRemotePreset(key)}
                  title={DESK_PRESETS[key].label}
                >
                  {DESK_PRESETS[key].shortLabel}
                </button>
              ))}
            </div>

            <button
              type="button"
              className="mdesk-hud-btn"
              onClick={() => void handlePushClipboard()}
              title="Enviar texto copiado daqui para o PC remoto"
            >
              <ClipboardPaste size={14} /> Enviar
            </button>
            <button
              type="button"
              className="mdesk-hud-btn"
              onClick={handlePullClipboard}
              title="Puxar texto copiado do PC remoto para cá"
            >
              <ClipboardCopy size={14} /> Puxar
            </button>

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
              onClick={() => {
                const next = !isFullscreen;
                setIsFullscreen(next);
                void deskBridge.setFullscreen(next, videoRef.current);
              }}
              title="Tela cheia (Ctrl+Alt+F)"
              aria-label="Alternar tela cheia"
            >
              {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
            <button
              type="button"
              className={`mdesk-hud-icon ${hudPinned ? 'active' : ''}`}
              onClick={() => setHudPinned((v) => !v)}
              title={hudPinned ? 'Desafixar barra' : 'Fixar barra no topo'}
              aria-label="Fixar barra"
            >
              {hudPinned ? <PinOff size={15} /> : <Pin size={15} />}
            </button>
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
          style={{ cursor: hostInputPaused ? 'not-allowed' : remoteCursor }}
          onPointerMove={handlePointerMove}
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerCancel={() => clientRef.current?.releaseAll()}
          onContextMenu={(e) => e.preventDefault()}
        >
          {remoteStream ? (
            <video ref={videoRef} className="mdesk-video" playsInline autoPlay />
          ) : (
            <div className="mdesk-connecting">
              <LoaderCircle size={26} className="spin" color="var(--banana)" />
              <h2>{sessionTargetName}</h2>
              <p>{sessionStatusText || 'Conectando...'}</p>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void closeClientSession('Conexão cancelada.')}
              >
                Cancelar
              </button>
            </div>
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
              <strong>MacacoDesk</strong>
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
        <div className="mdesk-grid">
          {/* LEFT COLUMN — HOST */}
          <section className="mdesk-card">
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
                    <span className="field-hint">Nunca trafega em texto puro</span>
                  </span>
                  <div className="input-row">
                    <input
                      type={showHostPin ? 'text' : 'password'}
                      className="input"
                      value={hostPin}
                      onChange={(e) => setHostPin(e.target.value)}
                      placeholder="Mínimo 4 dígitos ou caracteres"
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

                <label className="mdesk-check">
                  <input
                    type="checkbox"
                    checked={keepAwake}
                    onChange={(e) => setKeepAwake(e.target.checked)}
                  />
                  <span>Impedir PC de suspender enquanto o acesso estiver ativo</span>
                </label>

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
                  <strong>MacacoLive.exe</strong> no Windows de casa e ative o MacacoDesk por lá.
                </p>
              </div>
            )}
          </section>

          {/* RIGHT COLUMN — CLIENT */}
          <section className="mdesk-card">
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
                  <span className="field-hint">Porta 443</span>
                </div>

                {!user ? (
                  <p className="field-hint">
                    Entre na sua conta no lobby para ver e conectar automaticamente nos seus PCs
                    salvos.
                  </p>
                ) : onlineHosts.length === 0 ? (
                  <p className="field-hint">
                    Nenhum PC seu está online no MacacoDesk agora. Deixe o MacacoLive.exe aberto em
                    casa com o acesso ativado.
                  </p>
                ) : (
                  <div className="mdesk-host-list">
                    {onlineHosts.map((host) => {
                      const isSelf = isDesktop && host.deviceId === deviceIdRef.current;
                      const isSelected = selectedHostId === host.deviceId;
                      return (
                        <div key={host.deviceId} className="mdesk-host-item">
                          <div className="mdesk-host-row">
                            <span className="mdesk-live-dot" />
                            <div className="mdesk-host-meta">
                              <strong>
                                {host.machineName}
                                {isSelf && <span className="mdesk-self-tag">Este PC</span>}
                                {host.busy && <span className="mdesk-busy-tag">Em uso</span>}
                              </strong>
                              <span className="num">
                                {host.monitors.length > 0
                                  ? `${host.monitors.length} ${host.monitors.length === 1 ? 'monitor' : 'monitores'} (${host.monitors
                                      .map((m) => `${m.width}×${m.height}`)
                                      .slice(0, 3)
                                      .join(' · ')})`
                                  : 'Pronto para conectar'}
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
                                  setRememberPin(true);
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
                                <span>Lembrar PIN neste dispositivo</span>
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
                <span>
                  Atalhos na sessão: <strong>Ctrl+Alt+1/2/3</strong> trocar monitor ·{' '}
                  <strong>Ctrl+Alt+F</strong> tela cheia · <strong>Ctrl+Alt+Pause</strong> sair
                </span>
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
