import type { RealtimeChannel } from '@supabase/supabase-js';
import { deskBridge } from './deskBridge';
import {
  AccountDeskBus,
  acquireAccountDeskBus,
  appendAccessLog,
  buildIceConfiguration,
  computeChallengeProof,
  constantTimeEqual,
  createSupportDeskChannel,
  deriveSessionMacKey,
  getOrCreateDeskDeviceId,
  hashDevicePin,
  isDeviceRevoked,
  recordTrustedDevice,
  removeDeskChannel,
  sendDeskSignal,
  signDeskEnvelope,
  verifyDeskEnvelopeMac,
} from './deskSignaling';
import {
  DESK_PRESETS,
  type DeskAccessLogEntry,
  type DeskAudioOption,
  type DeskConnectStage,
  type DeskFastMessage,
  type DeskFileMessage,
  type DeskFileProgress,
  type DeskHostSessionInfo,
  type DeskMonitorInfo,
  type DeskPresetKey,
  type DeskReliableMessage,
  type DeskSignalEnvelope,
  type DeskStats,
  type DeskSupportRequest,
  type DeskTurnConfig,
} from './deskTypes';

export const DESK_APP_VERSION = '2.0.0';

function prioritizeH264(transceiver: RTCRtpTransceiver) {
  try {
    if (typeof RTCRtpSender === 'undefined' || !RTCRtpSender.getCapabilities) return;
    const caps = RTCRtpSender.getCapabilities('video');
    if (!caps?.codecs?.length) return;
    const h264 = caps.codecs.filter((c) => c.mimeType.toLowerCase() === 'video/h264');
    const others = caps.codecs.filter((c) => c.mimeType.toLowerCase() !== 'video/h264');
    if (h264.length > 0 && typeof transceiver.setCodecPreferences === 'function') {
      transceiver.setCodecPreferences([...h264, ...others]);
    }
  } catch {}
}

function tuneSdp(sdp: string, presetKey: DeskPresetKey): string {
  const preset = DESK_PRESETS[presetKey];
  const maxKbps = Math.round(preset.bitrateMbps * 1000);
  const startKbps = Math.max(1500, Math.round(maxKbps * 0.65));
  const minKbps = Math.max(800, Math.round(maxKbps * 0.25));
  const audioBps = preset.audioKbps * 1000;

  const lines = sdp.split(/\r?\n/);
  const out: string[] = [];
  let section: '' | 'video' | 'audio' = '';
  let opusPt: string | null = null;

  for (const line of lines) {
    const mOpus = line.match(/^a=rtpmap:(\d+)\s+opus\/48000/i);
    if (mOpus) opusPt = mOpus[1];
  }

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    if (line.startsWith('m=video')) {
      section = 'video';
      out.push(line);
      out.push(`b=AS:${maxKbps}`);
      continue;
    }
    if (line.startsWith('m=audio')) {
      section = 'audio';
      out.push(line);
      continue;
    }
    if (line.startsWith('m=')) {
      section = '';
      out.push(line);
      continue;
    }

    if (section === 'video' && line.startsWith('b=AS:')) {
      continue;
    }

    if (section === 'video' && line.startsWith('a=fmtp:')) {
      if (!line.includes('x-google-max-bitrate')) {
        line += `;x-google-min-bitrate=${minKbps};x-google-start-bitrate=${startKbps};x-google-max-bitrate=${maxKbps}`;
      }
      out.push(line);
      continue;
    }

    if (section === 'audio' && opusPt && line.startsWith(`a=fmtp:${opusPt} `)) {
      const additions = [
        'stereo=1',
        'sprop-stereo=1',
        'cbr=1',
        `maxaveragebitrate=${audioBps}`,
        'useinbandfec=1',
      ];
      for (const kv of additions) {
        const key = kv.split('=')[0];
        if (!line.includes(`${key}=`)) {
          line += `;${kv}`;
        }
      }
      out.push(line);
      continue;
    }

    out.push(line);
  }

  return out.join('\r\n');
}

