import { useEffect, useRef, useState } from "react";
import { ImagePlus, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { ExportDialog } from "@/components/export/ExportDialog";
import { MaskModal } from "@/components/mask/MaskModal";
import {
  CompareModal,
  type CompareTarget,
} from "@/components/preview/CompareModal";
import { ComposerBar } from "@/components/session/ComposerBar";
import { TaskNodeCard } from "@/components/session/TaskNodeCard";
import { isTauriRuntime, tauriService, toAssetUrl } from "@/services/tauri";
import { sanitizeFilenameSegment } from "@/services/spec/exportSpecs";
import { useLibraryStore } from "@/stores/libraryStore";
import { useMaskStore } from "@/stores/maskStore";
import { useSessionStore } from "@/stores/sessionStore";
import { useSettingsStore } from "@/stores/settingsStore";
import type { TaskNode } from "@/types/domain";

interface SessionsPageProps {
  onPromoteNodeToBatch?: (node: TaskNode) => void;
}

export function SessionsPage({ onPromoteNodeToBatch }: SessionsPageProps) {
  const sessions = useSessionStore((s) => s.sessions);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const nodes = useSessionStore((s) => s.nodes);
  const progressByNodeId = useSessionStore((s) => s.progressByNodeId);
  const highlightedNodeId = useSessionStore((s) => s.highlightedNodeId);
  const startRemixFromNode = useSessionStore((s) => s.startRemixFromNode);
  const retryNode = useSessionStore((s) => s.retryNode);
  const stopActiveNode = useSessionStore((s) => s.stopActiveNode);
  const highlightNode = useSessionStore((s) => s.highlightNode);
  const attachDroppedPaths = useSessionStore((s) => s.attachDroppedPaths);
  const openMaskEditor = useMaskStore((s) => s.openMaskEditor);
  const clearConfirmedMask = useMaskStore((s) => s.clearConfirmedMask);
  const saveNodeOutputToLibrary = useLibraryStore((s) => s.saveNodeOutput);
  const serviceStatus = useSettingsStore((s) => s.serviceStatus);

  const [exportNode, setExportNode] = useState<TaskNode | null>(null);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [compareTarget, setCompareTarget] = useState<CompareTarget | null>(
    null,
  );
  const [preview, setPreview] = useState<{ src: string; label: string } | null>(
    null,
  );
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;
  const sessionLocked = nodes.some(
    (n) => n.status === "running" || n.status === "queued",
  );

  // Drag & drop listener for active session workstation
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | undefined;
    void tauriService
      .onFileDrop(
        (hover) => setDraggingFiles(hover),
        (paths) => {
          void attachDroppedPaths(paths).catch((err) => {
            toast.error(err instanceof Error ? err.message : String(err));
          });
        },
      )
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      unlisten?.();
    };
  }, [attachDroppedPaths]);

  // Auto-scroll to bottom whenever new node is appended
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [nodes.length]);

  const handleJumpToNode = (nodeId: string) => {
    const el = document.getElementById(`task-node-${nodeId}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      highlightNode(nodeId);
    }
  };

  const handleRemixWithMask = (target: TaskNode) => {
    if (!target.output) return;
    clearConfirmedMask();
    startRemixFromNode(target);
    openMaskEditor({
      imageSrc: toAssetUrl(target.output.path),
      imageLabel: `节点 #${target.seq} 成品图`,
      width: target.output.width || 1024,
      height: target.output.height || 1024,
    });
  };

  const handleRetry = async (target: TaskNode) => {
    if (!serviceStatus.available) {
      toast.error(serviceStatus.message ?? "服务暂不可用，请联系管理员");
      return;
    }
    try {
      await retryNode(target.id);
      toast.info(`已重新发起节点 #${target.seq} 的任务`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveToLibrary = async (target: TaskNode) => {
    try {
      const sessSlug = sanitizeFilenameSegment(
        activeSession?.title ?? "photnt",
      ).slice(0, 20);
      const customName = `${sessSlug}_#${target.seq}.png`;
      const asset = await saveNodeOutputToLibrary(target.id, customName);
      if (asset) {
        toast.success(`已加入素材库（${asset.name}），输入 @ 即可引用`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
      throw err;
    }
  };

  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  return (
    <main className="relative flex min-w-0 flex-1 flex-col bg-canvas">
      {/* Session top bar */}
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-border-subtle bg-app px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <h1 className="truncate text-sm font-semibold text-fg-primary">
            {activeSession?.title ?? "未命名会话"}
          </h1>
          <span className="rounded-[4px] bg-hover px-1.5 py-0.5 text-[11px] text-fg-muted tabular-nums">
            {nodes.length} 个节点
          </span>
        </div>
        <div className="flex items-center gap-3 text-xs text-fg-muted tabular-nums">
          <span>
            累计成本:{" "}
            {activeSession && activeSession.totalCostUsd > 0
              ? `$${activeSession.totalCostUsd.toFixed(4)}`
              : "—"}
          </span>
        </div>
      </header>

      {/* Task node stream (appended at bottom) */}
      <section className="flex-1 overflow-y-auto px-5 py-5">
        <div className="mx-auto max-w-4xl space-y-4">
          {nodes.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-[10px] border border-dashed border-border-default bg-surface/50 px-6 py-16 text-center">
              <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-[8px] border border-border-default bg-surface">
                <Sparkles className="h-4 w-4 text-fg-secondary" />
              </div>
              <p className="text-sm font-medium text-fg-primary">
                拖入图片并输入提示词，开始第一个任务节点
              </p>
              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-fg-muted">
                支持拖入多张参考图与局部涂蒙版，每次提交固定产出 1
                张成品图并追加在会话底部；完成后可 A/B
                对比、规格化导出，或基于任意已完成节点二次创作。
              </p>
            </div>
          ) : (
            nodes.map((node) => {
              const parentNode = node.parentNodeId
                ? nodeById.get(node.parentNodeId)
                : undefined;
              const compareBeforeSrc = parentNode?.output
                ? toAssetUrl(parentNode.output.path)
                : node.inputAssets[0]
                  ? toAssetUrl(node.inputAssets[0].path)
                  : null;
              const compareBeforeLabel = parentNode?.output
                ? `父节点 #${parentNode.seq}`
                : (node.inputAssets[0]?.name ?? "原图");

              return (
                <TaskNodeCard
                  key={node.id}
                  node={node}
                  compareBeforeSrc={compareBeforeSrc}
                  compareBeforeLabel={compareBeforeLabel}
                  progress={progressByNodeId[node.id]}
                  highlighted={highlightedNodeId === node.id}
                  sessionLocked={sessionLocked}
                  onJumpToNode={handleJumpToNode}
                  onRemix={(target) => {
                    clearConfirmedMask();
                    startRemixFromNode(target);
                    toast.info(`已载入节点 #${target.seq} 作为二次创作基准图`);
                  }}
                  onRemixWithMask={handleRemixWithMask}
                  onSaveToLibrary={handleSaveToLibrary}
                  onPromoteToBatch={onPromoteNodeToBatch}
                  onRetry={(target) => void handleRetry(target)}
                  onStop={() => void stopActiveNode()}
                  onExport={(target) => setExportNode(target)}
                  onPreview={(src, label) => setPreview({ src, label })}
                  onCompare={(target) => setCompareTarget(target)}
                />
              );
            })
          )}
          <div ref={bottomRef} />
        </div>
      </section>

      {/* Bottom composer bar */}
      <ComposerBar />

      {/* Drag & drop overlay */}
      {draggingFiles && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-black/70 backdrop-blur-[2px]">
          <div className="flex flex-col items-center gap-2 rounded-[10px] border border-border-strong bg-surface px-10 py-8">
            <ImagePlus className="h-7 w-7 text-fg-primary" />
            <div className="text-sm font-medium text-fg-primary">
              松手即可导入参考图到当前输入台
            </div>
            <div className="text-xs text-fg-muted">
              支持 PNG / JPG / WebP，单次最多 16 张
            </div>
          </div>
        </div>
      )}

      {/* Lightbox image preview */}
      {preview && (
        <div
          onClick={() => setPreview(null)}
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/85 p-8 backdrop-blur-[2px]"
        >
          <div className="mb-3 flex w-full max-w-5xl items-center justify-between text-xs text-fg-secondary">
            <span>{preview.label}</span>
            <button
              type="button"
              onClick={() => setPreview(null)}
              className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] border border-border-default bg-surface text-fg-primary hover:bg-hover cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <img
            src={preview.src}
            alt={preview.label}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[82vh] max-w-5xl rounded-[6px] border border-border-default object-contain"
          />
        </div>
      )}

      <CompareModal
        target={compareTarget}
        onClose={() => setCompareTarget(null)}
      />
      <MaskModal />
      <ExportDialog
        node={exportNode}
        sessionTitle={activeSession?.title ?? "photnt"}
        onClose={() => setExportNode(null)}
      />
    </main>
  );
}
