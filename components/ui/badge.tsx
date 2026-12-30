import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** design-system.md §7. The `status-*` variants are for `StatusBadge`, which adds icon and label. */
export const badgeVariants = cva(
  [
    "inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 rounded-sm border border-transparent px-1.5 text-xs font-medium whitespace-nowrap",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
    // As a link: a target of 24 px (accessibility.md §2) around the 20 px of the badge.
    "[a&]:relative [a&]:underline-offset-2 [a&]:after:absolute [a&]:after:-inset-0.75 [a&]:hover:underline",
  ],
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground",
        secondary: "bg-secondary text-secondary-foreground",
        outline: "border-border text-foreground",
        destructive: "bg-destructive text-destructive-foreground",
        success: "bg-success-subtle text-success-foreground",
        warning: "bg-warning-subtle text-warning-foreground",
        info: "bg-info-subtle text-info-foreground",
        "status-idea": "bg-status-idea-bg text-status-idea-fg",
        "status-building": "bg-status-building-bg text-status-building-fg",
        "status-released": "bg-status-released-bg text-status-released-fg",
        "status-maintained": "bg-status-maintained-bg text-status-maintained-fg",
        "status-archived": "bg-status-archived-bg text-status-archived-fg",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

export type BadgeProps = ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean };

export function Badge({ className, variant, asChild = false, ...props }: BadgeProps) {
  const Component = asChild ? Slot.Root : "span";

  return (
    <Component data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}
