import {
  CornerDownRight,
  ImagePlus,
  Loader2,
  Paintbrush,
  Send,
  Square,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { toAssetUrl } from "@/services/tauri";
import { useMaskStore } from "@/stores/maskStore";
import { useSessionStore } from "@/stores/sessionStore";
import { useSettingsStore } from "@/stores/settingsStore";

export function ComposerBar() {
  const composer = useSessionStore((s) => s.composer);
  const nodes = useSessionStore((s) => s.nodes);
  const setPrompt = useSessionStore((s) => s.setPrompt);
  const updateParams = useSessionStore((s) => s.updateParams);
  const removeInputAsset = useSessionStore((s) => s.removeInputAsset);
  const clearRemixSource = useSessionStore((s) => s.clearRemixSource);
  const pickAndAttachImages = useSessionStore((s) => s.pickAndAttachImages);
  const submitCurrentDraft = useSessionStore((s) => s.submitCurrentDraft);
  const stopActiveNode = useSessionStore((s) => s.stopActiveNode);
  const capabilities = useSettingsStore((s) => s.settings.capabilities);

  const confirmedMaskPng = useMaskStore((s) => s.confirmedMaskPng);
  const openMaskEditor = useMaskStore((s) => s.openMaskEditor);
  const clearConfirmedMask = useMaskStore((s) => s.clearConfirmedMask);

  const activeRunningNode =
    nodes.find((n) => n.status === "running" || n.status === "queued") ?? null;
  const locked = Boolean(activeRunningNode);

  // Determine base image eligible for local mask painting (remix output takes priority, else first ref asset)
  const maskTarget = composer.remixFromNode?.output
    ? {
        imageSrc: toAssetUrl(composer.remixFromNode.output.path),
        imageLabel: `节点 #${composer.remixFromNode.seq} 成品图`,
        width: composer.remixFromNode.output.width || 1024,
        height: composer.remixFromNode.output.height || 1024,
      }
    : composer.inputAssets[0]
      ? {
          imageSrc: toAssetUrl(composer.inputAssets[0].path),
          imageLabel: composer.inputAssets[0].name,
          width: composer.inputAssets[0].width || 1024,
          height: composer.inputAssets[0].height || 1024,
        }
      : null;

  const hasMask = Boolean(confirmedMaskPng && confirmedMaskPng.length > 0);

  const handleSubmit = async () => {
    if (locked) return;
    try {
      await submitCurrentDraft(confirmedMaskPng);
      clearConfirmedMask();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="shrink-0 border-t border-border-subtle bg-app px-5 py-3.5">
      <div className="mx-auto max-w-4xl rounded-[8px] border border-border-default bg-surface p-3">
        {/* Remix source bar */}
        {composer.remixFromNode && composer.remixFromNode.output && (
          <div className="mb-2.5 flex items-center justify-between gap-2 rounded-[6px] border border-border-strong bg-app px-2.5 py-1.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <img
                src={toAssetUrl(composer.remixFromNode.output.path)}
                alt={`#${composer.remixFromNode.seq}`}
                className="h-8 w-8 rounded-[4px] border border-border-subtle object-cover bg-canvas"
              />
              <div className="min-w-0 text-xs">
                <div className="flex items-center gap-1.5 font-medium text-fg-primary">
                  <CornerDownRight className="h-3.5 w-3.5 text-fg-muted" />
                  <span className="tabular-nums">
                    基于已完成节点 #{composer.remixFromNode.seq} 二次创作
                  </span>
                </div>
                <div className="truncate text-[11px] text-fg-muted">
                  该节点成品图将自动作为本次输入的基准图，可额外追加参考图或涂抹局部蒙版
                </div>
              </div>
            </div>
            <button
              type="button"
              disabled={locked}
              onClick={() => {
                clearRemixSource();
                clearConfirmedMask();
              }}
              className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] text-fg-muted hover:bg-hover hover:text-fg-primary cursor-pointer"
              title="取消二次创作引用"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Attached reference images strip */}
        {composer.inputAssets.length > 0 && (
          <div className="mb-2.5 flex flex-wrap items-center gap-2">
            {composer.inputAssets.map((asset, idx) => (
              <div
                key={asset.id}
                className="group relative flex items-center gap-2 rounded-[6px] border border-border-default bg-app p-1 pr-2"
              >
                <img
                  src={toAssetUrl(asset.thumbPath)}
                  alt={asset.name}
                  className="h-8 w-8 rounded-[4px] object-cover bg-canvas"
                />
                <span className="max-w-28 truncate text-[11px] text-fg-secondary">
                  {asset.name}
                </span>
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => {
                    removeInputAsset(asset.id);
                    if (idx === 0 && !composer.remixFromNode) {
                      clearConfirmedMask();
                    }
                  }}
                  className="inline-flex h-5 w-5 items-center justify-center rounded-[4px] text-fg-muted hover:bg-hover hover:text-fg-primary cursor-pointer"
                  title="移除参考图"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Confirmed mask indicator */}
        {hasMask && (
          <div className="mb-2.5 flex items-center justify-between gap-2 rounded-[6px] border border-border-default bg-app px-2.5 py-1.5 text-xs">
            <div className="flex items-center gap-2">
              <Badge variant="success">已附带局部蒙版</Badge>
              <label className="flex items-center gap-1.5 text-[11px] text-fg-secondary cursor-pointer select-none">
                <input
                  type="checkbox"
                  disabled={locked}
                  checked={composer.params.pasteBack}
                  onChange={(e) =>
                    updateParams({ pasteBack: e.target.checked })
                  }
                  className="accent-[#f4f4f5]"
                />
                开启 paste-back 羽化回贴（保护蒙版外原图像素）
              </label>
            </div>
            <div className="flex items-center gap-1">
              {maskTarget && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={locked}
                  onClick={() => openMaskEditor(maskTarget)}
                  className="h-6 px-2 text-[11px]"
                >
                  修改蒙版
                </Button>
              )}
              <button
                type="button"
                disabled={locked}
                onClick={clearConfirmedMask}
                className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] text-fg-muted hover:bg-hover hover:text-fg-primary cursor-pointer"
                title="清除蒙版"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Prompt input */}
        <Textarea
          rows={2}
          disabled={locked}
          value={composer.prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
              e.preventDefault();
              void handleSubmit();
            }
          }}
          placeholder={
            locked
              ? `当前节点 #${activeRunningNode?.seq} 正在执行中，完成后解锁输入（或点击右侧停止）…`
              : "拖入图片或点击左下角选择参考图，输入提示词（Ctrl/Cmd + Enter 提交）…"
          }
          className="border-0 bg-transparent px-1 py-1 text-sm focus-visible:ring-0"
        />

        {/* Compact controls & submit/stop bar */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={locked}
              onClick={() => void pickAndAttachImages()}
            >
              <ImagePlus className="h-3.5 w-3.5" />
              添加参考图
              {composer.inputAssets.length > 0 && (
                <span className="text-fg-muted tabular-nums">
                  ({composer.inputAssets.length}/16)
                </span>
              )}
            </Button>

            <Button
              variant={hasMask ? "primary" : "secondary"}
              size="sm"
              disabled={locked || !maskTarget}
              onClick={() => {
                if (maskTarget) openMaskEditor(maskTarget);
              }}
              title={
                maskTarget
                  ? "对当前基准图涂抹局部重绘蒙版"
                  : "请先添加图片或选择已完成节点二创后再涂蒙版"
              }
            >
              <Paintbrush className="h-3.5 w-3.5" />
              {hasMask ? "已涂蒙版" : "局部涂蒙版"}
            </Button>

            <select
              aria-label="输出尺寸"
              disabled={locked}
              value={composer.params.size}
              onChange={(e) => updateParams({ size: e.target.value })}
              className="h-7 rounded-[6px] border border-border-default bg-hover px-2 text-xs text-fg-secondary focus:border-border-strong focus:outline-none disabled:opacity-45"
            >
              {capabilities.sizes.map((sz) => (
                <option key={sz} value={sz} className="bg-surface">
                  尺寸: {sz}
                </option>
              ))}
            </select>

            <select
              aria-label="生成质量"
              disabled={locked}
              value={composer.params.quality}
              onChange={(e) => updateParams({ quality: e.target.value })}
              className="h-7 rounded-[6px] border border-border-default bg-hover px-2 text-xs text-fg-secondary focus:border-border-strong focus:outline-none disabled:opacity-45"
            >
              {capabilities.quality.map((q) => (
                <option key={q} value={q} className="bg-surface">
                  质量: {q}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            {locked ? (
              <>
                <span className="inline-flex items-center gap-1.5 text-xs text-fg-muted tabular-nums">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  等待 #{activeRunningNode?.seq} 完成
                </span>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => void stopActiveNode()}
                >
                  <Square className="h-3 w-3 fill-current" />
                  停止
                </Button>
              </>
            ) : (
              <Button
                variant="primary"
                size="sm"
                disabled={!composer.prompt.trim()}
                onClick={() => void handleSubmit()}
              >
                <Send className="h-3.5 w-3.5" />
                提交任务
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
