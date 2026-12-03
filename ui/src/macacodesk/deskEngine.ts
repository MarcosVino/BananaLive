import type { RealtimeChannel } from '@supabase/supabase-js';
import { deskBridge } from './deskBridge';
import {
  AccountDeskBus,
  acquireAccountDeskBus,
  buildIceConfiguration,
  computeChallengeProof,
  createSupportDeskChannel,
  hashDevicePin,
  removeDeskChannel,
  sendDeskSignal,
} from './deskSignaling';
import {
  DESK_PRESETS,
  type DeskAudioOption,
  type DeskFastMessage,
  type DeskHostSessionInfo,
  type DeskMonitorInfo,
  type DeskPresetKey,
  type DeskReliableMessage,
  type DeskSignalEnvelope,
  type DeskStats,
  type DeskSupportRequest,
  type DeskTurnConfig,
} from './deskTypes';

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

/* ============================================================================
   MacacoDeskHost — Stand-by until authenticated, then DXGI + WASAPI + SendInput
   ============================================================================ */

export interface DeskHostCallbacks {
  onSessionChanged: (session: DeskHostSessionInfo | null) => void;
  onSupportRequest: (req: DeskSupportRequest | null) => void;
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
  private pinHash = '';
  private audioMode: DeskAudioOption;
  private turnConfig: DeskTurnConfig;
  private monitors: DeskMonitorInfo[] = [];
  private cb: DeskHostCallbacks;

  private accountBus: AccountDeskBus | null = null;
  private accountUnsub: (() => void) | null = null;
  private supportChannel: RealtimeChannel | null = null;
  private supportCode = '';

  private pendingAuth: PendingAuth | null = null;
  private pendingSupport: {
    req: DeskSupportRequest;
    transport: DeskSignalTransport;
  } | null = null;

  private pc: RTCPeerConnection | null = null;
  private fastDc: RTCDataChannel | null = null;
  private reliableDc: RTCDataChannel | null = null;
  private videoSender: RTCRtpSender | null = null;
  private activeTransport: DeskSignalTransport | null = null;
  private activeSession: DeskHostSessionInfo | null = null;
  private pendingRemoteCandidates: RTCIceCandidateInit[] = [];

  private cursorTimer: number | null = null;
  private lastCursorShape = 'default';
  private lastDesktopLocked = false;

  constructor(
    opts: {
      deviceId: string;
      machineName: string;
      audioMode: DeskAudioOption;
      turnConfig: DeskTurnConfig;
      monitors: DeskMonitorInfo[];
    },
    cb: DeskHostCallbacks
  ) {
    this.deviceId = opts.deviceId;
    this.machineName = opts.machineName;
    this.audioMode = opts.audioMode;
    this.turnConfig = opts.turnConfig;
    this.monitors = opts.monitors;
    this.cb = cb;
  }

  public async updateConfig(patch: {
    machineName?: string;
    pin?: string;
    audioMode?: DeskAudioOption;
    turnConfig?: DeskTurnConfig;
    monitors?: DeskMonitorInfo[];
  }): Promise<void> {
    if (patch.machineName !== undefined) this.machineName = patch.machineName;
    if (patch.pin !== undefined) {
      this.pinHash = patch.pin.trim() ? await hashDevicePin(this.deviceId, patch.pin) : '';
    }
    if (patch.audioMode !== undefined) this.audioMode = patch.audioMode;
    if (patch.turnConfig !== undefined) this.turnConfig = patch.turnConfig;
    if (patch.monitors !== undefined) this.monitors = patch.monitors;

    if (this.accountBus) {
      await this.trackAccountPresence();
    }
  }

