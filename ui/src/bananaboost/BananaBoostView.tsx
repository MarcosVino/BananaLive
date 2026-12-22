import React, { useEffect, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  ExternalLink,
  Eye,
  Globe,
  MonitorCog,
  RotateCcw,
  Settings2,
  ShieldCheck,
  Sparkles,
  TriangleAlert,
  Zap,
} from 'lucide-react';
import { boostBridge } from './boostBridge';
import {
  BOOST_FIXED_WHITELIST,
  BOOST_OPTIONAL_APPS,
  type BoostHardwareInfo,
  type BoostOptionalAppKey,
  type BoostProfileMode,
  type BoostSessionPrefs,
  type BoostStatus,
  CS2_SAFE_LAUNCH_OPTIONS,
  GAME_PRESET_CARDS,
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
    return new Date(ts).toLocaleTimeString('pt-BR', {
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
  const [busy, setBusy] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [gpuBusy, setGpuBusy] = useState(false);
  const [toast, setToast] = useState('');
  const [error, setError] = useState('');
  const [copiedLaunch, setCopiedLaunch] = useState(false);

  // Clean progressive disclosure: secondary panels start collapsed
  const [openApps, setOpenApps] = useState(false);
  const [openVisibility, setOpenVisibility] = useState(false);
  const [openAdvanced, setOpenAdvanced] = useState(false);

  useEffect(() => {
    saveBoostPrefs(prefs);
  }, [prefs]);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 5500);
  };

  const refreshStatus = async () => {
    if (!isDesktop) return;
    try {
      const st = await boostBridge.getStatus();
      if (st) setStatus(st);
    } catch {}
  };

  useEffect(() => {
    if (!isDesktop) return;
    void refreshStatus();
    void boostBridge
      .getHardwareInfo()
      .then((info) => {
        if (info) setHw(info);
      })
      .catch(() => {});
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

  const setProfileMode = (mode: BoostProfileMode) => {
    setPrefs((p) => ({ ...p, profileMode: mode }));
  };

  const handleToggleGameMode = async () => {
    if (!isDesktop || busy) return;
    setBusy(true);
    setError('');
    try {
      if (status?.active) {
        const next = await boostBridge.restore();
        setStatus(next);
        showToast('Modo normal restaurado.');
      } else {
        const next = await boostBridge.activate(prefs);
        setStatus(next);
        showToast(
          prefs.cleanCacheOnActivate
            ? 'Modo Jogo ativo + cache limpo! Discord e Steam protegidos.'
            : 'Modo Jogo ativado! Discord e Steam protegidos.'
        );
      }
    } catch (err: any) {
      setError(err?.message || 'Não foi possível alterar o Modo Jogo.');
    } finally {
      setBusy(false);
    }
  };

  const handleQuickClean = async () => {
    if (!isDesktop || cleaning) return;
    setCleaning(true);
    setError('');
    try {
      const r = await boostBridge.quickClean();
      showToast(
        `Limpeza concluída: ${r.filesDeleted} arquivos (${r.cacheFreedMb.toFixed(1)} MB) + ~${r.ramFreedMb} MB de RAM liberados.`
      );
      void refreshStatus();
      void boostBridge.getHardwareInfo().then((info) => {
        if (info) setHw(info);
      }).catch(() => {});
    } catch (err: any) {
      setError(err?.message || 'Erro ao executar limpeza rápida.');
    } finally {
      setCleaning(false);
    }
  };

  const handleOptimizeGpu = async () => {
    if (!isDesktop || gpuBusy) return;
    setGpuBusy(true);
    setError('');
    try {
      const res = await boostBridge.optimizeGpu(prefs.profileMode);
      showToast(res.message);
      void refreshStatus();
    } catch (err: any) {
      setError(err?.message || 'Erro ao otimizar placa de vídeo.');
    } finally {
      setGpuBusy(false);
    }
  };

  const handleCopyLaunchOptions = async () => {
    try {
      await navigator.clipboard.writeText(CS2_SAFE_LAUNCH_OPTIONS);
      setCopiedLaunch(true);
      showToast('Opções do CS2 copiadas! Cole em Steam → CS2 → Propriedades.');
      window.setTimeout(() => setCopiedLaunch(false), 2200);
    } catch {}
  };

  const isActive = Boolean(status?.active);
  const ramBelowStandard =
    hw &&
    hw.ramSpeedMhz > 0 &&
    (hw.ramSpeedMhz <= 2400 || (hw.ramMaxSpeedMhz > 0 && hw.ramSpeedMhz < hw.ramMaxSpeedMhz));

  const gpuButtonLabel =
    hw?.gpuVendor === 'nvidia'
      ? 'Otimizar NVIDIA'
      : hw?.gpuVendor === 'amd'
        ? 'Otimizar AMD'
        : 'Otimizar Placa de Vídeo';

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
              <strong>BananaBoost</strong>
              <small>1 clique para jogar liso · 100% seguro contra VAC e Vanguard</small>
            </div>
          </div>
        </div>

        <div className={`bboost-badge ${isActive ? 'active' : ''}`} role="status">
          <span className="bboost-dot" aria-hidden="true" />
          <span>{isActive ? 'ATIVO · Discord protegido' : 'INATIVO'}</span>
        </div>
      </header>

      <main className="bboost-main">
        <div className="bboost-wrap">
          {!isDesktop && (
            <div className="bboost-web-banner" role="note">
              <Globe size={17} color="var(--banana)" style={{ flexShrink: 0, marginTop: 1 }} />
              <span>
                As otimizações do Windows funcionam no app desktop (<strong>BananaLab.exe</strong>
                ). Aqui na web você pode consultar os perfis do CS2 e Valorant e copiar as opções.
              </span>
            </div>
          )}

          {/* MAIN CLEAN HERO — 2 PRIMARY ACTIONS + PROFILE SELECTOR */}
          <section className={`bboost-hero ${isActive ? 'active' : ''}`}>
            <div className="bboost-hero-head">
              <div>
                <h1>{isActive ? 'Modo Jogo Ativo' : 'Otimizar com 1 Clique'}</h1>
                <p>
                  {isActive
                    ? 'Alto desempenho ligado. Volta ao normal sozinho quando o jogo fechar.'
                    : 'Limpa o cache na hora, ativa Alto Desempenho e prioriza CS2 e Valorant sem fechar o Discord.'}
                </p>
              </div>
            </div>

            <div className="bboost-mode-row" role="group" aria-label="Perfil de otimização">
              <button
                type="button"
                className="bboost-mode-btn"
                aria-pressed={prefs.profileMode === 'balanced'}
                onClick={() => setProfileMode('balanced')}
              >
                <strong>Equilibrado (Nitidez + FPS)</strong>
                <small>Mais FPS mantendo inimigos nítidos e fáceis de enxergar</small>
              </button>
              <button
                type="button"
                className="bboost-mode-btn"
                aria-pressed={prefs.profileMode === 'ultra'}
                onClick={() => setProfileMode('ultra')}
              >
                <strong>Ultra FPS (PC Fraco)</strong>
                <small>Sacrifica qualidade visual para tirar o máximo de FPS</small>
              </button>
            </div>

            <div className="bboost-hero-actions">
              <button
                type="button"
                className={`btn ${isActive ? 'btn-secondary' : 'btn-primary'} bboost-big-btn`}
                disabled={!isDesktop || busy}
                onClick={() => void handleToggleGameMode()}
              >
                {isActive ? <RotateCcw size={18} /> : <Zap size={18} />}
                {busy
                  ? isActive
                    ? 'Restaurando…'
                    : 'Ativando…'
                  : isActive
                    ? 'RESTAURAR NORMAL'
                    : 'ATIVAR MODO JOGO'}
              </button>

              <button
                type="button"
                className="btn btn-secondary bboost-big-btn"
                disabled={!isDesktop || cleaning}
                onClick={() => void handleQuickClean()}
                title="Limpa cache temporário, cache DirectX e libera RAM parada"
              >
                <Sparkles size={17} color="var(--banana)" />
                {cleaning ? 'Limpando…' : 'LIMPEZA RÁPIDA'}
              </button>
            </div>

            {toast && (
              <div className="bboost-toast" role="status">
                <Check size={15} style={{ flexShrink: 0 }} />
                <span>{toast}</span>
              </div>
            )}

            {error && (
              <div className="inline-error" role="alert">
                <TriangleAlert size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>{error}</span>
              </div>
            )}

            {isDesktop && status && (
              <div className="bboost-status-strip num">
                <span className="bboost-chip">
                  Energia: <strong>{status.activePowerPlanName || 'Padrão'}</strong>
                </span>
                <span className="bboost-chip">
                  Jogo: <strong>{status.detectedGame || 'Aguardando CS2 / Valorant'}</strong>
                </span>
              </div>
            )}
          </section>

          {/* 2 DIRECT UTILITY TILES: GPU OPTIMIZER + TASK MANAGER */}
          <section className="bboost-quick-grid" aria-label="Ações de hardware">
            <button
              type="button"
              className="bboost-action-tile"
              disabled={!isDesktop || gpuBusy}
              onClick={() => void handleOptimizeGpu()}
            >
              <span className="bboost-action-icon">
                <MonitorCog size={18} />
              </span>
              <div>
                <strong>{gpuBusy ? 'Aplicando…' : gpuButtonLabel}</strong>
                <small>
                  Perfil {prefs.profileMode === 'ultra' ? 'Ultra FPS' : 'Equilibrado'} direto no
                  driver
                </small>
              </div>
            </button>

            <button
              type="button"
              className="bboost-action-tile"
              disabled={!isDesktop}
              onClick={() => void boostBridge.openTaskManager()}
            >
              <span className="bboost-action-icon">
                <Activity size={18} />
              </span>
              <div>
                <strong>Gerenciador de Tarefas</strong>
                <small>Conferir CPU, GPU e RAM ao vivo</small>
              </div>
            </button>
          </section>

          {/* COMPACT HARDWARE SUMMARY */}
          {isDesktop && hw && (
            <section className="bboost-hw-bar num">
              <div className="bboost-hw-row">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Cpu size={14} color="var(--banana)" />
                  <strong>{hw.cpuName}</strong>
                </span>
                <span>
                  {hw.gpuName}
                  {hw.gpuVramMb > 0 ? ` (${(hw.gpuVramMb / 1024).toFixed(1)} GB)` : ''}
                </span>
                <span>
                  RAM: <strong>{hw.ramTotalGb} GB</strong>
                  {hw.ramSpeedMhz > 0 ? ` · ${hw.ramSpeedMhz} MHz` : ''}
                  {typeof hw.ramUsagePct === 'number' && hw.ramUsagePct > 0
                    ? ` · ${hw.ramUsagePct}% em uso`
                    : ''}
                </span>
              </div>
              {ramBelowStandard && (
                <div className="bboost-hw-warn">
                  <TriangleAlert
                    size={14}
                    color="var(--banana)"
                    style={{ flexShrink: 0, marginTop: 1 }}
                  />
                  <span>
                    RAM rodando em <strong>{hw.ramSpeedMhz} MHz</strong> — confira se o XMP/DOCP
                    está ligado na BIOS.
                  </span>
                </div>
              )}
            </section>
          )}

          {/* GAME-SPECIFIC CARDS: CS2 & VALORANT */}
          <section className="bboost-games-grid" aria-label="Perfis por jogo">
            {GAME_PRESET_CARDS.map((game) => {
              const tips =
                prefs.profileMode === 'ultra' ? game.ultraTips : game.balancedTips;
              return (
                <article key={game.id} className="bboost-game-card">
                  <div className="bboost-game-head">
                    <strong>{game.name}</strong>
                    <span className="bboost-game-pill">{game.antiCheat}</span>
                  </div>
                  <ul>
                    {tips.map((t, idx) => (
                      <li key={idx}>{t}</li>
                    ))}
                  </ul>
                  {game.id === 'cs2' && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ marginTop: 'auto', fontSize: 12, padding: '6px 10px' }}
                      onClick={() => void handleCopyLaunchOptions()}
                    >
                      {copiedLaunch ? <Check size={13} /> : <Copy size={13} />}
                      {copiedLaunch ? 'Copiado!' : `Copiar opções (${CS2_SAFE_LAUNCH_OPTIONS})`}
                    </button>
                  )}
                </article>
              );
            })}
          </section>

          {/* COLLAPSIBLE 1: Optional Background Apps */}
          <section className="bboost-acc">
            <button
              type="button"
              className="bboost-acc-btn"
              onClick={() => setOpenApps((v) => !v)}
              aria-expanded={openApps}
            >
              <span className="bboost-acc-left">
                {openApps ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                <span>Fechar apps pesados ao ativar</span>
                <small>({prefs.closeAppKeys.length} selecionados)</small>
              </span>
            </button>
            {openApps && (
              <div className="bboost-acc-body">
                <div className="bboost-apps-grid">
                  {BOOST_OPTIONAL_APPS.map((app) => {
                    const checked = prefs.closeAppKeys.includes(app.key);
                    return (
                      <label
                        key={app.key}
                        className={`bboost-app-tile ${checked ? 'selected' : ''}`}
                        title={app.hint}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleOptionalApp(app.key)}
                        />
                        <span>{app.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* COLLAPSIBLE 2: Visibility, Color & Sharpness Profile */}
          <section className="bboost-acc">
            <button
              type="button"
              className="bboost-acc-btn"
              onClick={() => setOpenVisibility((v) => !v)}
              aria-expanded={openVisibility}
            >
              <span className="bboost-acc-left">
                {openVisibility ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                <Eye size={15} color="var(--banana)" />
                <span>Dicas de Cor e Nitidez (NVIDIA · VibranceGUI · Discord)</span>
              </span>
            </button>
            {openVisibility && (
              <div className="bboost-acc-body">
                {VISIBILITY_PROFILE_GROUPS.map((grp) => (
                  <div key={grp.id} className="bboost-profile-group">
                    <h3>{grp.title}</h3>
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
                          Baixar VibranceGUI (grátis · seguro contra VAC)
                        </a>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* COLLAPSIBLE 3: Advanced Options, Whitelist & Log */}
          <section className="bboost-acc">
            <button
              type="button"
              className="bboost-acc-btn"
              onClick={() => setOpenAdvanced((v) => !v)}
              aria-expanded={openAdvanced}
            >
              <span className="bboost-acc-left">
                {openAdvanced ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                <Settings2 size={15} color="var(--text-3)" />
                <span>Mais opções, Whitelist e Log</span>
              </span>
            </button>
            {openAdvanced && (
              <div className="bboost-acc-body">
                <label className="bboost-check">
                  <input
                    type="checkbox"
                    checked={prefs.cleanCacheOnActivate}
                    onChange={(e) =>
                      setPrefs((p) => ({ ...p, cleanCacheOnActivate: e.target.checked }))
                    }
                  />
                  <span>Limpar cache automaticamente ao ativar o Modo Jogo</span>
                </label>

                <label className="bboost-check">
                  <input
                    type="checkbox"
                    checked={prefs.highPerfPower}
                    onChange={(e) => setPrefs((p) => ({ ...p, highPerfPower: e.target.checked }))}
                  />
                  <span>Trocar plano de energia para Alto / Máximo Desempenho</span>
                </label>

                <label className="bboost-check">
                  <input
                    type="checkbox"
                    checked={prefs.monitorGames}
                    onChange={(e) => setPrefs((p) => ({ ...p, monitorGames: e.target.checked }))}
                  />
                  <span>Monitorar CS2 e Valorant (~3s) e ajustar prioridade de CPU para Alta</span>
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
                  <span>Restaurar plano de energia automaticamente quando o jogo fechar</span>
                </label>

                <div className="bboost-whitelist">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 3 }}>
                    <ShieldCheck size={14} color="var(--leaf)" />
                    <strong>Sempre protegidos (Whitelist fixa):</strong>
                  </div>
                  {BOOST_FIXED_WHITELIST.join(' · ')}
                </div>

                <div className="bboost-log-box" role="log">
                  {!status || status.logs.length === 0 ? (
                    <div className="bboost-log-line">
                      <span className="bboost-log-time">--:--:--</span>
                      <span>Nenhuma ação executada ainda.</span>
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
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
};
