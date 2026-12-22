import { describe, expect, it } from 'vitest';
import { translateAuthError } from '../authErrors';
import {
  PUBLIC_APP_URL,
  buildDropUrl,
  buildQuickRoomUrl,
  buildServerInviteUrl,
  generateDropCreds,
  generateQuickRoomCreds,
  parseMacacoLink,
} from '../links';
import { formatBytes, formatEta, formatSpeed } from '../bananadrop/dropTypes';
import {
  BOOST_FIXED_WHITELIST,
  BOOST_OPTIONAL_APPS,
  CS2_SAFE_LAUNCH_OPTIONS,
  VISIBILITY_PROFILE_GROUPS,
} from '../bananaboost/boostTypes';
import {
  PBKDF2_ITERATIONS,
  computeChallengeProof,
  constantTimeEqual,
  deriveSessionMacKey,
  formatSupportCode,
  hashDevicePin,
  normalizeSupportCodeDigits,
  signDeskEnvelope,
  verifyDeskEnvelopeMac,
} from '../macacodesk/deskCrypto';
import type { DeskSignalEnvelope } from '../macacodesk/deskTypes';

describe('BananaDesk Crypto & Security Hardening', () => {
  it('uses >= 100k PBKDF2 iterations and produces deterministic salted hashes', async () => {
    expect(PBKDF2_ITERATIONS).toBeGreaterThanOrEqual(100_000);
    const h1 = await hashDevicePin('pc_abc12345', '8492', 'user-1');
    const h2 = await hashDevicePin('pc_abc12345', '8492', 'user-1');
    const hDiffPin = await hashDevicePin('pc_abc12345', '8493', 'user-1');
    const hDiffUser = await hashDevicePin('pc_abc12345', '8492', 'user-2');
    const hDiffDev = await hashDevicePin('pc_xyz99999', '8492', 'user-1');

    expect(h1).toHaveLength(64);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(hDiffPin);
    expect(h1).not.toBe(hDiffUser);
    expect(h1).not.toBe(hDiffDev);
  });

  it('computes and validates challenge proofs without transmitting the PIN', async () => {
    const pinHash = await hashDevicePin('pc_host1', '123456', 'uid-42');
    const proof = await computeChallengeProof(pinHash, 'nonce-xyz');
    const wrongNonce = await computeChallengeProof(pinHash, 'nonce-other');
    const wrongHash = await computeChallengeProof(
      await hashDevicePin('pc_host1', '000000', 'uid-42'),
      'nonce-xyz'
    );

    expect(proof).toHaveLength(64);
    expect(constantTimeEqual(proof, proof)).toBe(true);
    expect(constantTimeEqual(proof, wrongNonce)).toBe(false);
    expect(constantTimeEqual(proof, wrongHash)).toBe(false);
    expect(constantTimeEqual('abc', 'abcd')).toBe(false);
  });

  it('signs post-auth signaling envelopes with HMAC-SHA256 and rejects tampering', async () => {
    const pinHash = await hashDevicePin('pc_host1', '4321', 'uid-7');
    const macKey = await deriveSessionMacKey(pinHash, 'nonce-abc', 'sess-1');

    const baseEnv: DeskSignalEnvelope = {
      sessionId: 'sess-1',
      from: 'host-1',
      to: 'client-1',
      senderUserId: 'uid-7',
      ts: 1_700_000_000_000,
      payload: {
        type: 'offer',
        sdp: { type: 'offer', sdp: 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n' },
      },
    };

    const signed = await signDeskEnvelope(macKey, baseEnv);
    expect(signed.mac).toBeTruthy();
    expect(await verifyDeskEnvelopeMac(macKey, signed)).toBe(true);

    // Tampering with payload, recipient, or timestamp must fail verification
    const tamperedPayload: DeskSignalEnvelope = {
      ...signed,
      payload: {
        type: 'offer',
        sdp: { type: 'offer', sdp: 'v=0\r\no=- 999 2 IN IP4 10.0.0.1\r\n' },
      },
    };
    expect(await verifyDeskEnvelopeMac(macKey, tamperedPayload)).toBe(false);

    const tamperedTarget: DeskSignalEnvelope = { ...signed, to: 'attacker' };
    expect(await verifyDeskEnvelopeMac(macKey, tamperedTarget)).toBe(false);

    const missingMac: DeskSignalEnvelope = { ...baseEnv };
    expect(await verifyDeskEnvelopeMac(macKey, missingMac)).toBe(false);

    const wrongKey = await deriveSessionMacKey(pinHash, 'different-nonce', 'sess-1');
    expect(await verifyDeskEnvelopeMac(wrongKey, signed)).toBe(false);
  });

  it('normalizes and formats 6-digit support codes cleanly', () => {
    expect(normalizeSupportCodeDigits('12a3-45b6789')).toBe('123456');
    expect(formatSupportCode('123')).toBe('123');
    expect(formatSupportCode('123456')).toBe('123-456');
    expect(formatSupportCode(' 987 654 ')).toBe('987-654');
  });
});

describe('Direct Invite & Quick Room Links (BananaLive)', () => {
  it('uses the official marcosvino.github.io/BananaLive URL for shareable links', () => {
    expect(PUBLIC_APP_URL).toBe('https://marcosvino.github.io/BananaLive/app/');
    expect(buildServerInviteUrl('ab12cd34')).toBe(
      'https://marcosvino.github.io/BananaLive/app/?convite=AB12CD34'
    );
  });

  it('builds and parses server invite URLs with optional channel', () => {
    const url = buildServerInviteUrl('ab12cd34', 'srv-cinema');
    expect(parseMacacoLink(url)).toEqual({
      kind: 'server',
      inviteCode: 'AB12CD34',
      channelCode: 'srv-cinema',
    });

    // Supports pasting a full WhatsApp/Discord message containing the link
    expect(parseMacacoLink(`Cola aqui mano ${url} agora!`)).toEqual({
      kind: 'server',
      inviteCode: 'AB12CD34',
      channelCode: 'srv-cinema',
    });

    // Supports bare 8-char alphanumeric invite code
    expect(parseMacacoLink('a1b2c3d4')).toEqual({
      kind: 'server',
      inviteCode: 'A1B2C3D4',
    });
  });

  it('builds and parses quick room URLs with encryption key', () => {
    const creds = generateQuickRoomCreds();
    expect(creds.roomCode).toMatch(/^[a-z]+-[0-9a-f]{4}$/);
    expect(creds.roomKey).toMatch(/^[0-9a-f]{12}$/);

    const url = buildQuickRoomUrl(creds.roomCode, creds.roomKey);
    expect(parseMacacoLink(url)).toEqual({
      kind: 'room',
      roomCode: creds.roomCode,
      roomKey: creds.roomKey,
    });
  });

  it('builds and parses BananaDrop transfer links and formats sizes/speeds', () => {
    const creds = generateDropCreds();
    expect(creds.dropCode).toMatch(/^drop-[0-9a-f]{6}$/);
    expect(creds.dropKey).toMatch(/^[0-9a-f]{14}$/);

    const url = buildDropUrl(creds.dropCode, creds.dropKey);
    expect(url).toContain('?drop=');
    expect(parseMacacoLink(url)).toEqual({
      kind: 'drop',
      dropCode: creds.dropCode,
      dropKey: creds.dropKey,
    });

    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1536)).toBe('1.50 KB');
    expect(formatBytes(5 * 1024 * 1024 * 1024)).toBe('5.00 GB');
    expect(formatSpeed(25 * 1024 * 1024)).toBe('25.0 MB/s');
    expect(formatEta(125)).toBe('2m 5s');
  });

  it('rejects empty or invalid inputs cleanly', () => {
    expect(parseMacacoLink('')).toBeNull();
    expect(parseMacacoLink('   ')).toBeNull();
    expect(parseMacacoLink('abc')).toBeNull();
  });
});

