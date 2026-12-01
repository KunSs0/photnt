import { useEffect, useState } from "react";
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { isTauriRuntime, tauriService } from "@/services/tauri";
import { useAuthStore } from "@/stores/authStore";
import { useSettingsStore } from "@/stores/settingsStore";
import type { ProbeResult } from "@/types/domain";

interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function SettingsDialog({ open, onOpenChange }: SettingsDialogProps) {
  const settings = useSettingsStore((s) => s.settings);
  const hasApiKey = useSettingsStore((s) => s.hasApiKey);
  const serviceStatus = useSettingsStore((s) => s.serviceStatus);
  const availableModels = useSettingsStore((s) => s.availableModels);
  const loadingModels = useSettingsStore((s) => s.loadingModels);
  const saving = useSettingsStore((s) => s.saving);
  const save = useSettingsStore((s) => s.save);
  const loadSettings = useSettingsStore((s) => s.load);
  const refreshServiceModels = useSettingsStore((s) => s.refreshServiceModels);
  const user = useAuthStore((s) => s.user);
  const refreshProfile = useAuthStore((s) => s.refreshProfile);

  const [model, setModel] = useState(settings.model);
  const [timeoutSecs, setTimeoutSecs] = useState(String(settings.timeoutSecs));
  const [probing, setProbing] = useState(false);
  const [provisioning, setProvisioning] = useState(false);
  const [probeResult, setProbeResult] = useState<ProbeResult | null>(null);
  const [probeError, setProbeError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setModel(settings.model);
      setTimeoutSecs(String(settings.timeoutSecs));
      setProbeResult(null);
      setProbeError(null);
      void refreshServiceModels();
    }
  }, [open, settings.model, settings.timeoutSecs, refreshServiceModels]);

  // 当实时白名单返回且当前输入不在列表中时，自动对齐到首个可用模型
  useEffect(() => {
    if (!open || availableModels.length === 0) return;
    if (!availableModels.some((m) => m.id === model)) {
      setModel(availableModels[0].id);
    }
  }, [open, availableModels, model]);

  const handleProbe = async () => {
    if (!isTauriRuntime()) return;
    setProbing(true);
    setProbeResult(null);
    setProbeError(null);
    try {
      const res = await tauriService.probeProvider({
        model: model.trim(),
      });
      setProbeResult(res);
    } catch (err) {
      setProbeError(err instanceof Error ? err.message : String(err));
    } finally {
      setProbing(false);
    }
  };

  const handleRefreshAuth = async () => {
    if (!isTauriRuntime()) return;
    setProvisioning(true);
    try {
      await tauriService.provisionDesktopKey();
      await Promise.all([
        loadSettings(),
        refreshServiceModels(),
        refreshProfile(),
      ]);
      toast.success("账号授权与可用模型已刷新");
    } catch (err) {
      await refreshServiceModels();
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setProvisioning(false);
    }
  };

  const handleSave = async () => {
    const parsedTimeout = Math.max(30, Number(timeoutSecs) || 600);
    try {
      await save({
        ...settings,
        model: model.trim() || availableModels[0]?.id || "gpt-image-1",
        timeoutSecs: parsedTimeout,
      });
      toast.success("设置已保存");
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const renderStatusBadge = () => {
    if (serviceStatus.available && hasApiKey) {
      return (
        <Badge variant="success">
          <ShieldCheck className="h-3 w-3" />
          已授权
        </Badge>
      );
    }
    if (serviceStatus.state === "not_configured") {
      return <Badge variant="warning">服务未配置</Badge>;
    }
    if (serviceStatus.state === "disabled") {
      return <Badge variant="warning">服务暂停</Badge>;
    }
    if (!serviceStatus.available) {
      return <Badge variant="warning">服务暂不可用</Badge>;
    }
    return <Badge variant="warning">未授权</Badge>;
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="应用设置"
        description="管理默认生成模型、请求超时与当前账号的服务状态。"
      >
        <div className="space-y-4">
          {/* Account & auth status (sanitized: no URLs, group IDs, or raw secrets) */}
          <div className="flex items-center justify-between gap-3 rounded-[6px] border border-border-default bg-app px-3 py-2.5">
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-2">
                <span className="truncate text-xs font-medium text-fg-primary">
                  {user?.email || user?.username || "未登录"}
                </span>
                {renderStatusBadge()}
              </div>
              {user && (
                <div className="text-[11px] text-fg-muted tabular-nums">
                  可用余额：${user.balance.toFixed(2)}
                </div>
              )}
            </div>
            <Button
              variant="secondary"
              size="sm"
              disabled={provisioning}
              onClick={() => void handleRefreshAuth()}
            >
              <RefreshCw
                className={`h-3 w-3 ${provisioning ? "animate-spin" : ""}`}
              />
              {provisioning ? "刷新中…" : "刷新授权"}
            </Button>
          </div>

          {!serviceStatus.available && (
            <div className="flex items-start gap-2 rounded-[6px] border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{serviceStatus.message ?? "服务暂不可用，请联系管理员"}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="block text-xs font-medium text-fg-secondary">
                默认图像模型
              </label>
              <button
                type="button"
                disabled={loadingModels}
                onClick={() => void refreshServiceModels()}
                className="inline-flex items-center gap-1 text-[11px] text-fg-muted hover:text-fg-primary cursor-pointer disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3 w-3 ${loadingModels ? "animate-spin" : ""}`}
                />
                {loadingModels ? "拉取中…" : "刷新模型"}
              </button>
            </div>
            {availableModels.length > 0 ? (
              <select
                aria-label="默认图像模型"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="h-8 w-full rounded-[6px] border border-border-default bg-app px-2.5 text-xs text-fg-primary focus:border-border-strong focus:outline-none"
              >
                {availableModels.map((item) => (
                  <option key={item.id} value={item.id} className="bg-surface">
                    {item.id}
                  </option>
                ))}
              </select>
            ) : (
              <Input
                value={model}
                disabled={!serviceStatus.available}
                onChange={(e) => setModel(e.target.value)}
                placeholder={
                  serviceStatus.available
                    ? "gpt-image-1"
                    : "当前服务不可用，暂无可选模型"
                }
              />
            )}
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-fg-secondary">
              请求超时（秒）
            </label>
            <Input
              type="number"
              min={30}
              max={1800}
              value={timeoutSecs}
              onChange={(e) => setTimeoutSecs(e.target.value)}
              className="tabular-nums"
            />
          </div>

          {probeResult && (
            <div className="flex items-start gap-2 rounded-[6px] border border-success/25 bg-success/10 px-3 py-2 text-xs text-success">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <div className="space-y-0.5">
                <div className="font-medium">{probeResult.message}</div>
                <div className="text-[11px] text-success/80 tabular-nums">
                  响应延迟 {probeResult.latencyMs}ms
                </div>
              </div>
            </div>
          )}

          {probeError && (
            <div className="flex items-start gap-2 rounded-[6px] border border-danger/25 bg-danger/10 px-3 py-2 text-xs text-danger">
              <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{probeError}</span>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 border-t border-border-subtle pt-3">
            <Button
              variant="secondary"
              size="sm"
              disabled={probing || !serviceStatus.available}
              onClick={() => void handleProbe()}
            >
              {probing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Activity className="h-3.5 w-3.5" />
              )}
              {probing ? "检测中…" : "测试连通性"}
            </Button>

            <div className="flex items-center gap-2">
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                取消
              </Button>
              <Button
                variant="primary"
                disabled={saving}
                onClick={() => void handleSave()}
              >
                {saving ? "保存中…" : "保存设置"}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
