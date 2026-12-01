import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AtSign,
  Check,
  CornerDownRight,
  ImagePlus,
  Loader2,
  Paintbrush,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  applyMentionSelection,
  findActiveMention,
  findActiveSlashSkill,
  removeSlashQuery,
  type MentionMatch,
} from "@/components/session/mentionUtils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { toAssetUrl } from "@/services/tauri";
import { useLibraryStore } from "@/stores/libraryStore";
import { useMaskStore } from "@/stores/maskStore";
import { useSessionStore } from "@/stores/sessionStore";
import { useSettingsStore } from "@/stores/settingsStore";
import type { Asset, RetouchSkill } from "@/types/domain";

export function ComposerBar() {
  const composer = useSessionStore((s) => s.composer);
  const nodes = useSessionStore((s) => s.nodes);
  const importingAssets = useSessionStore((s) => s.importingAssets);
  const importingCount = useSessionStore((s) => s.importingCount);
  const setPrompt = useSessionStore((s) => s.setPrompt);
  const updateParams = useSessionStore((s) => s.updateParams);
  const addInputAssets = useSessionStore((s) => s.addInputAssets);
  const removeInputAsset = useSessionStore((s) => s.removeInputAsset);
  const clearRemixSource = useSessionStore((s) => s.clearRemixSource);
  const pickAndAttachImages = useSessionStore((s) => s.pickAndAttachImages);
  const submitCurrentDraft = useSessionStore((s) => s.submitCurrentDraft);
  const stopActiveNode = useSessionStore((s) => s.stopActiveNode);
  const capabilities = useSettingsStore((s) => s.settings.capabilities);
  const currentModel = useSettingsStore((s) => s.settings.model);
  const serviceStatus = useSettingsStore((s) => s.serviceStatus);
  const availableModels = useSettingsStore((s) => s.availableModels);
  const loadingModels = useSettingsStore((s) => s.loadingModels);
  const retouchSkills = useSettingsStore((s) => s.retouchSkills);
  const refreshServiceModels = useSettingsStore((s) => s.refreshServiceModels);
  const selectModel = useSettingsStore((s) => s.selectModel);

  const libraryAssets = useLibraryStore((s) => s.assets);
  const loadLibrary = useLibraryStore((s) => s.load);

  const confirmedMaskPng = useMaskStore((s) => s.confirmedMaskPng);
  const openMaskEditor = useMaskStore((s) => s.openMaskEditor);
  const clearConfirmedMask = useMaskStore((s) => s.clearConfirmedMask);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [mentionMatch, setMentionMatch] = useState<MentionMatch | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [slashMatch, setSlashMatch] = useState<MentionMatch | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const [skillPickerOpen, setSkillPickerOpen] = useState(false);

  const activeRunningNode =
    nodes.find((n) => n.status === "running" || n.status === "queued") ?? null;
  const locked = Boolean(activeRunningNode);
  const serviceBlocked = !serviceStatus.available;
  const composerDisabled = locked || serviceBlocked;

  const selectedSkill = useMemo(
    () =>
      retouchSkills.find((s) => s.id === composer.params.skillId) ?? null,
    [retouchSkills, composer.params.skillId],
  );

  // When @ mention popover opens, ensure library assets are fresh
  useEffect(() => {
    if (mentionMatch) {
      void loadLibrary();
    }
  }, [mentionMatch, loadLibrary]);

  const mentionCandidates = useMemo(() => {
    if (!mentionMatch) return [];
    const kw = mentionMatch.query.trim().toLowerCase();
    const filtered = kw
      ? libraryAssets.filter((a) => a.name.toLowerCase().includes(kw))
      : libraryAssets;
    return filtered.slice(0, 12);
  }, [mentionMatch, libraryAssets]);

  const slashSkillCandidates = useMemo(() => {
    if (!slashMatch) return [];
    const kw = slashMatch.query.trim().toLowerCase();
    if (!kw) return retouchSkills;
    return retouchSkills.filter(
      (s) =>
        s.name.toLowerCase().includes(kw) ||
        s.category.toLowerCase().includes(kw) ||
        s.shortDesc.toLowerCase().includes(kw) ||
        s.id.toLowerCase().includes(kw) ||
        s.keywords.some((k) => k.toLowerCase().includes(kw)),
    );
  }, [slashMatch, retouchSkills]);

  const groupedSkills = useMemo(() => {
    const groups: Array<{ category: string; items: RetouchSkill[] }> = [];
    for (const skill of retouchSkills) {
      const existing = groups.find((g) => g.category === skill.category);
      if (existing) {
        existing.items.push(skill);
      } else {
        groups.push({ category: skill.category, items: [skill] });
      }
    }
    return groups;
  }, [retouchSkills]);

  useEffect(() => {
    setMentionIndex(0);
  }, [mentionMatch?.query]);

  useEffect(() => {
    setSlashIndex(0);
  }, [slashMatch?.query]);

  // Determine base image eligible for local mask painting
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

  const syncMentionState = (value: string, cursor: number | null) => {
    if (locked || cursor === null) {
      setMentionMatch(null);
      setSlashMatch(null);
      return;
    }
    const at = findActiveMention(value, cursor);
    if (at) {
      setMentionMatch(at);
      setSlashMatch(null);
      setSkillPickerOpen(false);
      return;
    }
    setMentionMatch(null);
    const slash = findActiveSlashSkill(value, cursor);
    if (slash) {
      setSlashMatch(slash);
      setSkillPickerOpen(false);
    } else {
      setSlashMatch(null);
    }
  };

  const handleSelectSlashSkill = (skill: RetouchSkill) => {
    updateParams({ skillId: skill.id });
    if (slashMatch) {
      const { nextText, nextCursor } = removeSlashQuery(
        composer.prompt,
        slashMatch,
      );
      setPrompt(nextText);
      setSlashMatch(null);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(nextCursor, nextCursor);
        }
      });
    }
    setSkillPickerOpen(false);
  };

  const handleToggleSkillFromPanel = (skill: RetouchSkill) => {
    if (composer.params.skillId === skill.id) {
      updateParams({ skillId: null });
    } else {
      updateParams({ skillId: skill.id });
    }
    setSkillPickerOpen(false);
    textareaRef.current?.focus();
  };

  const handleSelectMentionAsset = (asset: Asset) => {
    if (!mentionMatch) return;
    const { nextText, nextCursor } = applyMentionSelection(
      composer.prompt,
      mentionMatch,
      asset.name,
    );
    setPrompt(nextText);
    addInputAssets([asset]);
    setMentionMatch(null);

    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextCursor, nextCursor);
      }
    });
  };

  const handleSubmit = async () => {
    if (locked) return;
    if (serviceBlocked) {
      toast.error(serviceStatus.message ?? "服务暂不可用，请联系管理员");
      return;
    }
    setMentionMatch(null);
    setSlashMatch(null);
    setSkillPickerOpen(false);
    try {
      await submitCurrentDraft(confirmedMaskPng);
      clearConfirmedMask();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const modelOptions = useMemo(() => {
    const ids = availableModels.map((m) => m.id);
    if (currentModel && !ids.includes(currentModel) && ids.length === 0) {
      return [currentModel];
    }
    return ids;
  }, [availableModels, currentModel]);

  return (
    <div className="shrink-0 border-t border-border-subtle bg-app px-5 py-3.5">
      <div className="relative mx-auto max-w-4xl rounded-[8px] border border-border-default bg-surface p-3">
        {/* @ Mention asset library picker popover */}
        {mentionMatch && !locked && (
          <div className="absolute bottom-full left-0 right-0 z-30 mb-2 overflow-hidden rounded-[8px] border border-border-strong bg-elevated shadow-[0_12px_32px_rgba(0,0,0,0.45)]">
            <div className="flex items-center justify-between border-b border-border-subtle px-3 py-2 text-[11px]">
              <span className="flex items-center gap-1.5 font-medium text-fg-primary">
                <AtSign className="h-3.5 w-3.5 text-fg-secondary" />
                引用素材库
                {mentionMatch.query && (
                  <span className="text-fg-muted">
                    · 筛选 “{mentionMatch.query}”
                  </span>
                )}
              </span>
              <span className="text-fg-muted">↑↓ 选择 · Enter 确认 · Esc 关闭</span>
            </div>

            {mentionCandidates.length === 0 ? (
              <div className="px-3.5 py-4 text-center text-xs text-fg-muted">
                {libraryAssets.length === 0
                  ? "素材库暂无图片，请先到左侧「素材库」导入或将成品「加入素材库」"
                  : `未找到包含 “${mentionMatch.query}” 的素材`}
              </div>
            ) : (
              <div className="max-h-60 overflow-y-auto p-1.5">
                {mentionCandidates.map((asset, idx) => {
                  const active = idx === mentionIndex;
                  const alreadyAttached = composer.inputAssets.some(
                    (a) => a.id === asset.id,
                  );
                  return (
                    <button
                      key={asset.id}
                      type="button"
                      onMouseEnter={() => setMentionIndex(idx)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSelectMentionAsset(asset);
                      }}
                      className={cn(
                        "flex w-full items-center justify-between gap-2.5 rounded-[6px] px-2 py-1.5 text-left transition-colors cursor-pointer",
                        active ? "bg-active" : "hover:bg-hover",
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <img
                          src={toAssetUrl(asset.thumbPath)}
                          alt={asset.name}
                          className="h-8 w-8 shrink-0 rounded-[4px] border border-border-subtle object-cover bg-canvas"
                        />
                        <div className="min-w-0">
                          <div className="truncate text-xs font-medium text-fg-primary">
                            {asset.name}
                          </div>
                          <div className="text-[10px] text-fg-muted tabular-nums">
                            {asset.width}×{asset.height}
                          </div>
                        </div>
                      </div>
                      {alreadyAttached && <Badge>已挂载</Badge>}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* / Slash retouch skill picker popover */}
        {slashMatch && !locked && (
          <div className="absolute bottom-full left-0 right-0 z-30 mb-2 overflow-hidden rounded-[8px] border border-border-strong bg-elevated shadow-[0_12px_32px_rgba(0,0,0,0.45)]">
            <div className="flex items-center justify-between border-b border-border-subtle px-3 py-2 text-[11px]">
              <span className="flex items-center gap-1.5 font-medium text-fg-primary">
                <Sparkles className="h-3.5 w-3.5 text-fg-secondary" />
                选择修图 Skill
                {slashMatch.query && (
                  <span className="text-fg-muted">
                    · 筛选 “{slashMatch.query}”
                  </span>
                )}
              </span>
              <span className="text-fg-muted">
                ↑↓ 选择 · Enter 挂载 · Esc 关闭
              </span>
            </div>

            {slashSkillCandidates.length === 0 ? (
              <div className="px-3.5 py-4 text-center text-xs text-fg-muted">
                未找到匹配的修图 Skill
              </div>
            ) : (
              <div className="max-h-64 overflow-y-auto p-1.5">
                {slashSkillCandidates.map((skill, idx) => {
                  const active = idx === slashIndex;
                  const chosen = composer.params.skillId === skill.id;
                  return (
                    <button
                      key={skill.id}
                      type="button"
                      onMouseEnter={() => setSlashIndex(idx)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSelectSlashSkill(skill);
                      }}
                      className={cn(
                        "flex w-full items-center justify-between gap-2.5 rounded-[6px] px-2.5 py-2 text-left transition-colors cursor-pointer",
                        active ? "bg-active" : "hover:bg-hover",
                      )}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-medium text-fg-primary">
                            {skill.name}
                          </span>
                          <Badge>{skill.category}</Badge>
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-fg-muted">
                          {skill.shortDesc}
                        </div>
                      </div>
                      {chosen && (
                        <Check className="h-3.5 w-3.5 shrink-0 text-fg-primary" />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Toolbar button retouch skill category drawer */}
        {skillPickerOpen && !mentionMatch && !slashMatch && !locked && (
          <div className="absolute bottom-full left-0 right-0 z-30 mb-2 overflow-hidden rounded-[8px] border border-border-strong bg-elevated shadow-[0_12px_32px_rgba(0,0,0,0.45)]">
            <div className="flex items-center justify-between border-b border-border-subtle px-3 py-2 text-[11px]">
              <span className="flex items-center gap-1.5 font-medium text-fg-primary">
                <Sparkles className="h-3.5 w-3.5 text-fg-secondary" />
                专业修图 Skill 库（也可在输入框键入 / 快速呼出）
              </span>
              <div className="flex items-center gap-2">
                {selectedSkill && (
                  <button
                    type="button"
                    onClick={() => {
                      updateParams({ skillId: null });
                      setSkillPickerOpen(false);
                    }}
                    className="text-fg-muted hover:text-fg-primary cursor-pointer"
                  >
                    清除已选
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSkillPickerOpen(false)}
                  className="inline-flex h-5 w-5 items-center justify-center rounded-[4px] text-fg-muted hover:bg-hover hover:text-fg-primary cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="max-h-72 space-y-3 overflow-y-auto p-3">
              {groupedSkills.map((group) => (
                <div key={group.category} className="space-y-1.5">
                  <div className="text-[10px] font-medium tracking-wide text-fg-muted">
                    {group.category}
                  </div>
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {group.items.map((skill) => {
                      const chosen = composer.params.skillId === skill.id;
                      return (
                        <button
                          key={skill.id}
                          type="button"
                          onClick={() => handleToggleSkillFromPanel(skill)}
                          className={cn(
                            "flex items-start justify-between gap-2 rounded-[6px] border px-2.5 py-2 text-left transition-colors cursor-pointer",
                            chosen
                              ? "border-primary bg-active"
                              : "border-border-default bg-app hover:border-border-strong hover:bg-hover",
                          )}
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-fg-primary">
                              {skill.name}
                            </div>
                            <div className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-fg-muted">
                              {skill.shortDesc}
                            </div>
                          </div>
                          {chosen && (
                            <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-fg-primary" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Sub-service unavailable / read-only banner (sanitized, no internal codes) */}
        {serviceBlocked && (
          <div className="mb-2.5 flex items-center justify-between gap-2 rounded-[6px] border border-warning/30 bg-warning/10 px-2.5 py-2 text-xs text-warning">
            <div className="flex min-w-0 items-center gap-2">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {serviceStatus.message ?? "服务暂不可用，请联系管理员"}
              </span>
            </div>
            <Button
              variant="ghost"
              size="sm"
              disabled={loadingModels}
              onClick={() => void refreshServiceModels()}
              className="h-6 shrink-0 px-2 text-[11px] text-warning hover:text-fg-primary"
            >
              <RefreshCw
                className={cn("h-3 w-3", loadingModels && "animate-spin")}
              />
              {loadingModels ? "刷新中…" : "重新检查"}
            </Button>
          </div>
        )}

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

        {/* Attached reference images strip & importing loading chip */}
        {(composer.inputAssets.length > 0 || importingAssets) && (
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

            {importingAssets && (
              <div className="flex h-10 items-center gap-2 rounded-[6px] border border-border-strong bg-app px-3 text-xs text-fg-secondary">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-fg-primary" />
                <span className="tabular-nums">
                  正在导入 {importingCount} 张图片并生成缩略图…
                </span>
              </div>
            )}
          </div>
        )}

        {/* Active Retouch Skill chip */}
        {selectedSkill && (
          <div className="mb-2.5 flex items-center justify-between gap-2 rounded-[6px] border border-border-strong bg-app px-2.5 py-1.5 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-fg-primary" />
              <span className="shrink-0 font-medium text-fg-primary">
                {selectedSkill.name}
              </span>
              <Badge>{selectedSkill.category}</Badge>
              <span className="truncate text-[11px] text-fg-muted">
                {selectedSkill.shortDesc}
              </span>
            </div>
            <button
              type="button"
              disabled={locked}
              onClick={() => updateParams({ skillId: null })}
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-fg-muted hover:bg-hover hover:text-fg-primary cursor-pointer"
              title="取消当前修图 Skill"
            >
              <X className="h-3.5 w-3.5" />
            </button>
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
          ref={textareaRef}
          rows={2}
          disabled={locked}
          value={composer.prompt}
          onChange={(e) => {
            const val = e.target.value;
            setPrompt(val);
            syncMentionState(val, e.target.selectionStart);
          }}
          onClick={(e) => {
            syncMentionState(
              e.currentTarget.value,
              e.currentTarget.selectionStart,
            );
          }}
          onBlur={() => {
            // Delay close slightly so click inside popover completes cleanly
            setTimeout(() => {
              setMentionMatch(null);
              setSlashMatch(null);
            }, 120);
          }}
          onKeyDown={(e) => {
            if (mentionMatch) {
              if (e.key === "ArrowDown" && mentionCandidates.length > 0) {
                e.preventDefault();
                setMentionIndex((i) => (i + 1) % mentionCandidates.length);
                return;
              }
              if (e.key === "ArrowUp" && mentionCandidates.length > 0) {
                e.preventDefault();
                setMentionIndex(
                  (i) =>
                    (i - 1 + mentionCandidates.length) %
                    mentionCandidates.length,
                );
                return;
              }
              if (
                (e.key === "Enter" || e.key === "Tab") &&
                !e.ctrlKey &&
                !e.metaKey &&
                mentionCandidates.length > 0
              ) {
                e.preventDefault();
                handleSelectMentionAsset(
                  mentionCandidates[mentionIndex] ?? mentionCandidates[0],
                );
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setMentionMatch(null);
                return;
              }
            }

            if (slashMatch) {
              if (e.key === "ArrowDown" && slashSkillCandidates.length > 0) {
                e.preventDefault();
                setSlashIndex((i) => (i + 1) % slashSkillCandidates.length);
                return;
              }
              if (e.key === "ArrowUp" && slashSkillCandidates.length > 0) {
                e.preventDefault();
                setSlashIndex(
                  (i) =>
                    (i - 1 + slashSkillCandidates.length) %
                    slashSkillCandidates.length,
                );
                return;
              }
              if (
                (e.key === "Enter" || e.key === "Tab") &&
                !e.ctrlKey &&
                !e.metaKey &&
                slashSkillCandidates.length > 0
              ) {
                e.preventDefault();
                handleSelectSlashSkill(
                  slashSkillCandidates[slashIndex] ?? slashSkillCandidates[0],
                );
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setSlashMatch(null);
                return;
              }
            }

            if (e.key === "Escape" && skillPickerOpen) {
              e.preventDefault();
              setSkillPickerOpen(false);
              return;
            }

            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
              e.preventDefault();
              void handleSubmit();
            }
          }}
          placeholder={
            locked
              ? `当前节点 #${activeRunningNode?.seq} 正在执行中，完成后解锁输入（或点击右侧停止）…`
              : selectedSkill
                ? `已启用「${selectedSkill.name}」，可直接提交一键精修，或输入补充要求（@ 素材 / 切换技能）…`
                : "输入 @ 引用素材库，输入 / 选择修图 Skill，或直接输入提示词（Ctrl/Cmd + Enter 提交）…"
          }
          className="border-0 bg-transparent px-1 py-1 text-sm focus-visible:ring-0"
        />

        {/* Compact controls & submit/stop bar */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={locked || importingAssets}
              onClick={() => void pickAndAttachImages()}
            >
              {importingAssets ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ImagePlus className="h-3.5 w-3.5" />
              )}
              {importingAssets ? "导入中…" : "添加参考图"}
              {!importingAssets && composer.inputAssets.length > 0 && (
                <span className="text-fg-muted tabular-nums">
                  ({composer.inputAssets.length}/16)
                </span>
              )}
            </Button>

            <Button
              variant={selectedSkill ? "primary" : "secondary"}
              size="sm"
              disabled={locked || retouchSkills.length === 0}
              onClick={() => {
                setMentionMatch(null);
                setSlashMatch(null);
                setSkillPickerOpen((v) => !v);
              }}
              title="选择内置专业修图 Skill（也可在输入框输入 / 快速呼出）"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {selectedSkill ? selectedSkill.name : "修图 Skill"}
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
              aria-label="图像模型"
              disabled={composerDisabled}
              value={currentModel}
              onMouseDown={() => void refreshServiceModels()}
              onFocus={() => void refreshServiceModels()}
              onChange={(e) => void selectModel(e.target.value)}
              className="h-7 max-w-44 rounded-[6px] border border-border-default bg-hover px-2 text-xs text-fg-secondary focus:border-border-strong focus:outline-none disabled:opacity-45"
              title="切换图像生成模型（每次打开实时刷新）"
            >
              {modelOptions.length === 0 ? (
                <option value="" className="bg-surface">
                  {loadingModels ? "加载模型中…" : "暂无可用模型"}
                </option>
              ) : (
                modelOptions.map((m) => (
                  <option key={m} value={m} className="bg-surface">
                    模型: {m}
                  </option>
                ))
              )}
            </select>

            <select
              aria-label="输出尺寸"
              disabled={composerDisabled}
              value={composer.params.size}
              onChange={(e) => updateParams({ size: e.target.value })}
              className="h-7 rounded-[6px] border border-border-default bg-hover px-2 text-xs text-fg-secondary focus:border-border-strong focus:outline-none disabled:opacity-45"
            >
              {capabilities.sizes.map((sz) => (
                <option key={sz} value={sz} className="bg-surface">
                  {sz === "auto" ? "尺寸: auto（跟随参考图）" : `尺寸: ${sz}`}
                </option>
              ))}
            </select>

            <select
              aria-label="生成质量"
              disabled={composerDisabled}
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
                disabled={
                  serviceBlocked ||
                  (!composer.prompt.trim() && !selectedSkill)
                }
                onClick={() => void handleSubmit()}
                title={
                  serviceBlocked
                    ? (serviceStatus.message ?? "服务暂不可用")
                    : "提交任务（Ctrl/Cmd + Enter）"
                }
              >
                <Send className="h-3.5 w-3.5" />
                {serviceStatus.readOnly ? "只读模式" : "提交任务"}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
