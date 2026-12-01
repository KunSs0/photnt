import { create } from "zustand";
import { isTauriRuntime, tauriService } from "@/services/tauri";
import type { NodeStatus, QueueJobItem } from "@/types/domain";

interface QueueState {
  jobs: QueueJobItem[];
  statusFilter: "all" | NodeStatus;
  loading: boolean;
  load: () => Promise<void>;
  setStatusFilter: (filter: "all" | NodeStatus) => void;
}

export const useQueueStore = create<QueueState>((set) => ({
  jobs: [],
  statusFilter: "all",
  loading: false,

  async load() {
    if (!isTauriRuntime()) return;
    set({ loading: true });
    try {
      const jobs = await tauriService.listQueueJobs(200);
      set({ jobs, loading: false });
    } catch {
      set({ loading: false });
    }
  },

  setStatusFilter(statusFilter) {
    set({ statusFilter });
  },
}));
