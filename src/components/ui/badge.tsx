import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-[5px] border px-1.5 py-0.5 text-[11px] font-medium leading-none tabular-nums",
  {
    variants: {
      variant: {
        default:
          "bg-hover text-fg-secondary border-border-default",
        success:
          "bg-success/10 text-success border-success/25",
        warning:
          "bg-warning/10 text-warning border-warning/25",
        danger:
          "bg-danger/10 text-danger border-danger/25",
        running:
          "bg-running/10 text-running border-border-strong",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <span
      data-slot="badge"
      className={cn(badgeVariants({ variant, className }))}
      {...props}
    />
  );
}
