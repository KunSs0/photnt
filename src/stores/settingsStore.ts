import { create } from "zustand";
import {
  DEFAULT_API_KEY_ACCOUNT,
  isTauriRuntime,
  tauriService,
} from "@/services/tauri";
import type {
  AppSettings,
  RetouchSkill,
  SubServiceModelItem,
  SubServiceModelsResponse,
  SubServiceStatus,
} from "@/types/domain";

export const READY_SERVICE_STATUS: SubServiceStatus = {
  available: true,
  readOnly: false,
  state: "ready",
  message: null,
};

const DEFAULT_SETTINGS: AppSettings = {
  authBaseUrl: "",
  baseUrl: "",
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
  /** 实时子服务状态（不持久化） */
  serviceStatus: SubServiceStatus;
  /** 实时模型白名单列表（不持久化） */
  availableModels: SubServiceModelItem[];
  loadingModels: boolean;
  /** 内置专业修图 Skill 列表 */
  retouchSkills: RetouchSkill[];

  load: () => Promise<void>;
  save: (next: AppSettings, apiKey?: string) => Promise<void>;
  setServiceStatus: (status: SubServiceStatus) => void;
  resetServiceState: () => void;
  refreshServiceModels: () => Promise<SubServiceModelsResponse>;
  selectModel: (modelId: string) => Promise<void>;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: DEFAULT_SETTINGS,
  hasApiKey: false,
  loaded: false,
  saving: false,
  serviceStatus: READY_SERVICE_STATUS,
  availableModels: [],
  loadingModels: false,
  retouchSkills: [],

  async load() {
    if (!isTauriRuntime()) {
      set({ loaded: true });
      return;
    }
    try {
      const [settings, hasApiKey, serviceStatus, retouchSkills] =
        await Promise.all([
          tauriService.getSettings(),
          tauriService.hasSecret(DEFAULT_API_KEY_ACCOUNT),
          tauriService.getSubServiceStatus(),
          tauriService.listRetouchSkills().catch(() => []),
        ]);
      set({ settings, hasApiKey, serviceStatus, retouchSkills, loaded: true });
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

  setServiceStatus(status) {
    set({ serviceStatus: status });
  },

  resetServiceState() {
    set({
      hasApiKey: false,
      availableModels: [],
      loadingModels: false,
      serviceStatus: {
        available: false,
        readOnly: false,
        state: "unauthenticated",
        message: "请先登录账号",
      },
    });
  },

  async refreshServiceModels() {
    if (!isTauriRuntime()) {
      return { status: get().serviceStatus, models: get().availableModels };
    }
    set({ loadingModels: true });
    try {
      const res = await tauriService.fetchSubServiceModels();
      const hasApiKey = await tauriService
        .hasSecret(DEFAULT_API_KEY_ACCOUNT)
        .catch(() => get().hasApiKey);

      set((state) => {
        let nextSettings = state.settings;
        if (
          res.models.length > 0 &&
          !res.models.some((m) => m.id === state.settings.model)
        ) {
          nextSettings = { ...state.settings, model: res.models[0].id };
        }
        return {
          serviceStatus: res.status,
          availableModels: res.models,
          hasApiKey,
          settings: nextSettings,
        };
      });
      return res;
    } catch {
      const fallback: SubServiceStatus = {
        available: false,
        readOnly: false,
        state: "unavailable",
        message: "服务暂不可用，请稍后重试",
      };
      set({ serviceStatus: fallback, availableModels: [] });
      return { status: fallback, models: [] };
    } finally {
      set({ loadingModels: false });
    }
  },

  async selectModel(modelId) {
    const trimmed = modelId.trim();
    if (!trimmed) return;
    const next: AppSettings = { ...get().settings, model: trimmed };
    set({ settings: next });
    if (isTauriRuntime()) {
      await tauriService.saveSettings(next);
    }
  },
}));
