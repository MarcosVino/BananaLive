export interface DropFileMeta {
  fileId: string;
  name: string;
  size: number;
  mime: string;
  addedAt: number;
}

export interface DropRemoteFile extends DropFileMeta {
  ownerId: string;
  ownerNick: string;
}

export interface DropLocalFile extends DropFileMeta {
  file: File;
}

export type DropTransferDirection = 'send' | 'receive';

export type DropTransferStatus =
  | 'connecting'
  | 'transferring'
  | 'finalizing'
  | 'done'
  | 'cancelled'
  | 'error';

export interface DropTransferState {
  transferId: string;
  fileId: string;
  fileName: string;
  totalBytes: number;
  transferredBytes: number;
  direction: DropTransferDirection;
  peerId: string;
  peerNick: string;
  status: DropTransferStatus;
  speedBps: number;
  etaSec: number | null;
  startedAt: number;
  savedPath?: string;
  error?: string;
}

export interface DropPeerInfo {
  id: string;
  nickname: string;
  fileCount: number;
  lastSeen: number;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  const decimals = idx === 0 ? 0 : val >= 100 ? 0 : val >= 10 ? 1 : 2;
  return `${val.toFixed(decimals)} ${units[idx]}`;
}

export function formatSpeed(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return '0 KB/s';
  return `${formatBytes(bps)}/s`;
}

export function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return 'calculando…';
  if (seconds < 1) return '< 1s';
  const s = Math.round(seconds);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const remS = s % 60;
  if (m < 60) return remS > 0 ? `${m}m ${remS}s` : `${m}m`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return `${h}h ${remM}m`;
}
