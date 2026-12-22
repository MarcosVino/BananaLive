import { nativeBridge } from '../nativeBridge';
import type {
  BoostHardwareInfo,
  BoostProfileMode,
  BoostSessionPrefs,
  BoostStatus,
  GpuOptimizeResult,
} from './boostTypes';

class BoostBridge {
  public get isDesktopApp(): boolean {
    return nativeBridge.isDesktopApp;
  }

  public async getStatus(): Promise<BoostStatus | null> {
    if (!this.isDesktopApp) return null;
    return nativeBridge.callCommand<BoostStatus>('boostGetStatus', {}, 5000);
  }

  public async activate(prefs: BoostSessionPrefs): Promise<BoostStatus> {
    return nativeBridge.callCommand<BoostStatus>(
      'boostActivate',
      {
        highPerfPower: prefs.highPerfPower,
        monitorGames: prefs.monitorGames,
        autoRestoreOnGameExit: prefs.autoRestoreOnGameExit,
        cleanCacheOnActivate: prefs.cleanCacheOnActivate,
        profileMode: prefs.profileMode,
        closeAppsCsv: prefs.closeAppKeys.join(','),
      },
      15000
    );
  }

  public async restore(): Promise<BoostStatus> {
    return nativeBridge.callCommand<BoostStatus>('boostRestore', {}, 10000);
  }

  public async getHardwareInfo(): Promise<BoostHardwareInfo | null> {
    if (!this.isDesktopApp) return null;
    return nativeBridge.callCommand<BoostHardwareInfo>('boostGetHardwareInfo', {}, 8000);
  }

  public async openTaskManager(): Promise<boolean> {
    if (!this.isDesktopApp) return false;
    try {
      const res = await nativeBridge.callCommand<{ ok: boolean }>('boostOpenTaskManager', {}, 4000);
      return Boolean(res?.ok);
    } catch {
      return false;
    }
  }

  public async cleanCache(): Promise<{ filesDeleted: number; freedMb: number }> {
    return nativeBridge.callCommand<{ filesDeleted: number; freedMb: number }>(
      'boostCleanCache',
      {},
      20000
    );
  }

  public async trimRam(): Promise<{ trimmedProcesses: number; freedMb: number }> {
    return nativeBridge.callCommand<{ trimmedProcesses: number; freedMb: number }>(
      'boostTrimRam',
      {},
      12000
    );
  }

  public async quickClean(): Promise<{
    filesDeleted: number;
    cacheFreedMb: number;
    ramFreedMb: number;
    trimmedProcesses: number;
  }> {
    return nativeBridge.callCommand('boostQuickClean', {}, 25000);
  }

  public async optimizeGpu(mode: BoostProfileMode): Promise<GpuOptimizeResult> {
    return nativeBridge.callCommand<GpuOptimizeResult>('boostOptimizeGpu', { mode }, 10000);
  }
}

export const boostBridge = new BoostBridge();
