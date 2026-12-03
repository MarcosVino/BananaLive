import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '../supabaseClient';
import type {
  DeskHostPrefs,
  DeskOnlineHost,
  DeskPresetKey,
  DeskSignalEnvelope,
  DeskTurnConfig,
} from './deskTypes';

const DEVICE_ID_KEY = 'ml_desk_device_id_v1';
const HOST_PREFS_KEY = 'ml_desk_host_prefs_v1';
const TURN_CONFIG_KEY = 'ml_desk_turn_v1';
const SAVED_PINS_KEY = 'ml_desk_saved_pins_v1';
const CLIENT_PRESET_KEY = 'ml_desk_client_preset_v1';

export function getOrCreateDeskDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing && existing.length >= 8) return existing;
    const next = `pc_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
    localStorage.setItem(DEVICE_ID_KEY, next);
    return next;
  } catch {
    return `pc_${Math.random().toString(36).slice(2, 12)}`;
  }
}

export function loadDeskHostPrefs(defaultName = 'Meu PC'): DeskHostPrefs {
  try {
    const raw = localStorage.getItem(HOST_PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const pin = typeof parsed.pin === 'string' ? parsed.pin : '';
      return {
        machineName: typeof parsed.machineName === 'string' && parsed.machineName.trim()
          ? parsed.machineName
          : defaultName,
        pin,
        audioMode:
          parsed.audioMode === 'exclude-discord' || parsed.audioMode === 'none'
            ? parsed.audioMode
            : 'system-all',
        keepAwake: typeof parsed.keepAwake === 'boolean' ? parsed.keepAwake : true,
        // Existing hosts with a saved PIN auto-enable autoHost so updates/reboots reconnect seamlessly
        autoHost: typeof parsed.autoHost === 'boolean' ? parsed.autoHost : pin.trim().length >= 4,
      };
    }
  } catch {}
  return {
    machineName: defaultName,
    pin: '',
    audioMode: 'system-all',
    keepAwake: true,
    autoHost: false,
  };
}

export function shouldAutoStartDeskHost(): boolean {
  const prefs = loadDeskHostPrefs();
  return Boolean(prefs.autoHost && prefs.pin.trim().length >= 4);
}

export function saveDeskHostPrefs(prefs: DeskHostPrefs): void {
  try {
    localStorage.setItem(HOST_PREFS_KEY, JSON.stringify(prefs));
  } catch {}
}

export function loadDeskTurnConfig(): DeskTurnConfig {
  try {
    const raw = localStorage.getItem(TURN_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        enabled: Boolean(parsed.enabled),
        urls: typeof parsed.urls === 'string' ? parsed.urls : 'turns:turn.cloudflare.com:443?transport=tcp',
        username: typeof parsed.username === 'string' ? parsed.username : '',
        credential: typeof parsed.credential === 'string' ? parsed.credential : '',
        forceRelay: Boolean(parsed.forceRelay),
      };
    }
  } catch {}
  return {
    enabled: false,
    urls: 'turns:turn.cloudflare.com:443?transport=tcp',
    username: '',
    credential: '',
    forceRelay: false,
  };
}

export function saveDeskTurnConfig(cfg: DeskTurnConfig): void {
  try {
    localStorage.setItem(TURN_CONFIG_KEY, JSON.stringify(cfg));
  } catch {}
}

export function loadSavedDevicePins(): Record<string, string> {
  try {
    const raw = localStorage.getItem(SAVED_PINS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveDevicePin(deviceId: string, pin: string | null): void {
  try {
    const map = loadSavedDevicePins();
    if (pin && pin.trim()) {
      map[deviceId] = pin.trim();
    } else {
      delete map[deviceId];
    }
    localStorage.setItem(SAVED_PINS_KEY, JSON.stringify(map));
  } catch {}
}

export function loadClientPreset(): DeskPresetKey {
  try {
    const val = localStorage.getItem(CLIENT_PRESET_KEY);
    if (val === 'capcut' || val === 'balanced' || val === 'office') return val;
  } catch {}
  return 'capcut';
}

export function saveClientPreset(preset: DeskPresetKey): void {
  try {
    localStorage.setItem(CLIENT_PRESET_KEY, preset);
  } catch {}
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function hashDevicePin(deviceId: string, pin: string): Promise<string> {
  return sha256Hex(`macacodesk:v1:${deviceId}:${pin.trim()}`);
}

export function computeChallengeProof(pinHash: string, nonce: string): Promise<string> {
  return sha256Hex(`proof:${pinHash}:${nonce}`);
}

export function generateSupportCode(): string {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  const six = String((buf[0] % 900000) + 100000);
  return `${six.slice(0, 3)}-${six.slice(3, 6)}`;
}

export function normalizeSupportCodeDigits(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 6);
}

export function formatSupportCode(raw: string): string {
  const digits = normalizeSupportCodeDigits(raw);
  if (digits.length <= 3) return digits;
  return `${digits.slice(0, 3)}-${digits.slice(3, 6)}`;
}

export function buildIceConfiguration(turnCfg?: DeskTurnConfig | null): RTCConfiguration {
  const iceServers: RTCIceServer[] = [
    {
      urls: [
        'stun:stun.cloudflare.com:3478',
        'stun:stun.l.google.com:19302',
        'stun:stun1.l.google.com:19302',
      ],
    },
  ];

  let forceRelay = false;
  if (turnCfg?.enabled && turnCfg.urls.trim()) {
    const urls = turnCfg.urls
      .split(/[\n,;]+/)
      .map((u) => u.trim())
      .filter(Boolean);
    if (urls.length > 0) {
      const server: RTCIceServer = { urls };
      if (turnCfg.username.trim()) server.username = turnCfg.username.trim();
      if (turnCfg.credential.trim()) server.credential = turnCfg.credential.trim();
      iceServers.push(server);
      forceRelay = Boolean(turnCfg.forceRelay);
    }
  }

  return {
    iceServers,
    iceTransportPolicy: forceRelay ? 'relay' : 'all',
    iceCandidatePoolSize: 4,
  };
}

export function createAccountDeskChannel(
  userId: string,
  presenceKey: string,
  onSignal: (env: DeskSignalEnvelope) => void,
  onHostsUpdated?: (hosts: DeskOnlineHost[]) => void
): RealtimeChannel {
  const ch = supabase.channel(`desk-account:${userId}`, {
    config: {
      presence: { key: presenceKey },
      broadcast: { self: false },
    },
  });

  ch.on('broadcast', { event: 'desk-signal' }, ({ payload }) => {
    if (payload && typeof payload === 'object') {
      onSignal(payload as DeskSignalEnvelope);
    }
  });

  if (onHostsUpdated) {
    ch.on('presence', { event: 'sync' }, () => {
      const state = ch.presenceState<DeskOnlineHost>();
      const list: DeskOnlineHost[] = [];
      for (const entries of Object.values(state)) {
        if (Array.isArray(entries) && entries.length > 0) {
          const latest = entries[entries.length - 1];
          if (latest && latest.deviceId && latest.machineName) {
            list.push(latest);
          }
        }
      }
      list.sort((a, b) => a.machineName.localeCompare(b.machineName, 'pt-BR'));
      onHostsUpdated(list);
    });
  }

  return ch;
}

export function createSupportDeskChannel(
  rawCode: string,
  onSignal: (env: DeskSignalEnvelope) => void
): RealtimeChannel {
  const digits = normalizeSupportCodeDigits(rawCode);
  const ch = supabase.channel(`desk-support:${digits}`, {
    config: {
      broadcast: { self: false },
    },
  });

  ch.on('broadcast', { event: 'desk-signal' }, ({ payload }) => {
    if (payload && typeof payload === 'object') {
      onSignal(payload as DeskSignalEnvelope);
    }
  });

  return ch;
}

export async function sendDeskSignal(
  channel: RealtimeChannel | null,
  envelope: DeskSignalEnvelope
): Promise<void> {
  if (!channel) return;
  await channel.send({
    type: 'broadcast',
    event: 'desk-signal',
    payload: envelope,
  });
}

export async function removeDeskChannel(channel: RealtimeChannel | null): Promise<void> {
  if (!channel) return;
  try {
    await supabase.removeChannel(channel);
  } catch {}
}

/**
 * Shared single-join bus per account (`desk-account:<userId>`) so the Dashboard
 * online-hosts list, local Host standby, and an outgoing Client session in the
 * same tab never collide on the same Phoenix Realtime topic.
 */
export class AccountDeskBus {
  private userId: string;
  private channel: RealtimeChannel;
  private signalListeners = new Set<(env: DeskSignalEnvelope) => void>();
  private hostListeners = new Set<(hosts: DeskOnlineHost[]) => void>();
  private latestHosts: DeskOnlineHost[] = [];
  private hostPresence: DeskOnlineHost | null = null;
  private subscribed = false;
  private readyPromise: Promise<void>;
  private refCount = 0;

  constructor(userId: string) {
    this.userId = userId;
    const key = getOrCreateDeskDeviceId();
    this.channel = supabase.channel(`desk-account:${userId}`, {
      config: {
        presence: { key },
        broadcast: { self: false },
      },
    });

    this.channel.on('broadcast', { event: 'desk-signal' }, ({ payload }) => {
      if (payload && typeof payload === 'object') {
        const env = payload as DeskSignalEnvelope;
        for (const fn of this.signalListeners) {
          try {
            fn(env);
          } catch {}
        }
      }
    });

    this.channel.on('presence', { event: 'sync' }, () => {
      const state = this.channel.presenceState<DeskOnlineHost>();
      const list: DeskOnlineHost[] = [];
      for (const entries of Object.values(state)) {
        if (Array.isArray(entries) && entries.length > 0) {
          const latest = entries[entries.length - 1];
          if (latest && latest.deviceId && latest.machineName) {
            list.push(latest);
          }
        }
      }
      list.sort((a, b) => a.machineName.localeCompare(b.machineName, 'pt-BR'));
      this.latestHosts = list;
      for (const fn of this.hostListeners) {
        try {
          fn(list);
        } catch {}
      }
    });

    this.readyPromise = new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve();
        }
      }, 8000);

      this.channel.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          this.subscribed = true;
          if (this.hostPresence) {
            void this.channel.track(this.hostPresence).catch(() => {});
          }
          if (!settled) {
            settled = true;
            window.clearTimeout(timer);
            resolve();
          }
        } else if ((status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') && !settled) {
          settled = true;
          window.clearTimeout(timer);
          reject(new Error('Falha ao conectar canal Realtime (porta 443).'));
        }
      });
    });
  }

  public addRef(): void {
    this.refCount++;
  }

  public release(): void {
    this.refCount = Math.max(0, this.refCount - 1);
    if (this.refCount === 0) {
      accountBuses.delete(this.userId);
      void removeDeskChannel(this.channel);
    }
  }

  public waitReady(): Promise<void> {
    return this.readyPromise;
  }

  public onSignal(fn: (env: DeskSignalEnvelope) => void): () => void {
    this.signalListeners.add(fn);
    return () => {
      this.signalListeners.delete(fn);
    };
  }

  public onHosts(fn: (hosts: DeskOnlineHost[]) => void): () => void {
    this.hostListeners.add(fn);
    if (this.latestHosts.length > 0) fn(this.latestHosts);
    return () => {
      this.hostListeners.delete(fn);
    };
  }

  public async setHostPresence(payload: DeskOnlineHost | null): Promise<void> {
    this.hostPresence = payload;
    await this.readyPromise;
    if (!this.subscribed) return;
    try {
      if (payload) {
        await this.channel.track(payload);
      } else {
        await this.channel.untrack();
      }
    } catch {}
  }

  public async send(envelope: DeskSignalEnvelope): Promise<void> {
    await this.readyPromise;
    await sendDeskSignal(this.channel, envelope);
  }
}

const accountBuses = new Map<string, AccountDeskBus>();

export function acquireAccountDeskBus(userId: string): AccountDeskBus {
  let bus = accountBuses.get(userId);
  if (!bus) {
    bus = new AccountDeskBus(userId);
    accountBuses.set(userId, bus);
  }
  bus.addRef();
  return bus;
}
