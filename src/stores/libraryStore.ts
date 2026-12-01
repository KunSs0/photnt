import { create } from "zustand";
import { isTauriRuntime, tauriService } from "@/services/tauri";
import type { Asset } from "@/types/domain";

interface LibraryState {
  assets: Asset[];
  selectedIds: string[];
  filter: string;
  loading: boolean;
  load: () => Promise<void>;
  setFilter: (filter: string) => void;
  toggleSelect: (id: string) => void;
  selectAllFiltered: (ids: string[]) => void;
  clearSelection: () => void;
  importFiles: () => Promise<number>;
  importFolder: () => Promise<number>;
}

export const useLibraryStore = create<LibraryState>((set, get) => ({
  assets: [],
  selectedIds: [],
  filter: "",
  loading: false,

  async load() {
    if (!isTauriRuntime()) return;
    set({ loading: true });
    try {
      const assets = await tauriService.listAssets();
      set({ assets, loading: false });
    } catch {
      set({ loading: false });
    }
  },

  setFilter(filter) {
    set({ filter });
  },

  toggleSelect(id) {
    set((s) => {
      const exists = s.selectedIds.includes(id);
      return {
        selectedIds: exists
          ? s.selectedIds.filter((item) => item !== id)
          : [...s.selectedIds, id],
      };
    });
  },

  selectAllFiltered(ids) {
    set({ selectedIds: ids });
  },

  clearSelection() {
    set({ selectedIds: [] });
  },

  async importFiles() {
    if (!isTauriRuntime()) return 0;
    const paths = await tauriService.pickImageFiles();
    if (paths.length === 0) return 0;
    const imported = await tauriService.importAssets(paths);
    await get().load();
    return imported.length;
  },

  async importFolder() {
    if (!isTauriRuntime()) return 0;
    const dir = await tauriService.pickDirectory();
    if (!dir) return 0;
    const imported = await tauriService.importFolder(dir);
    await get().load();
    return imported.length;
  },
}));
