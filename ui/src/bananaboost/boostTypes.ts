export type BoostOptionalAppKey =
  | 'chrome'
  | 'edge'
  | 'opera'
  | 'brave_firefox'
  | 'spotify'
  | 'onedrive'
  | 'launchers'
  | 'riot_client'
  | 'teams'
  | 'wallpaper_engine';

export interface BoostOptionalAppDef {
  key: BoostOptionalAppKey;
  label: string;
  hint: string;
}

export const BOOST_OPTIONAL_APPS: BoostOptionalAppDef[] = [
  { key: 'chrome', label: 'Google Chrome', hint: 'Libera RAM e CPU de abas abertas' },
  { key: 'edge', label: 'Microsoft Edge', hint: 'Fecha só o navegador (WebView2 protegido)' },
  { key: 'opera', label: 'Opera / Opera GX', hint: 'Encerra abas e processos em segundo plano' },
  { key: 'brave_firefox', label: 'Brave / Firefox', hint: 'Encerra navegadores secundários' },
  { key: 'spotify', label: 'Spotify', hint: 'Libera memória e rede em segundo plano' },
  { key: 'onedrive', label: 'OneDrive', hint: 'Evita sincronização e picos de disco no jogo' },
  { key: 'launchers', label: 'Epic Games / Battle.net', hint: 'Fecha launchers fora de uso' },
  {
    key: 'riot_client',
    label: 'Riot Client',
    hint: 'Ignorado automaticamente se o Valorant estiver aberto',
  },
  { key: 'teams', label: 'Microsoft Teams', hint: 'Libera RAM de reuniões em segundo plano' },
  { key: 'wallpaper_engine', label: 'Wallpaper Engine', hint: 'Libera VRAM e GPU para o jogo' },
];

export const BOOST_FIXED_WHITELIST: string[] = [
  'Discord / PTB / Canary',
  'Steam (steam / steamwebhelper / steamservice)',
  'BananaLab / BananaLive / MacacoLive',
  'CS2 & Valorant',
  'Áudio Windows (audiodg)',
  'Explorer & DWM',
  'Drivers NVIDIA (nvcontainer / NVDisplay / ShadowPlay)',
  'Processos críticos do Windows',
];

export const CS2_SAFE_LAUNCH_OPTIONS = '-novid -nojoy +fps_max 0';

export type BoostProfileMode = 'balanced' | 'ultra';

export interface BoostSessionPrefs {
  highPerfPower: boolean;
  monitorGames: boolean;
  autoRestoreOnGameExit: boolean;
  cleanCacheOnActivate: boolean;
  profileMode: BoostProfileMode;
  closeAppKeys: BoostOptionalAppKey[];
}

export const DEFAULT_BOOST_PREFS: BoostSessionPrefs = {
  highPerfPower: true,
  monitorGames: true,
  autoRestoreOnGameExit: true,
  cleanCacheOnActivate: true,
  profileMode: 'balanced',
  closeAppKeys: [],
};

export interface BoostLogEntry {
  ts: number;
  level: 'info' | 'ok' | 'warn';
  message: string;
}

export interface BoostStatus {
  active: boolean;
  powerPlanChanged: boolean;
  activePowerPlanName: string;
  detectedGame: string;
  monitorGames: boolean;
  autoRestoreOnGameExit: boolean;
  closedAppsCount: number;
  logs: BoostLogEntry[];
}

export interface BoostHardwareInfo {
  cpuName: string;
  cpuCores: number;
  gpuName: string;
  gpuVendor?: 'nvidia' | 'amd' | 'intel' | 'other';
  gpuVramMb: number;
  ramTotalGb: number;
  ramUsagePct?: number;
  ramSpeedMhz: number;
  ramMaxSpeedMhz: number;
  ramSticks: number;
}

export interface GpuOptimizeResult {
  appliedNative: boolean;
  openedPanel: boolean;
  vendor: string;
  message: string;
}

export interface GamePresetCard {
  id: 'cs2' | 'valorant';
  name: string;
  antiCheat: string;
  balancedTips: string[];
  ultraTips: string[];
}

