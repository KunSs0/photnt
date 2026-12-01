import { create } from "zustand";
import { isTauriRuntime, tauriService } from "@/services/tauri";
import {
  READY_SERVICE_STATUS,
  useSettingsStore,
} from "@/stores/settingsStore";
import type {
  AuthLoginOutcome,
  AuthUser,
  PublicSiteSettings,
} from "@/types/domain";

const DEFAULT_PUBLIC_SETTINGS: PublicSiteSettings = {
  registrationEnabled: true,
  emailVerifyEnabled: false,
  invitationCodeEnabled: false,
  totpEnabled: false,
  siteName: null,
  apiBaseUrl: null,
};

interface Pending2Fa {
  tempToken: string;
  emailMasked: string;
  serverUrl?: string;
}

interface AuthState {
  user: AuthUser | null;
  checked: boolean;
  submitting: boolean;
  publicSettings: PublicSiteSettings;
  pending2Fa: Pending2Fa | null;

  hydrate: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  loadPublicSettings: (serverUrl?: string) => Promise<PublicSiteSettings>;
  register: (params: {
    serverUrl?: string;
    email: string;
    password: string;
    invitationCode?: string;
  }) => Promise<AuthLoginOutcome>;
  login: (params: {
    serverUrl?: string;
    email: string;
    password: string;
  }) => Promise<AuthLoginOutcome>;
  verify2Fa: (totpCode: string) => Promise<AuthLoginOutcome>;
  cancel2Fa: () => void;
  logout: () => Promise<void>;
}

const previewAccounts = new Map<string, { password: string; user: AuthUser }>();

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  checked: false,
  submitting: false,
  publicSettings: DEFAULT_PUBLIC_SETTINGS,
  pending2Fa: null,

  async hydrate() {
    if (!isTauriRuntime()) {
      set({ checked: true });
      return;
    }
    try {
      const user = await tauriService.getCurrentUser();
      set({ user, checked: true });
      if (!user) {
        void get().loadPublicSettings();
      }
    } catch {
      set({ user: null, checked: true });
    }
  },

  async refreshProfile() {
    if (!isTauriRuntime()) return;
    try {
      const user = await tauriService.getCurrentUser();
      set({ user });
    } catch {
      // keep existing state on transient error
    }
  },

  async loadPublicSettings(serverUrl) {
    if (!isTauriRuntime()) {
      return DEFAULT_PUBLIC_SETTINGS;
    }
    try {
      const cfg = await tauriService.getPublicSiteSettings(serverUrl);
      set({ publicSettings: cfg });
      return cfg;
    } catch {
      set({ publicSettings: DEFAULT_PUBLIC_SETTINGS });
      return DEFAULT_PUBLIC_SETTINGS;
    }
  },

  async register({ serverUrl, email, password, invitationCode }) {
    set({ submitting: true });
    try {
      const cleanEmail = email.trim();
      if (!isTauriRuntime()) {
        if (cleanEmail.length < 3 || cleanEmail.length > 64) {
          throw new Error("账号/邮箱长度不合法");
        }
        if (password.length < 6) {
          throw new Error("密码长度需至少 6 位");
        }
        if (previewAccounts.has(cleanEmail)) {
          throw new Error("该账号/邮箱已注册，请直接切换登录");
        }
        const user: AuthUser = {
          id: `preview-user-${Date.now()}`,
          email: cleanEmail,
          username: cleanEmail,
          role: "user",
          balance: 0,
          frozenBalance: 0,
          concurrency: 2,
          status: "active",
          createdAt: Date.now(),
          authMode: "local",
        };
        previewAccounts.set(cleanEmail, { password, user });
        set({ user, checked: true, pending2Fa: null });
        return {
          requires2fa: false,
          tempToken: null,
          userEmailMasked: null,
          user,
          keyProvisioned: false,
          serviceStatus: READY_SERVICE_STATUS,
        };
      }

      const outcome = await tauriService.registerUser({
        serverUrl: serverUrl?.trim() ?? null,
        email: cleanEmail,
        password,
        invitationCode: invitationCode?.trim() || null,
      });
      useSettingsStore.getState().setServiceStatus(outcome.serviceStatus);
      if (outcome.user) {
        set({ user: outcome.user, checked: true, pending2Fa: null });
      }
      return outcome;
    } finally {
      set({ submitting: false });
    }
  },

  async login({ serverUrl, email, password }) {
    set({ submitting: true });
    try {
      const cleanEmail = email.trim();
      if (!isTauriRuntime()) {
        const found = previewAccounts.get(cleanEmail);
        if (!found || found.password !== password) {
          throw new Error("邮箱或密码错误");
        }
        set({ user: found.user, checked: true, pending2Fa: null });
        return {
          requires2fa: false,
          tempToken: null,
          userEmailMasked: null,
          user: found.user,
          keyProvisioned: false,
          serviceStatus: READY_SERVICE_STATUS,
        };
      }

      const outcome = await tauriService.loginUser({
        serverUrl: serverUrl?.trim() ?? null,
        email: cleanEmail,
        password,
      });
      if (outcome.requires2fa && outcome.tempToken) {
        set({
          pending2Fa: {
            tempToken: outcome.tempToken,
            emailMasked: outcome.userEmailMasked ?? cleanEmail,
            serverUrl: serverUrl?.trim() || undefined,
          },
        });
      } else if (outcome.user) {
        useSettingsStore.getState().setServiceStatus(outcome.serviceStatus);
        set({ user: outcome.user, checked: true, pending2Fa: null });
      }
      return outcome;
    } finally {
      set({ submitting: false });
    }
  },

  async verify2Fa(totpCode) {
    const pending = get().pending2Fa;
    if (!pending) {
      throw new Error("2FA 会话已失效，请重新登录");
    }
    set({ submitting: true });
    try {
      const outcome = await tauriService.login2Fa({
        serverUrl: pending.serverUrl ?? null,
        tempToken: pending.tempToken,
        totpCode: totpCode.trim(),
      });
      useSettingsStore.getState().setServiceStatus(outcome.serviceStatus);
      if (outcome.user) {
        set({ user: outcome.user, checked: true, pending2Fa: null });
      }
      return outcome;
    } finally {
      set({ submitting: false });
    }
  },

  cancel2Fa() {
    set({ pending2Fa: null });
  },

  async logout() {
    if (isTauriRuntime()) {
      await tauriService.logoutUser();
    }
    useSettingsStore.getState().resetServiceState();
    set({ user: null, pending2Fa: null });
  },
}));
