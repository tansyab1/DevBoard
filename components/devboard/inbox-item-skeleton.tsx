import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * Height of an inbox item that has not loaded: below 768 px, and from there on. The one place of both
 * numbers (RF-6). `px` is the same height for code that counts, such as the estimate of a virtual list.
 * tests/a11y/inbox-item-height.spec.ts compares both with real items.
 */
export const INBOX_SKELETON_HEIGHT = {
  narrow: { className: "h-31", px: 124 },
  wide: { className: "md:h-20", px: 80 },
} as const;

/** Stands for one `InboxItem`. The region around the list needs `aria-busy="true"`. */
export function InboxItemSkeleton({ className }: { className?: string }) {
  return (
    <li
      data-slot="inbox-item-skeleton"
      aria-hidden="true"
      className={cn(
        "flex flex-col rounded-lg border bg-card p-3",
        "md:rounded-none md:border-x-0 md:border-t-0 md:bg-transparent md:px-2",
        INBOX_SKELETON_HEIGHT.narrow.className,
        INBOX_SKELETON_HEIGHT.wide.className,
        className,
      )}
    >
      <span className="flex h-8 items-center gap-2">
        <Skeleton className="size-4 shrink-0" />
        <Skeleton className="w-24 md:w-1/2" />
        <Skeleton className="ms-auto hidden w-24 md:block" />
      </span>
      <Skeleton className="my-1 w-4/5 md:hidden" />
      <Skeleton className="mt-1.5 h-3 w-2/3 md:ms-6" />
      <Skeleton className="mt-2 h-3 w-1/2 md:hidden" />
    </li>
  );
}
