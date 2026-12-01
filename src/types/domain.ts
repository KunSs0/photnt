export interface ProviderCapabilities {
  supportsMask: boolean;
  supportsTransparent: boolean;
  supportsStream: boolean;
  maxReferenceImages: number;
  sizes: string[];
  quality: string[];
}

export interface ExportPreset {
  format: string;
  quality: number;
  namingTemplate: string;
  targetDir: string | null;
}

export interface AppSettings {
  authBaseUrl: string;
  baseUrl: string;
  model: string;
  timeoutSecs: number;
  capabilities: ProviderCapabilities;
  exportPreset: ExportPreset;
}

export interface Session {
  id: string;
  title: string;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
  nodeCount: number;
  totalCostUsd: number;
}

export interface Asset {
  id: string;
  name: string;
  path: string;
  thumbPath: string;
  sha256: string;
  width: number;
  height: number;
  importedAt: number;
}

export interface RetouchSkill {
  id: string;
  name: string;
  category: string;
  shortDesc: string;
  keywords: string[];
  defaultPrompt: string;
  source: string;
}

export interface NodeParams {
  size: string;
  quality: string;
  outputFormat: string;
  pasteBack: boolean;
  featherPx: number;
  skillId?: string | null;
}

export interface NodeOutput {
  versionId: string;
  path: string;
  width: number;
  height: number;
  latencyMs: number | null;
  costUsd: number | null;
  accepted: boolean;
  createdAt: number;
}

export type NodeStatus =
  | "queued"
  | "running"
  | "succeeded"
  | "failed"
  | "canceled";

export interface TaskNode {
  id: string;
  sessionId: string;
  seq: number;
  parentNodeId: string | null;
  parentSeq: number | null;
  inputAssets: Asset[];
  prompt: string;
  hasMask: boolean;
  maskPath: string | null;
  params: NodeParams;
  status: NodeStatus;
  errorCode: string | null;
  errorMessage: string | null;
  provider: string;
  model: string;
  createdAt: number;
  finishedAt: number | null;
  output: NodeOutput | null;
}

export interface NodeSubmitRequest {
  sessionId: string;
  parentNodeId: string | null;
  inputAssetIds: string[];
  prompt: string;
  maskPng: number[] | null;
  params: NodeParams;
}

export interface JobProgressEvent {
  sessionId: string;
  nodeId: string;
  stage: string;
  percent: number;
}

export interface JobDoneEvent {
  sessionId: string;
  node: TaskNode;
}

export interface JobErrorEvent {
  sessionId: string;
  nodeId: string;
  code: string;
  message: string;
  retryable: boolean;
}

export interface ProbeResult {
  ok: boolean;
  latencyMs: number;
  modelAvailable: boolean | null;
  message: string;
}

export interface ExportRequest {
  nodeId: string;
  destPath: string;
  width: number | null;
  height: number | null;
  fitMode: "cover" | "contain";
  format: "png" | "jpg" | "webp";
  quality: number;
}

export interface Preset {
  id: string;
  name: string;
  kind: string;
  specJson: string;
  createdAt: number;
}

export interface BatchSpecTarget {
  specId: string;
  label: string;
  width: number | null;
  height: number | null;
  fitMode: "cover" | "contain";
  format: "png" | "jpg" | "webp";
  quality: number;
}

export type BatchStatus = "draft" | "running" | "paused" | "done" | "failed";

export interface BatchSummary {
  id: string;
  name: string;
  promptTemplate: string;
  status: BatchStatus;
  total: number;
  done: number;
  failed: number;
  running: number;
  estCostUsd: number;
  spentCostUsd: number;
  costCapUsd: number;
  pauseReason: string | null;
  createdAt: number;
  finishedAt: number | null;
}

export interface BatchUnit {
  id: string;
  batchId: string;
  seq: number;
  asset: Asset | null;
  specId: string;
  prompt: string;
  params: NodeParams;
  status: NodeStatus;
  errorCode: string | null;
  errorMessage: string | null;
  model: string;
  createdAt: number;
  finishedAt: number | null;
  output: NodeOutput | null;
}

export interface BatchCreateRequest {
  name: string;
  assetIds: string[];
  promptTemplates: string[];
  specs: BatchSpecTarget[];
  params: NodeParams;
  costCapUsd: number;
  maxUnits?: number;
}

export interface BatchCreatedResponse {
  batch: BatchSummary;
  units: BatchUnit[];
}

export interface BatchExportResult {
  targetDir: string;
  exportedCount: number;
  reportPath: string;
}

export interface BatchEventPayload {
  batch: BatchSummary;
  unitId: string | null;
  reason: string | null;
}

export interface AuthUser {
  id: string;
  email: string;
  username: string;
  role: string;
  balance: number;
  frozenBalance: number;
  concurrency: number;
  status: string;
  createdAt: number;
  authMode: "local" | "sub2api" | string;
}

export interface PublicSiteSettings {
  registrationEnabled: boolean;
  emailVerifyEnabled: boolean;
  invitationCodeEnabled: boolean;
  totpEnabled: boolean;
  siteName: string | null;
  apiBaseUrl: string | null;
}

export interface AuthCredentialsRequest {
  serverUrl?: string | null;
  email: string;
  password: string;
  invitationCode?: string | null;
}

export interface Auth2FaRequest {
  serverUrl?: string | null;
  tempToken: string;
  totpCode: string;
}

export type SubServiceState =
  | "ready"
  | "not_configured"
  | "disabled"
  | "unavailable"
  | "unauthenticated";

export interface SubServiceStatus {
  available: boolean;
  readOnly: boolean;
  state: SubServiceState;
  message: string | null;
}

export interface SubServiceModelItem {
  id: string;
  platform: string | null;
}

export interface SubServiceModelsResponse {
  status: SubServiceStatus;
  models: SubServiceModelItem[];
}

export interface AuthLoginOutcome {
  requires2fa: boolean;
  tempToken: string | null;
  userEmailMasked: string | null;
  user: AuthUser | null;
  keyProvisioned: boolean;
  serviceStatus: SubServiceStatus;
}

export interface QueueJobItem {
  id: string;
  kind: "session" | "batch";
  parentId: string;
  parentTitle: string;
  seq: number;
  prompt: string;
  status: NodeStatus;
  model: string;
  errorCode: string | null;
  errorMessage: string | null;
  costUsd: number | null;
  latencyMs: number | null;
  createdAt: number;
  finishedAt: number | null;
}
