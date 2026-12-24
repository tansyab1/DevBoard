import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** One key of a shortcut. A hint and not a control. */
function Kbd({ className, ...props }: ComponentProps<"kbd">) {
  return (
    <kbd
      data-slot="kbd"
      className={cn(
        "inline-flex min-h-5 w-fit min-w-5 items-center justify-center rounded-sm border bg-muted px-1 font-mono text-2xs font-medium text-muted-foreground select-none",
        className,
      )}
      {...props}
    />
  );
}

/** The keys of one shortcut. HTML marks a combination as `kbd` elements inside a `kbd`. */
function KbdGroup({ className, ...props }: ComponentProps<"kbd">) {
  return (
    <kbd
      data-slot="kbd-group"
      className={cn("inline-flex items-center gap-1", className)}
      {...props}
    />
  );
}

export { Kbd, KbdGroup };