export const GAME_PRESET_CARDS: GamePresetCard[] = [
  {
    id: 'cs2',
    name: 'Counter-Strike 2',
    antiCheat: '100% seguro contra VAC',
    balancedTips: [
      'Resolução nativa (1080p) ou 1600×900 · MSAA 2x ou CMAA2',
      'Aumentar contraste do jogador: ATIVADO',
      'Sombras, Partículas, Shaders e Oclusão: Baixo',
    ],
    ultraTips: [
      'Resolução 1280×960 (4:3) ou 1280×720 · Anti-Aliasing Desativado',
      'FSR em Qualidade/Equilibrado · Tudo no Baixo',
      'Aumentar contraste do jogador: ATIVADO (sem custo de FPS)',
    ],
  },
  {
    id: 'valorant',
    name: 'Valorant',
    antiCheat: '100% seguro contra Vanguard',
    balancedTips: [
      'Renderização Multithread: LIGADO · NVIDIA Reflex: Ligado + Boost',
      'Material / Textura / Detalhe / UI: Baixo · Nitidez: Ligado',
      'Anti-Aliasing: MSAA 2x · V-Sync: Desligado',
    ],
    ultraTips: [
      'Renderização Multithread: LIGADO · NVIDIA Reflex: Ligado + Boost',
      'Todas as qualidades no Baixo · Bloom/Distorção/Sombras: Desligado',
      'Anti-Aliasing: Nenhum · Filtragem Anisotrópica: 1x · V-Sync: Off',
    ],
  },
];

export interface VisibilityChecklistGroup {
  id: string;
  title: string;
  subtitle: string;
  items: string[];
}

export const VISIBILITY_PROFILE_GROUPS: VisibilityChecklistGroup[] = [
  {
    id: 'cs2',
    title: 'CS2 — Nitidez e contraste sem destruir FPS (ex.: GTX 960 2GB)',
    subtitle: 'Mantém inimigos nítidos à distância e leitura fácil da tela.',
    items: [
      'Resolução: preferir nativa (1920×1080) ou no mínimo 1600×900 — evite 1024×768 borrada ou FSR em Desempenho.',
      'Aumentar contraste do jogador (Boost Player Contrast): ATIVADO.',
      'Sombras, Partículas, Shaders e Oclusão de Ambiente: Baixo.',
      'Anti-Aliasing: MSAA 2x ou CMAA2 (reduz serrilhado sem pesar na VRAM de 2 GB).',
    ],
  },
  {
    id: 'nvidia',
    title: 'Cor só nos jogos (NVIDIA + VibranceGUI)',
    subtitle: 'Mais saturação e nitidez nos jogos sem estragar as cores da área de trabalho.',
    items: [
      'Painel de Controle NVIDIA → Ajustar configurações de cor da área de trabalho → Vibrance digital em 75%–85%.',
      'Painel NVIDIA → Gerenciar configurações em 3D → Nitidez de Imagem em 30%–50%.',
      'Dica: use o utilitário gratuito VibranceGUI para aplicar saturação automaticamente só quando CS2 ou Valorant abrem (100% seguro contra VAC).',
    ],
  },
  {
    id: 'discord',
    title: 'Discord leve durante a partida',
    subtitle: 'Evita quedas de FPS e travamentos em placas de 2 GB–4 GB.',
    items: [
      'Configurações do Discord → Avançado → desative Aceleração de Hardware.',
      'Configurações do Discord → Overlay do jogo → desative o Overlay em jogos competitivos.',
    ],
  },
];

const BOOST_PREFS_KEY = 'bl_boost_prefs_v1';

export function loadBoostPrefs(): BoostSessionPrefs {
  try {
    const raw = localStorage.getItem(BOOST_PREFS_KEY);
    if (!raw) return { ...DEFAULT_BOOST_PREFS };
    const p = JSON.parse(raw);
    const validKeys = new Set<string>(BOOST_OPTIONAL_APPS.map((a) => a.key));
    const closeAppKeys = Array.isArray(p.closeAppKeys)
      ? (p.closeAppKeys.filter((k: unknown) => typeof k === 'string' && validKeys.has(k)) as BoostOptionalAppKey[])
      : [];
    return {
      highPerfPower: typeof p.highPerfPower === 'boolean' ? p.highPerfPower : true,
      monitorGames: typeof p.monitorGames === 'boolean' ? p.monitorGames : true,
      autoRestoreOnGameExit:
        typeof p.autoRestoreOnGameExit === 'boolean' ? p.autoRestoreOnGameExit : true,
      cleanCacheOnActivate:
        typeof p.cleanCacheOnActivate === 'boolean' ? p.cleanCacheOnActivate : true,
      profileMode: p.profileMode === 'ultra' ? 'ultra' : 'balanced',
      closeAppKeys,
    };
  } catch {
    return { ...DEFAULT_BOOST_PREFS };
  }
}

export function saveBoostPrefs(prefs: BoostSessionPrefs): void {
  try {
    localStorage.setItem(BOOST_PREFS_KEY, JSON.stringify(prefs));
  } catch {}
}
