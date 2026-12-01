import { describe, expect, it } from "vitest";
import {
  brushNormToPixels,
  brushPixelsToNorm,
  clientToNormalized,
  normalizedToImagePixel,
} from "./maskGeometry";

describe("maskGeometry 归一化坐标与笔刷换算", () => {
  it("在不同缩放与偏移的视口下准确映射到 [0, 1] 并边界夹紧", () => {
    const zoomedRect = { left: 120, top: 80, width: 600, height: 400 };
    const center = clientToNormalized(420, 280, zoomedRect);
    expect(center.x).toBeCloseTo(0.5, 6);
    expect(center.y).toBeCloseTo(0.5, 6);

    const outOfBounds = clientToNormalized(50, 999, zoomedRect);
    expect(outOfBounds).toEqual({ x: 0, y: 1 });
  });

  it("在 4K 原图尺寸下还原像素坐标无精度漂移", () => {
    const px = normalizedToImagePixel({ x: 0.25, y: 0.75 }, 3840, 2160);
    expect(px).toEqual({ x: 960, y: 1620 });
  });

  it("笔刷半径按图像长边比例换算且有安全上下界", () => {
    const norm = brushPixelsToNorm(32, 1024);
    expect(norm).toBeCloseTo(32 / 1024, 6);
    expect(brushNormToPixels(norm, 2048, 1024)).toBeCloseTo(64, 4);
    expect(brushPixelsToNorm(9999, 1024)).toBe(0.25);
  });
});
