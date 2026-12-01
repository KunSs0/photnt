import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  buildExportFileName,
  DELIVERY_SPECS,
} from "@/services/spec/exportSpecs";
import { isTauriRuntime, tauriService } from "@/services/tauri";
import type { TaskNode } from "@/types/domain";

interface ExportDialogProps {
  node: TaskNode | null;
  sessionTitle: string;
  onClose: () => void;
}

export function ExportDialog({
  node,
  sessionTitle,
  onClose,
}: ExportDialogProps) {
  const [specId, setSpecId] = useState("original");
  const [customW, setCustomW] = useState("1024");
  const [customH, setCustomH] = useState("1024");
  const [fitMode, setFitMode] = useState<"cover" | "contain">("cover");
  const [format, setFormat] = useState<"png" | "jpg" | "webp">("png");
  const [quality, setQuality] = useState(92);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (node) {
      setSpecId("original");
      setFormat("png");
      setQuality(92);
      setFitMode("cover");
    }
  }, [node]);

  if (!node || !node.output) return null;

  const selectedSpec =
    DELIVERY_SPECS.find((s) => s.id === specId) ?? DELIVERY_SPECS[0];
  const suggestedName = buildExportFileName({
    sessionTitle,
    seq: node.seq,
    specId,
    format,
  });

  const handleExport = async () => {
    if (!isTauriRuntime()) {
      toast.info("浏览器预览模式下不支持本地落盘导出，请使用桌面端运行");
      return;
    }
    setExporting(true);
    try {
      const destPath = await tauriService.pickExportPath(suggestedName, format);
      if (!destPath) return;

      const width =
        specId === "custom"
          ? Math.max(16, Number(customW) || 1024)
          : selectedSpec.width;
      const height =
        specId === "custom"
          ? Math.max(16, Number(customH) || 1024)
          : selectedSpec.height;

      const savedPath = await tauriService.exportImage({
        nodeId: node.id,
        destPath,
        width,
        height,
        fitMode,
        format,
        quality,
      });
      toast.success(`已规格化导出至 ${savedPath}`);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
    }
  };

  return (
    <Dialog open={Boolean(node)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={`规格化导出 · 节点 #${node.seq}`}
        description={`源图分辨率 ${node.output.width}×${node.output.height}；重名时自动追加序号，绝不覆盖已有文件。`}
      >
        <div className="space-y-4">
          {/* Spec selector */}
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-fg-secondary">
              交付规格
            </label>
            <div className="grid grid-cols-2 gap-2">
              {DELIVERY_SPECS.map((spec) => {
                const active = spec.id === specId;
                return (
                  <button
                    key={spec.id}
                    type="button"
                    onClick={() => setSpecId(spec.id)}
                    className={`rounded-[6px] border px-3 py-2 text-left transition-colors cursor-pointer ${
                      active
                        ? "border-primary bg-active text-fg-primary"
                        : "border-border-default bg-app text-fg-secondary hover:border-border-strong"
                    }`}
                  >
                    <div className="text-xs font-medium">{spec.label}</div>
                    <div className="mt-0.5 text-[10px] text-fg-muted">
                      {spec.description}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Custom dimensions */}
          {specId === "custom" && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-xs text-fg-secondary">
                  宽度 (px)
                </label>
                <Input
                  type="number"
                  min={16}
                  max={8192}
                  value={customW}
                  onChange={(e) => setCustomW(e.target.value)}
                  className="tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs text-fg-secondary">
                  高度 (px)
                </label>
                <Input
                  type="number"
                  min={16}
                  max={8192}
                  value={customH}
                  onChange={(e) => setCustomH(e.target.value)}
                  className="tabular-nums"
                />
              </div>
            </div>
          )}

          {/* Fit mode & Format */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="block text-xs text-fg-secondary">
                输出格式
              </label>
              <select
                value={format}
                onChange={(e) =>
                  setFormat(e.target.value as "png" | "jpg" | "webp")
                }
                className="h-8 w-full rounded-[6px] border border-border-default bg-hover px-2.5 text-xs text-fg-primary focus:border-border-strong focus:outline-none"
              >
                <option value="png" className="bg-surface">
                  PNG（无损 / 透明通道）
                </option>
                <option value="jpg" className="bg-surface">
                  JPG（体积小 / 电商通用）
                </option>
                <option value="webp" className="bg-surface">
                  WebP（高压缩比）
                </option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-xs text-fg-secondary">
                缩放适配方式
              </label>
              <select
                disabled={specId === "original"}
                value={fitMode}
                onChange={(e) =>
                  setFitMode(e.target.value as "cover" | "contain")
                }
                className="h-8 w-full rounded-[6px] border border-border-default bg-hover px-2.5 text-xs text-fg-primary focus:border-border-strong focus:outline-none disabled:opacity-45"
              >
                <option value="cover" className="bg-surface">
                  居中裁切铺满（严格命中目标尺寸）
                </option>
                <option value="contain" className="bg-surface">
                  等比完整保留（不裁切画面）
                </option>
              </select>
            </div>
          </div>

          {format !== "png" && (
            <div className="space-y-1">
              <div className="flex justify-between text-xs text-fg-secondary">
                <span>压缩质量</span>
                <span className="tabular-nums text-fg-muted">{quality}%</span>
              </div>
              <input
                type="range"
                min={50}
                max={100}
                value={quality}
                onChange={(e) => setQuality(Number(e.target.value))}
                className="w-full accent-[#f4f4f5]"
              />
            </div>
          )}

          <div className="rounded-[6px] border border-border-subtle bg-app px-3 py-2 text-[11px] text-fg-muted">
            默认文件名：
            <span className="ml-1 font-medium text-fg-primary">
              {suggestedName}
            </span>
          </div>

          <div className="flex justify-end gap-2 border-t border-border-subtle pt-3">
            <Button variant="ghost" onClick={onClose}>
              取消
            </Button>
            <Button
              variant="primary"
              disabled={exporting}
              onClick={() => void handleExport()}
            >
              <Download className="h-3.5 w-3.5" />
              {exporting ? "导出中…" : "选择目录并导出"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
