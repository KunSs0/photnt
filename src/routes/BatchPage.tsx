import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Download,
  Layers,
  Loader2,
  Pause,
  Play,
  Plus,
  RotateCw,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { CreateBatchDialog } from "@/components/batch/CreateBatchDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { isTauriRuntime, tauriService, toAssetUrl } from "@/services/tauri";
import { useBatchStore } from "@/stores/batchStore";

export function BatchPage() {
  const batches = useBatchStore((s) => s.batches);
  const activeBatchId = useBatchStore((s) => s.activeBatchId);
  const units = useBatchStore((s) => s.units);
  const draftSeed = useBatchStore((s) => s.draftSeed);
  const load = useBatchStore((s) => s.load);
  const selectBatch = useBatchStore((s) => s.selectBatch);
  const startBatch = useBatchStore((s) => s.startBatch);
  const pauseBatch = useBatchStore((s) => s.pauseBatch);
  const retryFailed = useBatchStore((s) => s.retryFailed);
  const deleteBatch = useBatchStore((s) => s.deleteBatch);
  const exportBatch = useBatchStore((s) => s.exportBatch);
  const handleBatchUpdate = useBatchStore((s) => s.handleBatchUpdate);

  const [createOpen, setCreateOpen] = useState(false);

  useEffect(() => {
    void load();
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | undefined;
    void tauriService
      .onBatchUpdate((ev) => {
        void handleBatchUpdate(ev);
        if (ev.reason === "COST_CAP_REACHED") {
          toast.warning(`批次「${ev.batch.name}」已触达成本熔断上限并自动暂停`);
        }
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      unlisten?.();
    };
  }, [load, handleBatchUpdate]);

  useEffect(() => {
    if (draftSeed) {
      setCreateOpen(true);
    }
  }, [draftSeed]);

  const activeBatch = batches.find((b) => b.id === activeBatchId) ?? null;

  const statusBadge = (status: string) => {
    switch (status) {
      case "running":
        return (
          <Badge variant="running">
            <Loader2 className="h-3 w-3 animate-spin" />
            运行中
          </Badge>
        );
      case "done":
      case "succeeded":
        return <Badge variant="success">已完成</Badge>;
      case "paused":
        return <Badge variant="warning">已暂停</Badge>;
      case "failed":
        return <Badge variant="danger">失败</Badge>;
      case "queued":
        return <Badge>排队中</Badge>;
      default:
        return <Badge>草稿</Badge>;
    }
  };

  const handleStart = async (id: string) => {
    try {
      await startBatch(id);
      toast.info("批次已启动（支持断点续跑，已成功项绝不重发）");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleExport = async (id: string) => {
    try {
      const res = await exportBatch(id);
      if (res) {
        toast.success(
          `已导出 ${res.exportedCount} 张成品并生成批次报告至 ${res.targetDir}`,
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const progressPct =
    activeBatch && activeBatch.total > 0
      ? Math.round(
          ((activeBatch.done + activeBatch.failed) / activeBatch.total) * 100,
        )
      : 0;

  const costPct =
    activeBatch && activeBatch.costCapUsd > 0
      ? Math.min(
          100,
          Math.round((activeBatch.spentCostUsd / activeBatch.costCapUsd) * 100),
        )
      : 0;

  return (
    <div className="flex h-full min-w-0 flex-1 overflow-hidden bg-canvas">
      {/* Batch list column */}
      <aside className="flex w-64 shrink-0 flex-col border-r border-border-subtle bg-app">
        <div className="flex h-12 items-center justify-between border-b border-border-subtle px-3.5">
          <span className="text-sm font-semibold text-fg-primary">生产批次</span>
          <Button
            variant="primary"
            size="sm"
            onClick={() => setCreateOpen(true)}
          >
            <Plus className="h-3.5 w-3.5" />
            新建
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {batches.length === 0 ? (
            <div className="px-3 py-8 text-center text-xs text-fg-muted">
              暂无批次，点击右上角「新建」展开生产矩阵
            </div>
          ) : (
            batches.map((b) => {
              const active = b.id === activeBatchId;
              return (
                <div
                  key={b.id}
                  onClick={() => void selectBatch(b.id)}
                  className={cn(
                    "group rounded-[6px] border p-2.5 transition-colors cursor-pointer",
                    active
                      ? "border-border-strong bg-active"
                      : "border-transparent bg-transparent hover:bg-hover",
                  )}
                >
                  <div className="flex h-5 items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium text-fg-primary">
                      {b.name}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void deleteBatch(b.id);
                      }}
                      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-fg-muted opacity-0 pointer-events-none transition-opacity hover:text-danger group-hover:opacity-100 group-hover:pointer-events-auto cursor-pointer"
                      title="删除批次"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[11px] tabular-nums">
                    {statusBadge(b.status)}
                    <span className="text-fg-muted">
                      {b.done}/{b.total} · ${b.spentCostUsd.toFixed(2)}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Active batch detail & unit grid */}
      <main className="flex min-w-0 flex-1 flex-col">
        {!activeBatch ? (
          <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
            <Layers className="mb-3 h-8 w-8 text-fg-muted" />
            <div className="text-sm font-medium text-fg-primary">
              选择左侧批次或新建批量生产矩阵
            </div>
            <p className="mt-1 max-w-md text-xs text-fg-muted">
              支持素材 × 模板 × 规格自动展开、并发闸门控制、成本熔断保护与崩溃断点续跑。
            </p>
            <Button
              variant="primary"
              size="md"
              className="mt-4"
              onClick={() => setCreateOpen(true)}
            >
              <Plus className="h-3.5 w-3.5" />
              新建生产批次
            </Button>
          </div>
        ) : (
          <>
            {/* Batch control bar */}
            <header className="shrink-0 space-y-3 border-b border-border-subtle bg-app px-5 py-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <h1 className="text-sm font-semibold text-fg-primary">
                    {activeBatch.name}
                  </h1>
                  {statusBadge(activeBatch.status)}
                  <span className="text-xs text-fg-muted tabular-nums">
                    成功 {activeBatch.done} · 失败 {activeBatch.failed} · 总计{" "}
                    {activeBatch.total}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  {activeBatch.status === "running" ? (
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => void pauseBatch(activeBatch.id)}
                    >
                      <Pause className="h-3.5 w-3.5" />
                      暂停批次
                    </Button>
                  ) : (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={activeBatch.done >= activeBatch.total}
                      onClick={() => void handleStart(activeBatch.id)}
                    >
                      <Play className="h-3.5 w-3.5" />
                      {activeBatch.status === "paused" ? "断点续跑" : "启动批次"}
                    </Button>
                  )}

                  {activeBatch.failed > 0 && activeBatch.status !== "running" && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void retryFailed(activeBatch.id)}
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                      重试失败项 ({activeBatch.failed})
                    </Button>
                  )}

                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={activeBatch.done === 0}
                    onClick={() => void handleExport(activeBatch.id)}
                  >
                    <Download className="h-3.5 w-3.5" />
                    整批导出 + 报告
                  </Button>
                </div>
              </div>

              {/* Progress + Cost cap gauge */}
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] tabular-nums">
                    <span className="text-fg-secondary">执行进度</span>
                    <span className="text-fg-muted">{progressPct}%</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-hover">
                    <div
                      className="h-full rounded-full bg-running transition-all"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] tabular-nums">
                    <span className="text-fg-secondary">成本熔断监控</span>
                    <span
                      className={
                        costPct >= 90 ? "text-warning font-medium" : "text-fg-muted"
                      }
                    >
                      已用 ${activeBatch.spentCostUsd.toFixed(3)} / 上限 $
                      {activeBatch.costCapUsd.toFixed(2)}
                    </span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-hover">
                    <div
                      className={cn(
                        "h-full rounded-full transition-all",
                        costPct >= 90 ? "bg-warning" : "bg-success",
                      )}
                      style={{ width: `${costPct}%` }}
                    />
                  </div>
                </div>
              </div>

              {activeBatch.pauseReason && activeBatch.status === "paused" && (
                <div className="flex items-center gap-2 rounded-[6px] border border-warning/30 bg-warning/10 px-3 py-1.5 text-xs text-warning">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {activeBatch.pauseReason === "COST_CAP_REACHED"
                      ? "已触发成本熔断上限，批次自动暂停；已完成的成品已安全落库，不会重复计费。"
                      : activeBatch.pauseReason === "RECOVERED_AFTER_RESTART"
                        ? "检测到上次未完成批次，已自动恢复未完成单元；点击「断点续跑」继续执行。"
                        : "批次已手动暂停，点击「断点续跑」可从断点继续。"}
                  </span>
                </div>
              )}
            </header>

            {/* Unit progress grid */}
            <section className="flex-1 overflow-y-auto p-5">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                {units.map((unit) => (
                  <div
                    key={unit.id}
                    className="flex flex-col rounded-[8px] border border-border-default bg-surface p-3"
                  >
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-hover px-1.5 py-0.5 text-[11px] font-semibold text-fg-primary tabular-nums">
                          #{unit.seq}
                        </span>
                        <Badge>{unit.specId}</Badge>
                      </div>
                      {statusBadge(unit.status)}
                    </div>

                    {unit.output ? (
                      <div className="mb-2.5 flex h-44 items-center justify-center overflow-hidden rounded-[6px] border border-border-subtle bg-canvas checkerboard">
                        <img
                          src={toAssetUrl(unit.output.path)}
                          alt={`Unit #${unit.seq}`}
                          className="h-full w-full object-contain"
                        />
                      </div>
                    ) : (
                      <div className="mb-2.5 flex h-24 items-center justify-center rounded-[6px] border border-border-subtle bg-canvas text-[11px] text-fg-muted">
                        {unit.status === "running"
                          ? "生成中…"
                          : unit.status === "failed"
                            ? unit.errorMessage || "执行失败"
                            : "等待调度"}
                      </div>
                    )}

                    <p className="line-clamp-2 text-xs text-fg-secondary">
                      {unit.prompt}
                    </p>

                    <div className="mt-2 flex items-center justify-between border-t border-border-subtle pt-2 text-[10px] text-fg-muted tabular-nums">
                      <span className="truncate max-w-36">
                        {unit.asset ? unit.asset.name : "纯文生图"}
                      </span>
                      <span>
                        {unit.output?.costUsd != null
                          ? `$${unit.output.costUsd.toFixed(3)}`
                          : "—"}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}
      </main>

      <CreateBatchDialog open={createOpen} onOpenChange={setCreateOpen} />
    </div>
  );
}
