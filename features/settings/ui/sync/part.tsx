import { OctagonAlertIcon, RotateCcwIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useId, useRef } from "react";
import { Button } from "@/components/ui/button";

export interface PartProps {
  /** Gets the id by which it names the part. */
  label: (id: string) => ReactNode;
  isLoading: boolean;
  /** Says that the values cannot be read, and takes their place. */
  failure?: string | undefined;
  onRetry: () => void;
  children: ReactNode;
}

/** One setting with its name, which is there before the values are. */
export function Part({ label, isLoading, failure, onRetry, children }: PartProps) {
  const t = useTranslations("common");
  const region = useRef<HTMLDivElement>(null);
  const labelId = useId();

  return (
    <div
      ref={region}
      role="group"
      aria-labelledby={labelId}
      aria-busy={isLoading}
      tabIndex={-1}
      className="grid gap-2"
    >
      {label(labelId)}
      {failure ? (
        <>
          <p role="alert" className="flex items-start gap-2 text-destructive">
            <OctagonAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {failure}
          </p>
          <Button
            variant="outline"
            size="sm"
            className="min-w-0 max-md:h-(--density-control-lg) md:justify-self-start"
            onClick={() => {
              // The button is about to go, and the focus would go with it.
              region.current?.focus();
              onRetry();
            }}
          >
            <RotateCcwIcon aria-hidden="true" />
            {t("retry")}
          </Button>
        </>
      ) : (
        children
      )}
    </div>
  );
}
