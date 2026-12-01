import { create } from "zustand";
import { isTauriRuntime, tauriService } from "@/services/tauri";
import type {
  BatchCreateRequest,
  BatchEventPayload,
  BatchExportResult,
  BatchSummary,
  BatchUnit,
  Preset,
} from "@/types/domain";

export interface BatchDraftSeed {
  name?: string;
  assetIds?: string[];
  promptTemplate?: string;
}

interface BatchState {
  batches: BatchSummary[];
  activeBatchId: string | null;
  units: BatchUnit[];
  presets: Preset[];
  draftSeed: BatchDraftSeed | null;
  loading: boolean;

  load: () => Promise<void>;
  selectBatch: (batchId: string) => Promise<void>;
  setDraftSeed: (seed: BatchDraftSeed | null) => void;
  createBatch: (req: BatchCreateRequest) => Promise<BatchSummary>;
  startBatch: (batchId: string) => Promise<void>;
  pauseBatch: (batchId: string) => Promise<void>;
  retryFailed: (batchId: string) => Promise<void>;
  deleteBatch: (batchId: string) => Promise<void>;
  exportBatch: (batchId: string) => Promise<BatchExportResult | null>;
  saveStylePreset: (name: string, promptTemplate: string) => Promise<void>;
  deletePreset: (id: string) => Promise<void>;
  handleBatchUpdate: (ev: BatchEventPayload) => Promise<void>;
}

export const useBatchStore = create<BatchState>((set, get) => ({
  batches: [],
  activeBatchId: null,
  units: [],
  presets: [],
  draftSeed: null,
  loading: false,

  async load() {
    if (!isTauriRuntime()) return;
    set({ loading: true });
    try {
      const [batches, presets] = await Promise.all([
        tauriService.listBatches(),
        tauriService.listPresets(),
      ]);
      const nextActive =
        get().activeBatchId &&
        batches.some((b) => b.id === get().activeBatchId)
          ? get().activeBatchId
          : (batches[0]?.id ?? null);
      const units = nextActive
        ? await tauriService.getBatchUnits(nextActive)
        : [];
      set({
        batches,
        presets,
        activeBatchId: nextActive,
        units,
        loading: false,
      });
    } catch {
      set({ loading: false });
    }
  },

  async selectBatch(batchId) {
    set({ activeBatchId: batchId });
    if (!isTauriRuntime()) return;
    const units = await tauriService.getBatchUnits(batchId);
    set({ units });
  },

  setDraftSeed(seed) {
    set({ draftSeed: seed });
  },

  async createBatch(req) {
    if (!isTauriRuntime()) {
      const now = Date.now();
      const total =
        Math.max(1, req.assetIds.length) *
        Math.max(1, req.promptTemplates.length) *
        Math.max(1, req.specs.length);
      const summary: BatchSummary = {
        id: `preview-batch-${now}`,
        name: req.name || "预览批次",
        promptTemplate: req.promptTemplates.join("\n---\n"),
        status: "draft",
        total,
        done: 0,
        failed: 0,
        running: 0,
        estCostUsd: +(total * 0.04).toFixed(4),
        spentCostUsd: 0,
        costCapUsd: req.costCapUsd,
        pauseReason: null,
        createdAt: now,
        finishedAt: null,
      };
      set((s) => ({
        batches: [summary, ...s.batches],
        activeBatchId: summary.id,
        units: [],
        draftSeed: null,
      }));
      return summary;
    }

    const res = await tauriService.createBatch(req);
    set((s) => ({
      batches: [res.batch, ...s.batches],
      activeBatchId: res.batch.id,
      units: res.units,
      draftSeed: null,
    }));
    return res.batch;
  },

  async startBatch(batchId) {
    if (!isTauriRuntime()) return;
    const updated = await tauriService.startBatch(batchId);
    set((s) => ({
      batches: s.batches.map((b) => (b.id === updated.id ? updated : b)),
    }));
  },

  async pauseBatch(batchId) {
    if (!isTauriRuntime()) return;
    const updated = await tauriService.pauseBatch(batchId);
    const units =
      get().activeBatchId === batchId
        ? await tauriService.getBatchUnits(batchId)
        : get().units;
    set((s) => ({
      batches: s.batches.map((b) => (b.id === updated.id ? updated : b)),
      units,
    }));
  },

  async retryFailed(batchId) {
    if (!isTauriRuntime()) return;
    const updated = await tauriService.retryFailedBatch(batchId);
    const units =
      get().activeBatchId === batchId
        ? await tauriService.getBatchUnits(batchId)
        : get().units;
    set((s) => ({
      batches: s.batches.map((b) => (b.id === updated.id ? updated : b)),
      units,
    }));
  },

  async deleteBatch(batchId) {
    if (isTauriRuntime()) {
      await tauriService.deleteBatch(batchId);
    }
    const remaining = get().batches.filter((b) => b.id !== batchId);
    const nextActive =
      get().activeBatchId === batchId
        ? (remaining[0]?.id ?? null)
        : get().activeBatchId;
    const units =
      nextActive && isTauriRuntime()
        ? await tauriService.getBatchUnits(nextActive)
        : [];
    set({ batches: remaining, activeBatchId: nextActive, units });
  },

  async exportBatch(batchId) {
    if (!isTauriRuntime()) return null;
    const dir = await tauriService.pickDirectory();
    if (!dir) return null;
    return tauriService.exportBatch(batchId, dir);
  },

  async saveStylePreset(name, promptTemplate) {
    if (!isTauriRuntime()) return;
    const preset = await tauriService.savePreset({
      name,
      kind: "style",
      specJson: JSON.stringify({ promptTemplate }),
    });
    set((s) => ({ presets: [preset, ...s.presets] }));
  },

  async deletePreset(id) {
    if (isTauriRuntime()) {
      await tauriService.deletePreset(id);
    }
    set((s) => ({ presets: s.presets.filter((p) => p.id !== id) }));
  },

  async handleBatchUpdate(ev) {
    set((s) => ({
      batches: s.batches.map((b) => (b.id === ev.batch.id ? ev.batch : b)),
    }));
    if (get().activeBatchId === ev.batch.id && isTauriRuntime()) {
      const units = await tauriService.getBatchUnits(ev.batch.id);
      set({ units });
    }
  },
}));
