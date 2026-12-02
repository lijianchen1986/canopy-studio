export {};

declare global {
  type CanopyStudioUpdateState =
    | "idle"
    | "disabled"
    | "checking"
    | "up-to-date"
    | "downloading"
    | "verifying"
    | "deferred"
    | "downloaded"
    | "installing"
    | "error";

  interface CanopyStudioUpdateStatus {
    state: CanopyStudioUpdateState;
    currentVersion: string;
    availableVersion: string | null;
    progress: number | null;
    transferredBytes: number | null;
    totalBytes: number | null;
    bytesPerSecond: number | null;
    etaSeconds: number | null;
    notes: string;
    message: string;
    updatedAt?: string;
  }

  interface Window {
    canopyStudio?: {
      restartApp: (route?: string) => Promise<boolean>;
      selectDirectory: (options?: {
        language?: "zh" | "en";
        defaultPath?: string;
      }) => Promise<string | null>;
      updates: {
        getStatus: () => Promise<CanopyStudioUpdateStatus | null>;
        check: () => Promise<CanopyStudioUpdateStatus | null>;
        install: () => Promise<{ ok: boolean; message?: string }>;
        onStatus: (
          callback: (status: CanopyStudioUpdateStatus) => void,
        ) => () => void;
      };
    };
  }
}
