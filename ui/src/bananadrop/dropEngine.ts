import { deskBridge } from '../macacodesk/deskBridge';
import { buildIceConfiguration, loadDeskTurnConfig } from '../macacodesk/deskSignaling';
import { ServerlessRoomSignaling } from '../signaling';
import type { SignalEnvelope } from '../types';
import type {
  DropFileMeta,
  DropLocalFile,
  DropPeerInfo,
  DropRemoteFile,
  DropTransferState,
} from './dropTypes';

const CHUNK_SIZE = 64 * 1024; // 64 KB binary SCTP chunks
const HIGH_WATER_MARK = 1024 * 1024; // 1 MB backpressure cap
const LOW_WATER_MARK = 256 * 1024; // 256 KB resume threshold
const NATIVE_FLUSH_BYTES = 128 * 1024; // Batch 2x64KB chunks per native IPC call

interface FileSystemWritableLike {
  write: (data: Uint8Array) => Promise<void>;
  close: () => Promise<void>;
  abort?: () => Promise<void>;
}

interface DropEngineCallbacks {
  onBrokerStatus?: (connectedCount: number) => void;
  onPeersChanged?: (peers: DropPeerInfo[]) => void;
  onRemoteFilesChanged?: (files: DropRemoteFile[]) => void;
  onTransfersChanged?: (transfers: DropTransferState[]) => void;
  onNotice?: (message: string) => void;
}

