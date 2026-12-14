import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '../supabaseClient';
import {
  PBKDF2_ITERATIONS,
  computeChallengeProof,
  constantTimeEqual,
  deriveSessionMacKey,
  formatSupportCode,
  generateSupportCode,
  hashDevicePin,
  hmacSha256Hex,
  normalizeSupportCodeDigits,
  sha256Hex,
  signDeskEnvelope,
  verifyDeskEnvelopeMac,
} from './deskCrypto';
import type {
  DeskAccessLogEntry,
  DeskHostPrefs,
  DeskOnlineHost,
  DeskPresetKey,
  DeskSignalEnvelope,
  DeskTrustedDevice,
  DeskTurnConfig,
} from './deskTypes';

export {
  PBKDF2_ITERATIONS,
  computeChallengeProof,
  constantTimeEqual,
  deriveSessionMacKey,
  formatSupportCode,
  generateSupportCode,
  hashDevicePin,
  hmacSha256Hex,
  normalizeSupportCodeDigits,
  sha256Hex,
  signDeskEnvelope,
  verifyDeskEnvelopeMac,
};

const DEVICE_ID_KEY = 'ml_desk_device_id_v1';
const HOST_PREFS_KEY = 'ml_desk_host_prefs_v1';
const TURN_CONFIG_KEY = 'ml_desk_turn_v1';
const SAVED_PINS_KEY = 'ml_desk_saved_pins_v1';
const CLIENT_PRESET_KEY = 'ml_desk_client_preset_v1';
const ACCESS_LOG_KEY = 'ml_desk_access_log_v1';
const TRUSTED_DEVICES_KEY = 'ml_desk_trusted_devices_v1';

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
      const hasSavedPin = Boolean(parsed.hasSavedPin || pin.trim().length >= 4);
      return {
        machineName:
          typeof parsed.machineName === 'string' && parsed.machineName.trim()
            ? parsed.machineName
            : defaultName,
        pin,
        hasSavedPin,
        audioMode:
          parsed.audioMode === 'exclude-discord' || parsed.audioMode === 'none'
            ? parsed.audioMode
            : 'system-all',
        keepAwake: typeof parsed.keepAwake === 'boolean' ? parsed.keepAwake : true,
        autoHost: typeof parsed.autoHost === 'boolean' ? parsed.autoHost : hasSavedPin,
        idleTimeoutMin:
          typeof parsed.idleTimeoutMin === 'number' && parsed.idleTimeoutMin >= 0
            ? parsed.idleTimeoutMin
            : 0,
        lockOnDisconnect: Boolean(parsed.lockOnDisconnect),
      };
    }
  } catch {}
  return {
    machineName: defaultName,
    pin: '',
    hasSavedPin: false,
    audioMode: 'system-all',
    keepAwake: true,
    autoHost: false,
    idleTimeoutMin: 0,
    lockOnDisconnect: false,
  };
}

export function shouldAutoStartDeskHost(): boolean {
  const prefs = loadDeskHostPrefs();
  return Boolean(prefs.autoHost && (prefs.hasSavedPin || prefs.pin.trim().length >= 4));
}

export function saveDeskHostPrefs(prefs: DeskHostPrefs, stripPlainPin = false): void {
  try {
    const toStore: DeskHostPrefs = stripPlainPin
      ? { ...prefs, pin: '', hasSavedPin: Boolean(prefs.hasSavedPin || prefs.pin.trim().length >= 4) }
      : { ...prefs, hasSavedPin: Boolean(prefs.hasSavedPin || prefs.pin.trim().length >= 4) };
    localStorage.setItem(HOST_PREFS_KEY, JSON.stringify(toStore));
  } catch {}
}

