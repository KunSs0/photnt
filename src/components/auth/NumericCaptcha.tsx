import { useEffect, useRef } from "react";
import { RefreshCw } from "lucide-react";

interface NumericCaptchaProps {
  code: string;
  onRefresh: () => void;
}

export function NumericCaptcha({ code, onRefresh }: NumericCaptchaProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;

    // Darkroom neutral background
    ctx.fillStyle = "#111113";
    ctx.fillRect(0, 0, w, h);

    // Subtle monochrome noise lines
    for (let i = 0; i < 4; i++) {
      ctx.strokeStyle = "rgba(161, 161, 170, 0.22)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.random() * w, Math.random() * h);
      ctx.lineTo(Math.random() * w, Math.random() * h);
      ctx.stroke();
    }

    // Subtle noise dots
    for (let i = 0; i < 24; i++) {
      ctx.fillStyle = "rgba(113, 113, 122, 0.35)";
      ctx.fillRect(Math.random() * w, Math.random() * h, 1.5, 1.5);
    }

    // Draw 4 crisp rotated digits
    const step = w / (code.length + 0.6);
    for (let i = 0; i < code.length; i++) {
      const ch = code[i];
      ctx.save();
      const x = step * (i + 0.8);
      const y = h / 2 + (Math.random() * 6 - 3);
      const angle = (Math.random() - 0.5) * 0.35;
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.font = "600 18px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.fillStyle = i % 2 === 0 ? "#fafafa" : "#d4d4d8";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(ch, 0, 0);
      ctx.restore();
    }
  }, [code]);

  return (
    <button
      type="button"
      onClick={onRefresh}
      title="点击刷新验证码"
      className="group relative flex h-8 shrink-0 items-center overflow-hidden rounded-[6px] border border-border-default bg-app transition-colors hover:border-border-strong cursor-pointer"
    >
      <canvas ref={canvasRef} width={96} height={32} className="block" />
      <span className="flex h-full items-center border-l border-border-subtle px-1.5 text-fg-muted transition-colors group-hover:text-fg-primary">
        <RefreshCw className="h-3 w-3" />
      </span>
    </button>
  );
}
