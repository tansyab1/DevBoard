import { CheckIcon, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface EmptyStateProps {
  icon: LucideIcon;
  /** Names the situation in at most 50 characters. */
  title: string;
  /** One sentence with the cause. */
  description: ReactNode;
  /** The size of the heading does not depend on it. */
  headingLevel: 1 | 2 | 3 | 4;
  variant?: "neutral" | "positive" | "error" | "not-found";
  /** Inside a table or a card. */
  compact?: boolean;
  /** Up to two buttons or links whose labels are verbs. */
  actions?: ReactNode;
  className?: string;
}

/**
 * A page or a region with nothing to show. While cached data exists, an error is an `Alert` above
 * that data instead.
 */
export function EmptyState({
  icon: Icon,
  title,
  description,
  headingLevel,
  variant = "neutral",
  compact = false,
  actions,
  className,
}: EmptyStateProps) {
  const Heading = `h${headingLevel}` as const;

  return (
    <div
      data-slot="empty-state"
      data-variant={variant}
      className={cn(
        "flex flex-col items-center text-center",
        compact ? "gap-3 px-4 py-6" : "gap-4 px-4 py-12",
        className,
      )}
    >
      <div
        className={cn(
          "relative flex shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground",
          compact ? "size-10" : "size-14",
          variant === "error" && "text-danger-foreground",
        )}
      >
        <Icon aria-hidden="true" className={compact ? "size-5" : "size-8"} />
        {variant === "positive" && (
          <span className="absolute -right-1 -bottom-1 flex rounded-full border border-background bg-success-subtle p-0.5 text-success-foreground">
            <CheckIcon aria-hidden="true" className={compact ? "size-3.5" : "size-4"} />
          </span>
        )}
      </div>
      <div className="flex max-w-[60ch] flex-col gap-1">
        <Heading
          // S8 moves the focus to its h1.
          tabIndex={headingLevel === 1 ? -1 : undefined}
          className={cn("font-semibold wrap-anywhere", compact ? "text-base" : "text-xl")}
        >
          {title}
        </Heading>
        <p className="text-sm wrap-anywhere text-muted-foreground">{description}</p>
      </div>
      {actions && (
        <div
          data-slot="empty-state-actions"
          className="flex w-full flex-col items-stretch justify-center gap-2 md:flex-row md:items-center"
        >
          {actions}
        </div>
      )}
    </div>
  );
}