  public async startAccountStandby(userId: string, pin: string): Promise<void> {
    await this.stopAccountStandby();
    this.pinHash = await hashDevicePin(this.deviceId, pin);

    const info = await deskBridge.getMachineInfo();
    if (info.monitors.length > 0) this.monitors = info.monitors;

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

  public async startSupportStandby(code: string): Promise<void> {
    await this.stopSupportStandby();
    this.supportCode = code;

    const info = await deskBridge.getMachineInfo();
    if (info.monitors.length > 0) this.monitors = info.monitors;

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
  }

  public async stopSupportStandby(): Promise<void> {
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
        if (!this.pinHash) {
          await this.reply(transport, env.from, env.sessionId, {
            type: 'auth-deny',
            reason: 'Nenhum PIN configurado no PC remoto.',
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

      // Support mode requires explicit local user approval
      const req: DeskSupportRequest = {
        sessionId: env.sessionId,
        fromClientId: env.from,
        clientName: p.clientName || 'Técnico',
        preset: p.preset || 'balanced',
        requestedAt: Date.now(),
      };
      this.pendingSupport = { req, transport };
      this.cb.onSupportRequest(req);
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

      if (p.proof !== expected) {
        await this.reply(transport, env.from, env.sessionId, {
          type: 'auth-deny',
          reason: 'PIN incorreto.',
        });
        return;
      }

      await this.startSessionWithClient(
        transport,
        'account',
        pending.sessionId,
        pending.clientId,
        pending.clientName,
        pending.preset
      );
      return;
    }

    if (!this.activeSession || env.sessionId !== this.activeSession.sessionId || env.from !== this.activeSession.clientId) {
      return;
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
      pending.req.preset
    );
  }

  public async rejectSupportRequest(reason = 'Pedido recusado pelo dono do PC.'): Promise<void> {
    const pending = this.pendingSupport;
    if (!pending) return;
    this.pendingSupport = null;
    this.cb.onSupportRequest(null);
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
    presetKey: DeskPresetKey
  ): Promise<void> {
    try {
      try {
        const info = await deskBridge.getMachineInfo();
        if (info.monitors.length > 0) this.monitors = info.monitors;
      } catch {
        // Non-fatal: keep cached monitors so a transient IPC hiccup never blocks connecting
      }

      const primaryMon = this.monitors.find((m) => m.primary) || this.monitors[0];
      const startMonitor = primaryMon ? primaryMon.index : 0;
      const preset = DESK_PRESETS[presetKey] || DESK_PRESETS.capcut;

      this.activeTransport = transport;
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
      this.fastDc = fastDc;
      this.reliableDc = reliableDc;

      fastDc.onmessage = (ev) => this.handleFastMessage(ev.data);
      reliableDc.onmessage = (ev) => void this.handleReliableMessage(ev.data);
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
          void this.reply(this.activeTransport, this.activeSession.clientId, this.activeSession.sessionId, {
            type: 'ice',
            candidate: ev.candidate.toJSON(),
          });
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected' || pc.connectionState === 'closed') {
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

      await this.reply(transport, clientId, sessionId, {
        type: 'offer',
        sdp: pc.localDescription!.toJSON(),
      });

      this.startCursorPolling();
    } catch (err: any) {
      await this.reply(transport, clientId, sessionId, {
        type: 'auth-deny',
        reason: err?.message || 'Erro ao iniciar captura no Host.',
      });
      await this.endActiveSession('Falha ao iniciar captura.', false);
    }
  }

  private startCursorPolling() {
    this.stopCursorPolling();
    this.lastCursorShape = 'default';
    this.lastDesktopLocked = false;
    let inFlight = false;
    this.cursorTimer = window.setInterval(async () => {
      if (inFlight || !this.activeSession || !this.reliableDc || this.reliableDc.readyState !== 'open') return;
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
          });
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
    try {
      const msg = JSON.parse(raw) as DeskFastMessage;
      if (msg.t === 'm') {
        deskBridge.sendMouse('move', msg.m, msg.x, msg.y, 0, 0, 0);
      }
    } catch {}
  }

  private async handleReliableMessage(raw: any): Promise<void> {
    if (!this.activeSession || typeof raw !== 'string') return;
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
    this.sendReliable({ t: 'state', paused, preset: this.activeSession.preset });
    this.cb.onSessionChanged({ ...this.activeSession });
  }

  public async endActiveSession(reason = 'Sessão encerrada pelo Host.', notifyPeer = true): Promise<void> {
    const sess = this.activeSession;
    const transport = this.activeTransport;
    this.activeSession = null;
    this.activeTransport = null;
    this.stopCursorPolling();

    if (notifyPeer && sess && transport) {
      await this.reply(transport, sess.clientId, sess.sessionId, { type: 'bye', reason }).catch(() => {});
    }

    await deskBridge.releaseAllInputs();

    try {
      this.fastDc?.close();
    } catch {}
    try {
      this.reliableDc?.close();
    } catch {}
    try {
      this.pc?.close();
    } catch {}

    this.fastDc = null;
    this.reliableDc = null;
    this.pc = null;
    this.videoSender = null;
    this.pendingRemoteCandidates = [];

    await deskBridge.stopNativeDxgiVideoTrack();
    await deskBridge.stopNativeAudioTrack();
    await deskBridge.setStreamingBoost(false);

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
    });
  }

  public get currentSupportCode(): string {
    return this.supportCode;
  }
}

/* ============================================================================
   MacacoDeskClient — Runs in .exe OR Web Browser (./app/)
   ============================================================================ */

export interface DeskClientCallbacks {
  onStatus: (status: 'authenticating' | 'waiting-approval' | 'connecting' | 'connected' | 'closed', text: string) => void;
  onRemoteStream: (stream: MediaStream) => void;
  onMonitors: (monitors: DeskMonitorInfo[], activeIndex: number) => void;
  onCursorShape: (shape: string) => void;
  onHostState: (paused: boolean, preset?: DeskPresetKey, locked?: boolean) => void;
  onClipboardData: (text: string) => void;
  onStats: (stats: DeskStats) => void;
  onDisconnected: (reason: string) => void;
}

export class MacacoDeskClient {
  private clientId: string;
  private sessionId: string;
  private cb: DeskClientCallbacks;
  private turnConfig: DeskTurnConfig;

