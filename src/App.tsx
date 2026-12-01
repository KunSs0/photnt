import { useEffect, useState } from "react";
import { Toaster, toast } from "sonner";
import {
  SessionSidebar,
  type AppRoute,
} from "@/components/session/SessionSidebar";
import { SettingsDialog } from "@/components/settings/SettingsDialog";
import { AuthPage } from "@/routes/AuthPage";
import { BatchPage } from "@/routes/BatchPage";
import { LibraryPage } from "@/routes/LibraryPage";
import { QueuePage } from "@/routes/QueuePage";
import { SessionsPage } from "@/routes/SessionsPage";
import { isTauriRuntime, tauriService } from "@/services/tauri";
import { useAuthStore } from "@/stores/authStore";
import { useSessionStore } from "@/stores/sessionStore";
import { useSettingsStore } from "@/stores/settingsStore";
import type { Asset } from "@/types/domain";

export function App() {
  const [route, setRoute] = useState<AppRoute>("sessions");
  const [settingsOpen, setSettingsOpen] = useState(false);

  const user = useAuthStore((s) => s.user);
  const authChecked = useAuthStore((s) => s.checked);
  const hydrateAuth = useAuthStore((s) => s.hydrate);

  const bootstrap = useSessionStore((s) => s.bootstrap);
  const addInputAssets = useSessionStore((s) => s.addInputAssets);
  const handleProgress = useSessionStore((s) => s.handleProgress);
  const handleDone = useSessionStore((s) => s.handleDone);
  const handleError = useSessionStore((s) => s.handleError);
  const loadSettings = useSettingsStore((s) => s.load);
  const refreshServiceModels = useSettingsStore((s) => s.refreshServiceModels);

  useEffect(() => {
    void hydrateAuth();
  }, [hydrateAuth]);

  useEffect(() => {
    if (!user) return;
    void loadSettings();
    void refreshServiceModels();
    void bootstrap();

    if (!isTauriRuntime()) return;
    let unlistenAll: Array<() => void> = [];
    void Promise.all([
      tauriService.onJobProgress(handleProgress),
      tauriService.onJobDone((ev) => {
        handleDone(ev);
        toast.success(`节点 #${ev.node.seq} 已完成`);
      }),
      tauriService.onJobError((ev) => {
        handleError(ev);
        toast.error(ev.message);
      }),
    ]).then((fns) => {
      unlistenAll = fns;
    });

    return () => {
      unlistenAll.forEach((fn) => fn());
    };
  }, [
    user,
    bootstrap,
    handleDone,
    handleError,
    handleProgress,
    loadSettings,
    refreshServiceModels,
  ]);

  const handleSendAssetsToSession = (assets: Asset[]) => {
    addInputAssets(assets);
    setRoute("sessions");
    toast.info(`已将 ${assets.length} 张素材送入当前会话输入台`);
  };

  return (
    <>
      {!authChecked ? (
        <div className="flex h-full w-full items-center justify-center bg-app text-xs text-fg-muted">
          正在启动 Photnt…
        </div>
      ) : !user ? (
        <AuthPage />
      ) : (
        <div className="flex h-full w-full overflow-hidden bg-app text-fg-primary">
          <SessionSidebar
            activeRoute={route}
            onNavigate={setRoute}
            onOpenSettings={() => setSettingsOpen(true)}
          />

          {route === "sessions" && <SessionsPage />}
          {route === "library" && (
            <LibraryPage onSendToSession={handleSendAssetsToSession} />
          )}
          {route === "batch" && <BatchPage />}
          {route === "queue" && <QueuePage />}

          <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
        </div>
      )}

      <Toaster
        theme="dark"
        position="top-right"
        toastOptions={{
          style: {
            background: "var(--bg-elevated)",
            border: "1px solid var(--border-default)",
            color: "var(--text-primary)",
            fontSize: "12px",
          },
        }}
      />
    </>
  );
}

export default App;
