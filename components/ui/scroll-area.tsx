"use client";

import { ScrollArea as ScrollAreaPrimitive } from "radix-ui";
import { type ComponentProps, useEffect, useState } from "react";
import { cn } from "@/lib/utils";

/** `useIsScrolling` of the dialog watches the area only. This one also watches its content. */
function useHasOverflow(viewport: HTMLElement | null) {
  const [hasOverflow, setHasOverflow] = useState(false);

  useEffect(() => {
    if (!viewport) return;
    const observer = new ResizeObserver(() => {
      setHasOverflow(viewport.scrollHeight > viewport.clientHeight);
    });
    observer.observe(viewport);
    if (viewport.firstElementChild) observer.observe(viewport.firstElementChild);
    return () => observer.disconnect();
  }, [viewport]);

  return hasOverflow;
}

export type ScrollAreaProps = Omit<
  ComponentProps<typeof ScrollAreaPrimitive.Root>,
  "asChild" | "type" | "aria-label" | "aria-labelledby"
> &
  ({ "aria-label": string } | { "aria-labelledby": string });

/**
 * Scrolls vertically inside the height that `className` or a flex parent gives it. While there is
 * more content than room, it is a named region and a stop for Tab, so that the arrow keys scroll it.
 * Its focus outline lies 4 px outside: leave that room around it.
 */
export function ScrollArea({ className, children, ...props }: ScrollAreaProps) {
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const hasOverflow = useHasOverflow(viewport);
  const {
    "aria-label": label,
    "aria-labelledby": labelledBy,
    ...rest
  } = props as { "aria-label"?: string; "aria-labelledby"?: string };

  return (
    <ScrollAreaPrimitive.Root
      data-slot="scroll-area"
      type="auto"
      className={cn("relative flex min-h-0 flex-col", className)}
      {...rest}
    >
      <ScrollAreaPrimitive.Viewport
        ref={setViewport}
        data-slot="scroll-area-viewport"
        // Radix makes the content a table, which grows with long words instead of cutting them.
        className="min-h-0 flex-1 rounded-[inherit] [&>div]:block!"
        {...(hasOverflow && {
          role: "region",
          "aria-label": label,
          "aria-labelledby": labelledBy,
          tabIndex: 0,
        })}
      >
        {children}
      </ScrollAreaPrimitive.Viewport>
      <ScrollAreaPrimitive.Scrollbar
        data-slot="scroll-area-scrollbar"
        orientation="vertical"
        className="flex w-2.5 touch-none p-0.5 select-none"
      >
        <ScrollAreaPrimitive.Thumb
          data-slot="scroll-area-thumb"
          // Forced colours hide a background, but not a border.
          className="relative flex-1 rounded-sm bg-input transition-colors duration-(--motion-duration-instant) hover:bg-muted-foreground active:bg-muted-foreground forced-colors:border-4"
        />
      </ScrollAreaPrimitive.Scrollbar>
    </ScrollAreaPrimitive.Root>
  );
}