  private accountBus: AccountDeskBus | null = null;
  private accountUnsub: (() => void) | null = null;
  private supportChannel: RealtimeChannel | null = null;
  private transport: DeskSignalTransport | null = null;
  private targetId = '';
  private pinHash = '';
  private remoteName = '';

  private pc: RTCPeerConnection | null = null;
  private fastDc: RTCDataChannel | null = null;
  private reliableDc: RTCDataChannel | null = null;
  private inboundTracks: MediaStreamTrack[] = [];
  private pendingRemoteCandidates: RTCIceCandidateInit[] = [];

  private activeMonitor = 0;
  private statsTimer: number | null = null;
  private lastBytes = 0;
  private lastStatsTs = 0;
  private closed = false;

  constructor(turnConfig: DeskTurnConfig, cb: DeskClientCallbacks) {
    this.clientId = `cli_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    this.sessionId = crypto.randomUUID();
    this.turnConfig = turnConfig;
    this.cb = cb;
  }

  public async connectAccountHost(opts: {
    userId: string;
    targetDeviceId: string;
    pin: string;
    clientName: string;
    preset: DeskPresetKey;
  }): Promise<void> {
    this.targetId = opts.targetDeviceId;
    this.pinHash = await hashDevicePin(opts.targetDeviceId, opts.pin);
    this.cb.onStatus('authenticating', 'Autenticando PIN no PC remoto...');

    const bus = acquireAccountDeskBus(opts.userId);
    this.accountBus = bus;
    this.transport = { send: (env) => bus.send(env) };
    this.accountUnsub = bus.onSignal((env) => {
      void this.handleSignal(env);
    });

    await bus.waitReady();
    await this.transport.send({
      from: this.clientId,
      to: opts.targetDeviceId,
      sessionId: this.sessionId,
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
      await this.transport?.send({
        from: this.clientId,
        to: env.from,
        sessionId: this.sessionId,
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
      this.cb.onStatus('connecting', `Conectando vídeo com ${this.remoteName}...`);
      return;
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
    const pc = new RTCPeerConnection(buildIceConfiguration(this.turnConfig));
    this.pc = pc;
    this.inboundTracks = [];
    this.pendingRemoteCandidates = [];

    pc.ontrack = (ev) => {
      if (!this.inboundTracks.some((t) => t.id === ev.track.id)) {
        this.inboundTracks.push(ev.track);
      }
      const stream = new MediaStream(this.inboundTracks);
      this.cb.onRemoteStream(stream);
    };

    pc.ondatachannel = (ev) => {
      const dc = ev.channel;
      if (dc.label === 'desk-fast') {
        this.fastDc = dc;
      } else if (dc.label === 'desk-reliable') {
        this.reliableDc = dc;
        dc.onmessage = (mEv) => this.handleReliableMessage(mEv.data);
      }
    };

    pc.onicecandidate = (ev) => {
      if (ev.candidate && this.transport && this.targetId) {
        void this.transport.send({
          from: this.clientId,
          to: this.targetId,
          sessionId: this.sessionId,
          payload: { type: 'ice', candidate: ev.candidate.toJSON() },
          ts: Date.now(),
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        this.cb.onStatus('connected', `Conectado a ${this.remoteName}`);
        this.startStatsLoop();
      } else if (pc.connectionState === 'failed') {
        void this.disconnect('Falha na rota WebRTC. Ative TURN 443 se estiver atrás de firewall restritivo.', false);
      } else if (pc.connectionState === 'disconnected' || pc.connectionState === 'closed') {
        void this.disconnect('Conexão perdida com o PC remoto.', false);
      }
    };

    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    for (const c of this.pendingRemoteCandidates) {
      await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
    }
    this.pendingRemoteCandidates = [];

    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);

    await this.transport?.send({
      from: this.clientId,
      to: this.targetId,
      sessionId: this.sessionId,
      payload: { type: 'answer', sdp: pc.localDescription!.toJSON() },
      ts: Date.now(),
    });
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
        this.cb.onHostState(Boolean(msg.paused), msg.preset, Boolean(msg.locked));
      } else if (msg.t === 'cb-data') {
        this.cb.onClipboardData(msg.text || '');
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
    this.sendReliable({ t: 'q', p: preset });
  }

  public pushClipboard(text: string): void {
    this.sendReliable({ t: 'cb-set', text });
  }

  public pullClipboard(): void {
    this.sendReliable({ t: 'cb-req' });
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

    if (notifyPeer && this.transport && this.targetId) {
      await this.transport
        .send({
          from: this.clientId,
          to: this.targetId,
          sessionId: this.sessionId,
          payload: { type: 'bye', reason },
          ts: Date.now(),
        })
        .catch(() => {});
    }

    try {
      this.fastDc?.close();
    } catch {}
    try {
      this.reliableDc?.close();
    } catch {}
    try {
      this.pc?.close();
    } catch {}

    this.fastDc = null;
    this.reliableDc = null;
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
