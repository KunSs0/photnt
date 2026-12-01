export const DEFAULT_MAX_BATCH_UNITS = 100;
export const CONFIRM_UNITS_THRESHOLD = 10;
export const CONFIRM_COST_THRESHOLD_USD = 1.0;

export function estimateUnitCostUsd(quality: string): number {
  switch (quality.toLowerCase()) {
    case "low":
      return 0.015;
    case "high":
      return 0.12;
    default:
      return 0.04;
  }
}

export function compilePromptTemplate(
  template: string,
  vars: {
    assetName?: string;
    specLabel?: string;
    seq?: number;
    preserve?: string;
    negative?: string;
  },
): string {
  const rawName = vars.assetName ?? "文生图";
  const stem = rawName.includes(".")
    ? rawName.slice(0, rawName.lastIndexOf("."))
    : rawName;

  let text = template
    .replaceAll("{{素材名}}", stem)
    .replaceAll("{{规格}}", vars.specLabel ?? "原始尺寸")
    .replaceAll("{{序号}}", String(vars.seq ?? 1))
    .trim();

  if (vars.preserve?.trim()) {
    text += `\n保持不变：${vars.preserve.trim()}`;
  }
  if (vars.negative?.trim()) {
    text += `\n避免出现：${vars.negative.trim()}`;
  }
  return text;
}

export interface BatchMatrixEstimate {
  assetSlots: number;
  templateCount: number;
  specCount: number;
  totalUnits: number;
  unitCostUsd: number;
  estCostUsd: number;
  exceedsMax: boolean;
  needsExplicitConfirm: boolean;
}

export function estimateBatchMatrix(params: {
  assetCount: number;
  templateCount: number;
  specCount: number;
  quality: string;
  maxUnits?: number;
}): BatchMatrixEstimate {
  const assetSlots = Math.max(1, params.assetCount);
  const templateCount = Math.max(0, params.templateCount);
  const specCount = Math.max(1, params.specCount);
  const totalUnits = assetSlots * templateCount * specCount;
  const unitCostUsd = estimateUnitCostUsd(params.quality);
  const estCostUsd = +(totalUnits * unitCostUsd).toFixed(4);
  const maxUnits = params.maxUnits ?? DEFAULT_MAX_BATCH_UNITS;

  return {
    assetSlots,
    templateCount,
    specCount,
    totalUnits,
    unitCostUsd,
    estCostUsd,
    exceedsMax: totalUnits > maxUnits,
    needsExplicitConfirm:
      totalUnits >= CONFIRM_UNITS_THRESHOLD ||
      estCostUsd >= CONFIRM_COST_THRESHOLD_USD,
  };
}
