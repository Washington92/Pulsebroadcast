import type { ObsStudioState } from "./ObsWebSocketClient";
export type ObsStudioClient = {
  onStateChange?: ((state: ObsStudioState) => void) | undefined;
  onSceneListChanged?: (() => void) | undefined;
  connect(url: string, password?: string): Promise<void>;
  disconnect(): void;
  refresh(): Promise<ObsStudioState>;
  scenes(): Promise<string[]>;
  setStudioModeEnabled(enabled: boolean): Promise<void>;
  setCurrentPreviewScene(sceneName: string): Promise<void>;
  setCurrentProgramScene(sceneName: string): Promise<void>;
  triggerStudioTransition(): Promise<void>;
};
export type ObsStudioSnapshot = ObsStudioState & { scenes: string[]; busy: boolean; error: string };
const initialState: ObsStudioSnapshot = {
  connected: false, studioMode: false, previewScene: null, programScene: null, scenes: [], busy: false, error: "",
};

/** Returns only a scene target confirmed by the active OBS operating mode. */
export function resolveObsActionScene(
  studioMode: boolean,
  previewScene: string | null,
  selectedScene: string | null,
): string | null {
  return studioMode ? previewScene : selectedScene;
}
/** Owns one OBS connection shared by the advanced panel and the main switcher. */
export class ObsStudioStore {
  private state: ObsStudioSnapshot = { ...initialState };
  private listeners = new Set<() => void>();
  constructor(private readonly client: ObsStudioClient) {
    this.client.onStateChange = next => this.publish(next);
    this.client.onSceneListChanged = () => { void this.refreshScenes(); };
  }
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  getSnapshot = (): ObsStudioSnapshot => this.state;
  private publish(next: Partial<ObsStudioSnapshot>): void {
    this.state = { ...this.state, ...next };
    this.listeners.forEach(listener => listener());
  }
  private async run(action: () => Promise<void>): Promise<void> {
    if (this.state.busy) {
      const error = new Error("Já existe uma operação OBS em andamento.");
      this.publish({ error: error.message });
      throw error;
    }
    this.publish({ busy: true, error: "" });
    try { await action(); }
    catch (reason) {
      this.publish({ error: reason instanceof Error ? reason.message : String(reason) });
      throw reason;
    } finally { this.publish({ busy: false }); }
  }
  async connect(url: string, password = ""): Promise<void> {
    return this.run(async () => {
      try {
        await this.client.connect(url, password);
        const [snapshot, scenes] = await Promise.all([this.client.refresh(), this.client.scenes()]);
        this.publish({ ...snapshot, scenes });
      } catch (reason) {
        this.client.disconnect();
        this.publish({ connected: false, studioMode: false, previewScene: null, programScene: null, scenes: [] });
        throw reason;
      }
    });
  }
  async refresh(): Promise<void> {
    return this.run(async () => {
      const [snapshot, scenes] = await Promise.all([this.client.refresh(), this.client.scenes()]);
      this.publish({ ...snapshot, scenes });
    });
  }
  async prepare(sceneName: string): Promise<void> {
    return this.run(async () => {
      await this.client.setCurrentPreviewScene(sceneName);
      this.publish(await this.client.refresh());
    });
  }
  async take(sceneName: string, mode: "cut" | "auto", _durationMs = 0): Promise<void> {
    return this.run(async () => {
      if (mode === "cut") await this.client.setCurrentProgramScene(sceneName);
      else {
        await this.client.setCurrentPreviewScene(sceneName);
        await this.client.triggerStudioTransition();
      }
      this.publish(await this.client.refresh());
    });
  }
  async setStudioMode(enabled: boolean): Promise<void> {
    return this.run(async () => {
      await this.client.setStudioModeEnabled(enabled);
      const [snapshot, scenes] = await Promise.all([this.client.refresh(), this.client.scenes()]);
      this.publish({ ...snapshot, scenes });
    });
  }
  disconnect(): void {
    this.client.disconnect();
    this.publish({ connected: false, studioMode: false, previewScene: null, programScene: null, scenes: [], busy: false, error: "" });
  }
  private async refreshScenes(): Promise<void> {
    if (!this.state.connected) return;
    try { this.publish({ scenes: await this.client.scenes() }); }
    catch (reason) { this.publish({ error: reason instanceof Error ? reason.message : String(reason) }); }
  }
}