interface ActiveTransferSession {
  transferId: string;
  direction: 'send' | 'receive';
  peerId: string;
  pc: RTCPeerConnection;
  dc: RTCDataChannel | null;
  cancelled: boolean;
  cleanup: () => void;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.subarray(i, i + step);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function concatChunks(chunks: Uint8Array[], totalLen: number): Uint8Array {
  if (chunks.length === 1) return chunks[0];
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

export class BananaDropEngine {
  private signaling: ServerlessRoomSignaling;
  private nickname: string;
  private cb: DropEngineCallbacks;

  private localFiles = new Map<string, DropLocalFile>();
  private peers = new Map<string, DropPeerInfo>();
  private remoteFilesByPeer = new Map<string, DropRemoteFile[]>();
  private transfers = new Map<string, DropTransferState>();
  private sessions = new Map<string, ActiveTransferSession>();
  private pendingIce = new Map<string, RTCIceCandidateInit[]>();

  private heartbeatTimer: number | null = null;
  private connected = false;
  private destroyed = false;

  constructor(nickname: string, callbacks: DropEngineCallbacks) {
    this.nickname = nickname.trim() || 'Visitante';
    this.cb = callbacks;
    this.signaling = new ServerlessRoomSignaling();
    this.signaling.onBrokerStatus((count) => this.cb.onBrokerStatus?.(count));
    this.signaling.onMessage((env) => void this.handleSignal(env));
  }

  public get selfId(): string {
    return this.signaling.selfId;
  }

  public setNickname(nick: string): void {
    const clean = nick.trim() || 'Visitante';
    if (clean === this.nickname) return;
    this.nickname = clean;
    if (this.connected) {
      void this.broadcastCatalog('*');
    }
  }

  public async connect(channelCode: string, key = ''): Promise<void> {
    if (this.destroyed) return;
    await this.signaling.connect(`bdrop:${channelCode.trim().toLowerCase()}`, key);
    if (this.destroyed) {
      this.signaling.disconnect();
      return;
    }
    this.connected = true;
    await this.broadcastCatalog('*');

    this.heartbeatTimer = window.setInterval(() => {
      if (!this.connected || this.destroyed) return;
      void this.broadcastCatalog('*');
      // Prune peers silent for > 45s
      const cutoff = Date.now() - 45_000;
      let changed = false;
      for (const [pid, info] of this.peers) {
        if (info.lastSeen < cutoff) {
          this.peers.delete(pid);
          this.remoteFilesByPeer.delete(pid);
          changed = true;
        }
      }
      if (changed) {
        this.emitPeers();
        this.emitRemoteFiles();
      }
    }, 12_000);
  }

  public addLocalFiles(fileList: File[] | FileList): DropLocalFile[] {
    const added: DropLocalFile[] = [];
    const arr = Array.from(fileList);
    for (const file of arr) {
      if (!file) continue;
      const entry: DropLocalFile = {
        fileId: `f_${crypto.randomUUID().slice(0, 10)}`,
        name: file.name || 'arquivo',
        size: file.size || 0,
        mime: file.type || 'application/octet-stream',
        addedAt: Date.now(),
        file,
      };
      this.localFiles.set(entry.fileId, entry);
      added.push(entry);
    }
    if (added.length > 0 && this.connected) {
      void this.broadcastCatalog('*');
    }
    return added;
  }

  public removeLocalFile(fileId: string): void {
    if (this.localFiles.delete(fileId) && this.connected) {
      void this.broadcastCatalog('*');
    }
  }

  public getLocalFiles(): DropLocalFile[] {
    return Array.from(this.localFiles.values()).sort((a, b) => b.addedAt - a.addedAt);
  }

  public cancelTransfer(transferId: string): void {
    const sess = this.sessions.get(transferId);
    if (sess) {
      sess.cancelled = true;
      try {
        if (sess.dc && sess.dc.readyState === 'open') {
          sess.dc.send(JSON.stringify({ t: 'cancel' }));
        }
      } catch {}
      sess.cleanup();
      this.sessions.delete(transferId);
    }
    const st = this.transfers.get(transferId);
    if (st && (st.status === 'connecting' || st.status === 'transferring' || st.status === 'finalizing')) {
      this.updateTransfer(transferId, { status: 'cancelled', speedBps: 0, etaSec: null });
    }
  }

  public clearFinishedTransfers(): void {
    let changed = false;
    for (const [id, st] of this.transfers) {
      if (st.status === 'done' || st.status === 'cancelled' || st.status === 'error') {
        this.transfers.delete(id);
        changed = true;
      }
    }
    if (changed) this.emitTransfers();
  }

  /**
   * Starts a P2P streaming download for a remote file.
   * Must be triggered by a user click so browsers allow showSaveFilePicker for multi-GB files.
   */
  public async downloadRemoteFile(remote: DropRemoteFile): Promise<void> {
    if (!this.connected || this.destroyed) return;

    const transferId = `tx_${crypto.randomUUID().slice(0, 12)}`;

    // 1. Prepare disk-streaming sink BEFORE opening WebRTC
    let sinkMode: 'native' | 'fsa' | 'blob' = 'blob';
    let nativePath = '';
    let fsaWritable: FileSystemWritableLike | null = null;
    const blobParts: BlobPart[] = [];

    if (deskBridge.isDesktopApp) {
      try {
        nativePath = await deskBridge.fileStart(transferId, remote.name, remote.size, 'BananaDrop');
        sinkMode = 'native';
      } catch (err: any) {
        this.cb.onNotice?.(err?.message || 'Erro ao criar arquivo em Downloads\\BananaDrop.');
        return;
      }
    } else if (typeof (window as any).showSaveFilePicker === 'function') {
      try {
        const handle = await (window as any).showSaveFilePicker({
          suggestedName: remote.name,
        });
        fsaWritable = await handle.createWritable();
        sinkMode = 'fsa';
      } catch (err: any) {
        // User clicked Cancel in the Save dialog
        if (err?.name === 'AbortError') return;
        sinkMode = 'blob';
      }
    }

    if (sinkMode === 'blob' && remote.size > 600 * 1024 * 1024) {
      this.cb.onNotice?.(
        'Arquivo grande no navegador sem gravação direta em disco — mantenha esta aba aberta até concluir.'
      );
    }

    const now = Date.now();
    this.transfers.set(transferId, {
      transferId,
      fileId: remote.fileId,
      fileName: remote.name,
      totalBytes: remote.size,
      transferredBytes: 0,
      direction: 'receive',
      peerId: remote.ownerId,
      peerNick: remote.ownerNick,
      status: 'connecting',
      speedBps: 0,
      etaSec: null,
      startedAt: now,
      savedPath: nativePath || undefined,
    });
    this.emitTransfers();

    const iceCfg = buildIceConfiguration(loadDeskTurnConfig());
    const pc = new RTCPeerConnection(iceCfg);
    const dc = pc.createDataChannel('bananadrop', { ordered: true });
    dc.binaryType = 'arraybuffer';

    let receivedBytes = 0;
    let lastEmitAt = now;
    let lastSpeedAt = now;
    let lastSpeedBytes = 0;
    let smoothedSpeed = 0;
    let nativeBatch: Uint8Array[] = [];
    let nativeBatchLen = 0;
    let writeChain: Promise<void> = Promise.resolve();
    let finished = false;
    let sinkClosed = false;

    const closeSink = async (commit: boolean): Promise<string> => {
      if (sinkClosed) return nativePath;
      sinkClosed = true;
      if (sinkMode === 'native') {
        try {
          if (commit && nativeBatchLen > 0) {
            const merged = concatChunks(nativeBatch, nativeBatchLen);
            nativeBatch = [];
            nativeBatchLen = 0;
            await deskBridge.fileChunk(transferId, uint8ToBase64(merged));
          }
          const finalPath = await deskBridge.fileFinish(transferId, commit);
          return finalPath || nativePath;
        } catch {
          return nativePath;
        }
      }
      if (sinkMode === 'fsa' && fsaWritable) {
        try {
          if (commit) {
            await fsaWritable.close();
          } else if (fsaWritable.abort) {
            await fsaWritable.abort();
          } else {
            await fsaWritable.close();
          }
        } catch {}
        return remote.name;
      }
      if (sinkMode === 'blob' && commit) {
        const blob = new Blob(blobParts, { type: remote.mime || 'application/octet-stream' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = remote.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 15_000);
        blobParts.length = 0;
        return remote.name;
      }
      blobParts.length = 0;
      return '';
    };

    const cleanup = () => {
      this.pendingIce.delete(transferId);
      try {
        dc.close();
      } catch {}
      try {
        pc.close();
      } catch {}
      if (!finished) {
        void closeSink(false);
      }
    };

    const session: ActiveTransferSession = {
      transferId,
      direction: 'receive',
      peerId: remote.ownerId,
      pc,
      dc,
      cancelled: false,
      cleanup,
    };
    this.sessions.set(transferId, session);

    pc.onicecandidate = (ev) => {
      if (ev.candidate && !session.cancelled) {
        void this.signaling.send(remote.ownerId, 'ice', {
          transferId,
          candidate: ev.candidate.toJSON(),
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (finished || session.cancelled) return;
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.failTransfer(transferId, 'Conexão P2P interrompida.');
      }
    };

    dc.onopen = () => {
      if (session.cancelled) return;
      this.updateTransfer(transferId, { status: 'transferring' });
    };

    dc.onerror = () => {
      if (!finished && !session.cancelled) {
        this.failTransfer(transferId, 'Erro no canal de dados P2P.');
      }
    };

    dc.onclose = () => {
      if (!finished && !session.cancelled) {
        this.failTransfer(transferId, 'Remetente desconectou antes de concluir o envio.');
      }
    };

    dc.onmessage = (ev) => {
      if (session.cancelled || finished) return;

      if (typeof ev.data === 'string') {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.t === 'cancel') {
            finished = true;
            session.cancelled = true;
            void closeSink(false);
            this.sessions.delete(transferId);
            this.updateTransfer(transferId, { status: 'cancelled', speedBps: 0, etaSec: null });
            try {
              pc.close();
            } catch {}
            return;
          }
          if (msg.t === 'error') {
            this.failTransfer(transferId, msg.message || 'Erro no remetente.');
            return;
          }
          if (msg.t === 'done') {
            const expectedBytes = typeof msg.totalBytes === 'number' ? msg.totalBytes : remote.size;
            this.updateTransfer(transferId, { status: 'finalizing', etaSec: 0 });
            writeChain = writeChain.then(async () => {
              if (session.cancelled || finished) return;
              if (expectedBytes > 0 && receivedBytes !== expectedBytes) {
                this.failTransfer(
                  transferId,
                  `Arquivo incompleto (${receivedBytes}/${expectedBytes} bytes).`
                );
                return;
              }
              finished = true;
              const finalPath = await closeSink(true);
              this.sessions.delete(transferId);
              this.updateTransfer(transferId, {
                status: 'done',
                transferredBytes: expectedBytes,
                speedBps: 0,
                etaSec: 0,
                savedPath: finalPath || undefined,
              });
              try {
                dc.close();
                pc.close();
              } catch {}
            });
          }
        } catch {}
        return;
      }

      if (ev.data instanceof ArrayBuffer) {
        const chunk = new Uint8Array(ev.data);
        receivedBytes += chunk.byteLength;

        writeChain = writeChain.then(async () => {
          if (session.cancelled || finished) return;
          try {
            if (sinkMode === 'native') {
              nativeBatch.push(chunk);
              nativeBatchLen += chunk.byteLength;
              if (nativeBatchLen >= NATIVE_FLUSH_BYTES) {
                const merged = concatChunks(nativeBatch, nativeBatchLen);
                nativeBatch = [];
                nativeBatchLen = 0;
                await deskBridge.fileChunk(transferId, uint8ToBase64(merged));
              }
            } else if (sinkMode === 'fsa' && fsaWritable) {
              await fsaWritable.write(chunk);
            } else {
              blobParts.push(chunk);
            }
          } catch (err: any) {
            this.failTransfer(transferId, err?.message || 'Erro ao gravar arquivo no disco.');
          }
        });

        const t = Date.now();
        if (t - lastEmitAt >= 160 || receivedBytes >= remote.size) {
          const dt = Math.max(0.05, (t - lastSpeedAt) / 1000);
          const instant = (receivedBytes - lastSpeedBytes) / dt;
          smoothedSpeed = smoothedSpeed > 0 ? smoothedSpeed * 0.7 + instant * 0.3 : instant;
          lastSpeedAt = t;
          lastSpeedBytes = receivedBytes;
          lastEmitAt = t;
          const remaining = Math.max(0, remote.size - receivedBytes);
          const etaSec = smoothedSpeed > 0 ? remaining / smoothedSpeed : null;
          this.updateTransfer(transferId, {
            status: 'transferring',
            transferredBytes: receivedBytes,
            speedBps: smoothedSpeed,
            etaSec,
          });
        }
      }
    };

    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await this.signaling.send(remote.ownerId, 'offer', {
        transferId,
        fileId: remote.fileId,
        requesterNick: this.nickname,
        sdp: offer,
      });
    } catch (err: any) {
      this.failTransfer(transferId, err?.message || 'Falha ao iniciar conexão P2P.');
    }
  }

  private async handleIncomingOffer(
    fromPeerId: string,
    payload: {
      transferId: string;
      fileId: string;
      requesterNick?: string;
      sdp: RTCSessionDescriptionInit;
    }
  ): Promise<void> {
    const { transferId, fileId, sdp } = payload;
    const local = this.localFiles.get(fileId);
    if (!local) {
      return;
    }

    const peerNick =
      payload.requesterNick?.trim() || this.peers.get(fromPeerId)?.nickname || 'Amigo';
    const now = Date.now();

    this.transfers.set(transferId, {
      transferId,
      fileId: local.fileId,
      fileName: local.name,
      totalBytes: local.size,
      transferredBytes: 0,
      direction: 'send',
      peerId: fromPeerId,
      peerNick,
      status: 'connecting',
      speedBps: 0,
      etaSec: null,
      startedAt: now,
    });
    this.emitTransfers();

    const iceCfg = buildIceConfiguration(loadDeskTurnConfig());
    const pc = new RTCPeerConnection(iceCfg);
    let finished = false;

    const cleanup = () => {
      this.pendingIce.delete(transferId);
      try {
        session.dc?.close();
      } catch {}
      try {
        pc.close();
      } catch {}
    };

    const session: ActiveTransferSession = {
      transferId,
      direction: 'send',
      peerId: fromPeerId,
      pc,
      dc: null,
      cancelled: false,
      cleanup,
    };
    this.sessions.set(transferId, session);

    pc.onicecandidate = (ev) => {
      if (ev.candidate && !session.cancelled) {
        void this.signaling.send(fromPeerId, 'ice', {
          transferId,
          candidate: ev.candidate.toJSON(),
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (finished || session.cancelled) return;
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.failTransfer(transferId, 'Conexão P2P encerrada antes do fim do envio.');
      }
    };

    pc.ondatachannel = (ev) => {
      const dc = ev.channel;
      dc.binaryType = 'arraybuffer';
      dc.bufferedAmountLowThreshold = LOW_WATER_MARK;
      session.dc = dc;

      dc.onmessage = (msgEv) => {
        if (typeof msgEv.data === 'string') {
          try {
            const m = JSON.parse(msgEv.data);
            if (m.t === 'cancel') {
              finished = true;
              session.cancelled = true;
              this.sessions.delete(transferId);
              this.updateTransfer(transferId, { status: 'cancelled', speedBps: 0, etaSec: null });
              try {
                dc.close();
                pc.close();
              } catch {}
            }
          } catch {}
        }
      };

      dc.onopen = () => {
        void this.streamFileOverChannel(local.file, transferId, dc, session, () => {
          finished = true;
        });
      };
    };

    try {
      await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      const queued = this.pendingIce.get(transferId) || [];
      this.pendingIce.delete(transferId);
      for (const cand of queued) {
        await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
      }

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await this.signaling.send(fromPeerId, 'answer', {
        transferId,
        sdp: answer,
      });
    } catch (err: any) {
      this.failTransfer(transferId, err?.message || 'Falha ao responder oferta P2P.');
    }
  }

  private async streamFileOverChannel(
    file: File,
    transferId: string,
    dc: RTCDataChannel,
    session: ActiveTransferSession,
    markFinished: () => void
  ): Promise<void> {
    this.updateTransfer(transferId, { status: 'transferring' });

    const waitBufferLow = () =>
      new Promise<void>((resolve) => {
        if (dc.bufferedAmount <= LOW_WATER_MARK || dc.readyState !== 'open' || session.cancelled) {
          resolve();
          return;
        }
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          dc.removeEventListener('bufferedamountlow', finish);
          window.clearTimeout(fallback);
          resolve();
        };
        const fallback = window.setTimeout(finish, 40);
        dc.addEventListener('bufferedamountlow', finish, { once: true });
      });

    try {
      dc.send(
        JSON.stringify({
          t: 'meta',
          name: file.name,
          size: file.size,
          mime: file.type || 'application/octet-stream',
        })
      );

      let offset = 0;
      let lastEmitAt = Date.now();
      let lastSpeedAt = lastEmitAt;
      let lastSpeedBytes = 0;
      let smoothedSpeed = 0;

      while (offset < file.size) {
        if (session.cancelled || dc.readyState !== 'open') return;
        if (dc.bufferedAmount > HIGH_WATER_MARK) {
          await waitBufferLow();
          if (session.cancelled || dc.readyState !== 'open') return;
        }

        const end = Math.min(offset + CHUNK_SIZE, file.size);
        const buf = await file.slice(offset, end).arrayBuffer();
        if (session.cancelled || dc.readyState !== 'open') return;

        dc.send(buf);
        offset = end;

        const t = Date.now();
        if (t - lastEmitAt >= 160 || offset >= file.size) {
          const dt = Math.max(0.05, (t - lastSpeedAt) / 1000);
          const instant = (offset - lastSpeedBytes) / dt;
          smoothedSpeed = smoothedSpeed > 0 ? smoothedSpeed * 0.7 + instant * 0.3 : instant;
          lastSpeedAt = t;
          lastSpeedBytes = offset;
          lastEmitAt = t;
          const remaining = Math.max(0, file.size - offset);
          const etaSec = smoothedSpeed > 0 ? remaining / smoothedSpeed : null;
          this.updateTransfer(transferId, {
            status: 'transferring',
            transferredBytes: offset,
            speedBps: smoothedSpeed,
            etaSec,
          });
        }
      }

      if (session.cancelled || dc.readyState !== 'open') return;
      dc.send(JSON.stringify({ t: 'done', totalBytes: file.size }));

      // Wait briefly for SCTP send buffer to drain before closing
      this.updateTransfer(transferId, {
        status: 'finalizing',
        transferredBytes: file.size,
        etaSec: 0,
      });
      const drainDeadline = Date.now() + 10_000;
      while (dc.bufferedAmount > 0 && dc.readyState === 'open' && Date.now() < drainDeadline) {
        await new Promise((r) => window.setTimeout(r, 40));
      }

      markFinished();
      this.sessions.delete(transferId);
      this.updateTransfer(transferId, {
        status: 'done',
        transferredBytes: file.size,
        speedBps: 0,
        etaSec: 0,
      });

      window.setTimeout(() => {
        try {
          dc.close();
          session.pc.close();
        } catch {}
      }, 600);
    } catch (err: any) {
      if (!session.cancelled) {
        this.failTransfer(transferId, err?.message || 'Erro ao enviar arquivo.');
      }
    }
  }

  private async handleSignal(env: SignalEnvelope): Promise<void> {
    if (this.destroyed) return;
    const p = (env.payload || {}) as any;

    if (env.type === 'announce' || env.type === 'welcome') {
      const nick = typeof p.nickname === 'string' && p.nickname.trim() ? p.nickname.trim() : 'Amigo';
      const filesRaw: DropFileMeta[] = Array.isArray(p.files) ? p.files : [];
      const remoteList: DropRemoteFile[] = filesRaw
        .filter((f) => f && typeof f.fileId === 'string' && typeof f.name === 'string')
        .map((f) => ({
          fileId: f.fileId,
          name: f.name,
          size: Number(f.size) || 0,
          mime: typeof f.mime === 'string' ? f.mime : 'application/octet-stream',
          addedAt: Number(f.addedAt) || Date.now(),
          ownerId: env.from,
          ownerNick: nick,
        }));

      const isNewPeer = !this.peers.has(env.from);
      this.peers.set(env.from, {
        id: env.from,
        nickname: nick,
        fileCount: remoteList.length,
        lastSeen: Date.now(),
      });
      this.remoteFilesByPeer.set(env.from, remoteList);
      this.emitPeers();
      this.emitRemoteFiles();

      if (env.type === 'announce' && isNewPeer) {
        await this.broadcastCatalog(env.from, 'welcome');
      }
      return;
    }

    if (env.type === 'bye') {
      this.peers.delete(env.from);
      this.remoteFilesByPeer.delete(env.from);
      this.emitPeers();
      this.emitRemoteFiles();
      return;
    }

    if (env.type === 'offer' && p.transferId && p.fileId && p.sdp) {
      await this.handleIncomingOffer(env.from, p);
      return;
    }

    if (env.type === 'answer' && p.transferId && p.sdp) {
      const sess = this.sessions.get(p.transferId);
      if (!sess || sess.cancelled) return;
      try {
        await sess.pc.setRemoteDescription(new RTCSessionDescription(p.sdp));
        const queued = this.pendingIce.get(p.transferId) || [];
        this.pendingIce.delete(p.transferId);
        for (const cand of queued) {
          await sess.pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        }
      } catch (err: any) {
        this.failTransfer(p.transferId, err?.message || 'Erro ao aplicar resposta P2P.');
      }
      return;
    }

    if (env.type === 'ice' && p.transferId && p.candidate) {
      const sess = this.sessions.get(p.transferId);
      if (sess && sess.pc.remoteDescription) {
        await sess.pc.addIceCandidate(new RTCIceCandidate(p.candidate)).catch(() => {});
      } else {
        const list = this.pendingIce.get(p.transferId) || [];
        list.push(p.candidate);
        this.pendingIce.set(p.transferId, list);
      }
    }
  }

  private async broadcastCatalog(
    to: string,
    type: 'announce' | 'welcome' = 'announce'
  ): Promise<void> {
    if (!this.connected || this.destroyed) return;
    const files: DropFileMeta[] = Array.from(this.localFiles.values()).map((f) => ({
      fileId: f.fileId,
      name: f.name,
      size: f.size,
      mime: f.mime,
      addedAt: f.addedAt,
    }));
    await this.signaling.send(to, type, {
      nickname: this.nickname,
      files,
    });
  }

  private failTransfer(transferId: string, error: string): void {
    const sess = this.sessions.get(transferId);
    if (sess) {
      sess.cancelled = true;
      sess.cleanup();
      this.sessions.delete(transferId);
    }
    this.updateTransfer(transferId, {
      status: 'error',
      speedBps: 0,
      etaSec: null,
      error,
    });
  }

  private updateTransfer(transferId: string, patch: Partial<DropTransferState>): void {
    const cur = this.transfers.get(transferId);
    if (!cur) return;
    this.transfers.set(transferId, { ...cur, ...patch });
    this.emitTransfers();
  }

  private emitPeers(): void {
    const list = Array.from(this.peers.values()).sort((a, b) =>
      a.nickname.localeCompare(b.nickname, 'pt-BR')
    );
    this.cb.onPeersChanged?.(list);
  }

  private emitRemoteFiles(): void {
    const all: DropRemoteFile[] = [];
    for (const arr of this.remoteFilesByPeer.values()) {
      all.push(...arr);
    }
    all.sort((a, b) => b.addedAt - a.addedAt);
    this.cb.onRemoteFilesChanged?.(all);
  }

  private emitTransfers(): void {
    const list = Array.from(this.transfers.values()).sort((a, b) => b.startedAt - a.startedAt);
    this.cb.onTransfersChanged?.(list);
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.connected) {
      void this.signaling.send('*', 'bye', {});
    }
    for (const sess of this.sessions.values()) {
      sess.cancelled = true;
      sess.cleanup();
    }
    this.sessions.clear();
    this.pendingIce.clear();
    this.signaling.disconnect();
    this.connected = false;
  }
}
