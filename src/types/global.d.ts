export {};

declare global {
  interface Window {
    /** Exposed by electron/preload.ts. Only path to the main process. */
    api: {
      invoke(channel: string, args?: unknown): Promise<unknown>;
      onCloseRequest?(cb: () => void): () => void;
    };
  }
}
