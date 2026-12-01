export interface DeliverySpec {
  id: string;
  label: string;
  width: number | null;
  height: number | null;
  description: string;
}

export const DELIVERY_SPECS: DeliverySpec[] = [
  {
    id: "original",
    label: "原始尺寸",
    width: null,
    height: null,
    description: "保持模型与合成后的原始分辨率",
  },
  {
    id: "ecom_800",
    label: "电商主图 800×800",
    width: 800,
    height: 800,
    description: "1:1 电商详情/主图标准规格",
  },
  {
    id: "social_1080",
    label: "社媒方图 1080×1080",
    width: 1080,
    height: 1080,
    description: "通用社交媒体高清晰方图",
  },
  {
    id: "portrait_3x4",
    label: "竖屏封面 1080×1440",
    width: 1080,
    height: 1440,
    description: "3:4 图文封面比例",
  },
  {
    id: "banner_16x9",
    label: "横幅海报 1920×1080",
    width: 1920,
    height: 1080,
    description: "16:9 宽屏演示/头图规格",
  },
  {
    id: "custom",
    label: "自定义尺寸",
    width: 1024,
    height: 1024,
    description: "手动指定像素宽高",
  },
];

export function sanitizeFilenameSegment(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned || "photnt";
}

export function buildExportFileName(params: {
  sessionTitle: string;
  seq: number;
  specId: string;
  format: string;
}): string {
  const sess = sanitizeFilenameSegment(params.sessionTitle).slice(0, 32);
  const spec = sanitizeFilenameSegment(params.specId);
  const ext = params.format.toLowerCase() === "jpeg" ? "jpg" : params.format.toLowerCase();
  return `${sess}_node${params.seq}_${spec}.${ext}`;
}
