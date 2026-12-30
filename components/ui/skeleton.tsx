import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

// The pulse takes 1.5 s (design-system.md §5); there is no token for it. Under reduced motion
// app/globals.css turns the animation off and a static block is left.
const skeletonVariants = cva("block w-full animate-pulse bg-muted [animation-duration:1.5s]", {
  variants: {
    variant: {
      line: "h-4 rounded-sm",
      block: "rounded-lg",
      row: "h-(--table-row-height-compact) rounded-md",
      chart: "h-50 rounded-lg md:h-60",
    },
  },
  defaultVariants: { variant: "line" },
});

/**
 * Placeholder with the size of what it stands for; `className` sets the size, and a `block` has no
 * height without it. The region around it needs `aria-busy="true"`.
 */
function Skeleton({
  className,
  variant = "line",
  ...props
}: Omit<ComponentProps<"span">, "children"> & VariantProps<typeof skeletonVariants>) {
  return (
    <span
      data-slot="skeleton"
      data-variant={variant}
      className={cn(skeletonVariants({ variant }), className)}
      {...props}
      aria-hidden="true"
    />
  );
}

export { Skeleton };
