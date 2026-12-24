"use client";

import { cva, type VariantProps } from "class-variance-authority";
import { XIcon } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import {
  type ComponentProps,
  createContext,
  type FocusEvent,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { cn } from "@/lib/utils";
import { Button } from "./button";

/* Shared with the alert dialog, the sheet and the popover. */

/** Fade and easing of every overlay (design-system.md §5). */
export const OVERLAY_MOTION = [
  "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:ease-out-expo",
  "data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:ease-in",
];

/** Dialogs and sheets leave in 75% of the time in which they enter. */
const MODAL_MOTION = [
  ...OVERLAY_MOTION,
  "duration-(--motion-duration-slow) data-[state=closed]:duration-[calc(var(--motion-duration-slow)*0.75)]",
];

/**
 * No token exists for the scrim. This is the darkest neutral of each theme: the text colour in light
 * and the page colour in dark, so the page never becomes lighter than the dialog.
 */
const SCRIM = cn(
  "fixed inset-0 z-(--z-overlay) bg-[light-dark(var(--foreground),var(--background))]/60",
  // Over a dialog that is already open, and below its own, which comes later in the document.
  "[[role$=dialog]~&]:z-(--z-modal)",
  MODAL_MOTION,
);

export const MODAL_SURFACE = cn(
  "fixed z-(--z-modal) flex scroll-py-2 flex-col gap-4 overflow-y-auto overscroll-contain border bg-popover p-4 text-sm text-popover-foreground shadow-3 md:p-6",
  MODAL_MOTION,
);

/** Moves 4 px up into its place. Centred by margins, so the movement has `transform` for itself. */
export const dialogContentVariants = cva(
  [
    MODAL_SURFACE,
    "inset-2 m-auto h-fit max-h-[calc(100dvh-var(--space-4))] rounded-xl",
    "motion-safe:data-[state=closed]:slide-out-to-bottom-1 motion-safe:data-[state=open]:slide-in-from-bottom-1",
  ],
  {
    variants: { size: { sm: "max-w-100", default: "max-w-130", lg: "max-w-160" } },
    defaultVariants: { size: "default" },
  },
);

const LockContext = createContext(false);

export type LockProps = {
  /**
   * While true, neither Escape, a press outside nor a close button closes the dialog; only the
   * caller can. For the time in which an action runs. Give the button of that action `loading` and
   * not `disabled`, so that focus stays on it.
   */
  locked?: boolean;
};

export function LockProvider({ locked = false, children }: LockProps & { children: ReactNode }) {
  return <LockContext value={locked}>{children}</LockContext>;
}

const ignorePress = (event: MouseEvent) => event.preventDefault();

/** Look of a scrim, and a press on it does not take focus out of the dialog. */
export const SCRIM_PROPS = { className: SCRIM, onMouseDown: ignorePress };

type CloseProps = Pick<ComponentProps<"button">, "aria-disabled" | "onClick">;

/** A locked close button does nothing, but stays a stop for Tab. */
export function useLockedClose({ onClick, "aria-disabled": ariaDisabled }: CloseProps): CloseProps {
  const isLocked = useContext(LockContext);
  return {
    "aria-disabled": isLocked || ariaDisabled,
    onClick: isLocked ? ignorePress : onClick,
  };
}

/** Counts the titles of the overlay around it. */
const OverlayContext = createContext<(() => () => void) | null>(null);

/** Whether this is rendered inside another overlay. */
export const useIsNested = () => useContext(OverlayContext) !== null;

/** Tells the overlay around it that it has a title. */
export function useTitle() {
  const register = useContext(OverlayContext);
  useLayoutEffect(() => register?.(), [register]);
}

/**
 * Throws when an overlay opens without a title, because a screen reader would announce a dialog
 * without a name. The types cannot see a missing child. Render the title together with the content
 * and not later.
 */
export function OverlayScope({ hasName, children }: { hasName?: boolean; children: ReactNode }) {
  const titles = useRef(0);
  const register = useCallback(() => {
    titles.current += 1;
    return () => {
      titles.current -= 1;
    };
  }, []);

  useEffect(() => {
    if (!hasName && titles.current === 0) {
      throw new Error("An open dialog needs a title. It can have the class sr-only.");
    }
  }, [hasName]);

  return <OverlayContext value={register}>{children}</OverlayContext>;
}

/**
 * Whether a part has more height than it shows. Only then it needs to be a stop for Tab, so that the
 * keyboard can scroll text without a control in it.
 */
export function useIsScrolling(element: HTMLElement | null) {
  const [isScrolling, setIsScrolling] = useState(false);

  useEffect(() => {
    if (!element) return;
    // It also calls back once right after `observe`.
    const observer = new ResizeObserver(() => {
      setIsScrolling(element.scrollHeight > element.clientHeight);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);

  return isScrolling;
}

type FocusProps = {
  onFocus?: (event: FocusEvent<HTMLDivElement>) => void;
  onOpenAutoFocus?: (event: Event) => void;
  onCloseAutoFocus?: (event: Event) => void;
};

/**
 * Radix moves focus without scrolling, also when Tab goes from the last control to the first, so the
 * focused control could be out of view.
 *
 * Radix returns focus to the trigger only. Without a usable trigger, focus goes to the element that
 * had it before, or else to `main`, and is never lost. A caller with a better target calls
 * `preventDefault` in `onCloseAutoFocus` and moves focus itself.
 */
export function useOverlayFocus({ onFocus, onOpenAutoFocus, onCloseAutoFocus }: FocusProps) {
  const opener = useRef<Element | null>(null);

  return {
    onFocus: (event: FocusEvent<HTMLDivElement>) => {
      onFocus?.(event);
      const { currentTarget, target } = event;
      // React also sends the focus events of a nested overlay here.
      if (target !== currentTarget && currentTarget.contains(target)) {
        target.scrollIntoView({ block: "nearest" });
      }
    },
    onOpenAutoFocus: (event: Event) => {
      opener.current = document.activeElement;
      onOpenAutoFocus?.(event);
    },
    onCloseAutoFocus: (event: Event) => {
      onCloseAutoFocus?.(event);
      if (event.defaultPrevented) return;
      // Radix moves focus after this handler.
      queueMicrotask(() => {
        for (const target of [opener.current, document.querySelector("main")]) {
          if (document.activeElement !== document.body) return;
          if (target instanceof HTMLElement) target.focus({ preventScroll: true });
        }
      });
    },
  };
}

type ModalEvents = FocusProps & {
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
};

export function useModalEvents({ onEscapeKeyDown, ...focus }: ModalEvents) {
  const isLocked = useContext(LockContext);
  return {
    ...useOverlayFocus(focus),
    onEscapeKeyDown: (event: KeyboardEvent) => {
      onEscapeKeyDown?.(event);
      if (isLocked) event.preventDefault();
    },
  };
}

export type ModalContentProps = ComponentProps<typeof DialogPrimitive.Content> & {
  /** Accessible name of the close button, or null when the design has no such button. */
  closeLabel: string | null;
};

/** The dialog and the sheet differ only in their look. */
export function ModalContent({
  overlaySlot,
  closeLabel,
  children,
  onFocus,
  onOpenAutoFocus,
  onCloseAutoFocus,
  onEscapeKeyDown,
  onInteractOutside,
  ...props
}: ModalContentProps & { overlaySlot: string }) {
  const isLocked = useContext(LockContext);
  const events = useModalEvents({ onFocus, onOpenAutoFocus, onCloseAutoFocus, onEscapeKeyDown });

  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay data-slot={overlaySlot} {...SCRIM_PROPS} />
      <DialogPrimitive.Content
        {...props}
        {...events}
        onInteractOutside={(event) => {
          onInteractOutside?.(event);
          if (isLocked) event.preventDefault();
        }}
      >
        <OverlayScope>{children}</OverlayScope>
        {closeLabel !== null && (
          <DialogClose asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={closeLabel}
              className="absolute end-2 top-2 max-md:size-(--density-control-lg) md:end-4 md:top-4"
            >
              <XIcon />
            </Button>
          </DialogClose>
        )}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

/* The dialog. */

export type DialogProps = Omit<ComponentProps<typeof DialogPrimitive.Root>, "modal"> & LockProps;

export function Dialog({ locked, ...props }: DialogProps) {
  return (
    <LockProvider locked={locked}>
      <DialogPrimitive.Root {...props} />
    </LockProvider>
  );
}

export type DialogTriggerProps = ComponentProps<typeof DialogPrimitive.Trigger>;

export function DialogTrigger(props: DialogTriggerProps) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

export type DialogCloseProps = ComponentProps<typeof DialogPrimitive.Close>;

export function DialogClose(props: DialogCloseProps) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} {...useLockedClose(props)} />;
}

export type DialogContentProps = ModalContentProps & VariantProps<typeof dialogContentVariants>;

/** Needs a `DialogTitle`. Long content belongs in a `DialogBody`, between header and footer. */
export function DialogContent({ className, size, ...props }: DialogContentProps) {
  return (
    <ModalContent
      data-slot="dialog-content"
      overlaySlot="dialog-overlay"
      className={cn(dialogContentVariants({ size }), className)}
      {...props}
    />
  );
}

export type DialogHeaderProps = ComponentProps<"div">;

/** Leaves room for the close button. */
export function DialogHeader({ className, ...props }: DialogHeaderProps) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex shrink-0 flex-col gap-2 pe-12", className)}
      {...props}
    />
  );
}

export type DialogBodyProps = ComponentProps<"div">;

/**
 * The part that scrolls, while header and footer stay in view. In a viewport of 400 px or less the
 * whole dialog scrolls (accessibility.md §2). While it scrolls, it is a stop for Tab.
 */
export function DialogBody({ className, ref, ...props }: DialogBodyProps) {
  const [body, setBody] = useState<HTMLDivElement | null>(null);
  useImperativeHandle<HTMLDivElement | null, HTMLDivElement | null>(ref, () => body, [body]);
  const isScrolling = useIsScrolling(body);
  const titleId = body?.closest("[aria-labelledby]")?.getAttribute("aria-labelledby") ?? undefined;

  return (
    <div
      data-slot="dialog-body"
      className={cn(
        // The padding keeps the focus outline of a control inside the part that is not cut off.
        "-mx-4 -my-1 min-h-0 scroll-py-2 overflow-y-auto overscroll-contain px-4 py-1 md:-mx-6 md:px-6",
        "[@media(max-height:--spacing(100))]:shrink-0 [@media(max-height:--spacing(100))]:overflow-visible",
        className,
      )}
      {...props}
      {...(isScrolling && { role: "region", "aria-labelledby": titleId, tabIndex: 0 })}
      ref={setBody}
    />
  );
}

export type DialogFooterProps = ComponentProps<"div">;

/** For the buttons. Below 768 px they stand under each other, full width and 44 px high. */
export function DialogFooter({ className, ...props }: DialogFooterProps) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex shrink-0 flex-col gap-2 max-md:*:min-h-(--density-control-lg) md:flex-row md:justify-end",
        className,
      )}
      {...props}
    />
  );
}

export const TITLE = "text-lg font-semibold wrap-break-word";
export const DESCRIPTION = "text-sm wrap-break-word text-muted-foreground";

export type DialogTitleProps = ComponentProps<typeof DialogPrimitive.Title>;

export function DialogTitle({ className, ...props }: DialogTitleProps) {
  useTitle();
  return (
    <DialogPrimitive.Title data-slot="dialog-title" className={cn(TITLE, className)} {...props} />
  );
}

export type DialogDescriptionProps = ComponentProps<typeof DialogPrimitive.Description>;

export function DialogDescription({ className, ...props }: DialogDescriptionProps) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(DESCRIPTION, className)}
      {...props}
    />
  );
}
