import { useEffect, useState } from "react";
import { AlertTriangle, BookmarkPlus, Layers, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  DEFAULT_MAX_BATCH_UNITS,
  estimateBatchMatrix,
} from "@/services/prompt/compileTemplate";
import { DELIVERY_SPECS } from "@/services/spec/exportSpecs";
import { useBatchStore } from "@/stores/batchStore";
import { useLibraryStore } from "@/stores/libraryStore";
import { DEFAULT_NODE_PARAMS } from "@/stores/sessionStore";
import type { BatchSpecTarget } from "@/types/domain";

interface CreateBatchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const PRESET_SPECS = DELIVERY_SPECS.filter((s) => s.id !== "custom");

export function CreateBatchDialog({
  open,
  onOpenChange,
}: CreateBatchDialogProps) {
  const assets = useLibraryStore((s) => s.assets);
  const loadAssets = useLibraryStore((s) => s.load);
  const presets = useBatchStore((s) => s.presets);
  const draftSeed = useBatchStore((s) => s.draftSeed);
  const setDraftSeed = useBatchStore((s) => s.setDraftSeed);
  const createBatch = useBatchStore((s) => s.createBatch);
  const saveStylePreset = useBatchStore((s) => s.saveStylePreset);

  const [name, setName] = useState("");
  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([]);
  const [templateText, setTemplateText] = useState("");
  const [selectedSpecIds, setSelectedSpecIds] = useState<string[]>([
    "original",
  ]);
  const [quality, setQuality] = useState("medium");
  const [costCapUsd, setCostCapUsd] = useState("2.00");
  const [confirmedLarge, setConfirmedLarge] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    void loadAssets();
    setName(draftSeed?.name || `批次 ${new Date().toLocaleDateString()}`);
    setSelectedAssetIds(draftSeed?.assetIds ?? []);
    setTemplateText(draftSeed?.promptTemplate ?? "");
    setSelectedSpecIds(["original"]);
    setQuality("medium");
    setCostCapUsd("2.00");
    setConfirmedLarge(false);
  }, [open, draftSeed, loadAssets]);

  const templates = templateText
    .split(/\n---\n/)
    .map((t) => t.trim())
    .filter(Boolean);

  const estimate = estimateBatchMatrix({
    assetCount: selectedAssetIds.length,
    templateCount: templates.length,
    specCount: selectedSpecIds.length,
    quality,
    maxUnits: DEFAULT_MAX_BATCH_UNITS,
  });

  const toggleAsset = (id: string) => {
    setSelectedAssetIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const toggleSpec = (id: string) => {
    setSelectedSpecIds((prev) => {
      if (prev.includes(id)) {
        return prev.length > 1 ? prev.filter((x) => x !== id) : prev;
      }
      return [...prev, id];
    });
  };

  const handleSavePreset = async () => {
    const first = templates[0];
    if (!first) {
      toast.info("请先输入提示词模板");
      return;
    }
    const presetName = name.trim() || "常用风格模板";
    try {
      await saveStylePreset(presetName, first);
      toast.success(`已保存模板预设「${presetName}」`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSubmit = async () => {
    if (templates.length === 0) {
      toast.error("请输入至少一条提示词模板");
      return;
    }
    if (estimate.exceedsMax) {
      toast.error(`任务数超过单批上限 ${DEFAULT_MAX_BATCH_UNITS}`);
      return;
    }
    if (estimate.needsExplicitConfirm && !confirmedLarge) {
      toast.error("请先勾选确认本次矩阵规模与预估成本");
      return;
    }

    const specs: BatchSpecTarget[] = selectedSpecIds.map((id) => {
      const def =
        PRESET_SPECS.find((s) => s.id === id) ?? PRESET_SPECS[0];
      return {
        specId: def.id,
        label: def.label,
        width: def.width,
        height: def.height,
        fitMode: "cover",
        format: "png",
        quality: 92,
      };
    });

    setSubmitting(true);
    try {
      const batch = await createBatch({
        name: name.trim() || "未命名批次",
        assetIds: selectedAssetIds,
        promptTemplates: templates,
        specs,
        params: {
          ...DEFAULT_NODE_PARAMS,
          quality,
        },
        costCapUsd: Math.max(0.05, Number(costCapUsd) || 2.0),
        maxUnits: DEFAULT_MAX_BATCH_UNITS,
      });
      toast.success(`批次「${batch.name}」已创建（共 ${batch.total} 个 unit）`);
      setDraftSeed(null);
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="新建批量生产矩阵"
        description="任务数 = 素材数 × 模板数 × 规格数。提交前自动预估成本并设熔断上限，杜绝跑飞。"
        className="max-w-2xl"
      >
        <div className="max-h-[75vh] space-y-4 overflow-y-auto pr-1">
          {/* Name & Cap */}
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2 space-y-1">
              <label className="block text-xs text-fg-secondary">批次名称</label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：秋季卫衣电商主图批次"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs text-fg-secondary">
                成本熔断上限 (USD)
              </label>
              <Input
                type="number"
                step="0.1"
                min="0.05"
                value={costCapUsd}
                onChange={(e) => setCostCapUsd(e.target.value)}
                className="tabular-nums"
              />
            </div>
          </div>

          {/* Assets selection */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-fg-secondary">
                选择素材（不选则按纯文生图展开）
              </span>
              <span className="text-fg-muted tabular-nums">
                已选 {selectedAssetIds.length} / {assets.length}
              </span>
            </div>
            {assets.length === 0 ? (
              <div className="rounded-[6px] border border-border-subtle bg-app px-3 py-2 text-[11px] text-fg-muted">
                素材库暂无图片（可先去「素材库」导入文件夹，或直接留空跑纯文生图 × 多规格）
              </div>
            ) : (
              <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto rounded-[6px] border border-border-default bg-app p-2">
                {assets.map((asset) => {
                  const active = selectedAssetIds.includes(asset.id);
                  return (
                    <button
                      key={asset.id}
                      type="button"
                      onClick={() => toggleAsset(asset.id)}
                      className={`rounded-[5px] border px-2 py-1 text-[11px] transition-colors cursor-pointer ${
                        active
                          ? "border-primary bg-active text-fg-primary"
                          : "border-border-default bg-surface text-fg-secondary hover:border-border-strong"
                      }`}
                    >
                      {asset.name}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Prompt templates */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs text-fg-secondary">
                提示词模板（多条模板请用单独一行{" "}
                <code className="rounded bg-hover px-1 text-[11px]">---</code>{" "}
                分隔）
              </label>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void handleSavePreset()}
                className="h-6 px-2 text-[11px]"
              >
                <BookmarkPlus className="h-3 w-3" />
                存为预设
              </Button>
            </div>
            <Textarea
              rows={3}
              value={templateText}
              onChange={(e) => setTemplateText(e.target.value)}
              placeholder="支持占位符 {{素材名}}、{{规格}}、{{序号}}&#10;例：棚拍质感 {{素材名}}，深灰极简背景，适配 {{规格}}"
              className="text-xs"
            />
            {presets.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-fg-muted">快速套用预设：</span>
                {presets.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      try {
                        const parsed = JSON.parse(p.specJson) as {
                          promptTemplate?: string;
                        };
                        if (parsed.promptTemplate) {
                          setTemplateText((prev) =>
                            prev.trim()
                              ? `${prev.trim()}\n---\n${parsed.promptTemplate}`
                              : parsed.promptTemplate!,
                          );
                        }
                      } catch {
                        // ignore invalid preset json
                      }
                    }}
                    className="rounded-[4px] border border-border-default bg-app px-2 py-0.5 text-[11px] text-fg-secondary hover:border-border-strong hover:text-fg-primary cursor-pointer"
                  >
                    + {p.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Specs & quality */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs text-fg-secondary">交付规格（可多选）</label>
              <select
                value={quality}
                onChange={(e) => setQuality(e.target.value)}
                className="h-7 rounded-[6px] border border-border-default bg-hover px-2 text-xs text-fg-secondary focus:border-border-strong focus:outline-none"
              >
                <option value="low" className="bg-surface">
                  质量: low (~$0.015/张)
                </option>
                <option value="medium" className="bg-surface">
                  质量: medium (~$0.04/张)
                </option>
                <option value="high" className="bg-surface">
                  质量: high (~$0.12/张)
                </option>
              </select>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {PRESET_SPECS.map((spec) => {
                const active = selectedSpecIds.includes(spec.id);
                return (
                  <button
                    key={spec.id}
                    type="button"
                    onClick={() => toggleSpec(spec.id)}
                    className={`rounded-[6px] border px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                      active
                        ? "border-primary bg-active text-fg-primary"
                        : "border-border-default bg-app text-fg-secondary hover:border-border-strong"
                    }`}
                  >
                    {spec.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Matrix expansion preview & guard */}
          <div className="rounded-[8px] border border-border-default bg-app p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="flex items-center gap-1.5 font-medium text-fg-primary">
                <Layers className="h-3.5 w-3.5 text-fg-muted" />
                矩阵展开预估
              </span>
              <span className="text-fg-secondary tabular-nums">
                {estimate.assetSlots} 素材 × {estimate.templateCount} 模板 ×{" "}
                {estimate.specCount} 规格 ={" "}
                <strong className="text-fg-primary">
                  {estimate.totalUnits} 个 unit
                </strong>
              </span>
            </div>

            <div className="flex items-center justify-between text-xs tabular-nums">
              <span className="text-fg-muted">
                单价估算 ${estimate.unitCostUsd.toFixed(3)} · 熔断上限 $
                {(Number(costCapUsd) || 0).toFixed(2)}
              </span>
              <Badge variant={estimate.exceedsMax ? "danger" : "default"}>
                预估总成本 ${estimate.estCostUsd.toFixed(2)}
              </Badge>
            </div>

            {estimate.exceedsMax && (
              <div className="flex items-center gap-2 rounded-[5px] border border-danger/30 bg-danger/10 px-2.5 py-1.5 text-[11px] text-danger">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                任务总数超过单批安全上限（{DEFAULT_MAX_BATCH_UNITS}），请拆分后分批执行。
              </div>
            )}

            {!estimate.exceedsMax && estimate.needsExplicitConfirm && (
              <label className="flex items-center gap-2 rounded-[5px] border border-warning/30 bg-warning/10 px-2.5 py-2 text-[11px] text-warning cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={confirmedLarge}
                  onChange={(e) => setConfirmedLarge(e.target.checked)}
                  className="accent-[#f59e0b]"
                />
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>
                  本次任务规模较大（{estimate.totalUnits} 个 unit，预计 $
                  {estimate.estCostUsd.toFixed(2)}），我已确认并允许创建。
                </span>
              </label>
            )}
          </div>

          <div className="flex justify-end gap-2 border-t border-border-subtle pt-3">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              disabled={
                submitting ||
                templates.length === 0 ||
                estimate.exceedsMax ||
                (estimate.needsExplicitConfirm && !confirmedLarge)
              }
              onClick={() => void handleSubmit()}
            >
              {submitting ? "创建中…" : `创建批次 (${estimate.totalUnits})`}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
