import { useCallback, useEffect, useRef, useState } from "react";
import {
  Columns2,
  Eye,
  GripVertical,
  Maximize,
  Minus,
  Plus,
  RotateCcw,
  SplitSquareHorizontal,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface CompareTarget {
  beforeSrc: string;
  afterSrc: string;
  beforeLabel: string;
  afterLabel: string;
  dimensions?: string;
}

interface CompareModalProps {
  target: CompareTarget | null;
  onClose: () => void;
}

type CompareViewMode = "split" | "side-by-side";

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4;

export function CompareModal({ target, onClose }: CompareModalProps) {
  const [viewMode, setViewMode] = useState<CompareViewMode>("split");
  const [ratio, setRatio] = useState(50);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [holdingOriginal, setHoldingOriginal] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const imageBoxRef = useRef<HTMLDivElement | null>(null);
  const dragModeRef = useRef<"none" | "split" | "pan">("none");
  const panStartRef = useRef({ clientX: 0, clientY: 0, panX: 0, panY: 0 });

  // Reset state when opening a new comparison target
  useEffect(() => {
    if (!target) return;
    setRatio(50);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setHoldingOriginal(false);
  }, [target]);

  const clampZoom = (next: number) =>
    Math.round(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next)) * 100) / 100;

  const resetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setRatio(50);
  }, []);

  // Keyboard shortcuts: Esc to close, Space to peek original, Left/Right to nudge slider, +/-/0 for zoom
  useEffect(() => {
    if (!target) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.code === "Space" && !e.repeat) {
        e.preventDefault();
        setHoldingOriginal(true);
        return;
      }
      if (viewMode === "split" && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 2;
        setRatio((r) =>
          Math.min(100, Math.max(0, r + (e.key === "ArrowRight" ? step : -step))),
        );
        return;
      }
      if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        setZoom((z) => clampZoom(z + 0.25));
        return;
      }
      if (e.key === "-") {
        e.preventDefault();
        setZoom((z) => {
          const next = clampZoom(z - 0.25);
          if (next <= 1) setPan({ x: 0, y: 0 });
          return next;
        });
        return;
      }
      if (e.key === "0") {
        e.preventDefault();
        resetView();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        e.preventDefault();
        setHoldingOriginal(false);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [target, viewMode, onClose, resetView]);

  if (!target) return null;

  const updateSplitFromClientX = (clientX: number) => {
    const box = imageBoxRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setRatio(Math.min(100, Math.max(0, pct)));
  };

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.15 : -0.15;
    setZoom((prev) => {
      const next = clampZoom(prev + delta);
      if (next <= 1) {
        setPan({ x: 0, y: 0 });
      }
      return next;
    });
  };

  const handleSplitPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const box = imageBoxRef.current;
    if (!box) return;

    const rect = box.getBoundingClientRect();
    const handleX = rect.left + (rect.width * ratio) / 100;
    const nearHandle = Math.abs(e.clientX - handleX) <= 24;

    e.currentTarget.setPointerCapture(e.pointerId);

    // At 100% (or zoomed out), dragging anywhere moves the split curtain;
    // When zoomed in (> 100%), dragging near the divider moves the curtain while dragging elsewhere pans.
    if (zoom <= 1 || nearHandle) {
      dragModeRef.current = "split";
      updateSplitFromClientX(e.clientX);
    } else {
      dragModeRef.current = "pan";
      panStartRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        panX: pan.x,
        panY: pan.y,
      };
    }
  };

  const handleSplitPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragModeRef.current === "split") {
      updateSplitFromClientX(e.clientX);
    } else if (dragModeRef.current === "pan") {
      const dx = e.clientX - panStartRef.current.clientX;
      const dy = e.clientY - panStartRef.current.clientY;
      setPan({
        x: panStartRef.current.panX + dx,
        y: panStartRef.current.panY + dy,
      });
    }
  };

  const handlePointerEnd = () => {
    dragModeRef.current = "none";
  };

  const handleSidePanDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || zoom <= 1) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragModeRef.current = "pan";
    panStartRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
  };

  const handleSidePanMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragModeRef.current !== "pan") return;
    const dx = e.clientX - panStartRef.current.clientX;
    const dy = e.clientY - panStartRef.current.clientY;
    setPan({
      x: panStartRef.current.panX + dx,
      y: panStartRef.current.panY + dy,
    });
  };

  const effectiveRatio = holdingOriginal ? 100 : ratio;
  const zoomPct = Math.round(zoom * 100);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="大屏 A/B 对比"
      className="fixed inset-0 z-50 flex h-screen w-screen flex-col bg-canvas text-fg-primary select-none"
    >
      {/* Top darkroom toolbar */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border-subtle bg-app px-4">
        <div className="flex min-w-0 items-center gap-2.5 text-xs">
          <span className="font-semibold text-fg-primary">大屏 A/B 对比</span>
          <span className="text-border-strong">|</span>
          <span className="truncate text-fg-secondary" title={target.beforeLabel}>
            A: {target.beforeLabel}
          </span>
          <span className="text-fg-muted">→</span>
          <span className="truncate font-medium text-fg-primary" title={target.afterLabel}>
            B: {target.afterLabel}
          </span>
          {target.dimensions && (
            <span className="rounded-[4px] bg-hover px-1.5 py-0.5 text-[11px] text-fg-muted tabular-nums">
              {target.dimensions}
            </span>
          )}
        </div>

        {/* Center view mode switcher */}
        <div className="flex items-center gap-2">
          <div className="flex items-center rounded-[6px] border border-border-default bg-surface p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("split")}
              className={cn(
                "inline-flex h-6 items-center gap-1.5 rounded-[4px] px-2.5 text-xs font-medium transition-colors cursor-pointer",
                viewMode === "split"
                  ? "bg-active text-fg-primary"
                  : "text-fg-secondary hover:text-fg-primary",
              )}
            >
              <SplitSquareHorizontal className="h-3.5 w-3.5" />
              卷帘对比
            </button>
            <button
              type="button"
              onClick={() => setViewMode("side-by-side")}
              className={cn(
                "inline-flex h-6 items-center gap-1.5 rounded-[4px] px-2.5 text-xs font-medium transition-colors cursor-pointer",
                viewMode === "side-by-side"
                  ? "bg-active text-fg-primary"
                  : "text-fg-secondary hover:text-fg-primary",
              )}
            >
              <Columns2 className="h-3.5 w-3.5" />
              左右并排
            </button>
          </div>

          {viewMode === "split" && (
            <Button
              variant={holdingOriginal ? "primary" : "secondary"}
              size="sm"
              onPointerDown={() => setHoldingOriginal(true)}
              onPointerUp={() => setHoldingOriginal(false)}
              onPointerLeave={() => setHoldingOriginal(false)}
              title="按住查看原图（快捷键 Space）"
            >
              <Eye className="h-3.5 w-3.5" />
              按住看原图
            </Button>
          )}
        </div>

        {/* Right zoom controls & close */}
        <div className="flex items-center gap-1.5">
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              setZoom((z) => {
                const next = clampZoom(z - 0.25);
                if (next <= 1) setPan({ x: 0, y: 0 });
                return next;
              })
            }
            disabled={zoom <= MIN_ZOOM}
            title="缩小 (-)"
            className="h-7 w-7 p-0"
          >
            <Minus className="h-3.5 w-3.5" />
          </Button>
          <span className="w-11 text-center text-xs text-fg-secondary tabular-nums">
            {zoomPct}%
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setZoom((z) => clampZoom(z + 0.25))}
            disabled={zoom >= MAX_ZOOM}
            title="放大 (+)"
            className="h-7 w-7 p-0"
          >
            <Plus className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={resetView}
            title="适应屏幕并重置 (0)"
            className="h-7 px-2 text-xs"
          >
            <Maximize className="h-3.5 w-3.5" />
            适应
          </Button>
          <span className="mx-1 h-4 w-px bg-border-subtle" />
          <Button
            variant="secondary"
            size="sm"
            onClick={onClose}
            title="关闭大屏对比 (Esc)"
          >
            <X className="h-3.5 w-3.5" />
            退出
          </Button>
        </div>
      </header>

      {/* Main full-viewport stage */}
      <div
        ref={stageRef}
        onWheel={handleWheel}
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4"
      >
        {viewMode === "split" ? (
          <div
            onPointerDown={handleSplitPointerDown}
            onPointerMove={handleSplitPointerMove}
            onPointerUp={handlePointerEnd}
            onPointerCancel={handlePointerEnd}
            className={cn(
              "relative flex h-full w-full items-center justify-center overflow-hidden touch-none",
              zoom > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-ew-resize",
            )}
          >
            <div
              ref={imageBoxRef}
              style={{
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                transformOrigin: "center center",
              }}
              className="relative inline-flex max-h-full max-w-full items-center justify-center overflow-hidden rounded-[6px] border border-border-default bg-app checkerboard shadow-[0_16px_48px_rgba(0,0,0,0.65)]"
            >
              {/* After (B) establishes the base natural aspect box */}
              <img
                src={target.afterSrc}
                alt={target.afterLabel}
                draggable={false}
                className="pointer-events-none block max-h-[calc(100vh-120px)] max-w-[calc(100vw-48px)] w-auto object-contain"
              />

              {/* Before (A) clipped horizontally */}
              <div
                className="pointer-events-none absolute inset-0 overflow-hidden"
                style={{ clipPath: `inset(0 ${100 - effectiveRatio}% 0 0)` }}
              >
                <img
                  src={target.beforeSrc}
                  alt={target.beforeLabel}
                  draggable={false}
                  className="h-full w-full object-contain"
                />
              </div>

              {/* Divider hairline & handle */}
              {!holdingOriginal && (
                <div
                  className="pointer-events-none absolute inset-y-0 w-px bg-white/90 shadow-[0_0_10px_rgba(0,0,0,0.85)]"
                  style={{ left: `${effectiveRatio}%` }}
                >
                  <div
                    style={{ transform: `translate(-50%, -50%) scale(${1 / zoom})` }}
                    className="absolute left-1/2 top-1/2 flex h-9 w-9 items-center justify-center rounded-full border border-border-strong bg-surface/95 text-fg-primary shadow-lg"
                  >
                    <GripVertical className="h-4 w-4" />
                  </div>
                </div>
              )}

              {/* Corner labels */}
              <span
                style={{ transform: `scale(${1 / zoom})`, transformOrigin: "top left" }}
                className="pointer-events-none absolute left-3 top-3 rounded-[5px] border border-border-default bg-app/85 px-2 py-0.5 text-[11px] font-medium text-fg-secondary backdrop-blur-[2px]"
              >
                A · {target.beforeLabel}
              </span>
              {!holdingOriginal && (
                <span
                  style={{ transform: `scale(${1 / zoom})`, transformOrigin: "top right" }}
                  className="pointer-events-none absolute right-3 top-3 rounded-[5px] border border-border-default bg-app/85 px-2 py-0.5 text-[11px] font-medium text-fg-primary backdrop-blur-[2px]"
                >
                  B · {target.afterLabel}
                </span>
              )}
            </div>
          </div>
        ) : (
          /* Side-by-side synchronized comparison */
          <div className="grid h-full w-full grid-cols-2 gap-3">
            {[
              { tag: "A", label: target.beforeLabel, src: target.beforeSrc },
              { tag: "B", label: target.afterLabel, src: target.afterSrc },
            ].map((pane) => (
              <div
                key={pane.tag}
                onPointerDown={handleSidePanDown}
                onPointerMove={handleSidePanMove}
                onPointerUp={handlePointerEnd}
                onPointerCancel={handlePointerEnd}
                className={cn(
                  "relative flex h-full w-full items-center justify-center overflow-hidden rounded-[8px] border border-border-default bg-app checkerboard touch-none",
                  zoom > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-default",
                )}
              >
                <span className="pointer-events-none absolute left-3 top-3 z-10 rounded-[5px] border border-border-default bg-app/85 px-2 py-0.5 text-[11px] font-medium text-fg-primary backdrop-blur-[2px]">
                  {pane.tag} · {pane.label}
                </span>
                <img
                  src={pane.src}
                  alt={pane.label}
                  draggable={false}
                  style={{
                    transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                    transformOrigin: "center center",
                  }}
                  className="pointer-events-none max-h-[calc(100vh-128px)] max-w-[calc(50vw-36px)] w-auto object-contain"
                />
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Bottom status & quick ratio bar */}
      <footer className="flex h-9 shrink-0 items-center justify-between border-t border-border-subtle bg-app px-4 text-[11px] text-fg-muted">
        <div className="flex items-center gap-2">
          {viewMode === "split" ? (
            <>
              <span className="tabular-nums">
                卷帘位置：A {Math.round(effectiveRatio)}% / B{" "}
                {100 - Math.round(effectiveRatio)}%
              </span>
              <span className="text-border-strong">·</span>
              <button
                type="button"
                onClick={() => setRatio(100)}
                className="rounded-[4px] px-1.5 py-0.5 hover:bg-hover hover:text-fg-primary cursor-pointer"
              >
                全看 A
              </button>
              <button
                type="button"
                onClick={() => setRatio(50)}
                className="rounded-[4px] px-1.5 py-0.5 hover:bg-hover hover:text-fg-primary cursor-pointer"
              >
                50 / 50
              </button>
              <button
                type="button"
                onClick={() => setRatio(0)}
                className="rounded-[4px] px-1.5 py-0.5 hover:bg-hover hover:text-fg-primary cursor-pointer"
              >
                全看 B
              </button>
            </>
          ) : (
            <span>双画布已开启同步缩放与同步平移</span>
          )}
          {zoom !== 1 && (
            <button
              type="button"
              onClick={resetView}
              className="ml-1 inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-fg-secondary hover:bg-hover hover:text-fg-primary cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" />
              重置视角
            </button>
          )}
        </div>

        <div className="hidden sm:flex items-center gap-3">
          <span>滚轮缩放</span>
          {viewMode === "split" && <span>按住 Space 看原图</span>}
          {viewMode === "split" && <span>←/→ 微调卷帘</span>}
          {zoom > 1 && <span>拖动画布平移</span>}
          <span>Esc 退出</span>
        </div>
      </footer>
    </div>
  );
}
