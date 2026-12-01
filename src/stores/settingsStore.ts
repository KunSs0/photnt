import { create } from "zustand";
import {
  DEFAULT_API_KEY_ACCOUNT,
  isTauriRuntime,
  tauriService,
} from "@/services/tauri";
import type { AppSettings } from "@/types/domain";

const DEFAULT_SETTINGS: AppSettings = {
  baseUrl: "https://api.openai.com/v1",
  model: "gpt-image-1",
  timeoutSecs: 600,
  capabilities: {
    supportsMask: true,
    supportsTransparent: false,
    supportsStream: false,
    maxReferenceImages: 16,
    sizes: ["auto", "1024x1024", "1536x1024", "1024x1536"],
    quality: ["low", "medium", "high", "auto"],
  },
  exportPreset: {
    format: "png",
    quality: 92,
    namingTemplate: "{session}_{seq}_{spec}",
    targetDir: null,
  },
};

interface SettingsState {
  settings: AppSettings;
  hasApiKey: boolean;
  loaded: boolean;
  saving: boolean;
  load: () => Promise<void>;
  save: (next: AppSettings, apiKey?: string) => Promise<void>;
}

export const useSettingsStore = create<SettingsState>((set) => ({
  settings: DEFAULT_SETTINGS,
  hasApiKey: false,
  loaded: false,
  saving: false,

  async load() {
    if (!isTauriRuntime()) {
      set({ loaded: true });
      return;
    }
    try {
      const [settings, hasApiKey] = await Promise.all([
        tauriService.getSettings(),
        tauriService.hasSecret(DEFAULT_API_KEY_ACCOUNT),
      ]);
      set({ settings, hasApiKey, loaded: true });
    } catch {
      set({ loaded: true });
    }
  },

  async save(next, apiKey) {
    set({ saving: true });
    try {
      if (isTauriRuntime()) {
        await tauriService.saveSettings(next);
        if (apiKey !== undefined) {
          await tauriService.setSecret(DEFAULT_API_KEY_ACCOUNT, apiKey);
        }
        const hasApiKey = await tauriService.hasSecret(DEFAULT_API_KEY_ACCOUNT);
        set({ settings: next, hasApiKey });
      } else {
        set({
          settings: next,
          hasApiKey: apiKey ? apiKey.trim().length > 0 : false,
        });
      }
    } finally {
      set({ saving: false });
    }
  },
}));
