import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  Eraser,
  Paintbrush,
  RotateCcw,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { toast } from "sonner";
import {
  brushPixelsToNorm,
  clientToNormalized,
  renderExportAlphaMask,
  renderPreviewMask,
  type MaskStroke,
} from "@/components/mask/maskGeometry";
import { Button } from "@/components/ui/button";
import { useMaskStore } from "@/stores/maskStore";

export function MaskModal() {
  const open = useMaskStore((s) => s.open);
  const target = useMaskStore((s) => s.target);
  const strokes = useMaskStore((s) => s.strokes);
  const tool = useMaskStore((s) => s.tool);
  const brushSizePx = useMaskStore((s) => s.brushSizePx);
  const overlayTone = useMaskStore((s) => s.overlayTone);

  const closeMaskEditor = useMaskStore((s) => s.closeMaskEditor);
  const setTool = useMaskStore((s) => s.setTool);
  const setBrushSizePx = useMaskStore((s) => s.setBrushSizePx);
  const toggleOverlayTone = useMaskStore((s) => s.toggleOverlayTone);
  const pushStroke = useMaskStore((s) => s.pushStroke);
  const undoStroke = useMaskStore((s) => s.undoStroke);
  const clearStrokes = useMaskStore((s) => s.clearStrokes);
  const confirmMask = useMaskStore((s) => s.confirmMask);

  const [zoom, setZoom] = useState(1);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({
    w: target?.width || 1024,
    h: target?.height || 1024,
  });
  const [activeStroke, setActiveStroke] = useState<MaskStroke | null>(null);
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [exporting, setExporting] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeStrokeRef = useRef<MaskStroke | null>(null);

  useEffect(() => {
    if (open && target) {
      setZoom(1);
      setNaturalSize({
        w: target.width || 1024,
        h: target.height || 1024,
      });
    }
  }, [open, target]);

  // Redraw preview canvas whenever strokes / activeStroke / overlayTone change
  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const all = activeStroke ? [...strokes, activeStroke] : strokes;
    renderPreviewMask(ctx, canvas.width, canvas.height, all, overlayTone);
  }, [open, strokes, activeStroke, overlayTone, naturalSize]);

  // Keyboard shortcuts: B brush, E eraser, [ / ] size, Ctrl/Cmd+Z undo, Esc close
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeMaskEditor();
      } else if (e.key === "b" || e.key === "B") {
        setTool("brush");
      } else if (e.key === "e" || e.key === "E") {
        setTool("eraser");
      } else if (e.key === "[") {
        setBrushSizePx(brushSizePx - 6);
      } else if (e.key === "]") {
        setBrushSizePx(brushSizePx + 6);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        undoStroke();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    open,
    brushSizePx,
    closeMaskEditor,
    setBrushSizePx,
    setTool,
    undoStroke,
  ]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);
    const rect = canvas.getBoundingClientRect();
    const pt = clientToNormalized(e.clientX, e.clientY, rect);
    const nextStroke: MaskStroke = {
      tool,
      radiusNorm: brushPixelsToNorm(brushSizePx),
      points: [pt],
    };
    activeStrokeRef.current = nextStroke;
    setActiveStroke(nextStroke);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    setCursorPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });

    if (!activeStrokeRef.current) return;
    const pt = clientToNormalized(e.clientX, e.clientY, rect);
    const updated: MaskStroke = {
      ...activeStrokeRef.current,
      points: [...activeStrokeRef.current.points, pt],
    };
    activeStrokeRef.current = updated;
    setActiveStroke(updated);
  };

  const finishStroke = useCallback(() => {
    if (!activeStrokeRef.current) return;
    pushStroke(activeStrokeRef.current);
    activeStrokeRef.current = null;
    setActiveStroke(null);
  }, [pushStroke]);

  const handleConfirm = async () => {
    if (strokes.length === 0) {
      toast.info("尚未涂抹任何蒙版区域");
      return;
    }
    setExporting(true);
    try {
      const exportCanvas = document.createElement("canvas");
      exportCanvas.width = naturalSize.w;
      exportCanvas.height = naturalSize.h;
      const ectx = exportCanvas.getContext("2d");
      if (!ectx) throw new Error("无法创建导出画布上下文");

      renderExportAlphaMask(ectx, naturalSize.w, naturalSize.h, strokes);

      const blob = await new Promise<Blob | null>((resolve) =>
        exportCanvas.toBlob(resolve, "image/png"),
      );
      if (!blob) throw new Error("蒙版 PNG 导出失败");

      const bytes = Array.from(new Uint8Array(await blob.arrayBuffer()));
      const previewUrl = canvasRef.current?.toDataURL("image/png") ?? "";
      confirmMask(bytes, previewUrl);
      toast.success("蒙版已应用到本次任务输入");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
    }
  };

  if (!open || !target) return null;

  const displayBrushDiameter =
    canvasRef.current && naturalSize.w > 0
      ? brushPixelsToNorm(brushSizePx) *
        2 *
        Math.max(
          canvasRef.current.getBoundingClientRect().width,
          canvasRef.current.getBoundingClientRect().height,
        )
      : brushSizePx * 2;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-canvas/95 backdrop-blur-[2px] select-none">
      {/* Top toolbar */}
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-border-subtle bg-app px-4">
        <div className="flex items-center gap-3">
          <span className="text-sm font-semibold text-fg-primary">
            局部蒙版涂抹
          </span>
          <span className="max-w-64 truncate text-xs text-fg-muted">
            {target.imageLabel} · {naturalSize.w}×{naturalSize.h}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant={tool === "brush" ? "primary" : "secondary"}
            size="sm"
            onClick={() => setTool("brush")}
            title="画笔 (B)"
          >
            <Paintbrush className="h-3.5 w-3.5" />
            画笔 (B)
          </Button>
          <Button
            variant={tool === "eraser" ? "primary" : "secondary"}
            size="sm"
            onClick={() => setTool("eraser")}
            title="橡皮 (E)"
          >
            <Eraser className="h-3.5 w-3.5" />
            橡皮 (E)
          </Button>

          <div className="mx-1 h-4 w-px bg-border-default" />

          <label className="flex items-center gap-2 text-xs text-fg-secondary">
            <span>笔刷</span>
            <input
              type="range"
              min={4}
              max={140}
              value={brushSizePx}
              onChange={(e) => setBrushSizePx(Number(e.target.value))}
              className="w-24 accent-[#f4f4f5]"
            />
            <span className="w-8 text-right text-fg-muted tabular-nums">
              {brushSizePx}
            </span>
          </label>

          <div className="mx-1 h-4 w-px bg-border-default" />

          <Button
            variant="secondary"
            size="sm"
            onClick={toggleOverlayTone}
            title="防撞色切换"
          >
            <span
              className="h-2.5 w-2.5 rounded-full"
              style={{
                backgroundColor:
                  overlayTone === "cyan" ? "#22d3ee" : "#ef4444",
              }}
            />
            {overlayTone === "cyan" ? "青色预览" : "红色预览"}
          </Button>

          <Button
            variant="ghost"
            size="icon"
            disabled={strokes.length === 0}
            onClick={undoStroke}
            title="撤销 (Ctrl/Cmd+Z)"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            disabled={strokes.length === 0}
            onClick={clearStrokes}
            title="清空蒙版"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={closeMaskEditor}>
            <X className="h-3.5 w-3.5" />
            取消
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={strokes.length === 0 || exporting}
            onClick={() => void handleConfirm()}
          >
            <Check className="h-3.5 w-3.5" />
            {exporting ? "导出中…" : "确认蒙版"}
          </Button>
        </div>
      </header>

      {/* Canvas workspace */}
      <div className="relative flex flex-1 items-center justify-center overflow-auto p-6">
        <div
          className="relative inline-block overflow-hidden rounded-[6px] border border-border-default shadow-[0_12px_32px_rgba(0,0,0,0.45)] checkerboard"
          style={{
            transform: `scale(${zoom})`,
            transformOrigin: "center center",
          }}
        >
          <img
            src={target.imageSrc}
            alt={target.imageLabel}
            draggable={false}
            onLoad={(e) => {
              const img = e.currentTarget;
              if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                setNaturalSize({
                  w: img.naturalWidth,
                  h: img.naturalHeight,
                });
              }
            }}
            className="block max-h-[72vh] max-w-[82vw] object-contain pointer-events-none"
          />

          <canvas
            ref={canvasRef}
            width={naturalSize.w}
            height={naturalSize.h}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishStroke}
            onPointerCancel={finishStroke}
            onPointerLeave={() => setCursorPos(null)}
            className="absolute inset-0 h-full w-full cursor-none opacity-45 touch-none"
          />

          {/* Brush ring preview */}
          {cursorPos && (
            <div
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/85 shadow-[0_0_0_1px_rgba(0,0,0,0.6)]"
              style={{
                left: cursorPos.x,
                top: cursorPos.y,
                width: Math.max(6, displayBrushDiameter / zoom),
                height: Math.max(6, displayBrushDiameter / zoom),
              }}
            />
          )}
        </div>
      </div>

      {/* Bottom status / zoom bar */}
      <footer className="flex h-10 shrink-0 items-center justify-between border-t border-border-subtle bg-app px-4 text-[11px] text-fg-muted">
        <div>
          涂抹高亮区为 AI 重绘范围，未涂抹区默认通过 paste-back 保持原图像素 ·
          快捷键：B 画笔 / E 橡皮 / [ ] 调大小 / Ctrl+Z 撤销
        </div>
        <div className="flex items-center gap-1.5 tabular-nums">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))}
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </Button>
          <span className="w-11 text-center">{Math.round(zoom * 100)}%</span>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)))}
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </Button>
          <Button variant="ghost" size="icon" onClick={() => setZoom(1)}>
            <RotateCcw className="h-3 w-3" />
          </Button>
        </div>
      </footer>
    </div>
  );
}
