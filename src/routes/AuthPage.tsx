import { useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Eye,
  EyeOff,
  Layers,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import {
  generateNumericCode,
  verifyNumericCode,
} from "@/components/auth/captcha";
import { NumericCaptcha } from "@/components/auth/NumericCaptcha";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/authStore";

type AuthMode = "login" | "register";

export function AuthPage() {
  const login = useAuthStore((s) => s.login);
  const register = useAuthStore((s) => s.register);
  const verify2Fa = useAuthStore((s) => s.verify2Fa);
  const cancel2Fa = useAuthStore((s) => s.cancel2Fa);
  const loadPublicSettings = useAuthStore((s) => s.loadPublicSettings);
  const publicSettings = useAuthStore((s) => s.publicSettings);
  const pending2Fa = useAuthStore((s) => s.pending2Fa);
  const submitting = useAuthStore((s) => s.submitting);

  const [mode, setMode] = useState<AuthMode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [invitationCode, setInvitationCode] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [captchaCode, setCaptchaCode] = useState(() => generateNumericCode(4));
  const [captchaInput, setCaptchaInput] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void loadPublicSettings();
  }, [loadPublicSettings]);

  useEffect(() => {
    if (!publicSettings.registrationEnabled && mode === "register") {
      setMode("login");
    }
  }, [publicSettings.registrationEnabled, mode]);

  const refreshCaptcha = () => {
    setCaptchaCode(generateNumericCode(4));
    setCaptchaInput("");
  };

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError(null);
    setConfirmPassword("");
    refreshCaptcha();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError("请输入有效的邮箱地址（如 user@example.com）");
      return;
    }
    if (password.length < 6) {
      setError("密码长度需至少 6 位");
      return;
    }
    if (mode === "register" && password !== confirmPassword) {
      setError("两次输入的密码不一致");
      return;
    }
    if (
      mode === "register" &&
      publicSettings.invitationCodeEnabled &&
      !invitationCode.trim()
    ) {
      setError("当前需要填写邀请码才能注册");
      return;
    }
    if (!verifyNumericCode(captchaInput, captchaCode)) {
      setError("验证码错误，请重新输入");
      refreshCaptcha();
      return;
    }

    try {
      const outcome =
        mode === "login"
          ? await login({
              email: trimmedEmail,
              password,
            })
          : await register({
              email: trimmedEmail,
              password,
              invitationCode: invitationCode.trim() || undefined,
            });

      if (outcome.requires2fa) {
        setTotpCode("");
        toast.info("该账号已开启两步验证，请输入 6 位动态码");
        return;
      }

      if (outcome.user) {
        toast.success(
          `${mode === "login" ? "欢迎回来" : "注册成功"}，${outcome.user.username}`,
        );
        if (!outcome.serviceStatus.available && outcome.serviceStatus.message) {
          toast.warning(outcome.serviceStatus.message);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      refreshCaptcha();
    }
  };

  const handleSubmit2Fa = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!/^\d{6}$/.test(totpCode.trim())) {
      setError("请输入 6 位数字动态码");
      return;
    }
    try {
      const outcome = await verify2Fa(totpCode.trim());
      if (outcome.user) {
        toast.success(`验证通过，欢迎 ${outcome.user.username}`);
        if (!outcome.serviceStatus.available && outcome.serviceStatus.message) {
          toast.warning(outcome.serviceStatus.message);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="flex h-full w-full items-center justify-center bg-canvas px-4 text-fg-primary select-none">
      <div className="w-full max-w-[380px] rounded-[10px] border border-border-default bg-surface p-6 shadow-[0_12px_32px_rgba(0,0,0,0.45)]">
        {/* Brand */}
        <div className="mb-5 flex flex-col items-center text-center">
          <div className="mb-2.5 flex h-9 w-9 items-center justify-center rounded-[8px] border border-border-default bg-app">
            <Layers className="h-4 w-4 text-fg-primary" />
          </div>
          <h1 className="text-base font-semibold tracking-tight text-fg-primary">
            Photnt
          </h1>
          <p className="mt-1 text-xs text-fg-muted">
            AI 驱动的图像生产工作台
          </p>
        </div>

        {/* 2FA Step 2 view */}
        {pending2Fa ? (
          <form onSubmit={(e) => void handleSubmit2Fa(e)} className="space-y-4">
            <div className="flex items-start gap-2.5 rounded-[6px] border border-border-default bg-app p-3 text-xs">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-fg-secondary" />
              <div className="space-y-0.5">
                <div className="font-medium text-fg-primary">两步验证</div>
                <div className="text-fg-muted">
                  账号 {pending2Fa.emailMasked} 已启用动态口令，请输入验证器中的
                  6 位数字。
                </div>
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium text-fg-secondary">
                6 位动态验证码
              </label>
              <Input
                autoFocus
                inputMode="numeric"
                maxLength={6}
                value={totpCode}
                onChange={(e) =>
                  setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                }
                placeholder="000000"
                className="text-center text-sm tracking-[0.35em] tabular-nums"
              />
            </div>

            {error && (
              <div className="flex items-center gap-2 rounded-[6px] border border-danger/25 bg-danger/10 px-2.5 py-2 text-xs text-danger">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="lg"
                onClick={() => {
                  setError(null);
                  cancel2Fa();
                }}
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                返回
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="lg"
                disabled={submitting}
                className="flex-1 justify-center"
              >
                {submitting ? "验证中…" : "确认登录"}
              </Button>
            </div>
          </form>
        ) : (
          <>
            {publicSettings.registrationEnabled && (
              <div className="mb-5 grid grid-cols-2 rounded-[6px] border border-border-default bg-app p-0.5">
                <button
                  type="button"
                  onClick={() => switchMode("login")}
                  className={cn(
                    "rounded-[5px] py-1.5 text-xs font-medium transition-colors cursor-pointer",
                    mode === "login"
                      ? "bg-active text-fg-primary"
                      : "text-fg-secondary hover:text-fg-primary",
                  )}
                >
                  登录
                </button>
                <button
                  type="button"
                  onClick={() => switchMode("register")}
                  className={cn(
                    "rounded-[5px] py-1.5 text-xs font-medium transition-colors cursor-pointer",
                    mode === "register"
                      ? "bg-active text-fg-primary"
                      : "text-fg-secondary hover:text-fg-primary",
                  )}
                >
                  注册
                </button>
              </div>
            )}

            <form
              onSubmit={(e) => void handleSubmit(e)}
              className="space-y-3.5"
            >
              <div className="space-y-1">
                <label className="block text-xs font-medium text-fg-secondary">
                  邮箱账号
                </label>
                <Input
                  autoFocus
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="user@example.com"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-fg-secondary">
                  密码
                </label>
                <div className="relative">
                  <Input
                    type={showPassword ? "text" : "password"}
                    autoComplete={
                      mode === "login" ? "current-password" : "new-password"
                    }
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="请输入密码（至少 6 位）"
                    className="pr-8"
                  />
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-fg-muted hover:text-fg-primary cursor-pointer"
                    aria-label={showPassword ? "隐藏密码" : "显示密码"}
                  >
                    {showPassword ? (
                      <EyeOff className="h-3.5 w-3.5" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>

              {mode === "register" && (
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-fg-secondary">
                    确认密码
                  </label>
                  <Input
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="请再次输入密码"
                  />
                </div>
              )}

              {mode === "register" && publicSettings.invitationCodeEnabled && (
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-fg-secondary">
                    邀请码
                  </label>
                  <Input
                    value={invitationCode}
                    onChange={(e) => setInvitationCode(e.target.value)}
                    placeholder="请输入邀请码"
                  />
                </div>
              )}

              <div className="space-y-1">
                <label className="block text-xs font-medium text-fg-secondary">
                  验证码
                </label>
                <div className="flex items-center gap-2">
                  <Input
                    inputMode="numeric"
                    maxLength={4}
                    value={captchaInput}
                    onChange={(e) =>
                      setCaptchaInput(
                        e.target.value.replace(/\D/g, "").slice(0, 4),
                      )
                    }
                    placeholder="4 位数字"
                    className="tabular-nums tracking-widest"
                  />
                  <NumericCaptcha
                    code={captchaCode}
                    onRefresh={refreshCaptcha}
                  />
                </div>
              </div>

              {error && (
                <div className="flex items-center gap-2 rounded-[6px] border border-danger/25 bg-danger/10 px-2.5 py-2 text-xs text-danger">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <Button
                type="submit"
                variant="primary"
                size="lg"
                disabled={submitting}
                className="mt-1 w-full justify-center"
              >
                {submitting
                  ? "处理中…"
                  : mode === "login"
                    ? "登录工作台"
                    : "注册并进入"}
              </Button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
