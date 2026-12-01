import { useEffect } from "react";
import {
  Layers,
  ListTodo,
  Loader2,
  MessageSquare,
  RefreshCw,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useQueueStore } from "@/stores/queueStore";
import type { NodeStatus } from "@/types/domain";

const FILTERS: Array<{ id: "all" | NodeStatus; label: string }> = [
  { id: "all", label: "全部" },
  { id: "running", label: "运行中" },
  { id: "queued", label: "排队中" },
  { id: "failed", label: "失败" },
  { id: "succeeded", label: "已完成" },
];

export function QueuePage() {
  const jobs = useQueueStore((s) => s.jobs);
  const statusFilter = useQueueStore((s) => s.statusFilter);
  const loading = useQueueStore((s) => s.loading);
  const load = useQueueStore((s) => s.load);
  const setStatusFilter = useQueueStore((s) => s.setStatusFilter);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered =
    statusFilter === "all"
      ? jobs
      : jobs.filter((j) => j.status === statusFilter);

  const renderStatus = (status: NodeStatus) => {
    switch (status) {
      case "running":
        return (
          <Badge variant="running">
            <Loader2 className="h-3 w-3 animate-spin" />
            运行中
          </Badge>
        );
      case "queued":
        return <Badge>排队中</Badge>;
      case "succeeded":
        return <Badge variant="success">已完成</Badge>;
      case "failed":
        return <Badge variant="danger">失败</Badge>;
      case "canceled":
        return <Badge variant="warning">已停止</Badge>;
    }
  };

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col bg-canvas">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-border-subtle bg-app px-5">
        <div className="flex items-center gap-2.5">
          <h1 className="text-sm font-semibold text-fg-primary">全局任务队列</h1>
          <span className="rounded-[4px] bg-hover px-1.5 py-0.5 text-[11px] text-fg-muted tabular-nums">
            共 {jobs.length} 条记录
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 rounded-[6px] border border-border-default bg-surface p-0.5">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setStatusFilter(f.id)}
                className={`rounded-[4px] px-2 py-1 text-[11px] transition-colors cursor-pointer ${
                  statusFilter === f.id
                    ? "bg-active text-fg-primary font-medium"
                    : "text-fg-secondary hover:text-fg-primary"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <Button
            variant="secondary"
            size="sm"
            disabled={loading}
            onClick={() => void load()}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            刷新
          </Button>
        </div>
      </header>

      <section className="flex-1 overflow-y-auto p-5">
        {filtered.length === 0 ? (
          <div className="mx-auto mt-10 flex max-w-md flex-col items-center rounded-[10px] border border-dashed border-border-default bg-surface/50 px-6 py-14 text-center">
            <ListTodo className="mb-3 h-7 w-7 text-fg-muted" />
            <div className="text-sm font-medium text-fg-primary">
              当前筛选下暂无任务记录
            </div>
            <p className="mt-1 text-xs text-fg-muted">
              会话单图节点与批量生产 unit 共用同一执行内核，所有任务状态、耗时与成本统一在此可追溯。
            </p>
          </div>
        ) : (
          <div className="mx-auto max-w-5xl overflow-hidden rounded-[8px] border border-border-default bg-surface">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border-subtle bg-app text-[11px] text-fg-secondary">
                  <th className="px-3.5 py-2.5 font-medium">来源</th>
                  <th className="px-3.5 py-2.5 font-medium">状态</th>
                  <th className="px-3.5 py-2.5 font-medium">提示词 / 错误信息</th>
                  <th className="px-3.5 py-2.5 font-medium">模型</th>
                  <th className="px-3.5 py-2.5 text-right font-medium">耗时</th>
                  <th className="px-3.5 py-2.5 text-right font-medium">成本</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {filtered.map((job) => (
                  <tr
                    key={job.id}
                    className="transition-colors hover:bg-hover/50"
                  >
                    <td className="px-3.5 py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1.5 text-fg-primary">
                        {job.kind === "batch" ? (
                          <Layers className="h-3.5 w-3.5 text-fg-muted" />
                        ) : (
                          <MessageSquare className="h-3.5 w-3.5 text-fg-muted" />
                        )}
                        <span className="max-w-36 truncate font-medium">
                          {job.parentTitle}
                        </span>
                        <span className="text-fg-muted tabular-nums">
                          #{job.seq}
                        </span>
                      </div>
                    </td>
                    <td className="px-3.5 py-2.5 whitespace-nowrap">
                      {renderStatus(job.status)}
                    </td>
                    <td className="max-w-md px-3.5 py-2.5">
                      <div className="truncate text-fg-primary">
                        {job.prompt}
                      </div>
                      {job.errorMessage && (
                        <div className="mt-0.5 truncate text-[11px] text-danger">
                          {job.errorCode ? `[${job.errorCode}] ` : ""}
                          {job.errorMessage}
                        </div>
                      )}
                    </td>
                    <td className="px-3.5 py-2.5 text-fg-muted whitespace-nowrap">
                      {job.model}
                    </td>
                    <td className="px-3.5 py-2.5 text-right text-fg-muted tabular-nums whitespace-nowrap">
                      {job.latencyMs ? `${(job.latencyMs / 1000).toFixed(1)}s` : "—"}
                    </td>
                    <td className="px-3.5 py-2.5 text-right text-fg-muted tabular-nums whitespace-nowrap">
                      {job.costUsd != null ? `$${job.costUsd.toFixed(4)}` : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
