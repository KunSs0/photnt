import { useRef, useState } from "react";
import { GripVertical } from "lucide-react";

interface BeforeAfterProps {
  beforeSrc: string;
  afterSrc: string;
  beforeLabel?: string;
  afterLabel?: string;
}

export function BeforeAfter({
  beforeSrc,
  afterSrc,
  beforeLabel = "原图",
  afterLabel = "本次产出",
}: BeforeAfterProps) {
  const [ratio, setRatio] = useState(50);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const updateFromClientX = (clientX: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setRatio(Math.min(100, Math.max(0, pct)));
  };

  return (
    <div
      ref={containerRef}
      onPointerDown={(e) => {
        draggingRef.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        updateFromClientX(e.clientX);
      }}
      onPointerMove={(e) => {
        if (!draggingRef.current) return;
        updateFromClientX(e.clientX);
      }}
      onPointerUp={() => {
        draggingRef.current = false;
      }}
      onPointerCancel={() => {
        draggingRef.current = false;
      }}
      className="relative mx-auto inline-block max-w-full overflow-hidden rounded-[6px] border border-border-subtle bg-canvas select-none cursor-ew-resize touch-none checkerboard"
    >
      {/* After image sets natural aspect box */}
      <img
        src={afterSrc}
        alt={afterLabel}
        draggable={false}
        className="block max-h-[420px] w-auto max-w-full object-contain pointer-events-none"
      />

      {/* Before image clipped horizontally */}
      <div
        className="pointer-events-none absolute inset-0 overflow-hidden"
        style={{ clipPath: `inset(0 ${100 - ratio}% 0 0)` }}
      >
        <img
          src={beforeSrc}
          alt={beforeLabel}
          draggable={false}
          className="h-full w-full object-contain"
        />
      </div>

      {/* Divider hairline + handle */}
      <div
        className="pointer-events-none absolute inset-y-0 w-px bg-white/85 shadow-[0_0_8px_rgba(0,0,0,0.8)]"
        style={{ left: `${ratio}%` }}
      >
        <div className="absolute left-1/2 top-1/2 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-border-strong bg-surface/95 text-fg-primary shadow-md">
          <GripVertical className="h-3.5 w-3.5" />
        </div>
      </div>

      {/* Labels */}
      <span className="pointer-events-none absolute left-2.5 top-2.5 rounded-[4px] border border-border-default bg-app/85 px-1.5 py-0.5 text-[10px] font-medium text-fg-secondary">
        {beforeLabel}
      </span>
      <span className="pointer-events-none absolute right-2.5 top-2.5 rounded-[4px] border border-border-default bg-app/85 px-1.5 py-0.5 text-[10px] font-medium text-fg-primary">
        {afterLabel}
      </span>
    </div>
  );
}
