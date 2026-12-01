import { useEffect } from "react";
import {
  Check,
  FolderInput,
  ImagePlus,
  Layers,
  MessageSquarePlus,
  Search,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { toAssetUrl } from "@/services/tauri";
import { useLibraryStore } from "@/stores/libraryStore";
import type { Asset } from "@/types/domain";

interface LibraryPageProps {
  onSendToSession: (assets: Asset[]) => void;
  onStartBatchWithAssets: (assetIds: string[]) => void;
}

export function LibraryPage({
  onSendToSession,
  onStartBatchWithAssets,
}: LibraryPageProps) {
  const assets = useLibraryStore((s) => s.assets);
  const selectedIds = useLibraryStore((s) => s.selectedIds);
  const filter = useLibraryStore((s) => s.filter);
  const load = useLibraryStore((s) => s.load);
  const setFilter = useLibraryStore((s) => s.setFilter);
  const toggleSelect = useLibraryStore((s) => s.toggleSelect);
  const selectAllFiltered = useLibraryStore((s) => s.selectAllFiltered);
  const clearSelection = useLibraryStore((s) => s.clearSelection);
  const importFiles = useLibraryStore((s) => s.importFiles);
  const importFolder = useLibraryStore((s) => s.importFolder);

  useEffect(() => {
    void load();
  }, [load]);

  const keyword = filter.trim().toLowerCase();
  const filtered = keyword
    ? assets.filter((a) => a.name.toLowerCase().includes(keyword))
    : assets;

  const selectedAssets = assets.filter((a) => selectedIds.includes(a.id));

  const handleImportFiles = async () => {
    try {
      const count = await importFiles();
      if (count > 0) toast.success(`已导入 ${count} 张素材（自动 SHA-256 去重）`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleImportFolder = async () => {
    try {
      const count = await importFolder();
      if (count > 0) {
        toast.success(`已从文件夹导入 ${count} 张素材`);
      } else {
        toast.info("未在所选目录中发现可导入的 PNG / JPG / WebP 图片");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col bg-canvas">
      {/* Header */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border-subtle bg-app px-5">
        <div className="flex items-center gap-2.5">
          <h1 className="text-sm font-semibold text-fg-primary">素材库</h1>
          <span className="rounded-[4px] bg-hover px-1.5 py-0.5 text-[11px] text-fg-muted tabular-nums">
            共 {assets.length} 张 · 原图只读
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative w-52">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
            <Input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="按文件名筛选…"
              className="h-7 pl-8 text-xs"
            />
          </div>
          <Button variant="secondary" size="sm" onClick={() => void handleImportFiles()}>
            <ImagePlus className="h-3.5 w-3.5" />
            导入图片
          </Button>
          <Button variant="primary" size="sm" onClick={() => void handleImportFolder()}>
            <FolderInput className="h-3.5 w-3.5" />
            导入文件夹
          </Button>
        </div>
      </header>

      {/* Multi-select action bar */}
      {selectedIds.length > 0 && (
        <div className="flex shrink-0 items-center justify-between border-b border-border-subtle bg-surface px-5 py-2">
          <div className="flex items-center gap-2.5 text-xs">
            <span className="font-medium text-fg-primary tabular-nums">
              已选 {selectedIds.length} 张素材
            </span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => selectAllFiltered(filtered.map((a) => a.id))}
            >
              全选当前
            </Button>
            <Button variant="ghost" size="sm" onClick={clearSelection}>
              取消选择
            </Button>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                onSendToSession(selectedAssets);
                clearSelection();
              }}
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              送入会话输入台
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                onStartBatchWithAssets(selectedIds);
                clearSelection();
              }}
            >
              <Layers className="h-3.5 w-3.5" />
              发起批量生产
            </Button>
          </div>
        </div>
      )}

      {/* Asset grid */}
      <section className="flex-1 overflow-y-auto p-5">
        {filtered.length === 0 ? (
          <div className="mx-auto mt-10 flex max-w-md flex-col items-center rounded-[10px] border border-dashed border-border-default bg-surface/50 px-6 py-14 text-center">
            <ImagePlus className="mb-3 h-7 w-7 text-fg-muted" />
            <div className="text-sm font-medium text-fg-primary">
              素材库暂无图片
            </div>
            <p className="mt-1 text-xs text-fg-muted">
              支持导入单图或整个素材文件夹，自动计算 SHA-256
              去重并生成缩略图；多选后可直接发起批量生产。
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {filtered.map((asset) => {
              const selected = selectedIds.includes(asset.id);
              return (
                <button
                  key={asset.id}
                  type="button"
                  onClick={() => toggleSelect(asset.id)}
                  className={cn(
                    "group relative flex flex-col overflow-hidden rounded-[8px] border bg-surface text-left transition-colors cursor-pointer",
                    selected
                      ? "border-primary ring-1 ring-[var(--ring-focus)]"
                      : "border-border-default hover:border-border-strong",
                  )}
                >
                  <div className="relative aspect-square w-full overflow-hidden bg-canvas checkerboard">
                    <img
                      src={toAssetUrl(asset.thumbPath)}
                      alt={asset.name}
                      className="h-full w-full object-cover"
                    />
                    <div
                      className={cn(
                        "absolute left-2 top-2 flex h-5 w-5 items-center justify-center rounded-[5px] border transition-colors",
                        selected
                          ? "border-primary bg-primary text-primary-fg"
                          : "border-border-strong bg-app/80 text-transparent group-hover:border-fg-secondary",
                      )}
                    >
                      <Check className="h-3 w-3" />
                    </div>
                  </div>
                  <div className="space-y-0.5 p-2.5">
                    <div className="truncate text-xs font-medium text-fg-primary">
                      {asset.name}
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-fg-muted tabular-nums">
                      <span>
                        {asset.width}×{asset.height}
                      </span>
                      <span>{asset.sha256.slice(0, 7)}</span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