describe('Auth Error Translation (pt-BR)', () => {
  it('translates known Supabase errors into friendly Portuguese', () => {
    expect(translateAuthError('Invalid login credentials')).toBe(
      'E-mail ou senha incorretos.'
    );
    expect(translateAuthError('Email not confirmed')).toBe(
      'Confirme seu e-mail antes de entrar.'
    );
    expect(translateAuthError('User already registered')).toBe(
      'Esse e-mail já está cadastrado.'
    );
    expect(translateAuthError('Password is too weak / pwned')).toContain('vazamentos');
    expect(
      translateAuthError('For security purposes, you can only request this after 45 seconds')
    ).toContain('Muitas tentativas');
    expect(translateAuthError('Failed to fetch')).toContain('Sem conexão');
    expect(translateAuthError('')).toBe('Não foi possível autenticar.');
  });
});

describe('BananaBoost (Game Mode & Visibility Profile)', () => {
  it('protects Discord, Steam, NVIDIA, and BananaLab in the fixed whitelist', () => {
    const joined = BOOST_FIXED_WHITELIST.join(' ').toLowerCase();
    expect(joined).toContain('discord');
    expect(joined).toContain('steam');
    expect(joined).toContain('nvidia');
    expect(joined).toContain('bananalab');
    expect(joined).toContain('cs2');
    expect(joined).toContain('valorant');
  });

  it('exposes all 10 optional background app categories and safe CS2 launch options', () => {
    expect(BOOST_OPTIONAL_APPS).toHaveLength(10);
    expect(CS2_SAFE_LAUNCH_OPTIONS).toBe('-novid -nojoy +fps_max 0');
    expect(VISIBILITY_PROFILE_GROUPS.map((g) => g.id)).toEqual(['cs2', 'nvidia', 'discord']);
  });
});
