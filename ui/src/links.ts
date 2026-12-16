export const PUBLIC_APP_URL = 'https://marcosvino.github.io/BananaLive/app/';

export type ParsedMacacoLink =
  | {
      kind: 'server';
      inviteCode: string;
      channelCode?: string;
    }
  | {
      kind: 'room';
      roomCode: string;
      roomKey: string;
    }
  | {
      kind: 'drop';
      dropCode: string;
      dropKey: string;
    };

/** Builds a shareable direct link for a server (and optionally a specific channel). */
export function buildServerInviteUrl(inviteCode: string, channelCode?: string | null): string {
  const url = new URL(PUBLIC_APP_URL);
  url.searchParams.set('convite', inviteCode.trim().toUpperCase());
  const ch = channelCode?.trim();
  if (ch) {
    url.searchParams.set('canal', ch);
  }
  return url.toString();
}

/** Builds a shareable direct link for a quick room, embedding its room key transparently. */
export function buildQuickRoomUrl(roomCode: string, roomKey = ''): string {
  const url = new URL(PUBLIC_APP_URL);
  url.searchParams.set('sala', roomCode.trim());
  const key = roomKey.trim();
  if (key) {
    url.searchParams.set('k', key);
  }
  return url.toString();
}

/** Builds a shareable direct link for a BananaDrop P2P file transfer session. */
export function buildDropUrl(dropCode: string, dropKey = ''): string {
  const url = new URL(PUBLIC_APP_URL);
  url.searchParams.set('drop', dropCode.trim());
  const key = dropKey.trim();
  if (key) {
    url.searchParams.set('k', key);
  }
  return url.toString();
}

/** Parses pasted URLs, query parameters, or bare server invite codes into a link action. */
export function parseMacacoLink(rawInput: string): ParsedMacacoLink | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  // Support multi-line share text (e.g. if a user pasted a whole message containing a URL)
  const urlMatch = trimmed.match(/https?:\/\/[^\s]+/i);
  const candidate = urlMatch ? urlMatch[0] : trimmed;

  if (
    candidate.includes('://') ||
    candidate.startsWith('?') ||
    candidate.startsWith('#') ||
    /[?&#=]|convite|invite|sala|room|drop/i.test(candidate)
  ) {
    try {
      const normalized =
        candidate.startsWith('?') || candidate.startsWith('#')
          ? `${PUBLIC_APP_URL}${candidate}`
          : candidate.includes('://')
            ? candidate
            : `${PUBLIC_APP_URL}?${candidate}`;
      const url = new URL(normalized);
      const hashParams =
        url.hash && url.hash.includes('=')
          ? new URLSearchParams(url.hash.replace(/^#\/?/, '').replace(/^\?/, ''))
          : null;

      const getParam = (keys: string[]) => {
        for (const k of keys) {
          const val = url.searchParams.get(k) || hashParams?.get(k);
          if (val && val.trim()) return val.trim();
        }
        return '';
      };

      const inviteCode = getParam(['convite', 'invite']);
      if (inviteCode) {
        const channelCode = getParam(['canal', 'channel']) || undefined;
        return {
          kind: 'server',
          inviteCode: inviteCode.toUpperCase(),
          channelCode,
        };
      }

      const dropCode = getParam(['drop', 'arquivo', 'file']);
      if (dropCode) {
        const dropKey = getParam(['k', 'key', 'senha']);
        return {
          kind: 'drop',
          dropCode,
          dropKey,
        };
      }

      const roomCode = getParam(['sala', 'room']);
      if (roomCode) {
        const roomKey = getParam(['k', 'key', 'senha']);
        return {
          kind: 'room',
          roomCode,
          roomKey,
        };
      }
    } catch {}
  }

  // Fallback for bare 6..12 character alphanumeric server invite codes
  if (/^[a-z0-9]{6,12}$/i.test(trimmed)) {
    return {
      kind: 'server',
      inviteCode: trimmed.toUpperCase(),
    };
  }

  return null;
}

/** Reads an initial direct invite or room link from the browser location bar. */
export function readLinkFromCurrentLocation(): ParsedMacacoLink | null {
  if (typeof window === 'undefined') return null;
  const raw = `${window.location.search || ''}${window.location.hash || ''}`.trim();
  if (!raw) return null;
  return parseMacacoLink(raw);
}

/** Clears invite/room parameters from the URL bar without reloading the page. */
export function clearLocationLinkParams(): void {
  if (typeof window === 'undefined' || window.location.protocol === 'file:') return;
  try {
    if (window.location.search || window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname);
    }
  } catch {}
}

/** Generates an unguessable quick room code + encryption key pair for instant link sharing. */
export function generateQuickRoomCreds(): { roomCode: string; roomKey: string } {
  const words = ['cipo', 'galho', 'cacho', 'selva', 'banana', 'copa'];
  const word = words[Math.floor(Math.random() * words.length)];
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return {
    roomCode: `${word}-${hex.slice(0, 4)}`,
    roomKey: hex.slice(4, 16),
  };
}

/** Generates an unguessable BananaDrop transfer code + AES-GCM key pair. */
export function generateDropCreds(): { dropCode: string; dropKey: string } {
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return {
    dropCode: `drop-${hex.slice(0, 6)}`,
    dropKey: hex.slice(6, 20),
  };
}
