import * as React from "react";
import { cn } from "@/lib/utils";

export function Input({
  className,
  type = "text",
  ...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      data-slot="input"
      type={type}
      className={cn(
        "flex h-8 w-full rounded-[6px] border border-border-default bg-hover px-2.5 py-1 text-xs text-fg-primary placeholder:text-fg-muted transition-colors focus-visible:outline-none focus-visible:border-border-strong focus-visible:ring-1 focus-visible:ring-[var(--ring-focus)] disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}
