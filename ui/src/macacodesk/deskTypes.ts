export interface DeskMonitorInfo {
  index: number;
  name: string;
  width: number;
  height: number;
  left: number;
  top: number;
  primary: boolean;
}

export type DeskPresetKey = 'capcut' | 'balanced' | 'office';

export interface DeskPresetConfig {
  key: DeskPresetKey;
  label: string;
  shortLabel: string;
  description: string;
  maxWidth: number;
  maxHeight: number;
  fps: number;
  bitrateMbps: number;
  audioKbps: number;
  contentHint: 'detail' | 'motion';
}

export const DESK_PRESETS: Record<DeskPresetKey, DeskPresetConfig> = {
  capcut: {
    key: 'capcut',
    label: 'CapCut (1080p 60 · 14 Mbps)',
    shortLabel: 'CapCut',
    description: 'Máxima nitidez na timeline + áudio estéreo 192 kbps',
    maxWidth: 1920,
    maxHeight: 1080,
    fps: 60,
    bitrateMbps: 14,
    audioKbps: 192,
    contentHint: 'detail',
  },
  balanced: {
    key: 'balanced',
    label: 'Balanceado (1080p 60 · 8 Mbps)',
    shortLabel: 'Balanceado',
    description: 'Alta fluidez com consumo moderado de banda',
    maxWidth: 1920,
    maxHeight: 1080,
    fps: 60,
    bitrateMbps: 8,
    audioKbps: 160,
    contentHint: 'detail',
  },
  office: {
    key: 'office',
    label: 'Rede Fraca / Escritório (720p 30 · 4 Mbps)',
    shortLabel: 'Leve',
    description: 'Ideal para redes congestionadas ou via TURN 443',
    maxWidth: 1280,
    maxHeight: 720,
    fps: 30,
    bitrateMbps: 4,
    audioKbps: 128,
    contentHint: 'detail',
  },
};

export type DeskAudioOption = 'system-all' | 'exclude-discord' | 'none';

export interface DeskTurnConfig {
  enabled: boolean;
  urls: string;
  username: string;
  credential: string;
  forceRelay: boolean;
}

export interface DeskHostPrefs {
  machineName: string;
  pin: string;
  hasSavedPin?: boolean;
  audioMode: DeskAudioOption;
  keepAwake: boolean;
  autoHost: boolean;
  idleTimeoutMin: number; // 0 = off, 15, 30, 60
  lockOnDisconnect: boolean;
}

export interface DeskOnlineHost {
  deviceId: string;
  machineName: string;
  monitors: DeskMonitorInfo[];
  audioMode: DeskAudioOption;
  updatedAt: number;
  startedAt?: number;
  appVersion?: string;
  updateAvailable?: boolean;
  locked?: boolean;
  busy?: boolean;
}

export interface DeskAccessLogEntry {
  id: string;
  clientId: string;
  clientName: string;
  mode: 'account' | 'support';
  startedAt: number;
  endedAt?: number;
  outcome: 'connected' | 'denied-pin' | 'locked-out' | 'rejected';
}

export interface DeskTrustedDevice {
  clientId: string;
  clientName: string;
  firstSeenAt: number;
  lastSeenAt: number;
  revoked?: boolean;
}

export interface DeskFileProgress {
  transferId: string;
  name: string;
  size: number;
  sentBytes: number;
  status: 'sending' | 'done' | 'error';
  savedPath?: string;
  error?: string;
}

export type DeskConnectStage = 'signaling' | 'auth' | 'webrtc' | 'media';

export interface DeskStats {
  fps: number;
  width: number;
  height: number;
  bitrateMbps: number;
  rttMs: number;
  packetLossPct: number;
  codec: string;
  routeType: 'P2P Direto' | 'TURN Relay 443' | 'Conectando...';
}

export interface DeskHostSessionInfo {
  sessionId: string;
  clientId: string;
  clientName: string;
  mode: 'account' | 'support';
  monitorIndex: number;
  preset: DeskPresetKey;
  inputPaused: boolean;
}

export interface DeskSupportRequest {
  sessionId: string;
  fromClientId: string;
  clientName: string;
  preset: DeskPresetKey;
  requestedAt: number;
}

export type DeskFastMessage = {
  t: 'm';
  m: number;
  x: number;
  y: number;
};

export type DeskReliableMessage =
  | { t: 'md' | 'mu'; m: number; x: number; y: number; b: number }
  | { t: 'mw'; m: number; x: number; y: number; dx: number; dy: number }
  | { t: 'kd' | 'ku'; c: string }
  | { t: 'txt'; text: string }
  | { t: 'rel' }
  | { t: 'sw'; m: number }
  | { t: 'q'; p: DeskPresetKey }
  | { t: 'cb-set'; text: string }
  | { t: 'cb-req' }
  | { t: 'cb-data'; text: string }
  | { t: 'cur'; s: string }
  | { t: 'mons'; list: DeskMonitorInfo[]; active: number }
  | {
      t: 'state';
      paused: boolean;
      preset?: DeskPresetKey;
      locked?: boolean;
      appVersion?: string;
      updateAvailable?: boolean;
    }
  | { t: 'host-update' }
  | { t: 'host-restart' }
  | { t: 'host-lock' }
  | { t: 'keyframe' }
  | { t: 'ice-restart' }
  | { t: 'file-ack'; transferId: string; ok: boolean; path?: string; error?: string };

export type DeskFileMessage =
  | { t: 'f-start'; id: string; name: string; size: number }
  | { t: 'f-chunk'; id: string; data: string }
  | { t: 'f-end'; id: string; commit: boolean };

export type DeskSignalPayload =
  | {
      type: 'auth-request';
      mode: 'account' | 'support';
      clientName: string;
      preset: DeskPresetKey;
    }
  | {
      type: 'auth-challenge';
      nonce: string;
    }
  | {
      type: 'auth-response';
      proof: string;
    }
  | {
      type: 'auth-ok';
      machineName: string;
      monitors: DeskMonitorInfo[];
      activeMonitor: number;
      preset: DeskPresetKey;
    }
  | {
      type: 'auth-deny';
      reason: string;
    }
  | {
      type: 'offer';
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: 'answer';
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: 'ice';
      candidate: RTCIceCandidateInit;
    }
  | {
      type: 'bye';
      reason?: string;
    };

export interface DeskSignalEnvelope {
  from: string;
  to: string; // target device/client id or '*' for support room
  sessionId: string;
  payload: DeskSignalPayload;
  ts: number;
  senderUserId?: string;
  mac?: string;
}
