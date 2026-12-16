import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  File as FileIcon,
  FolderOpen,
  HardDriveUpload,
  Info,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react';
import { deskBridge } from '../macacodesk/deskBridge';
import { BananaDropEngine } from './dropEngine';
import {
  type DropLocalFile,
  type DropPeerInfo,
  type DropRemoteFile,
  type DropTransferState,
  formatBytes,
  formatEta,
  formatSpeed,
} from './dropTypes';
import './bananadrop.css';

interface BananaDropPanelProps {
  channelCode: string;
  channelKey?: string;
  nickname: string;
  compact?: boolean;
  onRemoteFileCountChange?: (count: number) => void;
  onPeersChange?: (peers: DropPeerInfo[]) => void;
  onBrokerStatusChange?: (connectedCount: number) => void;
}

export const BananaDropPanel: React.FC<BananaDropPanelProps> = ({
  channelCode,
  channelKey = '',
  nickname,
  compact = false,
  onRemoteFileCountChange,
  onPeersChange,
  onBrokerStatusChange,
}) => {
  const engineRef = useRef<BananaDropEngine | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [localFiles, setLocalFiles] = useState<DropLocalFile[]>([]);
  const [remoteFiles, setRemoteFiles] = useState<DropRemoteFile[]>([]);
  const [transfers, setTransfers] = useState<DropTransferState[]>([]);
  const [peers, setPeers] = useState<DropPeerInfo[]>([]);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState('');

  const isDesktop = deskBridge.isDesktopApp;

  useEffect(() => {
    const engine = new BananaDropEngine(nickname, {
      onBrokerStatus: (count) => onBrokerStatusChange?.(count),
      onPeersChanged: (list) => {
        setPeers(list);
        onPeersChange?.(list);
      },
      onRemoteFilesChanged: (files) => {
        setRemoteFiles(files);
        onRemoteFileCountChange?.(files.length);
      },
      onTransfersChanged: (txs) => setTransfers(txs),
      onNotice: (msg) => setNotice(msg),
    });

    engineRef.current = engine;
    setLocalFiles([]);
    setRemoteFiles([]);
    setTransfers([]);
    setPeers([]);
    onRemoteFileCountChange?.(0);

    void engine.connect(channelCode, channelKey);

    return () => {
      engine.destroy();
      if (engineRef.current === engine) {
        engineRef.current = null;
      }
      onRemoteFileCountChange?.(0);
    };
  }, [channelCode, channelKey]);

  useEffect(() => {
    engineRef.current?.setNickname(nickname);
  }, [nickname]);

  const handleAddFiles = (files: FileList | File[] | null) => {
    if (!files || files.length === 0 || !engineRef.current) return;
    engineRef.current.addLocalFiles(files);
    setLocalFiles(engineRef.current.getLocalFiles());
    setNotice('');
  };

  const handleRemoveLocal = (fileId: string) => {
    engineRef.current?.removeLocalFile(fileId);
    setLocalFiles(engineRef.current?.getLocalFiles() || []);
  };

  const handleDownloadAll = async () => {
    if (!engineRef.current || remoteFiles.length === 0) return;
    for (const rf of remoteFiles) {
      await engineRef.current.downloadRemoteFile(rf);
    }
  };

  const hasFinishedTransfers = transfers.some(
    (t) => t.status === 'done' || t.status === 'cancelled' || t.status === 'error'
  );

  return (
    <div className={`bdrop-panel ${compact ? 'compact' : ''}`}>
      {/* Dropzone */}
      <div
        className={`bdrop-dropzone ${dragging ? 'dragging' : ''}`}
        role="button"
        tabIndex={0}
        onClick={() => fileInputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            fileInputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!dragging) setDragging(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          handleAddFiles(e.dataTransfer?.files || null);
        }}
      >
        <HardDriveUpload size={compact ? 20 : 24} color="var(--banana)" />
        <strong>Arraste arquivos aqui ou clique para escolher</strong>
        <span>
          Qualquer tamanho (KB até dezenas de GB) · Envio P2P direto criptografado
        </span>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          style={{ display: 'none' }}
          onChange={(e) => {
            handleAddFiles(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      {notice && (
        <div className="bdrop-notice" role="status">
          <Info size={14} style={{ flexShrink: 0, marginTop: 1, color: 'var(--banana)' }} />
          <span style={{ flex: 1 }}>{notice}</span>
          <button
            type="button"
            className="bdrop-mini-btn"
            onClick={() => setNotice('')}
            aria-label="Fechar aviso"
          >
            <X size={12} />
          </button>
        </div>
      )}

      {/* Remote files available to download */}
      <section className="bdrop-section">
        <div className="bdrop-sec-head">
          <h3>
            <ArrowDownToLine size={13} color="var(--banana)" />
            Disponíveis para baixar ({remoteFiles.length})
          </h3>
          {remoteFiles.length > 1 && (
            <button
              type="button"
              className="bdrop-mini-btn primary"
              onClick={() => void handleDownloadAll()}
            >
              Baixar tudo
            </button>
          )}
        </div>

        {remoteFiles.length === 0 ? (
          <p className="bdrop-empty">
            {peers.length === 0
              ? 'Nenhum arquivo de amigos por aqui ainda. Assim que alguém enviar um arquivo, ele aparece aqui para baixar em 1 clique.'
              : `${peers.length} ${peers.length === 1 ? 'amigo conectado' : 'amigos conectados'} — aguardando arquivos.`}
          </p>
        ) : (
          <div className="bdrop-list">
            {remoteFiles.map((rf) => (
              <div key={`${rf.ownerId}:${rf.fileId}`} className="bdrop-item">
                <FileIcon size={16} color="var(--banana)" style={{ flexShrink: 0 }} />
                <div className="bdrop-item-info">
                  <span className="bdrop-item-name" title={rf.name}>
                    {rf.name}
                  </span>
                  <span className="bdrop-item-meta num">
                    <span>{formatBytes(rf.size)}</span>
                    <span>·</span>
                    <span>de {rf.ownerNick}</span>
                  </span>
                </div>
                <div className="bdrop-item-actions">
                  <button
                    type="button"
                    className="bdrop-mini-btn primary"
                    onClick={() => void engineRef.current?.downloadRemoteFile(rf)}
                  >
                    <ArrowDownToLine size={12} />
                    Baixar
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Local files currently shared */}
      <section className="bdrop-section">
        <div className="bdrop-sec-head">
          <h3>
            <ArrowUpFromLine size={13} color="var(--leaf)" />
            Seus arquivos compartilhados ({localFiles.length})
          </h3>
          {isDesktop && (
            <button
              type="button"
              className="bdrop-mini-btn"
              onClick={() => void deskBridge.openFileFolder('BananaDrop')}
              title="Abrir pasta Downloads\\BananaDrop"
            >
              <FolderOpen size={12} />
              Pasta
            </button>
          )}
        </div>

        {localFiles.length === 0 ? (
          <p className="bdrop-empty">
            Nenhum arquivo selecionado. Seus arquivos ficam no seu PC e só são enviados direto
            quando um amigo clicar em Baixar.
          </p>
        ) : (
          <div className="bdrop-list">
            {localFiles.map((lf) => (
              <div key={lf.fileId} className="bdrop-item">
                <FileIcon size={16} color="var(--leaf)" style={{ flexShrink: 0 }} />
                <div className="bdrop-item-info">
                  <span className="bdrop-item-name" title={lf.name}>
                    {lf.name}
                  </span>
                  <span className="bdrop-item-meta num">
                    <span>{formatBytes(lf.size)}</span>
                    <span>·</span>
                    <span>Pronto para download</span>
                  </span>
                </div>
                <div className="bdrop-item-actions">
                  <button
                    type="button"
                    className="bdrop-mini-btn danger"
                    onClick={() => handleRemoveLocal(lf.fileId)}
                    title="Remover da lista"
                    aria-label="Remover arquivo"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Active & recent transfers */}
      {transfers.length > 0 && (
        <section className="bdrop-section">
          <div className="bdrop-sec-head">
            <h3>Transferências ({transfers.length})</h3>
            {hasFinishedTransfers && (
              <button
                type="button"
                className="bdrop-mini-btn"
                onClick={() => engineRef.current?.clearFinishedTransfers()}
              >
                Limpar concluídas
              </button>
            )}
          </div>

          <div className="bdrop-list">
            {transfers.map((tx) => {
              const pct =
                tx.totalBytes > 0
                  ? Math.min(100, Math.round((tx.transferredBytes / tx.totalBytes) * 100))
                  : tx.status === 'done'
                    ? 100
                    : 0;
              const isActive =
                tx.status === 'connecting' ||
                tx.status === 'transferring' ||
                tx.status === 'finalizing';

              return (
                <div key={tx.transferId} className="bdrop-tx">
                  <div className="bdrop-tx-top">
                    <div className="bdrop-tx-title" title={tx.fileName}>
                      {tx.status === 'done' ? (
                        <CheckCircle2 size={14} color="var(--leaf)" style={{ flexShrink: 0 }} />
                      ) : tx.status === 'error' ? (
                        <TriangleAlert size={14} color="var(--danger)" style={{ flexShrink: 0 }} />
                      ) : tx.direction === 'send' ? (
                        <ArrowUpFromLine size={14} color="var(--banana)" style={{ flexShrink: 0 }} />
                      ) : (
                        <ArrowDownToLine size={14} color="var(--banana)" style={{ flexShrink: 0 }} />
                      )}
                      <span>{tx.fileName}</span>
                    </div>

                    {isActive ? (
                      <button
                        type="button"
                        className="bdrop-mini-btn danger"
                        onClick={() => engineRef.current?.cancelTransfer(tx.transferId)}
                      >
                        <X size={12} />
                        Cancelar
                      </button>
                    ) : tx.status === 'done' && tx.direction === 'receive' && isDesktop ? (
                      <button
                        type="button"
                        className="bdrop-mini-btn"
                        onClick={() => void deskBridge.openFileFolder('BananaDrop')}
                      >
                        <FolderOpen size={12} />
                        Abrir pasta
                      </button>
                    ) : null}
                  </div>

                  <div className="bdrop-progress-track">
                    <div
                      className={`bdrop-progress-fill ${
                        tx.status === 'done' ? 'done' : tx.status === 'error' ? 'err' : ''
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>

                  <div className="bdrop-tx-foot num">
                    <span>
                      {tx.direction === 'send' ? `Enviando para ${tx.peerNick}` : `De ${tx.peerNick}`}
                      {' · '}
                      {formatBytes(tx.transferredBytes)} / {formatBytes(tx.totalBytes)} ({pct}%)
                    </span>
                    <span>
                      {tx.status === 'connecting'
                        ? 'Conectando P2P…'
                        : tx.status === 'transferring'
                          ? `${formatSpeed(tx.speedBps)} · ${formatEta(tx.etaSec)}`
                          : tx.status === 'finalizing'
                            ? 'Finalizando…'
                            : tx.status === 'done'
                              ? tx.direction === 'receive' && tx.savedPath
                                ? 'Salvo com sucesso'
                                : 'Concluído'
                              : tx.status === 'cancelled'
                                ? 'Cancelado'
                                : tx.error || 'Falhou'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
