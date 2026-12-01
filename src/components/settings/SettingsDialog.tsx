import { useEffect, useState } from "react";
import {
  Activity,
  CheckCircle2,
  KeyRound,
  Loader2,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { isTauriRuntime, tauriService } from "@/services/tauri";
import { useSettingsStore } from "@/stores/settingsStore";
import type { ProbeResult } from "@/types/domain";

interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function SettingsDialog({ open, onOpenChange }: SettingsDialogProps) {
  const settings = useSettingsStore((s) => s.settings);
  const hasApiKey = useSettingsStore((s) => s.hasApiKey);
  const saving = useSettingsStore((s) => s.saving);
  const save = useSettingsStore((s) => s.save);

  const [baseUrl, setBaseUrl] = useState(settings.baseUrl);
  const [model, setModel] = useState(settings.model);
  const [timeoutSecs, setTimeoutSecs] = useState(String(settings.timeoutSecs));
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<ProbeResult | null>(null);
  const [probeError, setProbeError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setBaseUrl(settings.baseUrl);
      setModel(settings.model);
      setTimeoutSecs(String(settings.timeoutSecs));
      setApiKeyInput("");
      setProbeResult(null);
      setProbeError(null);
    }
  }, [open, settings]);

  const handleProbe = async () => {
    if (!isTauriRuntime()) {
      toast.info("浏览器预览模式无法调用 Rust 网络层，请在桌面端验证连接");
      return;
    }
    setProbing(true);
    setProbeResult(null);
    setProbeError(null);
    try {
      const res = await tauriService.probeProvider({
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        apiKey: apiKeyInput.trim() || undefined,
      });
      setProbeResult(res);
    } catch (err) {
      setProbeError(err instanceof Error ? err.message : String(err));
    } finally {
      setProbing(false);
    }
  };

  const handleSave = async () => {
    const parsedTimeout = Math.max(30, Number(timeoutSecs) || 600);
    try {
      await save(
        {
          ...settings,
          baseUrl: baseUrl.trim(),
          model: model.trim() || "gpt-image-1",
          timeoutSecs: parsedTimeout,
        },
        apiKeyInput.trim() ? apiKeyInput.trim() : undefined,
      );
      toast.success("设置已保存");
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Provider 与全局设置"
        description="API Key 仅写入本机系统钥匙串（Credential Manager / Keychain），绝不落明文、不进前端内存缓存。"
      >
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-fg-secondary">
              Base URL（OpenAI 兼容端点）
            </label>
            <Input
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://api.openai.com/v1"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-fg-secondary">
              默认图像模型
            </label>
            <Input
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="gpt-image-1"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-1.5 text-xs font-medium text-fg-secondary">
                <KeyRound className="h-3.5 w-3.5" />
                API Key
              </label>
              {hasApiKey ? (
                <Badge variant="success">
                  <ShieldCheck className="h-3 w-3" />
                  已保存在系统钥匙串
                </Badge>
              ) : (
                <Badge variant="warning">未配置</Badge>
              )}
            </div>
            <Input
              type="password"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder={
                hasApiKey
                  ? "已配置（留空保持不变，输入新密钥则覆盖）"
                  : "sk-..."
              }
            />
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

          {/* Probe feedback */}
          {probeResult && (
            <div className="flex items-start gap-2 rounded-[6px] border border-success/25 bg-success/10 px-3 py-2 text-xs text-success">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <div className="space-y-0.5">
                <div className="font-medium">{probeResult.message}</div>
                <div className="text-[11px] text-success/80 tabular-nums">
                  {probeResult.endpoint} · 延迟 {probeResult.latencyMs}ms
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
              disabled={probing}
              onClick={() => void handleProbe()}
            >
              {probing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Activity className="h-3.5 w-3.5" />
              )}
              {probing ? "探测中…" : "验证连接"}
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
                {saving ? "保存中…" : "保存配置"}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
