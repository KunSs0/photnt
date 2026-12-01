import { useEffect, useState } from "react";
import { Toaster, toast } from "sonner";
import {
  SessionSidebar,
  type AppRoute,
} from "@/components/session/SessionSidebar";
import { SettingsDialog } from "@/components/settings/SettingsDialog";
import { BatchPage } from "@/routes/BatchPage";
import { LibraryPage } from "@/routes/LibraryPage";
import { QueuePage } from "@/routes/QueuePage";
import { SessionsPage } from "@/routes/SessionsPage";
import { isTauriRuntime, tauriService } from "@/services/tauri";
import { useBatchStore } from "@/stores/batchStore";
import { useSessionStore } from "@/stores/sessionStore";
import { useSettingsStore } from "@/stores/settingsStore";
import type { Asset, TaskNode } from "@/types/domain";

export function App() {
  const [route, setRoute] = useState<AppRoute>("sessions");
  const [settingsOpen, setSettingsOpen] = useState(false);

  const bootstrap = useSessionStore((s) => s.bootstrap);
  const addInputAssets = useSessionStore((s) => s.addInputAssets);
  const handleProgress = useSessionStore((s) => s.handleProgress);
  const handleDone = useSessionStore((s) => s.handleDone);
  const handleError = useSessionStore((s) => s.handleError);
  const loadSettings = useSettingsStore((s) => s.load);
  const setDraftSeed = useBatchStore((s) => s.setDraftSeed);

  useEffect(() => {
    void loadSettings();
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
  }, [bootstrap, handleDone, handleError, handleProgress, loadSettings]);

  const handleSendAssetsToSession = (assets: Asset[]) => {
    addInputAssets(assets);
    setRoute("sessions");
    toast.info(`已将 ${assets.length} 张素材送入当前会话输入台`);
  };

  const handleStartBatchWithAssets = (assetIds: string[]) => {
    setDraftSeed({ assetIds });
    setRoute("batch");
  };

  const handlePromoteNodeToBatch = (node: TaskNode) => {
    setDraftSeed({
      name: `基于 #${node.seq} 批量生产`,
      promptTemplate: node.prompt,
      assetIds: node.inputAssets.map((a) => a.id),
    });
    setRoute("batch");
  };

  return (
    <div className="flex h-full w-full overflow-hidden bg-app text-fg-primary">
      <SessionSidebar
        activeRoute={route}
        onNavigate={setRoute}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      {route === "sessions" && (
        <SessionsPage onPromoteNodeToBatch={handlePromoteNodeToBatch} />
      )}
      {route === "library" && (
        <LibraryPage
          onSendToSession={handleSendAssetsToSession}
          onStartBatchWithAssets={handleStartBatchWithAssets}
        />
      )}
      {route === "batch" && <BatchPage />}
      {route === "queue" && <QueuePage />}

      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />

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
    </div>
  );
}

export default App;