async function applyVideoSenderPreset(sender: RTCRtpSender | null, presetKey: DeskPresetKey) {
  if (!sender) return;
  const preset = DESK_PRESETS[presetKey];
  try {
    if (sender.track && 'contentHint' in sender.track) {
      sender.track.contentHint = preset.contentHint;
    }
  } catch {}
  try {
    const params = sender.getParameters();
    if (!params.encodings || params.encodings.length === 0) {
      params.encodings = [{}];
    }
    params.encodings[0].maxBitrate = Math.round(preset.bitrateMbps * 1_000_000);
    params.encodings[0].maxFramerate = preset.fps;
    params.encodings[0].scaleResolutionDownBy = 1;
    (params as any).degradationPreference = 'maintain-resolution';
    await sender.setParameters(params);
  } catch {}
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/* ============================================================================
   MacacoDeskHost — Stand-by until authenticated, then DXGI + WASAPI + SendInput
   ============================================================================ */

export interface DeskHostCallbacks {
  onSessionChanged: (session: DeskHostSessionInfo | null) => void;
  onSupportRequest: (req: DeskSupportRequest | null) => void;
  onSupportExpired?: () => void;
  onSecurityAlert?: (msg: string) => void;
  onAccessLogUpdated?: (log: DeskAccessLogEntry[]) => void;
  onStatusLog?: (msg: string) => void;
}

interface DeskSignalTransport {
  send: (env: DeskSignalEnvelope) => Promise<void>;
}

interface PendingAuth {
  sessionId: string;
  clientId: string;
  clientName: string;
  preset: DeskPresetKey;
  nonce: string;
  transport: DeskSignalTransport;
  expiresAt: number;
}

export class MacacoDeskHost {
  private deviceId: string;
  private machineName: string;
  private userId = '';
  private pinHash = '';
  private audioMode: DeskAudioOption;
  private turnConfig: DeskTurnConfig;
  private monitors: DeskMonitorInfo[] = [];
  private idleTimeoutMin = 0;
  private lockOnDisconnect = false;
  private startedAt = Date.now();
  private updateAvailable = false;
  private cb: DeskHostCallbacks;

  private accountBus: AccountDeskBus | null = null;
  private accountUnsub: (() => void) | null = null;
  private supportChannel: RealtimeChannel | null = null;
  private supportCode = '';
  private supportExpiryTimer: number | null = null;
  private supportRequestsCount = 0;

  // S4: Progressive brute-force protection
  private failedPinAttempts = 0;
  private lockoutUntil = 0;

  private pendingAuth: PendingAuth | null = null;
  private pendingSupport: {
    req: DeskSupportRequest;
    transport: DeskSignalTransport;
  } | null = null;

  private pc: RTCPeerConnection | null = null;
  private fastDc: RTCDataChannel | null = null;
  private reliableDc: RTCDataChannel | null = null;
  private filesDc: RTCDataChannel | null = null;
  private videoSender: RTCRtpSender | null = null;
  private activeTransport: DeskSignalTransport | null = null;
  private activeSession: DeskHostSessionInfo | null = null;
  private activeSessionMacKey = '';
  private activeAccessLogId = '';
  private pendingRemoteCandidates: RTCIceCandidateInit[] = [];
  private disconnectGraceTimer: number | null = null;

  private cursorTimer: number | null = null;
  private idleTimer: number | null = null;
  private lastInputAt = Date.now();
  private lastCursorShape = 'default';
  private lastDesktopLocked = false;
  private fileQueue: Promise<void> = Promise.resolve();

  constructor(
    opts: {
      deviceId: string;
      machineName: string;
      audioMode: DeskAudioOption;
      turnConfig: DeskTurnConfig;
      monitors: DeskMonitorInfo[];
      idleTimeoutMin?: number;
      lockOnDisconnect?: boolean;
    },
    cb: DeskHostCallbacks
  ) {
    this.deviceId = opts.deviceId;
    this.machineName = opts.machineName;
    this.audioMode = opts.audioMode;
    this.turnConfig = opts.turnConfig;
    this.monitors = opts.monitors;
    this.idleTimeoutMin = opts.idleTimeoutMin ?? 0;
    this.lockOnDisconnect = Boolean(opts.lockOnDisconnect);
    this.cb = cb;
  }

  public async updateConfig(patch: {
    machineName?: string;
    pin?: string;
    audioMode?: DeskAudioOption;
    turnConfig?: DeskTurnConfig;
    monitors?: DeskMonitorInfo[];
    idleTimeoutMin?: number;
    lockOnDisconnect?: boolean;
    updateAvailable?: boolean;
  }): Promise<void> {
    if (patch.machineName !== undefined) this.machineName = patch.machineName;
    if (patch.pin !== undefined) {
      this.pinHash = patch.pin.trim()
        ? await hashDevicePin(this.deviceId, patch.pin, this.userId)
        : '';
    }
    if (patch.audioMode !== undefined) this.audioMode = patch.audioMode;
    if (patch.turnConfig !== undefined) this.turnConfig = patch.turnConfig;
    if (patch.monitors !== undefined) this.monitors = patch.monitors;
    if (patch.idleTimeoutMin !== undefined) this.idleTimeoutMin = patch.idleTimeoutMin;
    if (patch.lockOnDisconnect !== undefined) this.lockOnDisconnect = patch.lockOnDisconnect;
    if (patch.updateAvailable !== undefined) this.updateAvailable = patch.updateAvailable;

    if (this.accountBus) {
      await this.trackAccountPresence();
    }
  }

  public async startAccountStandby(userId: string, pin: string): Promise<void> {
    await this.stopAccountStandby();
    this.userId = userId;
    this.startedAt = Date.now();
    this.pinHash = await hashDevicePin(this.deviceId, pin, userId);

    try {
      const info = await deskBridge.getMachineInfo();
      if (info.monitors.length > 0) this.monitors = info.monitors;
    } catch {}

    // Non-blocking background update check so clients know if Host is outdated
    void deskBridge
      .checkUpdate()
      .then((res) => {
        if (res?.available) {
          this.updateAvailable = true;
          void this.trackAccountPresence();
        }
      })
      .catch(() => {});

    const bus = acquireAccountDeskBus(userId);
    this.accountBus = bus;
    const transport: DeskSignalTransport = { send: (env) => bus.send(env) };
    this.accountUnsub = bus.onSignal((env) => {
      void this.handleSignal(env, transport, 'account');
    });

    await bus.waitReady();
    await this.trackAccountPresence();
  }

  public async stopAccountStandby(): Promise<void> {
    if (this.activeSession?.mode === 'account') {
      await this.endActiveSession('Host desativado.');
    }
    if (this.accountUnsub) {
      this.accountUnsub();
      this.accountUnsub = null;
    }
    if (this.accountBus) {
      await this.accountBus.setHostPresence(null);
      this.accountBus.release();
      this.accountBus = null;
    }
  }

  public async startSupportStandby(code: string): Promise<number> {
    await this.stopSupportStandby();
    this.supportCode = code;
    this.supportRequestsCount = 0;

    try {
      const info = await deskBridge.getMachineInfo();
      if (info.monitors.length > 0) this.monitors = info.monitors;
    } catch {}

    const ch = createSupportDeskChannel(code, (env) => {
      const transport: DeskSignalTransport = { send: (e) => sendDeskSignal(ch, e) };
      void this.handleSignal(env, transport, 'support');
    });
    this.supportChannel = ch;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve();
        }
      }, 6000);

      ch.subscribe((status) => {
        if (status === 'SUBSCRIBED' && !settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve();
        } else if ((status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') && !settled) {
          settled = true;
          window.clearTimeout(timer);
          reject(new Error('Falha ao abrir canal de suporte.'));
        }
      });
    });

    // S8: Support codes auto-expire after 10 minutes
    const expiresAt = Date.now() + 10 * 60_000;
    this.supportExpiryTimer = window.setTimeout(() => {
      if (!this.activeSession || this.activeSession.mode !== 'support') {
        void this.stopSupportStandby();
        this.cb.onSupportExpired?.();
      }
    }, 10 * 60_000);
    return expiresAt;
  }

  public async stopSupportStandby(): Promise<void> {
    if (this.supportExpiryTimer !== null) {
      window.clearTimeout(this.supportExpiryTimer);
      this.supportExpiryTimer = null;
    }
    if (this.pendingSupport) {
      await this.rejectSupportRequest('Sessão de suporte cancelada.');
    }
    if (this.activeSession?.mode === 'support') {
      await this.endActiveSession('Suporte encerrado.');
    }
    if (this.supportChannel) {
      await removeDeskChannel(this.supportChannel);
      this.supportChannel = null;
      this.supportCode = '';
      this.supportRequestsCount = 0;
    }
  }

  public async destroy(): Promise<void> {
    await this.endActiveSession('Aplicativo encerrado.');
    await this.stopAccountStandby();
    await this.stopSupportStandby();
  }

  private async trackAccountPresence(): Promise<void> {
    if (!this.accountBus) return;
    await this.accountBus.setHostPresence({
      deviceId: this.deviceId,
      machineName: this.machineName,
      monitors: this.monitors,
      audioMode: this.audioMode,
      updatedAt: Date.now(),
      startedAt: this.startedAt,
      appVersion: DESK_APP_VERSION,
      updateAvailable: this.updateAvailable,
      locked: this.lastDesktopLocked,
      busy: Boolean(this.activeSession),
    });
  }

  private async handleSignal(
    env: DeskSignalEnvelope,
    transport: DeskSignalTransport,
    mode: 'account' | 'support'
  ): Promise<void> {
    if (!env || env.from === this.deviceId) return;
    if (mode === 'account' && env.to !== this.deviceId) return;
    if (mode === 'support' && env.to !== '*' && env.to !== this.deviceId) return;

    const p = env.payload;

    if (p.type === 'auth-request') {
      if (this.activeSession) {
        await this.reply(transport, env.from, env.sessionId, {
          type: 'auth-deny',
          reason: 'Este PC já está sendo controlado no momento.',
        });
        return;
      }

      if (mode === 'account') {
        // S2: Require same Supabase account identity
        if (this.userId && env.senderUserId && env.senderUserId !== this.userId) {
          await this.reply(transport, env.from, env.sessionId, {
            type: 'auth-deny',
            reason: 'Acesso negado: conta diferente do dono deste PC.',
          });
          return;
        }

        // Revoked device enforcement
        if (isDeviceRevoked(env.from)) {
          await this.reply(transport, env.from, env.sessionId, {
            type: 'auth-deny',
            reason: 'Este dispositivo foi revogado pelo dono do PC.',
          });
          return;
        }

        // S4: Progressive brute-force lockout
        if (Date.now() < this.lockoutUntil) {
          const secs = Math.max(1, Math.ceil((this.lockoutUntil - Date.now()) / 1000));
          await this.reply(transport, env.from, env.sessionId, {
            type: 'auth-deny',
            reason: `Muitas tentativas de PIN erradas. Aguarde ${secs}s para tentar de novo.`,
          });
          return;
        }

        if (!this.pinHash) {
          await this.reply(transport, env.from, env.sessionId, {
            type: 'auth-deny',
            reason: 'Nenhum PIN configurado no PC remoto.',
          });
          return;
        }

        // S4: Prevent DoS overwriting an active unexpired auth challenge from another client
        if (
          this.pendingAuth &&
          Date.now() < this.pendingAuth.expiresAt &&
          this.pendingAuth.clientId !== env.from
        ) {
          await this.reply(transport, env.from, env.sessionId, {
            type: 'auth-deny',
            reason: 'Outra autenticação está em andamento. Tente novamente em instantes.',
          });
          return;
        }

        const nonce = crypto.randomUUID();
        this.pendingAuth = {
          sessionId: env.sessionId,
          clientId: env.from,
          clientName: p.clientName || 'Cliente',
          preset: p.preset || 'capcut',
          nonce,
          transport,
          expiresAt: Date.now() + 30_000,
        };
        await this.reply(transport, env.from, env.sessionId, {
          type: 'auth-challenge',
          nonce,
        });
        return;
      }

      // S8: Support mode — cap requests per code at 3 and require explicit local approval
      if (this.supportRequestsCount >= 3) {
        await this.reply(transport, env.from, env.sessionId, {
          type: 'auth-deny',
          reason: 'Limite de pedidos deste código atingido. Peça um código novo ao dono do PC.',
        });
        return;
      }
      if (this.pendingSupport) {
        await this.reply(transport, env.from, env.sessionId, {
          type: 'auth-deny',
          reason: 'Já existe um pedido de suporte aguardando aprovação neste PC.',
        });
        return;
      }
      this.supportRequestsCount++;
      const req: DeskSupportRequest = {
        sessionId: env.sessionId,
        fromClientId: env.from,
        clientName: p.clientName || 'Técnico',
        preset: p.preset || 'balanced',
        requestedAt: Date.now(),
      };
      this.pendingSupport = { req, transport };
      this.cb.onSupportRequest(req);
      void deskBridge.notifyHost(
        'MacacoDesk — Pedido de suporte',
        `${req.clientName} pediu controle deste PC. Abra o MacacoLive para aceitar ou recusar.`,
        'MacacoDesk (Aguardando aprovação)',
        false
      );
      return;
    }

    if (p.type === 'auth-response' && mode === 'account') {
      const pending = this.pendingAuth;
      if (!pending || pending.sessionId !== env.sessionId || pending.clientId !== env.from) {
        await this.reply(transport, env.from, env.sessionId, {
          type: 'auth-deny',
          reason: 'Desafio expirado. Tente conectar novamente.',
        });
        return;
      }
      if (Date.now() > pending.expiresAt) {
        this.pendingAuth = null;
        await this.reply(transport, env.from, env.sessionId, {
          type: 'auth-deny',
          reason: 'Tempo limite de autenticação (30s) expirado.',
        });
        return;
      }

      const expected = await computeChallengeProof(this.pinHash, pending.nonce);
      this.pendingAuth = null;

      if (!constantTimeEqual(p.proof || '', expected)) {
        this.failedPinAttempts++;
        let lockoutMsg = 'PIN incorreto.';
        let outcome: DeskAccessLogEntry['outcome'] = 'denied-pin';

        if (this.failedPinAttempts >= 11) {
          this.lockoutUntil = Date.now() + 30 * 60_000;
          lockoutMsg = 'PIN incorreto. Bloqueado por 30 minutos por segurança.';
          outcome = 'locked-out';
        } else if (this.failedPinAttempts >= 8) {
          this.lockoutUntil = Date.now() + 5 * 60_000;
          lockoutMsg = 'PIN incorreto. Bloqueado por 5 minutos por segurança.';
          outcome = 'locked-out';
        } else if (this.failedPinAttempts >= 5) {
          this.lockoutUntil = Date.now() + 60_000;
          lockoutMsg = 'PIN incorreto (5 erros). Bloqueado por 1 minuto.';
          outcome = 'locked-out';
        }

        const log = appendAccessLog({
          id: env.sessionId,
          clientId: pending.clientId,
          clientName: pending.clientName,
          mode: 'account',
          startedAt: Date.now(),
          endedAt: Date.now(),
          outcome,
        });
        this.cb.onAccessLogUpdated?.(log);

        if (this.failedPinAttempts >= 3) {
          const alertTxt = `${this.failedPinAttempts} tentativas de PIN incorretas de "${pending.clientName}".`;
          this.cb.onSecurityAlert?.(alertTxt);
          void deskBridge.notifyHost('Alerta MacacoDesk', alertTxt, 'MacacoDesk — Alerta de PIN', true);
        }

        await this.reply(transport, env.from, env.sessionId, {
          type: 'auth-deny',
          reason: lockoutMsg,
        });
        return;
      }

      // Auth passed! Reset brute-force counters and derive ephemeral HMAC key (S3)
      this.failedPinAttempts = 0;
      this.lockoutUntil = 0;
      const macKey = await deriveSessionMacKey(this.pinHash, pending.nonce, pending.sessionId);

      await this.startSessionWithClient(
        transport,
        'account',
        pending.sessionId,
        pending.clientId,
        pending.clientName,
        pending.preset,
        macKey
      );
      return;
    }

    if (
      !this.activeSession ||
      env.sessionId !== this.activeSession.sessionId ||
      env.from !== this.activeSession.clientId
    ) {
      return;
    }

    // S3: Verify HMAC signature on all post-auth account envelopes (prevents session hijack!)
    if (this.activeSessionMacKey) {
      const validMac = await verifyDeskEnvelopeMac(this.activeSessionMacKey, env);
      if (!validMac) {
        return;
      }
    }

    if (p.type === 'answer' && this.pc) {
      try {
        await this.pc.setRemoteDescription(new RTCSessionDescription(p.sdp));
        for (const c of this.pendingRemoteCandidates) {
          await this.pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
        }
        this.pendingRemoteCandidates = [];
      } catch (err: any) {
        this.cb.onStatusLog?.(`Erro ao aplicar answer: ${err?.message || err}`);
      }
      return;
    }

    if (p.type === 'ice' && this.pc) {
      if (this.pc.remoteDescription) {
        await this.pc.addIceCandidate(new RTCIceCandidate(p.candidate)).catch(() => {});
      } else {
        this.pendingRemoteCandidates.push(p.candidate);
      }
      return;
    }

    if (p.type === 'bye') {
      await this.endActiveSession(p.reason || 'Cliente desconectou.', false);
    }
  }

  public async acceptSupportRequest(): Promise<void> {
    const pending = this.pendingSupport;
    if (!pending) return;
    this.pendingSupport = null;
    this.cb.onSupportRequest(null);
    await this.startSessionWithClient(
      pending.transport,
      'support',
      pending.req.sessionId,
      pending.req.fromClientId,
      pending.req.clientName,
      pending.req.preset,
      ''
    );
  }

  public async rejectSupportRequest(reason = 'Pedido recusado pelo dono do PC.'): Promise<void> {
    const pending = this.pendingSupport;
    if (!pending) return;
    this.pendingSupport = null;
    this.cb.onSupportRequest(null);
    const log = appendAccessLog({
      id: pending.req.sessionId,
      clientId: pending.req.fromClientId,
      clientName: pending.req.clientName,
      mode: 'support',
      startedAt: Date.now(),
      endedAt: Date.now(),
      outcome: 'rejected',
    });
    this.cb.onAccessLogUpdated?.(log);
    await this.reply(pending.transport, pending.req.fromClientId, pending.req.sessionId, {
      type: 'auth-deny',
      reason,
    });
  }

  private async startSessionWithClient(
    transport: DeskSignalTransport,
    mode: 'account' | 'support',
    sessionId: string,
    clientId: string,
    clientName: string,
    presetKey: DeskPresetKey,
    sessionMacKey: string
  ): Promise<void> {
    try {
      try {
        const info = await deskBridge.getMachineInfo();
        if (info.monitors.length > 0) this.monitors = info.monitors;
      } catch {}

      const primaryMon = this.monitors.find((m) => m.primary) || this.monitors[0];
      const startMonitor = primaryMon ? primaryMon.index : 0;
      const preset = DESK_PRESETS[presetKey] || DESK_PRESETS.capcut;

      this.activeTransport = transport;
      this.activeSessionMacKey = sessionMacKey;
      this.activeAccessLogId = sessionId;
      this.lastInputAt = Date.now();
      this.activeSession = {
        sessionId,
        clientId,
        clientName,
        mode,
        monitorIndex: startMonitor,
        preset: preset.key,
        inputPaused: false,
      };
      this.cb.onSessionChanged({ ...this.activeSession });
      void this.trackAccountPresence();

      // S9: Record trusted device + access log + Windows native tray notification
      recordTrustedDevice(clientId, clientName);
      const log = appendAccessLog({
        id: sessionId,
        clientId,
        clientName,
        mode,
        startedAt: Date.now(),
        outcome: 'connected',
      });
      this.cb.onAccessLogUpdated?.(log);
      void deskBridge.notifyHost(
        'MacacoDesk — Sessão iniciada',
        `${clientName} conectou neste PC (${mode === 'account' ? 'Meus PCs' : 'Suporte'}).`,
        `MacacoDesk: CONTROLADO POR ${clientName}`,
        false
      );

      await deskBridge.setStreamingBoost(true);

      const videoTrack = await deskBridge.startNativeDxgiVideoTrack(
        startMonitor,
        preset.maxWidth,
        preset.maxHeight,
        preset.fps
      );

      let audioTrack: MediaStreamTrack | null = null;
      if (this.audioMode !== 'none') {
        try {
          const audioRes = await deskBridge.startNativeAudioTrack(this.audioMode, 0);
          audioTrack = audioRes.track;
        } catch {}
      }

      const pc = new RTCPeerConnection(buildIceConfiguration(this.turnConfig));
      this.pc = pc;
      this.pendingRemoteCandidates = [];

      const fastDc = pc.createDataChannel('desk-fast', {
        ordered: false,
        maxRetransmits: 0,
      });
      const reliableDc = pc.createDataChannel('desk-reliable', {
        ordered: true,
      });
      const filesDc = pc.createDataChannel('desk-files', {
        ordered: true,
      });
      this.fastDc = fastDc;
      this.reliableDc = reliableDc;
      this.filesDc = filesDc;

      fastDc.onmessage = (ev) => this.handleFastMessage(ev.data);
      reliableDc.onmessage = (ev) => void this.handleReliableMessage(ev.data);
      filesDc.onmessage = (ev) => {
        this.fileQueue = this.fileQueue.then(() => this.handleFileMessage(ev.data)).catch(() => {});
      };
      reliableDc.onopen = () => {
        this.sendReliable({
          t: 'mons',
          list: this.monitors,
          active: this.activeSession?.monitorIndex ?? startMonitor,
        });
        this.sendReliable({
          t: 'state',
          paused: Boolean(this.activeSession?.inputPaused),
          preset: this.activeSession?.preset ?? preset.key,
          locked: this.lastDesktopLocked,
          appVersion: DESK_APP_VERSION,
          updateAvailable: this.updateAvailable,
        });
      };

      const mediaStream = new MediaStream();
      mediaStream.addTrack(videoTrack);
      const videoSender = pc.addTrack(videoTrack, mediaStream);
      this.videoSender = videoSender;

      const videoTransceiver = pc.getTransceivers().find((tr) => tr.sender === videoSender);
      if (videoTransceiver) {
        prioritizeH264(videoTransceiver);
      }
      await applyVideoSenderPreset(videoSender, preset.key);

      if (audioTrack) {
        mediaStream.addTrack(audioTrack);
        pc.addTrack(audioTrack, mediaStream);
      }

      pc.onicecandidate = (ev) => {
        if (ev.candidate && this.activeSession && this.activeTransport) {
          void this.replySigned(
            this.activeTransport,
            this.activeSession.clientId,
            this.activeSession.sessionId,
            {
              type: 'ice',
              candidate: ev.candidate.toJSON(),
            }
          );
        }
      };

      // R1: Grace period + automatic ICE restart on transient 'disconnected' (e.g. train Wi-Fi!)
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') {
          if (this.disconnectGraceTimer !== null) {
            window.clearTimeout(this.disconnectGraceTimer);
            this.disconnectGraceTimer = null;
          }
          return;
        }
        if (pc.connectionState === 'disconnected') {
          if (this.disconnectGraceTimer === null) {
            void this.performIceRestart();
            this.disconnectGraceTimer = window.setTimeout(() => {
              this.disconnectGraceTimer = null;
              if (this.pc && this.pc.connectionState !== 'connected') {
                void this.endActiveSession('Conexão perdida após tentativa de reconexão.', false);
              }
            }, 10_000);
          }
          return;
        }
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          void this.endActiveSession('Conexão encerrada.', false);
        }
      };

      await this.reply(transport, clientId, sessionId, {
        type: 'auth-ok',
        machineName: this.machineName,
        monitors: this.monitors,
        activeMonitor: startMonitor,
        preset: preset.key,
      });

      const rawOffer = await pc.createOffer();
      const tunedSdp = rawOffer.sdp ? tuneSdp(rawOffer.sdp, preset.key) : rawOffer.sdp;
      await pc.setLocalDescription({ type: 'offer', sdp: tunedSdp });

      await this.replySigned(transport, clientId, sessionId, {
        type: 'offer',
        sdp: pc.localDescription!.toJSON(),
      });

      this.startCursorPolling();
      this.startIdleWatchdog();
    } catch (err: any) {
      await this.reply(transport, clientId, sessionId, {
        type: 'auth-deny',
        reason: err?.message || 'Erro ao iniciar captura no Host.',
      });
      await this.endActiveSession('Falha ao iniciar captura.', false);
    }
  }

  private async performIceRestart(): Promise<void> {
    if (!this.pc || !this.activeSession || !this.activeTransport) return;
    try {
      const offer = await this.pc.createOffer({ iceRestart: true });
      const tunedSdp = offer.sdp ? tuneSdp(offer.sdp, this.activeSession.preset) : offer.sdp;
      await this.pc.setLocalDescription({ type: 'offer', sdp: tunedSdp });
      await this.replySigned(
        this.activeTransport,
        this.activeSession.clientId,
        this.activeSession.sessionId,
        {
          type: 'offer',
          sdp: this.pc.localDescription!.toJSON(),
        }
      );
    } catch {}
  }

  private startIdleWatchdog() {
    this.stopIdleWatchdog();
    this.idleTimer = window.setInterval(() => {
      if (!this.activeSession || this.idleTimeoutMin <= 0) return;
      const elapsedMin = (Date.now() - this.lastInputAt) / 60_000;
      if (elapsedMin >= this.idleTimeoutMin) {
        void this.endActiveSession(
          `Sessão encerrada automaticamente após ${this.idleTimeoutMin} min sem atividade.`
        );
      }
    }, 15_000);
  }

  private stopIdleWatchdog() {
    if (this.idleTimer !== null) {
      window.clearInterval(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private startCursorPolling() {
    this.stopCursorPolling();
    this.lastCursorShape = 'default';
    this.lastDesktopLocked = false;
    let inFlight = false;
    this.cursorTimer = window.setInterval(async () => {
      if (inFlight || !this.activeSession || !this.reliableDc || this.reliableDc.readyState !== 'open')
        return;
      inFlight = true;
      try {
        const cur = await deskBridge.getCursorStatus();
        if (cur.shape && cur.shape !== this.lastCursorShape) {
          this.lastCursorShape = cur.shape;
          this.sendReliable({ t: 'cur', s: cur.shape });
        }
        if (cur.locked !== this.lastDesktopLocked) {
          this.lastDesktopLocked = cur.locked;
          this.sendReliable({
            t: 'state',
            paused: this.activeSession.inputPaused,
            preset: this.activeSession.preset,
            locked: cur.locked,
            appVersion: DESK_APP_VERSION,
            updateAvailable: this.updateAvailable,
          });
          void this.trackAccountPresence();
        }
      } finally {
        inFlight = false;
      }
    }, 90);
  }

  private stopCursorPolling() {
    if (this.cursorTimer !== null) {
      window.clearInterval(this.cursorTimer);
      this.cursorTimer = null;
    }
  }

  private handleFastMessage(raw: any) {
    if (!this.activeSession || this.activeSession.inputPaused) return;
    if (typeof raw !== 'string') return;
    this.lastInputAt = Date.now();
    try {
      const msg = JSON.parse(raw) as DeskFastMessage;
      if (msg.t === 'm') {
        deskBridge.sendMouse('move', msg.m, msg.x, msg.y, 0, 0, 0);
      }
    } catch {}
  }

  private async handleFileMessage(raw: any): Promise<void> {
    if (!this.activeSession || typeof raw !== 'string') return;
    try {
      const msg = JSON.parse(raw) as DeskFileMessage;
      if (msg.t === 'f-start') {
        try {
          const path = await deskBridge.fileStart(msg.id, msg.name, msg.size);
          this.sendReliable({ t: 'file-ack', transferId: msg.id, ok: true, path });
        } catch (err: any) {
          this.sendReliable({
            t: 'file-ack',
            transferId: msg.id,
            ok: false,
            error: err?.message || 'Erro ao iniciar arquivo.',
          });
        }
      } else if (msg.t === 'f-chunk') {
        try {
          await deskBridge.fileChunk(msg.id, msg.data);
        } catch (err: any) {
          await deskBridge.fileFinish(msg.id, false).catch(() => {});
          this.sendReliable({
            t: 'file-ack',
            transferId: msg.id,
            ok: false,
            error: err?.message || 'Erro ao gravar bloco.',
          });
        }
      } else if (msg.t === 'f-end') {
        try {
          const finalPath = await deskBridge.fileFinish(msg.id, msg.commit);
          this.sendReliable({ t: 'file-ack', transferId: msg.id, ok: true, path: finalPath });
          if (msg.commit && finalPath) {
            void deskBridge.notifyHost(
              'MacacoDesk — Arquivo recebido',
              `Salvo em ${finalPath}`,
              `MacacoDesk: CONTROLADO POR ${this.activeSession.clientName}`,
              false
            );
          }
        } catch (err: any) {
          this.sendReliable({
            t: 'file-ack',
            transferId: msg.id,
            ok: false,
            error: err?.message || 'Erro ao salvar arquivo.',
          });
        }
      }
    } catch {}
  }

  private async handleReliableMessage(raw: any): Promise<void> {
    if (!this.activeSession || typeof raw !== 'string') return;
    this.lastInputAt = Date.now();
    try {
      const msg = JSON.parse(raw) as DeskReliableMessage;
      const paused = this.activeSession.inputPaused;

      switch (msg.t) {
        case 'md':
          if (!paused) deskBridge.sendMouse('down', msg.m, msg.x, msg.y, msg.b, 0, 0);
          break;
        case 'mu':
          if (!paused) deskBridge.sendMouse('up', msg.m, msg.x, msg.y, msg.b, 0, 0);
          break;
        case 'mw':
          if (!paused) deskBridge.sendMouse('wheel', msg.m, msg.x, msg.y, 0, msg.dx, msg.dy);
          break;
        case 'kd':
          if (!paused) deskBridge.sendKey(msg.c, true);
          break;
        case 'ku':
          if (!paused) deskBridge.sendKey(msg.c, false);
          break;
        case 'txt':
          if (!paused && msg.text) deskBridge.sendTypeText(msg.text);
          break;
        case 'rel':
          await deskBridge.releaseAllInputs();
          break;
        case 'sw': {
          const targetIdx = Math.max(0, Math.min(msg.m, Math.max(0, this.monitors.length - 1)));
          await deskBridge.switchMonitor(targetIdx);
          this.activeSession.monitorIndex = targetIdx;
          this.cb.onSessionChanged({ ...this.activeSession });
          this.sendReliable({ t: 'mons', list: this.monitors, active: targetIdx });
          break;
        }
        case 'q': {
          const preset = DESK_PRESETS[msg.p];
          if (preset) {
            await deskBridge.updateNativeDxgiVideo(preset.maxWidth, preset.maxHeight, preset.fps);
            await applyVideoSenderPreset(this.videoSender, preset.key);
            this.activeSession.preset = preset.key;
            this.cb.onSessionChanged({ ...this.activeSession });
            this.sendReliable({
              t: 'state',
              paused: this.activeSession.inputPaused,
              preset: preset.key,
              locked: this.lastDesktopLocked,
              appVersion: DESK_APP_VERSION,
              updateAvailable: this.updateAvailable,
            });
          }
          break;
        }
        case 'cb-set':
          await deskBridge.setClipboard(msg.text || '');
          break;
        case 'cb-req': {
          const text = await deskBridge.getClipboard();
          this.sendReliable({ t: 'cb-data', text });
          break;
        }
        case 'keyframe': {
          // R2: Force DXGI re-attach + keyframe refresh
          await deskBridge.switchMonitor(this.activeSession.monitorIndex);
          break;
        }
        case 'ice-restart': {
          await this.performIceRestart();
          break;
        }
        case 'host-lock': {
          if (this.activeSession.mode === 'account') {
            await deskBridge.lockWorkstation();
          }
          break;
        }
        case 'host-restart': {
          if (this.activeSession.mode === 'account') {
            await deskBridge.restartApp();
          }
          break;
        }
        case 'host-update': {
          if (this.activeSession.mode === 'account') {
            await deskBridge.installUpdate('');
          }
          break;
        }
        default:
          break;
      }
    } catch {}
  }

  private sendReliable(msg: DeskReliableMessage) {
    if (!this.reliableDc || this.reliableDc.readyState !== 'open') return;
    try {
      this.reliableDc.send(JSON.stringify(msg));
    } catch {}
  }

  public async setInputPaused(paused: boolean): Promise<void> {
    if (!this.activeSession) return;
    this.activeSession.inputPaused = paused;
    if (paused) {
      await deskBridge.releaseAllInputs();
    }
    this.sendReliable({
      t: 'state',
      paused,
      preset: this.activeSession.preset,
      locked: this.lastDesktopLocked,
      appVersion: DESK_APP_VERSION,
      updateAvailable: this.updateAvailable,
    });
    this.cb.onSessionChanged({ ...this.activeSession });
  }

  public async endActiveSession(reason = 'Sessão encerrada pelo Host.', notifyPeer = true): Promise<void> {
    const sess = this.activeSession;
    const transport = this.activeTransport;
    const macKey = this.activeSessionMacKey;
    const logId = this.activeAccessLogId;

    this.activeSession = null;
    this.activeTransport = null;
    this.activeSessionMacKey = '';
    this.activeAccessLogId = '';
    this.stopCursorPolling();
    this.stopIdleWatchdog();
    if (this.disconnectGraceTimer !== null) {
      window.clearTimeout(this.disconnectGraceTimer);
      this.disconnectGraceTimer = null;
    }

    if (notifyPeer && sess && transport) {
      const env: DeskSignalEnvelope = {
        from: this.deviceId,
        to: sess.clientId,
        sessionId: sess.sessionId,
        payload: { type: 'bye', reason },
        ts: Date.now(),
      };
      const signed = macKey ? await signDeskEnvelope(macKey, env) : env;
      await transport.send(signed).catch(() => {});
    }

    await deskBridge.releaseAllInputs();

    try {
      this.fastDc?.close();
    } catch {}
    try {
      this.reliableDc?.close();
    } catch {}
    try {
      this.filesDc?.close();
    } catch {}
    try {
      this.pc?.close();
    } catch {}

    this.fastDc = null;
    this.reliableDc = null;
    this.filesDc = null;
    this.pc = null;
    this.videoSender = null;
    this.pendingRemoteCandidates = [];

    await deskBridge.stopNativeDxgiVideoTrack();
    await deskBridge.stopNativeAudioTrack();
    await deskBridge.setStreamingBoost(false);

    if (sess) {
      const updated = appendAccessLog({
        id: logId || sess.sessionId,
        clientId: sess.clientId,
        clientName: sess.clientName,
        mode: sess.mode,
        startedAt: Date.now(),
        endedAt: Date.now(),
        outcome: 'connected',
      });
      this.cb.onAccessLogUpdated?.(updated);
      void deskBridge.notifyHost(
        'MacacoDesk — Sessão encerrada',
        reason,
        'MacacoLive / MacacoDesk (Stand-by)',
        false
      );
      if (this.lockOnDisconnect && sess.mode === 'account') {
        await deskBridge.lockWorkstation();
      }
    }

    this.cb.onSessionChanged(null);
    void this.trackAccountPresence();
  }

  private async reply(
    transport: DeskSignalTransport,
    to: string,
    sessionId: string,
    payload: DeskSignalEnvelope['payload']
  ): Promise<void> {
    await transport.send({
      from: this.deviceId,
      to,
      sessionId,
      payload,
      ts: Date.now(),
      senderUserId: this.userId || undefined,
    });
  }

  private async replySigned(
    transport: DeskSignalTransport,
    to: string,
    sessionId: string,
    payload: DeskSignalEnvelope['payload']
  ): Promise<void> {
    const env: DeskSignalEnvelope = {
      from: this.deviceId,
      to,
      sessionId,
      payload,
      ts: Date.now(),
      senderUserId: this.userId || undefined,
    };
    const finalEnv = this.activeSessionMacKey
      ? await signDeskEnvelope(this.activeSessionMacKey, env)
      : env;
    await transport.send(finalEnv);
  }
}

/* ============================================================================
   MacacoDeskClient — Runs in .exe OR Web Browser (/app/)
   ============================================================================ */

export interface DeskClientCallbacks {
  onStatus: (
    status: 'authenticating' | 'waiting-approval' | 'connecting' | 'reconnecting' | 'connected' | 'closed',
    text: string
  ) => void;
  onStage?: (stage: DeskConnectStage, detail: string) => void;
  onRemoteStream: (stream: MediaStream) => void;
  onMonitors: (monitors: DeskMonitorInfo[], active: number) => void;
  onCursorShape: (shape: string) => void;
  onHostState: (
    paused: boolean,
    preset?: DeskPresetKey,
    locked?: boolean,
    meta?: { appVersion?: string; updateAvailable?: boolean }
  ) => void;
  onClipboardData: (text: string) => void;
  onFileAck?: (transferId: string, ok: boolean, path?: string, error?: string) => void;
  onStats: (stats: DeskStats) => void;
  onDisconnected: (reason: string) => void;
}

export class MacacoDeskClient {
  private clientId = getOrCreateDeskDeviceId();
  private sessionId = `s_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  private turnConfig: DeskTurnConfig;
  private cb: DeskClientCallbacks;

  private accountBus: AccountDeskBus | null = null;
  private accountUnsub: (() => void) | null = null;
  private supportChannel: RealtimeChannel | null = null;
  private transport: DeskSignalTransport | null = null;
  private targetId = '';
  private userId = '';
  private pinHash = '';
  private sessionMacKey = '';
  private remoteName = 'PC Remoto';

  private pc: RTCPeerConnection | null = null;
  private fastDc: RTCDataChannel | null = null;
  private reliableDc: RTCDataChannel | null = null;
  private filesDc: RTCDataChannel | null = null;
  private pendingRemoteCandidates: RTCIceCandidateInit[] = [];
  private inboundTracks: MediaStreamTrack[] = [];
  private activeMonitor = 0;
  private currentPreset: DeskPresetKey = 'capcut';
  private autoQuality = false;
  private badNetStreak = 0;
  private goodNetStreak = 0;
  private disconnectGraceTimer: number | null = null;

  private statsTimer: number | null = null;
  private lastBytes = 0;
  private lastStatsTs = 0;
  private closed = false;

  constructor(turnConfig: DeskTurnConfig, cb: DeskClientCallbacks) {
    this.turnConfig = turnConfig;
    this.cb = cb;
  }

  public setAutoQuality(enabled: boolean): void {
    this.autoQuality = enabled;
    this.badNetStreak = 0;
    this.goodNetStreak = 0;
  }

  public async connectAccountHost(opts: {
    userId: string;
    targetDeviceId: string;
    pin: string;
    clientName: string;
    preset: DeskPresetKey;
  }): Promise<void> {
    this.targetId = opts.targetDeviceId;
    this.userId = opts.userId;
    this.currentPreset = opts.preset;
    this.cb.onStage?.('signaling', 'Conectando sinalização segura (porta 443)...');
    this.cb.onStatus('authenticating', 'Derivando chave PBKDF2 e autenticando via porta 443...');

    this.pinHash = await hashDevicePin(opts.targetDeviceId, opts.pin, opts.userId);

    const bus = acquireAccountDeskBus(opts.userId);
    this.accountBus = bus;
    this.transport = { send: (env) => bus.send(env) };
    this.accountUnsub = bus.onSignal((env) => {
      void this.handleSignal(env);
    });

    await bus.waitReady();
    this.cb.onStage?.('auth', 'Validando PIN por desafio-resposta...');

    await this.transport.send({
      from: this.clientId,
      to: opts.targetDeviceId,
      sessionId: this.sessionId,
      senderUserId: opts.userId,
      payload: {
        type: 'auth-request',
        mode: 'account',
        clientName: opts.clientName || 'Cliente',
        preset: opts.preset,
      },
      ts: Date.now(),
    });
  }

  public async connectSupportCode(opts: {
    code: string;
    clientName: string;
    preset: DeskPresetKey;
  }): Promise<void> {
    this.targetId = '*';
    this.currentPreset = opts.preset;
    this.cb.onStage?.('signaling', 'Abrindo canal de suporte (porta 443)...');
    this.cb.onStatus('waiting-approval', 'Aguardando aprovação na tela do outro PC...');

    const ch = createSupportDeskChannel(opts.code, (env) => {
      void this.handleSignal(env);
    });
    this.supportChannel = ch;
    this.transport = { send: (env) => sendDeskSignal(ch, env) };

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timeout = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('Tempo esgotado ao conectar no canal Realtime (porta 443).'));
        }
      }, 10_000);

      ch.subscribe((status) => {
        if (status === 'SUBSCRIBED' && !settled) {
          settled = true;
          window.clearTimeout(timeout);
          resolve();
        } else if ((status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') && !settled) {
          settled = true;
          window.clearTimeout(timeout);
          reject(new Error('Falha ao conectar sinalização (porta 443).'));
        }
      });
    });

    this.cb.onStage?.('auth', 'Aguardando o dono do PC clicar em Aceitar controle...');

    await this.transport.send({
      from: this.clientId,
      to: '*',
      sessionId: this.sessionId,
      payload: {
        type: 'auth-request',
        mode: 'support',
        clientName: opts.clientName || 'Suporte',
        preset: opts.preset,
      },
      ts: Date.now(),
    });
  }

  private async handleSignal(env: DeskSignalEnvelope): Promise<void> {
    if (this.closed || !env || env.sessionId !== this.sessionId || env.to !== this.clientId) return;

    const p = env.payload;

    if (p.type === 'auth-challenge') {
      this.targetId = env.from;
      const proof = await computeChallengeProof(this.pinHash, p.nonce);
      // S3: Pre-derive per-session HMAC key matching the Host
      this.sessionMacKey = await deriveSessionMacKey(this.pinHash, p.nonce, this.sessionId);
      await this.transport?.send({
        from: this.clientId,
        to: env.from,
        sessionId: this.sessionId,
        senderUserId: this.userId || undefined,
        payload: { type: 'auth-response', proof },
        ts: Date.now(),
      });
      return;
    }

    if (p.type === 'auth-deny') {
      await this.disconnect(p.reason || 'Acesso negado.', false);
      return;
    }

    if (p.type === 'auth-ok') {
      this.targetId = env.from;
      this.remoteName = p.machineName || 'PC Remoto';
      this.activeMonitor = p.activeMonitor || 0;
      this.cb.onMonitors(p.monitors || [], this.activeMonitor);
      this.cb.onStage?.('webrtc', `Negociando rota P2P / TURN com ${this.remoteName}...`);
      this.cb.onStatus('connecting', `Conectando vídeo com ${this.remoteName}...`);
      return;
    }

    // S3: Verify HMAC on post-auth account envelopes
    if (this.sessionMacKey) {
      const ok = await verifyDeskEnvelopeMac(this.sessionMacKey, env);
      if (!ok) return;
    }

    if (p.type === 'offer') {
      this.targetId = env.from;
      await this.handleOffer(p.sdp);
      return;
    }

    if (p.type === 'ice' && this.pc) {
      if (this.pc.remoteDescription) {
        await this.pc.addIceCandidate(new RTCIceCandidate(p.candidate)).catch(() => {});
      } else {
        this.pendingRemoteCandidates.push(p.candidate);
      }
      return;
    }

    if (p.type === 'bye') {
      await this.disconnect(p.reason || 'Sessão encerrada pelo PC remoto.', false);
    }
  }

  private async handleOffer(sdp: RTCSessionDescriptionInit): Promise<void> {
    // Support ICE restart renegotiation on an existing PeerConnection!
    let pc = this.pc;
    if (!pc || pc.signalingState === 'closed') {
      pc = new RTCPeerConnection(buildIceConfiguration(this.turnConfig));
      this.pc = pc;
      this.inboundTracks = [];
      this.pendingRemoteCandidates = [];

      pc.ontrack = (ev) => {
        if (!this.inboundTracks.some((t) => t.id === ev.track.id)) {
          this.inboundTracks.push(ev.track);
        }
        const stream = new MediaStream(this.inboundTracks);
        this.cb.onStage?.('media', 'Recebendo vídeo e áudio em tempo real!');
        this.cb.onRemoteStream(stream);
      };

      pc.ondatachannel = (ev) => {
        const dc = ev.channel;
        if (dc.label === 'desk-fast') {
          this.fastDc = dc;
        } else if (dc.label === 'desk-reliable') {
          this.reliableDc = dc;
          dc.onmessage = (mEv) => this.handleReliableMessage(mEv.data);
        } else if (dc.label === 'desk-files') {
          this.filesDc = dc;
        }
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate && this.transport && this.targetId) {
          void this.sendSigned({
            type: 'ice',
            candidate: ev.candidate.toJSON(),
          });
        }
      };

      // R1: Graceful auto-reconnect on transient 'disconnected' instead of dropping instantly
      pc.onconnectionstatechange = () => {
        if (pc!.connectionState === 'connected') {
          if (this.disconnectGraceTimer !== null) {
            window.clearTimeout(this.disconnectGraceTimer);
            this.disconnectGraceTimer = null;
          }
          this.cb.onStatus('connected', `Conectado a ${this.remoteName}`);
          this.startStatsLoop();
        } else if (pc!.connectionState === 'disconnected') {
          this.cb.onStatus('reconnecting', `Sinal instável · reconectando a ${this.remoteName}...`);
          this.sendReliable({ t: 'ice-restart' });
          if (this.disconnectGraceTimer === null) {
            this.disconnectGraceTimer = window.setTimeout(() => {
              this.disconnectGraceTimer = null;
              if (this.pc && this.pc.connectionState !== 'connected') {
                void this.disconnect('Conexão perdida com o PC remoto após tentativa de reconexão.', false);
              }
            }, 10_000);
          }
        } else if (pc!.connectionState === 'failed') {
          void this.disconnect(
            'Falha na rota WebRTC. Se estiver atrás de firewall corporativo bloqueando UDP, ative o TURN 443.',
            false
          );
        } else if (pc!.connectionState === 'closed') {
          void this.disconnect('Conexão encerrada.', false);
        }
      };
    }

    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    for (const c of this.pendingRemoteCandidates) {
      await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
    }
    this.pendingRemoteCandidates = [];

    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);

    await this.sendSigned({
      type: 'answer',
      sdp: pc.localDescription!.toJSON(),
    });
  }

  private async sendSigned(payload: DeskSignalEnvelope['payload']): Promise<void> {
    if (!this.transport || !this.targetId) return;
    const env: DeskSignalEnvelope = {
      from: this.clientId,
      to: this.targetId,
      sessionId: this.sessionId,
      senderUserId: this.userId || undefined,
      payload,
      ts: Date.now(),
    };
    const finalEnv = this.sessionMacKey ? await signDeskEnvelope(this.sessionMacKey, env) : env;
    await this.transport.send(finalEnv);
  }

  private handleReliableMessage(raw: any) {
    if (typeof raw !== 'string') return;
    try {
      const msg = JSON.parse(raw) as DeskReliableMessage;
      if (msg.t === 'cur') {
        this.cb.onCursorShape(msg.s || 'default');
      } else if (msg.t === 'mons') {
        this.activeMonitor = msg.active;
        this.cb.onMonitors(msg.list || [], msg.active);
      } else if (msg.t === 'state') {
        if (msg.preset) this.currentPreset = msg.preset;
        this.cb.onHostState(Boolean(msg.paused), msg.preset, Boolean(msg.locked), {
          appVersion: msg.appVersion,
          updateAvailable: msg.updateAvailable,
        });
      } else if (msg.t === 'cb-data') {
        this.cb.onClipboardData(msg.text || '');
      } else if (msg.t === 'file-ack') {
        this.cb.onFileAck?.(msg.transferId, msg.ok, msg.path, msg.error);
      }
    } catch {}
  }

  private startStatsLoop() {
    this.stopStatsLoop();
    this.lastBytes = 0;
    this.lastStatsTs = performance.now();

    this.statsTimer = window.setInterval(async () => {
      if (!this.pc || this.closed) return;
      try {
        const report = await this.pc.getStats();
        let fps = 0;
        let width = 0;
        let height = 0;
        let bytesReceived = 0;
        let packetsLost = 0;
        let packetsReceived = 0;
        let codecId = '';
        let rttMs = 0;
        let localCandId = '';

        const codecs = new Map<string, string>();
        const localCandidates = new Map<string, any>();

        report.forEach((stat: any) => {
          if (stat.type === 'codec' && stat.mimeType) {
            codecs.set(stat.id, String(stat.mimeType).replace(/^video\//i, ''));
          } else if (stat.type === 'local-candidate') {
            localCandidates.set(stat.id, stat);
          } else if (stat.type === 'inbound-rtp' && stat.kind === 'video') {
            fps = Math.round(stat.framesPerSecond || 0);
            width = stat.frameWidth || 0;
            height = stat.frameHeight || 0;
            bytesReceived = stat.bytesReceived || 0;
            packetsLost = stat.packetsLost || 0;
            packetsReceived = stat.packetsReceived || 0;
            codecId = stat.codecId || '';
          } else if (stat.type === 'candidate-pair' && (stat.nominated || stat.state === 'succeeded')) {
            if (typeof stat.currentRoundTripTime === 'number') {
              rttMs = Math.round(stat.currentRoundTripTime * 1000);
            }
            if (stat.localCandidateId) {
              localCandId = stat.localCandidateId;
            }
          }
        });

        const now = performance.now();
        const dtSec = Math.max(0.25, (now - this.lastStatsTs) / 1000);
        const deltaBytes = Math.max(0, bytesReceived - this.lastBytes);
        const bitrateMbps = this.lastBytes > 0 ? (deltaBytes * 8) / (dtSec * 1_000_000) : 0;
        this.lastBytes = bytesReceived;
        this.lastStatsTs = now;

        const totalPkts = packetsReceived + packetsLost;
        const packetLossPct = totalPkts > 0 ? Math.round((packetsLost / totalPkts) * 1000) / 10 : 0;

        const localCand = localCandId ? localCandidates.get(localCandId) : null;
        const routeType: DeskStats['routeType'] = localCand
          ? localCand.candidateType === 'relay'
            ? 'TURN Relay 443'
            : 'P2P Direto'
          : 'Conectando...';

        this.cb.onStats({
          fps,
          width,
          height,
          bitrateMbps,
          rttMs,
          packetLossPct,
          codec: codecs.get(codecId) || 'H264',
          routeType,
        });

        // Adaptive quality loop when Auto is enabled
        if (this.autoQuality) {
          const poor = rttMs > 170 || packetLossPct > 3.5;
          const great = rttMs > 0 && rttMs < 65 && packetLossPct < 0.5;
          if (poor) {
            this.badNetStreak++;
            this.goodNetStreak = 0;
            if (this.badNetStreak >= 3) {
              this.badNetStreak = 0;
              if (this.currentPreset === 'capcut') this.changePreset('balanced');
              else if (this.currentPreset === 'balanced') this.changePreset('office');
            }
          } else if (great) {
            this.goodNetStreak++;
            this.badNetStreak = 0;
            if (this.goodNetStreak >= 8) {
              this.goodNetStreak = 0;
              if (this.currentPreset === 'office') this.changePreset('balanced');
              else if (this.currentPreset === 'balanced') this.changePreset('capcut');
            }
          } else {
            this.badNetStreak = 0;
            this.goodNetStreak = 0;
          }
        }
      } catch {}
    }, 1000);
  }

  private stopStatsLoop() {
    if (this.statsTimer !== null) {
      window.clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
  }

  public sendMouseMove(normX: number, normY: number): void {
    if (!this.fastDc || this.fastDc.readyState !== 'open') return;
    const msg: DeskFastMessage = {
      t: 'm',
      m: this.activeMonitor,
      x: Math.round(normX * 10000) / 10000,
      y: Math.round(normY * 10000) / 10000,
    };
    try {
      this.fastDc.send(JSON.stringify(msg));
    } catch {}
  }

  public sendMouseButton(down: boolean, button: number, normX: number, normY: number): void {
    this.sendReliable({
      t: down ? 'md' : 'mu',
      m: this.activeMonitor,
      x: Math.round(normX * 10000) / 10000,
      y: Math.round(normY * 10000) / 10000,
      b: button,
    });
  }

  public sendWheel(normX: number, normY: number, deltaX: number, deltaY: number): void {
    this.sendReliable({
      t: 'mw',
      m: this.activeMonitor,
      x: Math.round(normX * 10000) / 10000,
      y: Math.round(normY * 10000) / 10000,
      dx: Math.round(deltaX),
      dy: Math.round(deltaY),
    });
  }

  public sendKey(code: string, down: boolean): void {
    this.sendReliable({ t: down ? 'kd' : 'ku', c: code });
  }

  public sendText(text: string): void {
    if (!text) return;
    this.sendReliable({ t: 'txt', text });
  }

  public releaseAll(): void {
    this.sendReliable({ t: 'rel' });
  }

  public switchMonitor(monitorIndex: number): void {
    this.activeMonitor = monitorIndex;
    this.sendReliable({ t: 'sw', m: monitorIndex });
  }

  public changePreset(preset: DeskPresetKey): void {
    this.currentPreset = preset;
    this.sendReliable({ t: 'q', p: preset });
  }

  public pushClipboard(text: string): void {
    this.sendReliable({ t: 'cb-set', text });
  }

  public pullClipboard(): void {
    this.sendReliable({ t: 'cb-req' });
  }

  public requestKeyframe(): void {
    this.sendReliable({ t: 'keyframe' });
  }

  public requestRemoteHostUpdate(): void {
    this.sendReliable({ t: 'host-update' });
  }

  public requestRemoteHostRestart(): void {
    this.sendReliable({ t: 'host-restart' });
  }

  public requestRemoteHostLock(): void {
    this.sendReliable({ t: 'host-lock' });
  }

  /**
   * Send a file (up to 250 MB) to the remote Host's Downloads\MacacoDesk\ folder
   * via the dedicated ordered `desk-files` WebRTC DataChannel with backpressure.
   */
  public async sendFile(
    file: File,
    onProgress: (p: DeskFileProgress) => void
  ): Promise<void> {
    const dc = this.filesDc;
    if (!dc || dc.readyState !== 'open') {
      throw new Error('Canal de arquivos ainda não conectado.');
    }
    const maxSize = 250 * 1024 * 1024;
    if (file.size > maxSize) {
      throw new Error('Arquivo maior que o limite de 250 MB.');
    }

    const transferId = `ft_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
    const CHUNK_BYTES = 24 * 1024; // ~32 KB base64 per message — safe across all SCTP stacks

    const waitBuffer = async () => {
      while (dc.readyState === 'open' && dc.bufferedAmount > 512 * 1024) {
        await new Promise((r) => window.setTimeout(r, 15));
      }
    };

    onProgress({
      transferId,
      name: file.name,
      size: file.size,
      sentBytes: 0,
      status: 'sending',
    });

    dc.send(
      JSON.stringify({
        t: 'f-start',
        id: transferId,
        name: file.name,
        size: file.size,
      } satisfies DeskFileMessage)
    );

    const buf = new Uint8Array(await file.arrayBuffer());
    for (let offset = 0; offset < buf.length; offset += CHUNK_BYTES) {
      if (dc.readyState !== 'open' || this.closed) {
        throw new Error('Conexão interrompida durante o envio do arquivo.');
      }
      await waitBuffer();
      const slice = buf.subarray(offset, Math.min(buf.length, offset + CHUNK_BYTES));
      dc.send(
        JSON.stringify({
          t: 'f-chunk',
          id: transferId,
          data: uint8ToBase64(slice),
        } satisfies DeskFileMessage)
      );
      onProgress({
        transferId,
        name: file.name,
        size: file.size,
        sentBytes: Math.min(buf.length, offset + slice.length),
        status: 'sending',
      });
    }

    await waitBuffer();
    dc.send(
      JSON.stringify({
        t: 'f-end',
        id: transferId,
        commit: true,
      } satisfies DeskFileMessage)
    );
  }

  private sendReliable(msg: DeskReliableMessage): void {
    if (!this.reliableDc || this.reliableDc.readyState !== 'open') return;
    try {
      this.reliableDc.send(JSON.stringify(msg));
    } catch {}
  }

  public async disconnect(reason = 'Sessão encerrada.', notifyPeer = true): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.stopStatsLoop();
    if (this.disconnectGraceTimer !== null) {
      window.clearTimeout(this.disconnectGraceTimer);
      this.disconnectGraceTimer = null;
    }

    if (notifyPeer && this.transport && this.targetId) {
      await this.sendSigned({ type: 'bye', reason }).catch(() => {});
    }

    try {
      this.fastDc?.close();
    } catch {}
    try {
      this.reliableDc?.close();
    } catch {}
    try {
      this.filesDc?.close();
    } catch {}
    try {
      this.pc?.close();
    } catch {}

    this.fastDc = null;
    this.reliableDc = null;
    this.filesDc = null;
    this.pc = null;
    this.transport = null;

    if (this.accountUnsub) {
      this.accountUnsub();
      this.accountUnsub = null;
    }
    if (this.accountBus) {
      this.accountBus.release();
      this.accountBus = null;
    }
    if (this.supportChannel) {
      await removeDeskChannel(this.supportChannel);
      this.supportChannel = null;
    }

    this.cb.onStatus('closed', reason);
    this.cb.onDisconnected(reason);
  }
}
