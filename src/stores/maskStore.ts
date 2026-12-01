import { create } from "zustand";
import type {
  MaskOverlayTone,
  MaskStroke,
  MaskTool,
} from "@/components/mask/maskGeometry";

const MAX_UNDO_STEPS = 50;

interface MaskModalTarget {
  imageSrc: string;
  imageLabel: string;
  width: number;
  height: number;
}

interface MaskState {
  open: boolean;
  target: MaskModalTarget | null;
  strokes: MaskStroke[];
  tool: MaskTool;
  brushSizePx: number;
  overlayTone: MaskOverlayTone;

  // Confirmed mask attached to current composer draft
  confirmedMaskPng: number[] | null;
  confirmedPreviewUrl: string | null;

  openMaskEditor: (target: MaskModalTarget) => void;
  closeMaskEditor: () => void;
  setTool: (tool: MaskTool) => void;
  setBrushSizePx: (size: number) => void;
  toggleOverlayTone: () => void;
  pushStroke: (stroke: MaskStroke) => void;
  undoStroke: () => void;
  clearStrokes: () => void;
  confirmMask: (pngBytes: number[], previewUrl: string) => void;
  clearConfirmedMask: () => void;
}

export const useMaskStore = create<MaskState>((set) => ({
  open: false,
  target: null,
  strokes: [],
  tool: "brush",
  brushSizePx: 28,
  overlayTone: "red",
  confirmedMaskPng: null,
  confirmedPreviewUrl: null,

  openMaskEditor(target) {
    set((s) => {
      const sameTarget = s.target?.imageSrc === target.imageSrc;
      return {
        open: true,
        target,
        strokes: sameTarget ? s.strokes : [],
      };
    });
  },

  closeMaskEditor() {
    set({ open: false });
  },

  setTool(tool) {
    set({ tool });
  },

  setBrushSizePx(size) {
    set({ brushSizePx: Math.min(140, Math.max(4, Math.round(size))) });
  },

  toggleOverlayTone() {
    set((s) => ({
      overlayTone: s.overlayTone === "red" ? "cyan" : "red",
    }));
  },

  pushStroke(stroke) {
    set((s) => {
      const next = [...s.strokes, stroke];
      return {
        strokes:
          next.length > MAX_UNDO_STEPS
            ? next.slice(next.length - MAX_UNDO_STEPS)
            : next,
      };
    });
  },

  undoStroke() {
    set((s) => ({ strokes: s.strokes.slice(0, -1) }));
  },

  clearStrokes() {
    set({ strokes: [] });
  },

  confirmMask(pngBytes, previewUrl) {
    set({
      open: false,
      confirmedMaskPng: pngBytes,
      confirmedPreviewUrl: previewUrl,
    });
  },

  clearConfirmedMask() {
    set({
      strokes: [],
      confirmedMaskPng: null,
      confirmedPreviewUrl: null,
    });
  },
}));
