import React, { useEffect, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Check,
  Copy,
  Cpu,
  ExternalLink,
  Eye,
  Gamepad2,
  Globe,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Terminal,
  TriangleAlert,
  Zap,
} from 'lucide-react';
import { boostBridge } from './boostBridge';
import {
  BOOST_FIXED_WHITELIST,
  BOOST_OPTIONAL_APPS,
  type BoostHardwareInfo,
  type BoostOptionalAppKey,
  type BoostSessionPrefs,
  type BoostStatus,
  CS2_SAFE_LAUNCH_OPTIONS,
  VISIBILITY_PROFILE_GROUPS,
  loadBoostPrefs,
  saveBoostPrefs,
} from './boostTypes';
import './bananaboost.css';

interface BananaBoostViewProps {
  onBack: () => void;
}

function formatLogTime(ts: number): string {
  try {
    const d = new Date(ts);
    return d.toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '--:--:--';
  }
}

export const BananaBoostView: React.FC<BananaBoostViewProps> = ({ onBack }) => {
  const isDesktop = boostBridge.isDesktopApp;

  const [prefs, setPrefs] = useState<BoostSessionPrefs>(() => loadBoostPrefs());
  const [status, setStatus] = useState<BoostStatus | null>(null);
  const [hw, setHw] = useState<BoostHardwareInfo | null>(null);
  const [hwLoading, setHwLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copiedLaunch, setCopiedLaunch] = useState(false);

  useEffect(() => {
    saveBoostPrefs(prefs);
  }, [prefs]);

  const refreshStatus = async () => {
    if (!isDesktop) return;
    try {
      const st = await boostBridge.getStatus();
      if (st) setStatus(st);
    } catch {}
  };

  const refreshHardware = async () => {
    if (!isDesktop) return;
    setHwLoading(true);
    try {
      const info = await boostBridge.getHardwareInfo();
      if (info) setHw(info);
    } catch {
      // ignore hardware read error
    } finally {
      setHwLoading(false);
    }
  };

  useEffect(() => {
    if (!isDesktop) return;
    void refreshStatus();
    void refreshHardware();
    const timer = window.setInterval(() => {
      void refreshStatus();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [isDesktop]);

  const toggleOptionalApp = (key: BoostOptionalAppKey) => {
    setPrefs((prev) => {
      const exists = prev.closeAppKeys.includes(key);
      return {
        ...prev,
        closeAppKeys: exists
          ? prev.closeAppKeys.filter((k) => k !== key)
          : [...prev.closeAppKeys, key],
      };
    });
  };

  const handleActivate = async () => {
    if (!isDesktop || busy) return;
    setBusy(true);
    setError('');
    try {
      const next = await boostBridge.activate(prefs);
      setStatus(next);
    } catch (err: any) {
      setError(err?.message || 'Não foi possível ativar o Modo Jogo.');
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async () => {
    if (!isDesktop || busy) return;
    setBusy(true);
    setError('');
    try {
      const next = await boostBridge.restore();
      setStatus(next);
    } catch (err: any) {
      setError(err?.message || 'Não foi possível restaurar o modo normal.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyLaunchOptions = async () => {
    try {
      await navigator.clipboard.writeText(CS2_SAFE_LAUNCH_OPTIONS);
      setCopiedLaunch(true);
      window.setTimeout(() => setCopiedLaunch(false), 2200);
    } catch {}
  };

  const isActive = Boolean(status?.active);
  const ramBelowStandard =
    hw && hw.ramSpeedMhz > 0 && (hw.ramSpeedMhz <= 2400 || (hw.ramMaxSpeedMhz > 0 && hw.ramSpeedMhz < hw.ramMaxSpeedMhz));

  return (
    <div className="bboost-shell view-enter">
      <header className="bboost-topbar">
        <div className="bboost-topbar-left">
          <button type="button" className="btn btn-secondary" onClick={onBack}>
            <ArrowLeft size={15} />
            Voltar
          </button>
          <div className="bboost-title-wrap">
            <span className="bboost-icon-tile" aria-hidden="true">
              <Zap size={16} />
            </span>
            <div>
              <strong>BananaBoost · Modo Jogo</strong>
              <small>Otimização segura e reversível · Discord sempre protegido</small>
            </div>
          </div>
        </div>

        <div className={`bboost-badge ${isActive ? 'active' : ''}`} role="status">
          <span className="bboost-dot" aria-hidden="true" />
          <span>{isActive ? 'ATIVO — Discord protegido' : 'INATIVO'}</span>
        </div>
      </header>

      <main className="bboost-main">
        <div className="bboost-grid">
          {/* LEFT COLUMN — Session Controls, Optional Apps & Live Log */}
          <div className="bboost-col">
            {!isDesktop && (
              <div className="bboost-web-banner" role="note">
                <Globe size={18} color="var(--banana)" style={{ flexShrink: 0, marginTop: 1 }} />
                <div>
                  <strong>Versão Web detectada:</strong> a otimização de energia, prioridade de CPU
                  e diagnóstico de hardware funcionam no aplicativo desktop Windows (
                  <strong>BananaLab / BananaLive.exe</strong>). Você ainda pode consultar o perfil
                  de visibilidade e copiar as opções do CS2 abaixo.
                </div>
              </div>
            )}

            <section className="bboost-card">
              <div className="bboost-card-head">
                <div className="bboost-card-title">
                  <Gamepad2 size={17} color="var(--banana)" style={{ marginTop: 2 }} />
                  <div>
                    <h2>Controle do Modo Jogo</h2>
                    <p>
                      Aplica otimizações de sessão sem alterar Registro, Windows Defender ou
                      serviços essenciais.
                    </p>
                  </div>
                </div>
              </div>

              <div className="bboost-cta-row">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!isDesktop || busy}
                  onClick={() => void handleActivate()}
                >
                  <Zap size={15} />
                  {busy && !isActive ? 'Ativando…' : 'ATIVAR MODO JOGO'}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={!isDesktop || busy || !isActive}
                  onClick={() => void handleRestore()}
                >
                  <RotateCcw size={15} />
                  RESTAURAR NORMAL
                </button>
              </div>

              {error && (
                <div className="inline-error" role="alert">
                  <TriangleAlert size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>{error}</span>
                </div>
              )}

              {isDesktop && status && (
                <div className="bboost-meta-row num">
                  <span className="bboost-chip">
                    Plano atual: <strong>{status.activePowerPlanName || 'Padrão'}</strong>
                  </span>
                  <span className="bboost-chip">
                    Jogo detectado:{' '}
                    <strong>{status.detectedGame || 'Aguardando CS2 / Valorant'}</strong>
                  </span>
                  {status.closedAppsCount > 0 && (
                    <span className="bboost-chip">
                      Apps fechados: <strong>{status.closedAppsCount}</strong>
                    </span>
                  )}
                </div>
              )}

              <div className="bboost-check-list">
                <label className="bboost-check">
                  <input
                    type="checkbox"
                    checked={prefs.highPerfPower}
                    onChange={(e) =>
                      setPrefs((p) => ({ ...p, highPerfPower: e.target.checked }))
                    }
                  />
                  <span>
                    Trocar plano de energia para Alto / Máximo Desempenho enquanto joga
                    <small>
                      Salva o plano original em disco e restaura automaticamente ao sair ou em caso
                      de queda.
                    </small>
                  </span>
                </label>

                <label className="bboost-check">
                  <input
                    type="checkbox"
                    checked={prefs.monitorGames}
                    onChange={(e) =>
                      setPrefs((p) => ({ ...p, monitorGames: e.target.checked }))
                    }
                  />
                  <span>
                    Monitorar CS2 e Valorant (~3s) e ajustar prioridade de CPU para Alta
                    <small>
                      Nunca usa Tempo Real — garante que Discord, mouse e áudio não travem.
                    </small>
                  </span>
                </label>

                <label className="bboost-check">
                  <input
                    type="checkbox"
                    checked={prefs.autoRestoreOnGameExit}
                    disabled={!prefs.monitorGames}
                    onChange={(e) =>
                      setPrefs((p) => ({ ...p, autoRestoreOnGameExit: e.target.checked }))
                    }
                  />
                  <span>
                    Restaurar plano de energia automaticamente quando o jogo fechar
                    <small>Também restaura ao fechar o BananaLab.</small>
                  </span>
                </label>
              </div>

              <div className="bboost-whitelist">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                  <ShieldCheck size={14} color="var(--leaf)" />
                  <strong>Whitelist fixa (nunca encerrados nem reduzidos):</strong>
                </div>
                {BOOST_FIXED_WHITELIST.join(' · ')}
              </div>
            </section>

            {/* Optional Heavy Background Apps */}
            <section className="bboost-card">
              <div className="bboost-card-head">
                <div className="bboost-card-title">
                  <Activity size={17} color="var(--banana)" style={{ marginTop: 2 }} />
                  <div>
                    <h2>Fechar apps pesados em segundo plano (opcional)</h2>
                    <p>
                      Marque apenas o que você quer encerrar ao clicar em ATIVAR MODO JOGO.
                    </p>
                  </div>
                </div>
              </div>

              <div className="bboost-apps-grid">
                {BOOST_OPTIONAL_APPS.map((app) => {
                  const checked = prefs.closeAppKeys.includes(app.key);
                  return (
                    <label
                      key={app.key}
                      className={`bboost-app-tile ${checked ? 'selected' : ''}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleOptionalApp(app.key)}
                      />
                      <div>
                        <strong>{app.label}</strong>
                        <small>{app.hint}</small>
                      </div>
                    </label>
                  );
                })}
              </div>
            </section>

            {/* Live Action Log */}
            <section className="bboost-card">
              <div className="bboost-card-head">
                <div className="bboost-card-title">
                  <Terminal size={16} color="var(--banana)" style={{ marginTop: 2 }} />
                  <div>
                    <h2>Log de ações em tempo real</h2>
                    <p>Registro transparente de tudo o que o Modo Jogo fez nesta sessão.</p>
                  </div>
                </div>
              </div>

              <div className="bboost-log-box" role="log" aria-live="polite">
                {!status || status.logs.length === 0 ? (
                  <div className="bboost-log-line">
                    <span className="bboost-log-time">--:--:--</span>
                    <span>
                      {isDesktop
                        ? 'Aguardando ativação do Modo Jogo. Nenhuma alteração aplicada ainda.'
                        : 'Abra o BananaLab no Windows para acompanhar o log nativo.'}
                    </span>
                  </div>
                ) : (
                  status.logs
                    .slice()
                    .reverse()
                    .map((entry, idx) => (
                      <div key={`${entry.ts}-${idx}`} className={`bboost-log-line ${entry.level}`}>
                        <span className="bboost-log-time">{formatLogTime(entry.ts)}</span>
                        <span>{entry.message}</span>
                      </div>
                    ))
                )}
              </div>
            </section>
          </div>

          {/* RIGHT COLUMN — Hardware Diagnostics & Visibility/Sharpness Profile */}
          <div className="bboost-col">
            <section className="bboost-card">
              <div className="bboost-card-head">
                <div className="bboost-card-title">
                  <Cpu size={17} color="var(--banana)" style={{ marginTop: 2 }} />
                  <div>
                    <h2>Diagnóstico rápido de hardware</h2>
                    <p>Apenas leitura (nunca altera BIOS nem configurações do sistema).</p>
                  </div>
                </div>
                {isDesktop && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ padding: '5px 9px', fontSize: 12 }}
                    disabled={hwLoading}
                    onClick={() => void refreshHardware()}
                    title="Atualizar leitura de hardware"
                  >
                    <RefreshCw size={13} className={hwLoading ? 'spin' : ''} />
                  </button>
                )}
              </div>

              {isDesktop && hw ? (
                <>
                  <div className="bboost-hw-grid num">
                    <div className="bboost-hw-item">
                      <span>Processador (CPU)</span>
                      <strong>
                        {hw.cpuName} {hw.cpuCores > 0 ? `(${hw.cpuCores} threads)` : ''}
                      </strong>
                    </div>
                    <div className="bboost-hw-item">
                      <span>Placa de vídeo (GPU)</span>
                      <strong>
                        {hw.gpuName}
                        {hw.gpuVramMb > 0
                          ? ` · ${(hw.gpuVramMb / 1024).toFixed(1)} GB VRAM`
                          : ''}
                      </strong>
                    </div>
                    <div className="bboost-hw-item">
                      <span>Memória RAM total</span>
                      <strong>
                        {hw.ramTotalGb > 0 ? `${hw.ramTotalGb} GB` : 'Não detectada'}
                        {hw.ramSticks > 0
                          ? ` (${hw.ramSticks} ${hw.ramSticks === 1 ? 'pente' : 'pentes'})`
                          : ''}
                      </strong>
                    </div>
                    <div className="bboost-hw-item">
                      <span>Velocidade atual da RAM</span>
                      <strong>
                        {hw.ramSpeedMhz > 0 ? `${hw.ramSpeedMhz} MHz` : 'Confira no Gerenciador'}
                        {hw.ramMaxSpeedMhz > 0 && hw.ramMaxSpeedMhz !== hw.ramSpeedMhz
                          ? ` (máx. ${hw.ramMaxSpeedMhz} MHz)`
                          : ''}
                      </strong>
                    </div>
                  </div>

                  {ramBelowStandard && (
                    <div className="bboost-hw-warn" role="note">
                      <TriangleAlert
                        size={15}
                        color="var(--banana)"
                        style={{ flexShrink: 0, marginTop: 1 }}
                      />
                      <span>
                        Sua RAM está rodando em <strong>{hw.ramSpeedMhz} MHz</strong>. Se seus
                        pentes suportam mais (ex.: 3000/3200 MHz), vale conferir se o perfil{' '}
                        <strong>XMP / DOCP</strong> está ativado na BIOS.
                      </span>
                    </div>
                  )}
                </>
              ) : (
                <p style={{ fontSize: 12.5, color: 'var(--text-3)' }}>
                  {isDesktop
                    ? 'Lendo CPU, GPU e velocidade da memória RAM…'
                    : 'Disponível no app desktop Windows para ler CPU, GPU, RAM total e MHz atual.'}
                </p>
              )}

              {isDesktop && (
                <div>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => void boostBridge.openTaskManager()}
                  >
                    <ExternalLink size={14} />
                    Abrir Gerenciador de Tarefas
                  </button>
                </div>
              )}
            </section>

            {/* Visibility, Color & Sharpness Profile */}
            <section className="bboost-card">
              <div className="bboost-card-head">
                <div className="bboost-card-title">
                  <Eye size={17} color="var(--banana)" style={{ marginTop: 2 }} />
                  <div>
                    <h2>Perfil de Visibilidade, Cor e Nitidez</h2>
                    <p>
                      Checklist objetivo para leitura clara e alto contraste (ideal para visão
                      reduzida e GPUs como GTX 960 2GB).
                    </p>
                  </div>
                </div>
              </div>

              {VISIBILITY_PROFILE_GROUPS.map((grp) => (
                <div key={grp.id} className="bboost-profile-group">
                  <h3>{grp.title}</h3>
                  <p>{grp.subtitle}</p>
                  <ul>
                    {grp.items.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                  {grp.id === 'nvidia' && (
                    <div style={{ marginTop: 4 }}>
                      <a
                        href="https://vibrancegui.com/"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn btn-secondary"
                        style={{ display: 'inline-flex', padding: '5px 10px', fontSize: 12 }}
                      >
                        <ExternalLink size={13} />
                        Abrir site oficial do VibranceGUI
                      </a>
                    </div>
                  )}
                </div>
              ))}

              <div className="bboost-profile-group">
                <h3>Opções seguras de inicialização do CS2 (Steam)</h3>
                <p>
                  Steam → botão direito em Counter-Strike 2 → Propriedades → Opções de
                  inicialização:
                </p>
                <div className="bboost-launch-box">
                  <code>{CS2_SAFE_LAUNCH_OPTIONS}</code>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ padding: '6px 11px', fontSize: 12 }}
                    onClick={() => void handleCopyLaunchOptions()}
                  >
                    {copiedLaunch ? <Check size={13} /> : <Copy size={13} />}
                    {copiedLaunch ? 'Copiado!' : 'Copiar opções'}
                  </button>
                </div>
              </div>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
};
