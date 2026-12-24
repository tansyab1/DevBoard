import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const cardVariants = cva(
  "flex flex-col gap-4 rounded-lg border bg-card py-4 text-card-foreground md:gap-6 md:py-6",
  {
    variants: {
      variant: {
        default: "shadow-1",
        flat: "shadow-none",
        danger: "border-destructive shadow-1",
      },
      interactive: {
        true: "transition-colors duration-(--motion-duration-instant) hover:bg-accent has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

/** Raised surface. `interactive` is for a card that is one link as a whole. */
function Card({
  className,
  variant,
  interactive,
  ...props
}: ComponentProps<"div"> & VariantProps<typeof cardVariants>) {
  return (
    <div
      data-slot="card"
      className={cn(cardVariants({ variant, interactive }), className)}
      {...props}
    />
  );
}

function CardHeader({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="card-header"
      className={cn(
        "grid auto-rows-min items-start gap-2 px-4 has-data-[slot=card-action]:grid-cols-[1fr_auto] md:px-6",
        className,
      )}
      {...props}
    />
  );
}

/**
 * The size is always the same; the level is a property of the page, so its author must choose it.
 */
function CardTitle({
  className,
  headingLevel,
  ...props
}: ComponentProps<"h2"> & { headingLevel: 2 | 3 | 4 }) {
  const Heading = `h${headingLevel}` as const;
  return (
    <Heading
      data-slot="card-title"
      className={cn("text-lg font-semibold tracking-heading", className)}
      {...props}
    />
  );
}

function CardDescription({ className, ...props }: ComponentProps<"p">) {
  return (
    <p
      data-slot="card-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}

/** Control at the end of the header, beside title and description. */
function CardAction({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="card-action"
      className={cn("col-start-2 row-span-2 row-start-1 justify-self-end", className)}
      {...props}
    />
  );
}

function CardContent({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="card-content" className={cn("px-4 md:px-6", className)} {...props} />;
}

function CardFooter({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="card-footer"
      className={cn("flex items-center px-4 md:px-6", className)}
      {...props}
    />
  );
}

export { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle };
