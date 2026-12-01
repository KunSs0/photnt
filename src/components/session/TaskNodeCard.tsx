import { useState } from "react";
import {
  AlertCircle,
  BookmarkPlus,
  Check,
  Columns2,
  CornerDownRight,
  Download,
  GitBranch,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Paintbrush,
  RotateCw,
  Sparkles,
  Square,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { toAssetUrl } from "@/services/tauri";
import { useSettingsStore } from "@/stores/settingsStore";
import type { TaskNode } from "@/types/domain";

interface TaskNodeCardProps {
  node: TaskNode;
  compareBeforeSrc?: string | null;
  compareBeforeLabel?: string;
  progress?: { stage: string; percent: number };
  highlighted?: boolean;
  sessionLocked?: boolean;
  onJumpToNode: (nodeId: string) => void;
  onRemix: (node: TaskNode) => void;
  onRemixWithMask: (node: TaskNode) => void;
  onSaveToLibrary?: (node: TaskNode) => Promise<void>;
  onPromoteToBatch?: (node: TaskNode) => void;
  onRetry: (node: TaskNode) => void;
  onStop: () => void;
  onExport: (node: TaskNode) => void;
  onPreview: (src: string, label: string) => void;
  onCompare?: (params: {
    beforeSrc: string;
    afterSrc: string;
    beforeLabel: string;
    afterLabel: string;
    dimensions?: string;
  }) => void;
}

const STAGE_LABEL: Record<string, string> = {
  queued: "排队中",
  uploading: "上传素材与参数",
  generating: "AI 图像生成中",
  compositing: "后贴合成与落盘",
};

function formatLatency(ms: number | null | undefined): string {
  if (!ms || ms <= 0) return "—";
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatCost(usd: number | null | undefined): string {
  if (usd === null || usd === undefined) return "—";
  return `$${usd.toFixed(4)}`;
}

export function TaskNodeCard({
  node,
  compareBeforeSrc,
  compareBeforeLabel,
  progress,
  highlighted,
  sessionLocked,
  onJumpToNode,
  onRemix,
  onRemixWithMask,
  onSaveToLibrary,
  onPromoteToBatch,
  onRetry,
  onStop,
  onExport,
  onPreview,
  onCompare,
}: TaskNodeCardProps) {
  const [savingToLibrary, setSavingToLibrary] = useState(false);
  const [savedToLibrary, setSavedToLibrary] = useState(false);
  const retouchSkills = useSettingsStore((s) => s.retouchSkills);
  const appliedSkill = node.params.skillId
    ? (retouchSkills.find((s) => s.id === node.params.skillId) ?? null)
    : null;

  const isRunning = node.status === "running" || node.status === "queued";
  const isSucceeded = node.status === "succeeded" && Boolean(node.output);
  const isFailed = node.status === "failed";
  const isCanceled = node.status === "canceled";
  const canCompare = Boolean(
    compareBeforeSrc && isSucceeded && node.output && onCompare,
  );

  const handleOpenCompare = () => {
    if (!compareBeforeSrc || !node.output || !onCompare) return;
    onCompare({
      beforeSrc: compareBeforeSrc,
      afterSrc: toAssetUrl(node.output.path),
      beforeLabel: compareBeforeLabel ?? "原图",
      afterLabel: `节点 #${node.seq} 产出`,
      dimensions:
        node.output.width && node.output.height
          ? `${node.output.width}×${node.output.height}`
          : undefined,
    });
  };

  const statusBadge = () => {
    if (isRunning) {
      return (
        <Badge variant="running">
          <Loader2 className="h-3 w-3 animate-spin" />
          {STAGE_LABEL[progress?.stage ?? "running"] ?? "执行中"}
        </Badge>
      );
    }
    if (isSucceeded) return <Badge variant="success">已完成</Badge>;
    if (isFailed) return <Badge variant="danger">失败</Badge>;
    if (isCanceled) return <Badge variant="warning">已停止</Badge>;
    return <Badge>{node.status}</Badge>;
  };

  return (
    <article
      id={`task-node-${node.id}`}
      className={cn(
        "rounded-[8px] border bg-surface transition-colors",
        highlighted
          ? "border-primary ring-1 ring-[var(--ring-focus)]"
          : "border-border-default",
      )}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="rounded-[5px] bg-hover px-1.5 py-0.5 text-xs font-semibold text-fg-primary tabular-nums">
            #{node.seq}
          </span>

          {node.parentNodeId && node.parentSeq !== null && (
            <button
              type="button"
              onClick={() => onJumpToNode(node.parentNodeId!)}
              className="inline-flex items-center gap-1 rounded-[5px] border border-border-default bg-app px-2 py-0.5 text-[11px] text-fg-secondary transition-colors hover:border-border-strong hover:text-fg-primary cursor-pointer tabular-nums"
              title="定位至父节点"
            >
              <CornerDownRight className="h-3 w-3 text-fg-muted" />
              基于 #{node.parentSeq}
            </button>
          )}

          {node.hasMask && <Badge>局部蒙版</Badge>}

          {appliedSkill && (
            <Badge>
              <Sparkles className="h-3 w-3" />
              {appliedSkill.name}
            </Badge>
          )}

          {statusBadge()}
        </div>

        <div className="flex items-center gap-3 text-[11px] text-fg-muted tabular-nums">
          <span>{node.model}</span>
          <span>{node.params.size}</span>
          {node.output && (
            <>
              <span>
                {node.output.width}×{node.output.height}
              </span>
              <span>{formatLatency(node.output.latencyMs)}</span>
              <span>{formatCost(node.output.costUsd)}</span>
            </>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="space-y-3.5 p-4">
        {/* Input context */}
        <div className="space-y-2">
          {node.inputAssets.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {node.inputAssets.map((asset) => (
                <button
                  key={asset.id}
                  type="button"
                  onClick={() =>
                    onPreview(toAssetUrl(asset.path), asset.name)
                  }
                  className="group relative flex items-center gap-2 rounded-[6px] border border-border-default bg-app p-1 pr-2.5 text-left transition-colors hover:border-border-strong cursor-pointer"
                >
                  <img
                    src={toAssetUrl(asset.thumbPath)}
                    alt={asset.name}
                    className="h-8 w-8 rounded-[4px] object-cover bg-canvas"
                  />
                  <div className="max-w-36">
                    <div className="truncate text-[11px] font-medium text-fg-primary">
                      {asset.name}
                    </div>
                    <div className="text-[10px] text-fg-muted tabular-nums">
                      {asset.width}×{asset.height}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}

          <p className="whitespace-pre-wrap text-sm leading-relaxed text-fg-primary">
            {node.prompt}
          </p>
        </div>

        {/* Running state */}
        {isRunning && (
          <div className="rounded-[6px] border border-border-subtle bg-canvas p-4">
            <div className="mb-2.5 flex items-center justify-between text-xs">
              <span className="text-fg-secondary">
                {STAGE_LABEL[progress?.stage ?? "running"] ?? "正在执行任务…"}
              </span>
              <span className="text-fg-muted tabular-nums">
                {progress?.percent ?? 15}%
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-hover">
              <div
                className="h-full rounded-full bg-running transition-all duration-300"
                style={{ width: `${progress?.percent ?? 15}%` }}
              />
            </div>
            <div className="mt-3 flex justify-end">
              <Button variant="danger" size="sm" onClick={onStop}>
                <Square className="h-3 w-3 fill-current" />
                停止任务
              </Button>
            </div>
          </div>
        )}

        {/* Failed state */}
        {isFailed && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-danger/25 bg-danger/10 px-3 py-2.5 text-xs text-danger">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="space-y-0.5">
                <div className="font-medium">
                  执行失败{node.errorCode ? ` (${node.errorCode})` : ""}
                </div>
                <div className="text-danger/85">
                  {node.errorMessage || "上游返回未知错误"}
                </div>
              </div>
            </div>
            <Button
              variant="secondary"
              size="sm"
              disabled={sessionLocked}
              onClick={() => onRetry(node)}
            >
              <RotateCw className="h-3 w-3" />
              重试任务
            </Button>
          </div>
        )}

        {/* Canceled state */}
        {isCanceled && (
          <div className="flex items-center justify-between gap-2 rounded-[6px] border border-warning/25 bg-warning/10 px-3 py-2 text-xs text-warning">
            <span>该任务已由用户手动停止。</span>
            <Button
              variant="secondary"
              size="sm"
              disabled={sessionLocked}
              onClick={() => onRetry(node)}
            >
              <RotateCw className="h-3 w-3" />
              重新执行
            </Button>
          </div>
        )}

        {/* Succeeded output (strictly single image per node) */}
        {isSucceeded && node.output && (
          <div className="space-y-3">
            <div className="group relative flex justify-center overflow-hidden rounded-[6px] border border-border-subtle bg-canvas p-2 checkerboard">
              <img
                src={toAssetUrl(node.output.path)}
                alt={`节点 #${node.seq} 产出图`}
                onClick={() =>
                  onPreview(
                    toAssetUrl(node.output!.path),
                    `节点 #${node.seq} 成品图`,
                  )
                }
                className="max-h-[420px] w-auto max-w-full rounded-[4px] object-contain cursor-zoom-in"
              />
              <div className="absolute right-3 top-3 flex items-center gap-1.5 opacity-0 transition-opacity group-hover:opacity-100">
                {canCompare && (
                  <button
                    type="button"
                    onClick={handleOpenCompare}
                    className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-border-default bg-surface/90 px-2 text-[11px] font-medium text-fg-secondary hover:text-fg-primary cursor-pointer"
                    title="大屏 A/B 对比"
                  >
                    <Columns2 className="h-3.5 w-3.5" />
                    A/B 对比
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    onPreview(
                      toAssetUrl(node.output!.path),
                      `节点 #${node.seq} 成品图`,
                    )
                  }
                  className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] border border-border-default bg-surface/90 text-fg-secondary hover:text-fg-primary cursor-pointer"
                  title="放大预览"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[11px] text-fg-muted">
                <ImageIcon className="h-3.5 w-3.5" />
                <span>单图成品 · 原图只读保留</span>
                {canCompare && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={handleOpenCompare}
                    className="h-6 px-2 text-[11px]"
                    title="打开全屏 A/B 对比（支持卷帘与并排缩放）"
                  >
                    <Columns2 className="h-3 w-3" />
                    大屏 A/B 对比
                  </Button>
                )}
              </div>

              <div className="flex items-center gap-2">
                {onPromoteToBatch && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => onPromoteToBatch(node)}
                    title="将此节点提示词带入批量生产矩阵"
                  >
                    发起批量
                  </Button>
                )}
                {onSaveToLibrary && (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={savingToLibrary}
                    onClick={async () => {
                      setSavingToLibrary(true);
                      try {
                        await onSaveToLibrary(node);
                        setSavedToLibrary(true);
                      } finally {
                        setSavingToLibrary(false);
                      }
                    }}
                    title="将该成品图保存到素材库，后续可在提示词中用 @ 引用"
                  >
                    {savingToLibrary ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : savedToLibrary ? (
                      <Check className="h-3.5 w-3.5 text-success" />
                    ) : (
                      <BookmarkPlus className="h-3.5 w-3.5" />
                    )}
                    {savedToLibrary ? "已入库" : "加入素材库"}
                  </Button>
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => onExport(node)}
                >
                  <Download className="h-3.5 w-3.5" />
                  规格导出
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={sessionLocked}
                  onClick={() => onRemixWithMask(node)}
                  title="基于此成品图打开蒙版画布局部再改"
                >
                  <Paintbrush className="h-3.5 w-3.5" />
                  涂蒙版再改
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={sessionLocked}
                  onClick={() => onRemix(node)}
                  title={
                    sessionLocked
                      ? "当前会话有任务运行中，完成后可发起二次创作"
                      : "基于此节点产出图发起二次创作"
                  }
                >
                  <GitBranch className="h-3.5 w-3.5" />
                  基于此节点二次创作
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </article>
  );
}
