import type { DeskSignalEnvelope } from './deskTypes';

export const PBKDF2_ITERATIONS = 120_000;

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return bytesToHex(new Uint8Array(digest));
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * S2: PBKDF2-HMAC-SHA256 (120,000 iterations) salted with deviceId + userId.
 * Makes offline brute-force >100,000x harder than a single SHA-256.
 */
export async function hashDevicePin(
  deviceId: string,
  pin: string,
  userId = ''
): Promise<string> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(pin.trim()),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const salt = enc.encode(`macacodesk:v2:${userId}:${deviceId}`);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

export async function hmacSha256Hex(secretHex: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secretHex),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return bytesToHex(new Uint8Array(sig));
}

export function computeChallengeProof(pinHash: string, nonce: string): Promise<string> {
  return hmacSha256Hex(pinHash, `proof:v2:${nonce}`);
}

/**
 * S3: Derive an ephemeral per-session HMAC key so post-auth signaling envelopes
 * (`offer`, `answer`, `ice`, `bye`) cannot be spoofed or hijacked by another peer.
 */
export function deriveSessionMacKey(
  secretBase: string,
  nonce: string,
  sessionId: string
): Promise<string> {
  return hmacSha256Hex(secretBase, `session-mac:v2:${sessionId}:${nonce}`);
}

function canonicalEnvelopeInput(env: DeskSignalEnvelope): string {
  return `${env.from}|${env.to}|${env.sessionId}|${env.ts}|${JSON.stringify(env.payload)}`;
}

export async function signDeskEnvelope(
  macKey: string,
  env: DeskSignalEnvelope
): Promise<DeskSignalEnvelope> {
  const mac = await hmacSha256Hex(macKey, canonicalEnvelopeInput(env));
  return { ...env, mac };
}

export async function verifyDeskEnvelopeMac(
  macKey: string,
  env: DeskSignalEnvelope
): Promise<boolean> {
  if (!env.mac || typeof env.mac !== 'string') return false;
  const expected = await hmacSha256Hex(macKey, canonicalEnvelopeInput(env));
  return constantTimeEqual(env.mac, expected);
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
