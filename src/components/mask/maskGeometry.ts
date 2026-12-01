export interface NormalizedPoint {
  x: number;
  y: number;
}

export type MaskTool = "brush" | "eraser";
export type MaskOverlayTone = "red" | "cyan";

export interface MaskStroke {
  tool: MaskTool;
  /** 相对于图像长边的归一化半径（[0.002, 0.25]） */
  radiusNorm: number;
  points: NormalizedPoint[];
}

export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function clamp01(v: number): number {
  if (Number.isNaN(v)) return 0;
  return Math.min(1, Math.max(0, v));
}

/** 将屏幕/指针坐标无损归一化到原图 [0, 1] 坐标系（不受缩放、窗口尺寸或 DPR 影响） */
export function clientToNormalized(
  clientX: number,
  clientY: number,
  rect: RectLike,
): NormalizedPoint {
  if (rect.width <= 0 || rect.height <= 0) {
    return { x: 0, y: 0 };
  }
  return {
    x: clamp01((clientX - rect.left) / rect.width),
    y: clamp01((clientY - rect.top) / rect.height),
  };
}

export function normalizedToImagePixel(
  pt: NormalizedPoint,
  imgWidth: number,
  imgHeight: number,
): { x: number; y: number } {
  return {
    x: clamp01(pt.x) * imgWidth,
    y: clamp01(pt.y) * imgHeight,
  };
}

export function brushPixelsToNorm(brushPx: number, referenceSize = 1024): number {
  return Math.min(0.25, Math.max(0.003, brushPx / Math.max(1, referenceSize)));
}

export function brushNormToPixels(
  radiusNorm: number,
  imgWidth: number,
  imgHeight: number,
): number {
  const longest = Math.max(1, imgWidth, imgHeight);
  return Math.max(1, radiusNorm * longest);
}

function traceStroke(
  ctx: CanvasRenderingContext2D,
  stroke: MaskStroke,
  width: number,
  height: number,
) {
  if (stroke.points.length === 0) return;
  const diameter = brushNormToPixels(stroke.radiusNorm, width, height) * 2;
  ctx.lineWidth = diameter;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const first = normalizedToImagePixel(stroke.points[0], width, height);
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  if (stroke.points.length === 1) {
    ctx.lineTo(first.x + 0.01, first.y + 0.01);
  } else {
    for (let i = 1; i < stroke.points.length; i++) {
      const p = normalizedToImagePixel(stroke.points[i], width, height);
      ctx.lineTo(p.x, p.y);
    }
  }
  ctx.stroke();
}

/** 渲染预览层：纯红或纯青不透明笔画，由外层 CSS opacity: 0.45 控制半透明，避免叠画色深不均 */
export function renderPreviewMask(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  strokes: MaskStroke[],
  tone: MaskOverlayTone,
) {
  ctx.clearRect(0, 0, width, height);
  const color = tone === "cyan" ? "#22d3ee" : "#ef4444";

  for (const stroke of strokes) {
    ctx.save();
    if (stroke.tool === "eraser") {
      ctx.globalCompositeOperation = "destination-out";
      ctx.strokeStyle = "rgba(0,0,0,1)";
    } else {
      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = color;
    }
    traceStroke(ctx, stroke, width, height);
    ctx.restore();
  }
}

/**
 * 渲染导出用 RGBA 蒙版位图（严格遵循 OpenAI images/edits 规范）：
 * - 保留区：不透明黑色 (alpha = 255)
 * - 涂抹重绘区：全透明 (alpha = 0)
 */
export function renderExportAlphaMask(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  strokes: MaskStroke[],
) {
  ctx.save();
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = "rgba(0,0,0,1)";
  ctx.fillRect(0, 0, width, height);

  for (const stroke of strokes) {
    if (stroke.tool === "brush") {
      ctx.globalCompositeOperation = "destination-out";
      ctx.strokeStyle = "rgba(0,0,0,1)";
    } else {
      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = "rgba(0,0,0,1)";
    }
    traceStroke(ctx, stroke, width, height);
  }
  ctx.restore();
}
