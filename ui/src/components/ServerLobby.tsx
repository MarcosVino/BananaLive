import React, { useState } from 'react';
import type { User } from '@supabase/supabase-js';
import {
  Check,
  Clock,
  Compass,
  Film,
  Gamepad2,
  Hash,
  Home,
  Link2,
  LoaderCircle,
  Lock,
  LogOut,
  MonitorPlay,
  Pin,
  PinOff,
  Plus,
  Radio,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  Trash2,
  TriangleAlert,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { buildQuickRoomUrl, buildServerInviteUrl } from '../links';
import {
  ChannelPresenceEntry,
  MyJoinRequestRecord,
  PendingJoinRequestRecord,
  SavedRoomRecord,
  ServerChannelRecord,
  ServerMemberRecord,
  ServerRecord,
} from '../supabaseClient';

interface ServerLobbyProps {
  user: User;
  nickname: string;
  onNicknameChange: (nick: string) => void;
  servers: ServerRecord[];
  activeServerId: string; // 'home' or server uuid
  onSelectServer: (id: string) => void;
  serverRoster: ServerMemberRecord[];
  presenceByKey: Record<string, ChannelPresenceEntry>;
  pendingOwnerRequests: PendingJoinRequestRecord[];
  myJoinRequests: MyJoinRequestRecord[];
  processingRequestId: string | null;
  savedRooms: SavedRoomRecord[];
  joining: boolean;
  joinError: string;
  onJoinChannel: (ch: ServerChannelRecord, server: ServerRecord) => void;
  onJoinQuickRoom: (code: string, pass: string, label?: string) => void;
  onCreateQuickRoom: () => void;
  onJoinDirectLink: (rawLink: string) => Promise<void>;
  onResolveJoinRequest: (req: PendingJoinRequestRecord, approve: boolean) => Promise<void>;
  onCancelMyRequest: (requestId: string) => Promise<void>;
  onToggleApproval: (server: ServerRecord) => Promise<void>;
  onRegenerateInvite: (server: ServerRecord) => Promise<void>;
  onTogglePin: (room: SavedRoomRecord) => void;
  onRemoveRoom: (roomCode: string) => void;
  onCreateServer: (name: string, accentColor: string) => Promise<void>;
  onCreateChannel: (
    serverId: string,
    name: string,
    kind: 'stream' | 'game' | 'movie'
  ) => Promise<void>;
  onDeleteChannel: (channel: ServerChannelRecord) => Promise<void>;
  onLeaveOrDeleteServer: (server: ServerRecord) => Promise<void>;
  relativeTimeLabel: (iso: string) => string;
}

const SERVER_COLORS = ['#f5c842', '#8dbf6a', '#6eb5ff', '#f38b6b', '#c69bff'];

function serverInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'ML';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

function channelIcon(kind: ServerChannelRecord['channel_kind']) {
  if (kind === 'game') return <Gamepad2 size={15} />;
  if (kind === 'movie') return <Film size={15} />;
  return <MonitorPlay size={15} />;
}

export const ServerLobby: React.FC<ServerLobbyProps> = ({
  user,
  nickname,
  onNicknameChange,
  servers,
  activeServerId,
  onSelectServer,
  serverRoster,
  presenceByKey,
  pendingOwnerRequests,
  myJoinRequests,
  processingRequestId,
  savedRooms,
  joining,
  joinError,
  onJoinChannel,
  onJoinQuickRoom,
  onCreateQuickRoom,
  onJoinDirectLink,
  onResolveJoinRequest,
  onCancelMyRequest,
  onToggleApproval,
  onRegenerateInvite,
  onTogglePin,
  onRemoveRoom,
  onCreateServer,
  onCreateChannel,
  onDeleteChannel,
  onLeaveOrDeleteServer,
  relativeTimeLabel,
}) => {
  const [modalMode, setModalMode] = useState<'none' | 'create-server' | 'join-invite' | 'create-channel'>('none');
  const [newServerName, setNewServerName] = useState('');
  const [newServerColor, setNewServerColor] = useState(SERVER_COLORS[0]);
  const [inviteInput, setInviteInput] = useState('');
  const [quickLinkInput, setQuickLinkInput] = useState('');
  const [quickLinkError, setQuickLinkError] = useState('');
  const [quickLinkBusy, setQuickLinkBusy] = useState(false);
  const [newChannelName, setNewChannelName] = useState('');
  const [newChannelKind, setNewChannelKind] = useState<'stream' | 'game' | 'movie'>('stream');
  const [modalBusy, setModalBusy] = useState(false);
  const [modalError, setModalError] = useState('');
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [copiedRoomCode, setCopiedRoomCode] = useState<string | null>(null);
  const [regenBusy, setRegenBusy] = useState(false);

  const activeServer =
    activeServerId !== 'home' ? servers.find((s) => s.id === activeServerId) ?? null : null;

  const onlineEntries = Object.values(presenceByKey);
  const activeServerPending = activeServer
    ? pendingOwnerRequests.filter((r) => r.server_id === activeServer.id)
    : [];

  const submitCreateServer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newServerName.trim() || modalBusy) return;
    setModalBusy(true);
    setModalError('');
    try {
      await onCreateServer(newServerName, newServerColor);
      setNewServerName('');
      setModalMode('none');
    } catch (err: any) {
      setModalError(err?.message || 'Não foi possível criar o servidor.');
    } finally {
      setModalBusy(false);
    }
  };

  const submitJoinInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteInput.trim() || modalBusy) return;
    setModalBusy(true);
    setModalError('');
    try {
      await onJoinDirectLink(inviteInput);
      setInviteInput('');
      setModalMode('none');
    } catch (err: any) {
      setModalError(err?.message || 'Link inválido ou expirado.');
    } finally {
      setModalBusy(false);
    }
  };

  const submitHomeLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickLinkInput.trim() || quickLinkBusy || joining) return;
    setQuickLinkBusy(true);
    setQuickLinkError('');
    try {
      await onJoinDirectLink(quickLinkInput);
      setQuickLinkInput('');
    } catch (err: any) {
      setQuickLinkError(err?.message || 'Cole um link válido do MacacoLive.');
    } finally {
      setQuickLinkBusy(false);
    }
  };

  const submitCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeServer || !newChannelName.trim() || modalBusy) return;
    setModalBusy(true);
    setModalError('');
    try {
      await onCreateChannel(activeServer.id, newChannelName, newChannelKind);
      setNewChannelName('');
      setModalMode('none');
    } catch (err: any) {
      setModalError(err?.message || 'Não foi possível criar o canal.');
    } finally {
      setModalBusy(false);
    }
  };

  const copyServerInvite = async (srv: ServerRecord) => {
    const link = buildServerInviteUrl(srv.invite_code);
    await navigator.clipboard.writeText(link);
    setCopiedInvite(true);
    window.setTimeout(() => setCopiedInvite(false), 1800);
  };

  const copySavedRoomLink = async (r: SavedRoomRecord) => {
    const link = buildQuickRoomUrl(r.room_code, r.room_password || '');
    await navigator.clipboard.writeText(link);
    setCopiedRoomCode(r.room_code);
    window.setTimeout(() => setCopiedRoomCode((cur) => (cur === r.room_code ? null : cur)), 1800);
  };

  return (
    <div className="discord-shell view-enter">
      {/* Rail 1: Server icons */}
      <nav className="server-rail" aria-label="Servidores">
        <button
          type="button"
          className={`srv-pill ${activeServer === null ? 'active' : ''}`}
          onClick={() => onSelectServer('home')}
          title="Início e sala por link"
          aria-label="Início e sala por link"
        >
          <Home size={19} />
        </button>

        <div className="srv-sep" />

        <div className="srv-list">
          {servers.map((srv) => {
            const isActive = activeServer?.id === srv.id;
            const pendingCount = pendingOwnerRequests.filter((r) => r.server_id === srv.id).length;
            return (
              <button
                key={srv.id}
                type="button"
                className={`srv-pill ${isActive ? 'active' : ''}`}
                style={{ '--srv-color': srv.accent_color } as React.CSSProperties}
                onClick={() => onSelectServer(srv.id)}
                title={
                  pendingCount > 0
                    ? `${srv.name} (${pendingCount} aguardando aprovação)`
                    : srv.name
                }
                aria-label={srv.name}
              >
                <span>{serverInitials(srv.name)}</span>
                {pendingCount > 0 && (
                  <span className="srv-badge num" aria-label={`${pendingCount} pedidos pendentes`}>
                    {pendingCount > 9 ? '9+' : pendingCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="srv-sep" />

        <button
          type="button"
          className="srv-pill srv-action"
          onClick={() => {
            setModalError('');
            setModalMode('create-server');
          }}
          title="Criar novo servidor"
          aria-label="Criar novo servidor"
        >
          <Plus size={19} />
        </button>

        <button
          type="button"
          className="srv-pill srv-action"
          onClick={() => {
            setModalError('');
            setModalMode('join-invite');
          }}
          title="Entrar por link direto"
          aria-label="Entrar por link direto"
        >
          <Compass size={18} />
        </button>
      </nav>

      {/* Main Column: Optional Pending Outgoing Requests + Server/Home */}
      <div className="discord-main">
        {myJoinRequests.length > 0 && (
          <div className="outgoing-requests-stack" aria-live="polite">
            {myJoinRequests.map((req) => (
              <div
                key={req.id}
                className={`outgoing-req-card ${req.status === 'rejected' ? 'rejected' : ''}`}
              >
                <span
                  className="server-color-dot"
                  style={{ background: req.accent_color || 'var(--banana)' }}
                />
                <div className="outgoing-req-text">
                  <strong>{req.server_name}</strong>
                  <span>
                    {req.status === 'pending'
                      ? 'Pedido enviado pelo link · Aguardando o dono aprovar...'
                      : 'O dono recusou sua entrada neste servidor.'}
                  </span>
                </div>
                {req.status === 'pending' && (
                  <LoaderCircle size={15} className="spin" color="var(--banana)" />
                )}
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ height: 30, padding: '0 10px', fontSize: 12 }}
                  onClick={() => void onCancelMyRequest(req.id)}
                >
                  {req.status === 'pending' ? 'Cancelar' : 'Fechar'}
                </button>
              </div>
            ))}
          </div>
        )}

      {/* Main Discord content: either Selected Server or Home Quick Rooms */}
      {activeServer ? (
        <div className="server-workspace">
          {/* Channel panel */}
          <section className="server-panel">
            <header className="server-panel-head">
              <div className="server-title-row">
                <span
                  className="server-color-dot"
                  style={{ background: activeServer.accent_color }}
                />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <h1 className="truncate">{activeServer.name}</h1>
                  <span className="field-hint">
                    {activeServer.require_approval
                      ? 'Link protegido · Dono aprova quem entra'
                      : 'Link aberto · Entrada direta no servidor'}
                  </span>
                </div>
                <div className="server-head-actions">
                  {activeServer.owner_id === user.id && (
                    <>
                      <button
                        type="button"
                        className={`btn btn-secondary approval-toggle-btn ${activeServer.require_approval ? 'is-on' : ''}`}
                        onClick={() => void onToggleApproval(activeServer)}
                        title={
                          activeServer.require_approval
                            ? 'Clique para permitir entrada direta pelo link'
                            : 'Clique para exigir aprovação do dono nos links'
                        }
                      >
                        {activeServer.require_approval ? (
                          <>
                            <ShieldCheck size={13} color="var(--banana)" /> Aprovar entrada
                          </>
                        ) : (
                          <>
                            <ShieldOff size={13} /> Link aberto
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        className="btn btn-icon"
                        style={{ width: 32, height: 32 }}
                        disabled={regenBusy}
                        onClick={async () => {
                          setRegenBusy(true);
                          try {
                            await onRegenerateInvite(activeServer);
                          } finally {
                            setRegenBusy(false);
                          }
                        }}
                        title="Gerar um novo link de convite (invalida o anterior)"
                        aria-label="Gerar novo link de convite"
                      >
                        <RefreshCw size={13} className={regenBusy ? 'spin' : ''} />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ height: 32, padding: '0 11px', fontSize: 12 }}
                    onClick={() => void copyServerInvite(activeServer)}
                    title="Copiar link direto do servidor"
                  >
                    {copiedInvite ? (
                      <>
                        <Check size={13} /> Link copiado
                      </>
                    ) : (
                      <>
                        <Link2 size={13} /> Copiar link
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="server-subbar">
                <span className="field-hint">
                  CANAIS DE TRANSMISSÃO ({activeServer.channels.length})
                </span>
                <button
                  type="button"
                  className="btn btn-icon"
                  style={{ width: 26, height: 26 }}
                  onClick={() => {
                    setModalError('');
                    setModalMode('create-channel');
                  }}
                  title="Novo canal no servidor"
                  aria-label="Novo canal no servidor"
                >
                  <Plus size={14} />
                </button>
              </div>
            </header>

            {joinError && (
              <div className="inline-error" role="alert" style={{ marginBottom: 12 }}>
                <TriangleAlert size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>{joinError}</span>
              </div>
            )}

            <div className="channel-cards">
              {activeServer.channels.map((ch, idx) => {
                const occupants = onlineEntries.filter(
                  (o) => o.channelRoomCode === ch.room_code
                );
                const liveNow = occupants.some((o) => o.isStreaming);
                const canDelete =
                  activeServer.channels.length > 1 &&
                  (activeServer.owner_id === user.id || ch.created_by === user.id);

                return (
                  <div
                    key={ch.id}
                    className={`channel-card item-enter ${liveNow ? 'is-live' : ''}`}
                    style={{ animationDelay: `${Math.min(idx * 35, 160)}ms` }}
                  >
                    <button
                      type="button"
                      className="channel-card-btn"
                      disabled={joining}
                      onClick={() => onJoinChannel(ch, activeServer)}
                    >
                      <span className="channel-icon">{channelIcon(ch.channel_kind)}</span>
                      <span className="channel-meta">
                        <span className="channel-name-row">
                          <span className="truncate">{ch.name}</span>
                          {liveNow && (
                            <span className="live-pill">
                              <Radio size={11} /> AO VIVO
                            </span>
                          )}
                        </span>
                        <span className="channel-sub num">
                          {occupants.length > 0
                            ? `${occupants.length} na sala · ${occupants
                                .map((o) => o.nickname)
                                .slice(0, 3)
                                .join(', ')}`
                            : 'Clique para entrar e transmitir'}
                        </span>
                      </span>
                    </button>

                    {canDelete && (
                      <button
                        type="button"
                        className="btn btn-icon channel-del-btn"
                        onClick={() => void onDeleteChannel(ch)}
                        title="Excluir canal"
                        aria-label={`Excluir canal ${ch.name}`}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <footer className="server-panel-foot">
              <label className="field" style={{ flex: 1, minWidth: 160 }}>
                <span className="field-label">Seu apelido nas salas</span>
                <input
                  className="input"
                  style={{ height: 34 }}
                  value={nickname}
                  onChange={(e) => onNicknameChange(e.target.value)}
                  maxLength={40}
                />
              </label>

              <button
                type="button"
                className="btn btn-secondary"
                style={{ height: 34, fontSize: 12 }}
                onClick={() => void onLeaveOrDeleteServer(activeServer)}
              >
                <LogOut size={13} />
                {activeServer.owner_id === user.id ? 'Excluir servidor' : 'Sair do servidor'}
              </button>
            </footer>
          </section>

          {/* Roster / Online Members panel */}
          <aside className="roster-panel">
            {activeServer.owner_id === user.id && activeServerPending.length > 0 && (
              <div className="pending-box" aria-live="polite">
                <div className="pending-box-head">
                  <span>
                    <Clock size={13} color="var(--banana)" /> Pedidos pelo link
                  </span>
                  <span className="pending-count num">{activeServerPending.length}</span>
                </div>
                <div className="pending-list">
                  {activeServerPending.map((req) => {
                    const busy = processingRequestId === req.id;
                    return (
                      <div key={req.id} className="pending-item">
                        <span className="avatar" style={{ width: 28, height: 28, fontSize: 11 }}>
                          {serverInitials(req.requester_nickname)}
                        </span>
                        <div className="person-text">
                          <span className="person-name truncate">{req.requester_nickname}</span>
                          <span className="person-sub">Pediu entrada pelo link</span>
                        </div>
                        <div className="pending-actions">
                          <button
                            type="button"
                            className="btn btn-approve"
                            disabled={busy}
                            onClick={() => void onResolveJoinRequest(req, true)}
                            title="Aprovar entrada"
                          >
                            <Check size={13} /> Aprovar
                          </button>
                          <button
                            type="button"
                            className="btn btn-icon btn-reject"
                            disabled={busy}
                            onClick={() => void onResolveJoinRequest(req, false)}
                            title="Recusar entrada"
                            aria-label={`Recusar ${req.requester_nickname}`}
                          >
                            <X size={14} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <header className="lobby-head" style={{ marginBottom: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <h2 style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Users size={15} color="var(--banana)" /> Turma do servidor
                </h2>
                <span className="field-hint num">{serverRoster.length}</span>
              </div>
              <p>Veja quem está online nos canais agora.</p>
            </header>

            <div className="roster-list">
              {serverRoster.map((m) => {
                const live = onlineEntries.find((o) => o.userId === m.user_id);
                const liveChannel = live?.channelRoomCode
                  ? activeServer.channels.find((c) => c.room_code === live.channelRoomCode)
                  : null;
                return (
                  <div key={m.user_id} className="roster-item">
                    <span className={`avatar ${m.user_id === user.id ? 'self' : ''}`}>
                      {serverInitials(live?.nickname || m.nickname)}
                      <span className={`presence-dot ${live ? 'on' : ''}`} />
                    </span>
                    <div className="person-text">
                      <span className="person-name truncate">
                        {live?.nickname || m.nickname}
                        {m.role === 'owner' && <span className="owner-tag">Dono</span>}
                      </span>
                      <span className={`person-sub ${live?.isStreaming ? 'live' : ''}`}>
                        {liveChannel
                          ? live?.isStreaming
                            ? `Ao vivo em #${liveChannel.name}`
                            : `Em #${liveChannel.name}`
                          : live
                            ? 'Online no lobby'
                            : 'Offline'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </aside>
        </div>
      ) : (
        <div className="lobby-grid" style={{ flex: 1 }}>
          {/* Home: Direct Link Quick Room + Join by Link */}
          <div className="lobby-card view-enter">
            <header className="lobby-head">
              <h1>
                {servers.length === 0 ? 'Crie um servidor ou sala por link' : 'Sala rápida por link'}
              </h1>
              <p>
                {servers.length === 0
                  ? 'Monte um servidor estilo Discord com aprovação pelo dono, ou gere um link direto de sala.'
                  : 'Crie uma sala instantânea com link pronto ou cole um link que você recebeu.'}
              </p>
            </header>

            {servers.length === 0 && (
              <div className="cta-pair">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    setModalError('');
                    setModalMode('create-server');
                  }}
                >
                  <Plus size={15} /> Criar servidor
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setModalError('');
                    setModalMode('join-invite');
                  }}
                >
                  <Link2 size={15} /> Tenho um link
                </button>
              </div>
            )}

            <div className="lobby-fields">
              <label className="field">
                <span className="field-label">Apelido</span>
                <input
                  className="input"
                  placeholder="Como a turma te chama"
                  value={nickname}
                  onChange={(e) => onNicknameChange(e.target.value)}
                  maxLength={60}
                />
              </label>

              <button
                type="button"
                className="btn btn-primary btn-lg btn-block"
                disabled={joining}
                onClick={onCreateQuickRoom}
              >
                {joining ? (
                  <>
                    <LoaderCircle size={16} className="spin" /> Criando sala...
                  </>
                ) : (
                  <>
                    <Link2 size={16} /> Criar sala e copiar link
                  </>
                )}
              </button>

              <div className="or-sep">
                <span>ou entre usando um link recebido</span>
              </div>

              <form onSubmit={(e) => void submitHomeLink(e)} className="field">
                <span className="field-label">Link direto da sala ou servidor</span>
                <div className="input-row">
                  <input
                    className="input"
                    placeholder="https://marcosvino.github.io/MacacoLive/app/?..."
                    value={quickLinkInput}
                    onChange={(e) => {
                      setQuickLinkInput(e.target.value);
                      if (quickLinkError) setQuickLinkError('');
                    }}
                  />
                  <button
                    type="submit"
                    className="btn btn-secondary"
                    style={{ height: 40, padding: '0 14px', flexShrink: 0 }}
                    disabled={quickLinkBusy || joining || !quickLinkInput.trim()}
                  >
                    {quickLinkBusy ? <LoaderCircle size={15} className="spin" /> : 'Entrar'}
                  </button>
                </div>
              </form>
            </div>

            {(joinError || quickLinkError) && (
              <div className="inline-error" role="alert">
                <TriangleAlert size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>{quickLinkError || joinError}</span>
              </div>
            )}
          </div>

          <section className="lobby-card">
            <header className="lobby-head">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <h2>Histórico recente</h2>
                <span className="field-hint num">
                  <UserCheck size={12} style={{ verticalAlign: -2 }} /> Sincronizado
                </span>
              </div>
              <p>Salas por link que você acessou recentemente.</p>
            </header>

            {savedRooms.length === 0 ? (
              <div className="empty-note">
                Nenhuma sala rápida salva ainda. Você também pode clicar no <strong>+</strong> na barra à esquerda para montar seu servidor estilo Discord.
              </div>
            ) : (
              <div className="saved-rooms-list">
                {savedRooms.map((r, idx) => (
                  <div
                    key={r.room_code}
                    className="room-item item-enter"
                    style={{ animationDelay: `${Math.min(idx * 35, 180)}ms` }}
                  >
                    <button
                      type="button"
                      className="room-item-main"
                      disabled={joining}
                      onClick={() => onJoinQuickRoom(r.room_code, r.room_password || '', r.room_label)}
                    >
                      <span className="room-item-title">
                        <Hash size={13} color="var(--text-3)" />
                        <span className="truncate">{r.room_label || r.room_code}</span>
                        {r.room_password && <Lock size={12} color="var(--text-3)" />}
                      </span>
                      <span className="room-item-sub num">
                        {r.is_pinned ? 'Fixada · ' : ''}
                        {relativeTimeLabel(r.last_joined_at)}
                      </span>
                    </button>

                    <div className="room-item-actions">
                      <button
                        type="button"
                        className="btn btn-icon"
                        style={{ width: 30, height: 30 }}
                        onClick={() => void copySavedRoomLink(r)}
                        title="Copiar link direto desta sala"
                        aria-label="Copiar link direto desta sala"
                      >
                        {copiedRoomCode === r.room_code ? (
                          <Check size={14} color="var(--leaf)" />
                        ) : (
                          <Link2 size={14} />
                        )}
                      </button>
                      <button
                        type="button"
                        className="btn btn-icon"
                        style={{ width: 30, height: 30 }}
                        onClick={() => onTogglePin(r)}
                        title={r.is_pinned ? 'Desafixar' : 'Fixar no topo'}
                        aria-label={r.is_pinned ? 'Desafixar sala' : 'Fixar sala'}
                      >
                        {r.is_pinned ? (
                          <PinOff size={14} color="var(--banana)" />
                        ) : (
                          <Pin size={14} />
                        )}
                      </button>
                      <button
                        type="button"
                        className="btn btn-icon"
                        style={{ width: 30, height: 30 }}
                        onClick={() => onRemoveRoom(r.room_code)}
                        title="Remover do histórico"
                        aria-label="Remover sala"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
      </div>

      {/* Lightweight Modals: Create Server / Join Invite / Create Channel */}
      {modalMode !== 'none' && (
        <div className="modal-backdrop" onClick={() => setModalMode('none')}>
          <div
            className="modal-card modal-compact"
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
          >
            {modalMode === 'create-server' && (
              <form onSubmit={(e) => void submitCreateServer(e)} className="modal-body">
                <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 18 }}>Criar servidor</h2>
                <p className="field-hint">
                  Nasce com canais Sala Principal, Jogos e Cinema + link direto com aprovação pelo dono.
                </p>
                <label className="field">
                  <span className="field-label">Nome do servidor</span>
                  <input
                    className="input"
                    placeholder="Ex: Turma da Madruga"
                    value={newServerName}
                    onChange={(e) => setNewServerName(e.target.value)}
                    minLength={2}
                    maxLength={40}
                    autoFocus
                    required
                  />
                </label>

                <div className="field">
                  <span className="field-label">Cor do ícone</span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {SERVER_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        className={`color-swatch ${newServerColor === c ? 'selected' : ''}`}
                        style={{ background: c }}
                        onClick={() => setNewServerColor(c)}
                        aria-label={`Cor ${c}`}
                      />
                    ))}
                  </div>
                </div>

                {modalError && <div className="inline-error">{modalError}</div>}

                <div className="modal-foot" style={{ padding: 0, borderTop: 'none', background: 'transparent' }}>
                  <button type="button" className="btn btn-secondary" onClick={() => setModalMode('none')}>
                    Cancelar
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={modalBusy}>
                    {modalBusy ? 'Criando...' : 'Criar servidor'}
                  </button>
                </div>
              </form>
            )}

            {modalMode === 'join-invite' && (
              <form onSubmit={(e) => void submitJoinInvite(e)} className="modal-body">
                <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 18 }}>
                  Entrar por link
                </h2>
                <p className="field-hint">
                  Cole o link direto de um servidor (ou sala) enviado pelo seu amigo. O dono do servidor aprova na hora.
                </p>
                <label className="field">
                  <span className="field-label">Link direto ou convite</span>
                  <input
                    className="input"
                    placeholder="https://marcosvino.github.io/MacacoLive/app/?..."
                    value={inviteInput}
                    onChange={(e) => setInviteInput(e.target.value)}
                    autoFocus
                    required
                  />
                </label>
                {modalError && <div className="inline-error">{modalError}</div>}
                <div className="modal-foot" style={{ padding: 0, borderTop: 'none', background: 'transparent' }}>
                  <button type="button" className="btn btn-secondary" onClick={() => setModalMode('none')}>
                    Cancelar
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={modalBusy}>
                    {modalBusy ? 'Enviando...' : 'Entrar pelo link'}
                  </button>
                </div>
              </form>
            )}

            {modalMode === 'create-channel' && (
              <form onSubmit={(e) => void submitCreateChannel(e)} className="modal-body">
                <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 18 }}>
                  Novo canal em {activeServer?.name}
                </h2>
                <label className="field">
                  <span className="field-label">Nome do canal</span>
                  <input
                    className="input"
                    placeholder="Ex: Valorant Ranked"
                    value={newChannelName}
                    onChange={(e) => setNewChannelName(e.target.value)}
                    minLength={1}
                    maxLength={36}
                    autoFocus
                    required
                  />
                </label>
                <div className="field">
                  <span className="field-label">Tipo</span>
                  <div className="segmented">
                    <button
                      type="button"
                      className="seg"
                      aria-pressed={newChannelKind === 'stream'}
                      onClick={() => setNewChannelKind('stream')}
                    >
                      Tela
                    </button>
                    <button
                      type="button"
                      className="seg"
                      aria-pressed={newChannelKind === 'game'}
                      onClick={() => setNewChannelKind('game')}
                    >
                      Jogo
                    </button>
                    <button
                      type="button"
                      className="seg"
                      aria-pressed={newChannelKind === 'movie'}
                      onClick={() => setNewChannelKind('movie')}
                    >
                      Filme
                    </button>
                  </div>
                </div>
                {modalError && <div className="inline-error">{modalError}</div>}
                <div className="modal-foot" style={{ padding: 0, borderTop: 'none', background: 'transparent' }}>
                  <button type="button" className="btn btn-secondary" onClick={() => setModalMode('none')}>
                    Cancelar
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={modalBusy}>
                    {modalBusy ? 'Criando...' : 'Adicionar canal'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