export function loadDeskTurnConfig(): DeskTurnConfig {
  try {
    const raw = localStorage.getItem(TURN_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        enabled: Boolean(parsed.enabled),
        urls:
          typeof parsed.urls === 'string'
            ? parsed.urls
            : 'turns:turn.cloudflare.com:443?transport=tcp',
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

/* ---------------- Access Log & Trusted Devices ---------------- */

export function loadAccessLog(): DeskAccessLogEntry[] {
  try {
    const raw = localStorage.getItem(ACCESS_LOG_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function appendAccessLog(entry: DeskAccessLogEntry): DeskAccessLogEntry[] {
  const list = [entry, ...loadAccessLog().filter((e) => e.id !== entry.id)].slice(0, 30);
  try {
    localStorage.setItem(ACCESS_LOG_KEY, JSON.stringify(list));
  } catch {}
  return list;
}

export function loadTrustedDevices(): DeskTrustedDevice[] {
  try {
    const raw = localStorage.getItem(TRUSTED_DEVICES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function recordTrustedDevice(clientId: string, clientName: string): DeskTrustedDevice[] {
  const list = loadTrustedDevices();
  const now = Date.now();
  const idx = list.findIndex((d) => d.clientId === clientId);
  if (idx >= 0) {
    list[idx] = { ...list[idx], clientName: clientName || list[idx].clientName, lastSeenAt: now };
  } else {
    list.unshift({
      clientId,
      clientName: clientName || 'Cliente',
      firstSeenAt: now,
      lastSeenAt: now,
      revoked: false,
    });
  }
  const trimmed = list.slice(0, 20);
  try {
    localStorage.setItem(TRUSTED_DEVICES_KEY, JSON.stringify(trimmed));
  } catch {}
  return trimmed;
}

export function setDeviceRevoked(clientId: string, revoked: boolean): DeskTrustedDevice[] {
  const list = loadTrustedDevices().map((d) =>
    d.clientId === clientId ? { ...d, revoked } : d
  );
  try {
    localStorage.setItem(TRUSTED_DEVICES_KEY, JSON.stringify(list));
  } catch {}
  return list;
}

export function isDeviceRevoked(clientId: string): boolean {
  return loadTrustedDevices().some((d) => d.clientId === clientId && Boolean(d.revoked));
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

async function purgeExistingTopicChannels(topic: string): Promise<void> {
  const fullTopic = `realtime:${topic}`;
  try {
    const existing = supabase
      .getChannels()
      .filter((c) => c.topic === fullTopic || c.topic === topic);
    for (const ch of existing) {
      await removeDeskChannel(ch);
    }
  } catch {}
}

/**
 * Shared single-join bus per account (`desk-account:<userId>`).
 * S1: Attempts Supabase Realtime Private Channel (`private: true` with JWT auth) first;
 * if the database Realtime RLS migration isn't enabled yet, falls back gracefully to
 * standard channel so the user never gets locked out, while exposing `isPrivateChannel`.
 */
export class AccountDeskBus {
  private userId: string;
  private channel: RealtimeChannel | null = null;
  private signalListeners = new Set<(env: DeskSignalEnvelope) => void>();
  private hostListeners = new Set<(hosts: DeskOnlineHost[]) => void>();
  private privacyListeners = new Set<(isPrivate: boolean) => void>();
  private latestHosts: DeskOnlineHost[] = [];
  private hostPresence: DeskOnlineHost | null = null;
  private subscribed = false;
  private isPrivate = false;
  private disposed = false;
  private readyPromise: Promise<void>;
  private refCount = 0;

  constructor(userId: string) {
    this.userId = userId;
    this.readyPromise = this.initChannel().catch((err) => {
      if (accountBuses.get(this.userId) === this) {
        accountBuses.delete(this.userId);
      }
      throw err;
    });
  }

  private async initChannel(): Promise<void> {
    try {
      await supabase.realtime.setAuth();
    } catch {}

    if (this.disposed) return;

    // Try S1 private channel first (requires realtime.messages RLS migration)
    const privateOk = await this.trySubscribe(true, 4500);
    if (this.disposed) return;
    if (privateOk) {
      this.isPrivate = true;
      for (const fn of this.privacyListeners) fn(true);
      return;
    }

    // Graceful fallback if realtime.messages policy hasn't been applied yet
    const stdOk = await this.trySubscribe(false, 8000);
    if (this.disposed) return;
    this.isPrivate = false;
    for (const fn of this.privacyListeners) fn(false);
    if (!stdOk) {
      throw new Error('Falha ao conectar canal Realtime (porta 443).');
    }
  }

  private async trySubscribe(usePrivate: boolean, timeoutMs: number): Promise<boolean> {
    const topic = `desk-account:${this.userId}`;
    // Always wait for any previous channel with the same topic to be fully removed
    // so supabase.channel(topic) never returns an already-subscribed instance.
    await purgeExistingTopicChannels(topic);
    if (this.disposed) return false;

    return new Promise<boolean>((resolve) => {
      const key = getOrCreateDeskDeviceId();
      const ch = supabase.channel(topic, {
        config: {
          private: usePrivate,
          presence: { key },
          broadcast: { self: false },
        },
      });

      ch.on('broadcast', { event: 'desk-signal' }, ({ payload }) => {
        if (payload && typeof payload === 'object') {
          const env = payload as DeskSignalEnvelope;
          for (const fn of this.signalListeners) {
            try {
              fn(env);
            } catch {}
          }
        }
      });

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
        this.latestHosts = list;
        for (const fn of this.hostListeners) {
          try {
            fn(list);
          } catch {}
        }
      });

      let settled = false;
      const failAndCleanup = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        void removeDeskChannel(ch).finally(() => resolve(false));
      };

      const timer = window.setTimeout(failAndCleanup, timeoutMs);

      ch.subscribe((status) => {
        if (this.disposed) {
          failAndCleanup();
          return;
        }
        if (status === 'SUBSCRIBED') {
          this.channel = ch;
          this.subscribed = true;
          if (this.hostPresence) {
            void ch.track(this.hostPresence).catch(() => {});
          }
          if (!settled) {
            settled = true;
            window.clearTimeout(timer);
            resolve(true);
          }
        } else if (
          (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') &&
          !settled
        ) {
          failAndCleanup();
        }
      });
    });
  }

  public get isPrivateChannel(): boolean {
    return this.isPrivate;
  }

  public addRef(): void {
    this.refCount++;
  }

  public release(): void {
    this.refCount = Math.max(0, this.refCount - 1);
    if (this.refCount === 0) {
      this.disposed = true;
      if (accountBuses.get(this.userId) === this) {
        accountBuses.delete(this.userId);
      }
      const ch = this.channel;
      this.channel = null;
      this.subscribed = false;
      void removeDeskChannel(ch);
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

  public onPrivacy(fn: (isPrivate: boolean) => void): () => void {
    this.privacyListeners.add(fn);
    fn(this.isPrivate);
    return () => {
      this.privacyListeners.delete(fn);
    };
  }

  public async setHostPresence(payload: DeskOnlineHost | null): Promise<void> {
    this.hostPresence = payload;
    await this.readyPromise;
    if (!this.subscribed || !this.channel) return;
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
