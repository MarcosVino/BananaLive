import { nativeBridge } from '../nativeBridge';
import type { AudioCaptureMode } from '../types';
import type { DeskMonitorInfo } from './deskTypes';

interface PendingDeskReq {
  resolve: (val: any) => void;
  reject: (err: Error) => void;
}

class DeskBridge {
  private pending = new Map<string, PendingDeskReq>();
  private initialized = false;
  private reqCounter = 0;

  public get isDesktopApp(): boolean {
    return nativeBridge.isDesktopApp;
  }

  public get supportsNativeDxgiTrack(): boolean {
    return nativeBridge.supportsNativeDxgiTrack;
  }

  private ensureInit() {
    if (this.initialized || !window.chrome?.webview) return;
    this.initialized = true;

    window.chrome.webview.addEventListener('message', (event: any) => {
      try {
        const msg =
          typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        if (!msg || typeof msg.requestId !== 'string') return;
        if (!msg.requestId.startsWith('desk_')) return;

        const req = this.pending.get(msg.requestId);
        if (!req) return;
        this.pending.delete(msg.requestId);
        if (msg.error) {
          req.reject(new Error(String(msg.error)));
        } else {
          req.resolve(msg.data);
        }
      } catch {}
    });
  }

  private callDesk<T = any>(cmd: string, payload: Record<string, any> = {}, timeoutMs = 5000): Promise<T> {
    this.ensureInit();
    if (!window.chrome?.webview) {
      return Promise.reject(new Error('Comando nativo disponível apenas no MacacoLive.exe.'));
    }

    const requestId = `desk_${++this.reqCounter}_${Date.now().toString(36)}`;
    return new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        if (this.pending.has(requestId)) {
          this.pending.delete(requestId);
          reject(new Error(`Timeout no comando MacacoDesk: ${cmd}`));
        }
      }, timeoutMs);

      this.pending.set(requestId, {
        resolve: (val) => {
          window.clearTimeout(timer);
          resolve(val);
        },
        reject: (err) => {
          window.clearTimeout(timer);
          reject(err);
        },
      });

      window.chrome!.webview!.postMessage(
        JSON.stringify({ cmd, requestId, payload })
      );
    });
  }

  /** Fire-and-forget mouse injection (zero round-trip overhead). */
  public sendMouse(
    action: 'move' | 'down' | 'up' | 'wheel',
    monitorIndex: number,
    normX: number,
    normY: number,
    button = 0,
    deltaX = 0,
    deltaY = 0
  ): void {
    if (!window.chrome?.webview) return;
    window.chrome.webview.postMessage(
      JSON.stringify({
        cmd: 'deskMouse',
        payload: {
          action,
          monitorIndex,
          normX,
          normY,
          button,
          deltaX,
          deltaY,
        },
      })
    );
  }

  /** Fire-and-forget scan-code keyboard injection (zero round-trip overhead). */
  public sendKey(code: string, down: boolean): void {
    if (!window.chrome?.webview) return;
    window.chrome.webview.postMessage(
      JSON.stringify({
        cmd: 'deskKey',
        payload: { code, down },
      })
    );
  }

  /** Fire-and-forget Unicode text injection (used by mobile virtual keyboards). */
  public sendTypeText(text: string): void {
    if (!window.chrome?.webview || !text) return;
    window.chrome.webview.postMessage(
      JSON.stringify({
        cmd: 'deskTypeText',
        payload: { text },
      })
    );
  }

  public async releaseAllInputs(): Promise<void> {
    if (!this.isDesktopApp) return;
    try {
      await this.callDesk('deskReleaseAll', {}, 2000);
    } catch {}
  }

  public async switchMonitor(monitorIndex: number): Promise<void> {
    if (!this.isDesktopApp) return;
    await this.callDesk('deskSwitchMonitor', { monitorIndex });
  }

  public async getMachineInfo(): Promise<{ machineName: string; monitors: DeskMonitorInfo[] }> {
    if (!this.isDesktopApp) {
      return { machineName: 'Navegador', monitors: [] };
    }
    return this.callDesk<{ machineName: string; monitors: DeskMonitorInfo[] }>('deskGetMachineInfo');
  }

  public async getClipboard(): Promise<string> {
    if (!this.isDesktopApp) return '';
    try {
      const res = await this.callDesk<{ text: string }>('deskGetClipboard', {}, 3000);
      return res?.text || '';
    } catch {
      return '';
    }
  }

  public async setClipboard(text: string): Promise<boolean> {
    if (!this.isDesktopApp) return false;
    try {
      const res = await this.callDesk<{ ok: boolean }>('deskSetClipboard', { text }, 3000);
      return Boolean(res?.ok);
    } catch {
      return false;
    }
  }

  public async getCursorStatus(): Promise<{ shape: string; locked: boolean }> {
    if (!this.isDesktopApp) return { shape: 'default', locked: false };
    try {
      const res = await this.callDesk<{ shape: string; locked?: boolean }>('deskGetCursorShape', {}, 1200);
      return { shape: res?.shape || 'default', locked: Boolean(res?.locked) };
    } catch {
      return { shape: 'default', locked: false };
    }
  }

  public async setKeepAwake(enable: boolean): Promise<void> {
    if (!this.isDesktopApp) return;
    try {
      await this.callDesk('deskSetKeepAwake', { enable }, 2500);
    } catch {}
  }

  public async setHostActive(active: boolean): Promise<void> {
    if (!this.isDesktopApp) return;
    try {
      await this.callDesk('deskSetHostActive', { active }, 2000);
    } catch {}
  }

  public async setInputCapture(active: boolean): Promise<void> {
    if (!this.isDesktopApp) return;
    try {
      await this.callDesk('deskSetInputCapture', { active }, 2000);
    } catch {}
  }

  public async minimizeToTray(): Promise<void> {
    if (!this.isDesktopApp) return;
    await this.callDesk('deskMinimizeToTray', {}, 2500);
  }

  // Pass-through wrappers to existing public nativeBridge APIs
  public startNativeDxgiVideoTrack(
    monitorIndex: number,
    maxWidth: number,
    maxHeight: number,
    fps: number
  ): Promise<MediaStreamTrack> {
    return nativeBridge.startNativeDxgiVideoTrack(monitorIndex, maxWidth, maxHeight, fps);
  }

  public updateNativeDxgiVideo(maxWidth: number, maxHeight: number, fps: number): Promise<void> {
    return nativeBridge.updateNativeDxgiVideo(maxWidth, maxHeight, fps);
  }

  public stopNativeDxgiVideoTrack(): Promise<void> {
    return nativeBridge.stopNativeDxgiVideoTrack();
  }

  public startNativeAudioTrack(
    mode: AudioCaptureMode,
    targetPid = 0
  ): Promise<{ track: MediaStreamTrack | null; statusLabel: string }> {
    return nativeBridge.startNativeAudioTrack(mode, targetPid);
  }

  public stopNativeAudioTrack(): Promise<void> {
    return nativeBridge.stopNativeAudioTrack();
  }

  public setStreamingBoost(active: boolean): Promise<void> {
    return nativeBridge.setStreamingBoost(active);
  }

  public setFullscreen(fullscreen: boolean, videoEl?: HTMLVideoElement | null): Promise<void> {
    return nativeBridge.setFullscreen(fullscreen, videoEl);
  }
}

export const deskBridge = new DeskBridge();
