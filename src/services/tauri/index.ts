import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open, save } from "@tauri-apps/plugin-dialog";
import type {
  AppSettings,
  Asset,
  Auth2FaRequest,
  AuthCredentialsRequest,
  AuthLoginOutcome,
  AuthUser,
  BatchCreateRequest,
  BatchCreatedResponse,
  BatchEventPayload,
  BatchExportResult,
  BatchSummary,
  BatchUnit,
  ExportRequest,
  JobDoneEvent,
  JobErrorEvent,
  JobProgressEvent,
  NodeSubmitRequest,
  Preset,
  ProbeResult,
  PublicSiteSettings,
  QueueJobItem,
  RetouchSkill,
  Session,
  SubServiceModelsResponse,
  SubServiceStatus,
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
  // Auth (Sub2API /api/v1/* with single-flight refresh & local SQLite fallback)
  getPublicSiteSettings(serverUrl?: string | null): Promise<PublicSiteSettings> {
    return invoke<PublicSiteSettings>("auth_public_settings", {
      serverUrl: serverUrl ?? null,
    });
  },
  getCurrentUser(): Promise<AuthUser | null> {
    return invoke<AuthUser | null>("auth_current_user");
  },
  registerUser(req: AuthCredentialsRequest): Promise<AuthLoginOutcome> {
    return invoke<AuthLoginOutcome>("auth_register", { req });
  },
  loginUser(req: AuthCredentialsRequest): Promise<AuthLoginOutcome> {
    return invoke<AuthLoginOutcome>("auth_login", { req });
  },
  login2Fa(req: Auth2FaRequest): Promise<AuthLoginOutcome> {
    return invoke<AuthLoginOutcome>("auth_login_2fa", { req });
  },
  provisionDesktopKey(): Promise<SubServiceStatus> {
    return invoke<SubServiceStatus>("auth_provision_key");
  },
  fetchSubServiceModels(): Promise<SubServiceModelsResponse> {
    return invoke<SubServiceModelsResponse>("sub_service_models");
  },
  getSubServiceStatus(): Promise<SubServiceStatus> {
    return invoke<SubServiceStatus>("sub_service_status");
  },
  logoutUser(): Promise<void> {
    return invoke<void>("auth_logout");
  },

  // Settings & Keyring
  getSettings(): Promise<AppSettings> {
    return invoke<AppSettings>("settings_get");
  },
  saveSettings(settings: AppSettings): Promise<void> {
    return invoke<void>("settings_save", { settings });
  },
  probeProvider(params?: { model?: string }): Promise<ProbeResult> {
    return invoke<ProbeResult>("provider_probe", {
      model: params?.model ?? null,
    });
  },
  setSecret(account: string, secret: string): Promise<void> {
    return invoke<void>("secret_set", { account, secret });
  },
  hasSecret(account: string): Promise<boolean> {
    return invoke<boolean>("secret_has", { account });
  },

  // Sessions & Nodes & Retouch Skills
  listRetouchSkills(): Promise<RetouchSkill[]> {
    return invoke<RetouchSkill[]>("retouch_skills_list");
  },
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
  importFolder(folderPath: string): Promise<Asset[]> {
    return invoke<Asset[]>("asset_import_folder", { folderPath });
  },
  saveNodeOutputToLibrary(
    nodeId: string,
    customName?: string | null,
  ): Promise<Asset> {
    return invoke<Asset>("asset_save_node_output", {
      nodeId,
      customName: customName ?? null,
    });
  },
  listAssets(): Promise<Asset[]> {
    return invoke<Asset[]>("asset_list");
  },
  exportImage(req: ExportRequest): Promise<string> {
    return invoke<string>("export_image", { req });
  },

  // Presets, Batches & Global Queue
  listPresets(): Promise<Preset[]> {
    return invoke<Preset[]>("preset_list");
  },
  savePreset(params: {
    id?: string | null;
    name: string;
    kind: string;
    specJson: string;
  }): Promise<Preset> {
    return invoke<Preset>("preset_save", {
      id: params.id ?? null,
      name: params.name,
      kind: params.kind,
      specJson: params.specJson,
    });
  },
  deletePreset(id: string): Promise<void> {
    return invoke<void>("preset_delete", { id });
  },
  listBatches(): Promise<BatchSummary[]> {
    return invoke<BatchSummary[]>("batch_list");
  },
  getBatchUnits(batchId: string): Promise<BatchUnit[]> {
    return invoke<BatchUnit[]>("batch_get_units", { batchId });
  },
  createBatch(req: BatchCreateRequest): Promise<BatchCreatedResponse> {
    return invoke<BatchCreatedResponse>("batch_create", { req });
  },
  startBatch(batchId: string): Promise<BatchSummary> {
    return invoke<BatchSummary>("batch_start", { batchId });
  },
  pauseBatch(batchId: string): Promise<BatchSummary> {
    return invoke<BatchSummary>("batch_pause", { batchId });
  },
  retryFailedBatch(batchId: string): Promise<BatchSummary> {
    return invoke<BatchSummary>("batch_retry_failed", { batchId });
  },
  deleteBatch(batchId: string): Promise<void> {
    return invoke<void>("batch_delete", { batchId });
  },
  exportBatch(batchId: string, targetDir: string): Promise<BatchExportResult> {
    return invoke<BatchExportResult>("batch_export", { batchId, targetDir });
  },
  listQueueJobs(limit = 200): Promise<QueueJobItem[]> {
    return invoke<QueueJobItem[]>("queue_list", { limit });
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

  async pickDirectory(): Promise<string | null> {
    const selected = await open({
      directory: true,
      multiple: false,
    });
    if (!selected || Array.isArray(selected)) return null;
    return selected;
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
  onBatchUpdate(
    handler: (payload: BatchEventPayload) => void,
  ): Promise<UnlistenFn> {
    return listen<BatchEventPayload>("batch://update", (e) =>
      handler(e.payload),
    );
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
