import React, { useMemo, useState } from 'react';
import { ArrowLeft, Check, Copy, HardDriveUpload, Link2, RefreshCw, Users } from 'lucide-react';
import { buildDropUrl, generateDropCreds, parseMacacoLink } from '../links';
import { BananaDropPanel } from './BananaDropPanel';
import type { DropPeerInfo } from './dropTypes';
import './bananadrop.css';

interface BananaDropViewProps {
  initialCode: string;
  initialKey: string;
  nickname: string;
  onBack: () => void;
}

export const BananaDropView: React.FC<BananaDropViewProps> = ({
  initialCode,
  initialKey,
  nickname,
  onBack,
}) => {
  const [dropCode, setDropCode] = useState(initialCode);
  const [dropKey, setDropKey] = useState(initialKey);
  const [copied, setCopied] = useState(false);
  const [brokerCount, setBrokerCount] = useState(1);
  const [peers, setPeers] = useState<DropPeerInfo[]>([]);
  const [joinInput, setJoinInput] = useState('');
  const [joinError, setJoinError] = useState('');

  const shareUrl = useMemo(() => buildDropUrl(dropCode, dropKey), [dropCode, dropKey]);

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {}
  };

  const handleNewLink = () => {
    const creds = generateDropCreds();
    setDropCode(creds.dropCode);
    setDropKey(creds.dropKey);
    setCopied(false);
    setJoinError('');
  };

  const handleJoinFriendLink = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseMacacoLink(joinInput);
    if (!parsed || parsed.kind !== 'drop') {
      setJoinError('Cole um link válido do BananaDrop (?drop=...).');
      return;
    }
    setDropCode(parsed.dropCode);
    setDropKey(parsed.dropKey);
    setJoinInput('');
    setJoinError('');
  };

  return (
    <div className="bdrop-shell view-enter">
      <header className="bdrop-topbar">
        <div className="bdrop-topbar-left">
          <button type="button" className="btn btn-secondary" onClick={onBack}>
            <ArrowLeft size={15} />
            Voltar
          </button>
          <div className="bdrop-title-wrap">
            <span className="bdrop-icon-tile" aria-hidden="true">
              <HardDriveUpload size={16} />
            </span>
            <div>
              <strong>BananaDrop</strong>
              <small>Transferência P2P direta · Sem limite de tamanho</small>
            </div>
          </div>
        </div>

        <div className="bdrop-status-pill num">
          <span className={`bdrop-dot ${brokerCount === 0 ? 'off' : ''}`} />
          <Users size={13} />
          <span>
            {peers.length} {peers.length === 1 ? 'amigo' : 'amigos'}
          </span>
        </div>
      </header>

      <main className="bdrop-main">
        <div className="bdrop-container">
          {/* Shareable direct link card */}
          <section className="bdrop-link-card">
            <div className="bdrop-link-head">
              <h2>Link direto desta transferência</h2>
              <button
                type="button"
                className="bdrop-mini-btn"
                onClick={handleNewLink}
                title="Gerar um novo link privado"
              >
                <RefreshCw size={12} />
                Novo link
              </button>
            </div>

            <div className="bdrop-link-row">
              <input
                type="text"
                className="bdrop-link-input"
                value={shareUrl}
                readOnly
                aria-label="Link direto do BananaDrop"
                onFocus={(e) => e.currentTarget.select()}
              />
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleCopyLink()}
              >
                {copied ? <Check size={15} /> : <Copy size={15} />}
                {copied ? 'Copiado!' : 'Copiar link'}
              </button>
            </div>

            <p className="bdrop-empty">
              Mande este link no Discord ou WhatsApp. Seus amigos abrem no PC ou celular (sem
              precisar criar conta) e baixam direto do seu dispositivo. Mantenha esta tela aberta
              até o download concluir.
            </p>

            <form className="bdrop-link-join" onSubmit={handleJoinFriendLink}>
              <Link2 size={15} color="var(--text-3)" style={{ flexShrink: 0 }} />
              <input
                type="text"
                className="input"
                placeholder="Ou cole aqui o link BananaDrop de um amigo..."
                value={joinInput}
                onChange={(e) => {
                  setJoinInput(e.target.value);
                  if (joinError) setJoinError('');
                }}
              />
              <button type="submit" className="btn btn-secondary" disabled={!joinInput.trim()}>
                Abrir
              </button>
            </form>
            {joinError && (
              <p className="inline-error" role="alert" style={{ margin: 0 }}>
                {joinError}
              </p>
            )}
          </section>

          <BananaDropPanel
            channelCode={dropCode}
            channelKey={dropKey}
            nickname={nickname}
            onPeersChange={setPeers}
            onBrokerStatusChange={setBrokerCount}
          />
        </div>
      </main>
    </div>
  );
};
