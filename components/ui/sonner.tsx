"use client";

import {
  CircleCheckIcon,
  InfoIcon,
  LoaderCircleIcon,
  type LucideIcon,
  OctagonXIcon,
  XIcon,
} from "lucide-react";
import { DismissableLayer } from "radix-ui/internal";
import {
  createContext,
  type FocusEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from "react";
import { toast as sonner, Toaster as SonnerToaster } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from "./button";

/* Sonner adds a stylesheet of its own to the page. It is in no layer, so it wins over every class
   without `!`. Only its layout and its swipe are used. */

/** design-system.md §7. An error has no time: it stays until the owner closes it. */
const DURATION_MS = 5000;
const DURATION_WITH_ACTION_MS = 10_000;
const TICK_MS = 250;

/** Pixels between two toasts. Sonner takes a number only. */
const GAP = 8;
const TOAST = "[data-sonner-toast]";

/** Bottom right; below 768 px in the centre, above the tab bar. */
const LIST = cn(
  "pointer-events-auto z-(--z-toast)! w-90! font-sans!",
  "right-4! bottom-[calc(var(--bottom-bar,0px)+var(--space-4))]!",
  "max-md:left-4! max-md:mx-auto! max-md:w-auto! max-md:max-w-90",
);

/** Moves 4 px up into its place and leaves in 75% of the time. */
const ITEM = cn(
  "max-h-[calc(100dvh-var(--space-4)*2)] w-full! overflow-y-auto overscroll-contain rounded-lg border bg-popover text-sm text-popover-foreground shadow-3",
  "data-[swiping=false]:transition-[transform,opacity]! data-[removed=false]:duration-(--motion-duration-normal)! data-[removed=false]:ease-out-expo!",
  "data-[removed=true]:duration-(--motion-duration-fast)! data-[removed=true]:ease-in!",
  "motion-safe:data-[mounted=false]:[--y:translateY(var(--space-1))]!",
  "motion-safe:data-[removed=true]:[--y:translateY(calc(var(--lift)*var(--offset)+var(--space-1)))]!",
  "motion-reduce:data-[removed=true]:[--y:translateY(calc(var(--lift)*var(--offset)))]!",
  // Out of reach for Tab too. In a low viewport there is room for one toast only.
  "data-[visible=false]:invisible [@media(max-height:--spacing(100))]:data-[front=false]:invisible",
  // Sonner removes the outline, so this is the one of `app/globals.css` again.
  "focus-visible:outline-2! focus-visible:outline-offset-2! focus-visible:outline-ring!",
);

const KINDS = {
  success: [CircleCheckIcon, "text-success"],
  info: [InfoIcon, "text-info"],
  error: [OctagonXIcon, "text-destructive"],
  loading: [LoaderCircleIcon, "animate-spin text-muted-foreground"],
} satisfies Record<string, [LucideIcon, string]>;

const isShown = (item: Element) => getComputedStyle(item).visibility !== "hidden";

/** A toast loses no time while the owner cannot see it, points at the toasts or has focus there. */
function isPaused(item: Element) {
  const isInUse = item.closest("section")?.matches(":hover, :focus-within");
  return Boolean(isInUse) || document.hidden || !isShown(item);
}

function overlaps(a: Element, b: Element) {
  const [first, second] = [a.getBoundingClientRect(), b.getBoundingClientRect()];
  return (
    first.left < second.right &&
    second.left < first.right &&
    first.top < second.bottom &&
    second.top < first.bottom
  );
}

/**
 * Sets `--toast-inset`, which the scroll padding and the end of the page add to their size
 * (accessibility.md §2), and brings a focused control out from under a new toast.
 */
function reserveSpace() {
  const items = [...document.querySelectorAll<HTMLElement>(TOAST)].filter(isShown);
  const { style } = document.documentElement;
  if (items.length === 0) {
    style.removeProperty("--toast-inset");
    return;
  }
  const height = items.reduce((sum, item) => sum + item.offsetHeight + GAP, -GAP);
  style.setProperty("--toast-inset", `calc(${height}px + var(--space-4))`);

  const focused = document.activeElement;
  if (!focused || focused === document.body || focused.closest(TOAST)) return;
  if (items.some((item) => overlaps(item, focused))) focused.scrollIntoView({ block: "nearest" });
}

const ToasterContext = createContext({ closeLabel: "", leave: () => {} });

export type ToastAction = { label: string; onClick: () => void };

type ToastProps = {
  id: string | number;
  kind: keyof typeof KINDS;
  text: ReactNode;
  action?: ToastAction;
};

function durationOf({ kind, action }: Pick<ToastProps, "kind" | "action">) {
  if (kind === "error" || kind === "loading") return Infinity;
  return action ? DURATION_WITH_ACTION_MS : DURATION_MS;
}

function Toast({ id, kind, text, action }: ToastProps) {
  const box = useRef<HTMLDivElement>(null);
  const { closeLabel, leave } = useContext(ToasterContext);
  const duration = durationOf({ kind, action });
  const [Icon, iconClass] = KINDS[kind];

  useEffect(() => {
    const item = box.current?.closest(TOAST);
    if (!item) return;
    const observer = new ResizeObserver(reserveSpace);
    observer.observe(item);
    return () => {
      observer.disconnect();
      reserveSpace();
    };
  }, []);

  // Not the timer of Sonner, which runs on while a toast has focus or is out of view.
  useEffect(() => {
    const item = box.current?.closest(TOAST);
    if (!item || duration === Infinity) return;
    let remaining = duration;
    const timer = setInterval(() => {
      if (isPaused(item)) return;
      remaining -= TICK_MS;
      if (remaining > 0) return;
      clearInterval(timer);
      sonner.dismiss(id);
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [id, duration, text]);

  const close = () => {
    leave();
    sonner.dismiss(id);
  };

  return (
    <div ref={box} data-slot="toast" data-kind={kind} className="flex items-start gap-3 p-3 ps-4">
      <Icon aria-hidden="true" className={cn("mt-2 size-4 shrink-0", iconClass)} />
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-32 flex-1 py-1.5 wrap-anywhere">{text}</div>
        {action && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              close();
              action.onClick();
            }}
          >
            {action.label}
          </Button>
        )}
      </div>
      <Button variant="ghost" size="icon-sm" aria-label={closeLabel} onClick={close}>
        <XIcon />
      </Button>
    </div>
  );
}

type ToastOptions = {
  /** The id of a toast that this one replaces, for example the result of a loading toast. */
  id?: string | number;
  action?: ToastAction;
};

function show(kind: ToastProps["kind"], text: ReactNode, { id, action }: ToastOptions = {}) {
  return sonner.custom(
    (toastId) => <Toast id={toastId} kind={kind} text={text} action={action} />,
    { id, duration: Infinity },
  );
}

/**
 * Shows a short message and returns its id. Never the only place of the information: a success is
 * gone after 5 s, or after 10 s with an action. An error stays and needs an action.
 */
export const toast = {
  success: (text: ReactNode, options?: ToastOptions) => show("success", text, options),
  info: (text: ReactNode, options?: ToastOptions) => show("info", text, options),
  error: (text: ReactNode, options: ToastOptions & { action: ToastAction }) =>
    show("error", text, options),
  /** Stays until a toast with its `id` replaces it. */
  loading: (text: ReactNode, options?: Pick<ToastOptions, "id">) => show("loading", text, options),
  /** Without an id, closes all. */
  dismiss: (id?: string | number) => void sonner.dismiss(id),
};

export type ToasterProps = {
  /** Accessible name of the region that holds the toasts. */
  label: string;
  /** Accessible name of the close button of a toast. */
  closeLabel: string;
};

/**
 * The place of the toasts, once in the app and outside `main`. A screen reader reads each new toast
 * when it is idle. Alt+T moves focus to the newest one, and Escape returns it.
 */
export function Toaster({ label, closeLabel }: ToasterProps) {
  const region = useRef<HTMLDivElement>(null);
  const origin = useRef<EventTarget | null>(null);

  const enter = (event: FocusEvent) => {
    // Sonner would pull focus back when Tab leaves the last toast, and without an outline.
    event.stopPropagation();
    const { currentTarget, relatedTarget, target } = event;
    if (!currentTarget.contains(relatedTarget)) origin.current = relatedTarget;
    // Alt+T focuses the list, which has no size and so no visible outline.
    if (target.matches("[data-sonner-toaster]")) target.querySelector<HTMLElement>(TOAST)?.focus();
  };

  /** Returns focus to the element that had it before, or else to `main`. */
  const leave = useCallback(() => {
    for (const target of [origin.current, document.querySelector("main")]) {
      if (!region.current?.contains(document.activeElement)) return;
      if (target instanceof HTMLElement) target.focus({ preventScroll: true });
    }
  }, []);

  const context = useMemo(() => ({ closeLabel, leave }), [closeLabel, leave]);

  return (
    <ToasterContext value={context}>
      {/* A branch is no outside for Radix, so a press on a toast does not close a dialog. */}
      <DismissableLayer.Branch
        ref={region}
        onFocusCapture={enter}
        onKeyDown={({ key }) => key === "Escape" && leave()}
      >
        <SonnerToaster
          customAriaLabel={label}
          expand
          gap={GAP}
          className={LIST}
          toastOptions={{ className: ITEM }}
        />
      </DismissableLayer.Branch>
    </ToasterContext>
  );
}
