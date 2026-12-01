import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open, save } from "@tauri-apps/plugin-dialog";
import type {
  AppSettings,
  Asset,
  ExportRequest,
  JobDoneEvent,
  JobErrorEvent,
  JobProgressEvent,
  NodeSubmitRequest,
  ProbeResult,
  Session,
  TaskNode,
} from "@/types/domain";

export const DEFAULT_API_KEY_ACCOUNT = "provider_api_key";

export function isTauriRuntime(): boolean {
  return (
    typeof window !== "undefined" &&
    ("__TAURI_INTERNALS__" in window || "__TAURI__" in window)
  );
}

export function toAssetUrl(localPath: string): string {
  if (!localPath) return "";
  if (
    localPath.startsWith("http://") ||
    localPath.startsWith("https://") ||
    localPath.startsWith("data:") ||
    localPath.startsWith("blob:")
  ) {
    return localPath;
  }
  if (!isTauriRuntime()) {
    return localPath;
  }
  return convertFileSrc(localPath);
}

export const tauriService = {
  // Settings & Keyring
  getSettings(): Promise<AppSettings> {
    return invoke<AppSettings>("settings_get");
  },
  saveSettings(settings: AppSettings): Promise<void> {
    return invoke<void>("settings_save", { settings });
  },
  probeProvider(params?: {
    baseUrl?: string;
    model?: string;
    apiKey?: string;
  }): Promise<ProbeResult> {
    return invoke<ProbeResult>("provider_probe", {
      baseUrl: params?.baseUrl ?? null,
      model: params?.model ?? null,
      apiKey: params?.apiKey ?? null,
    });
  },
  setSecret(account: string, secret: string): Promise<void> {
    return invoke<void>("secret_set", { account, secret });
  },
  hasSecret(account: string): Promise<boolean> {
    return invoke<boolean>("secret_has", { account });
  },

  // Sessions & Nodes
  listSessions(): Promise<Session[]> {
    return invoke<Session[]>("session_list");
  },
  createSession(title?: string): Promise<Session> {
    return invoke<Session>("session_create", { title: title ?? null });
  },
  renameSession(sessionId: string, title: string): Promise<void> {
    return invoke<void>("session_rename", { sessionId, title });
  },
  deleteSession(sessionId: string): Promise<void> {
    return invoke<void>("session_delete", { sessionId });
  },
  getSessionNodes(sessionId: string): Promise<TaskNode[]> {
    return invoke<TaskNode[]>("session_get_nodes", { sessionId });
  },
  submitNode(req: NodeSubmitRequest): Promise<TaskNode> {
    return invoke<TaskNode>("node_submit", { req });
  },
  stopNode(nodeId: string): Promise<void> {
    return invoke<void>("node_stop", { nodeId });
  },
  retryNode(nodeId: string): Promise<TaskNode> {
    return invoke<TaskNode>("node_retry", { nodeId });
  },

  // Assets & Export
  importAssets(paths: string[]): Promise<Asset[]> {
    return invoke<Asset[]>("asset_import", { paths });
  },
  listAssets(): Promise<Asset[]> {
    return invoke<Asset[]>("asset_list");
  },
  exportImage(req: ExportRequest): Promise<string> {
    return invoke<string>("export_image", { req });
  },

  // File Dialogs
  async pickImageFiles(): Promise<string[]> {
    const selected = await open({
      multiple: true,
      filters: [
        {
          name: "Images",
          extensions: ["png", "jpg", "jpeg", "webp"],
        },
      ],
    });
    if (!selected) return [];
    return Array.isArray(selected) ? selected : [selected];
  },

  async pickExportPath(
    defaultName: string,
    format: "png" | "jpg" | "webp" = "png",
  ): Promise<string | null> {
    const labelMap = {
      png: "PNG Image",
      jpg: "JPEG Image",
      webp: "WebP Image",
    };
    const path = await save({
      defaultPath: defaultName,
      filters: [{ name: labelMap[format], extensions: [format] }],
    });
    return path ?? null;
  },

  // Events
  onJobProgress(
    handler: (payload: JobProgressEvent) => void,
  ): Promise<UnlistenFn> {
    return listen<JobProgressEvent>("job://progress", (e) =>
      handler(e.payload),
    );
  },
  onJobDone(handler: (payload: JobDoneEvent) => void): Promise<UnlistenFn> {
    return listen<JobDoneEvent>("job://done", (e) => handler(e.payload));
  },
  onJobError(handler: (payload: JobErrorEvent) => void): Promise<UnlistenFn> {
    return listen<JobErrorEvent>("job://error", (e) => handler(e.payload));
  },
  onFileDrop(
    onHover: (dragging: boolean) => void,
    onDrop: (paths: string[]) => void,
  ): Promise<UnlistenFn> {
    return getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type === "over" || event.payload.type === "enter") {
        onHover(true);
      } else if (event.payload.type === "drop") {
        onHover(false);
        onDrop(event.payload.paths);
      } else {
        onHover(false);
      }
    });
  },
};
