import { useTranslations } from "next-intl";
import { type ReactNode, type RefObject, useId } from "react";
import { Part } from "../sync/part";
import { AppRowsSkeleton } from "./app-rows";

/** What a list of this page is made of. Without `items` it is still loading, or could not be read. */
export interface Listed<Item> {
  readonly items: readonly Item[] | undefined;
  readonly hasFailed: boolean;
  readonly onRetry: () => void;
}

export interface SectionProps {
  readonly title: string;
  /** Shown once it is known. */
  readonly count: number | undefined;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly state: Pick<Listed<unknown>, "hasFailed" | "onRetry">;
  readonly children: (headingId: string) => ReactNode;
}

/** One list with its heading, which is there before the list is. */
export function Section({ title, count, headingRef, state, children }: SectionProps) {
  const t = useTranslations();
  const headingId = useId();
  const isLoading = count === undefined && !state.hasFailed;

  return (
    <Part
      label={(id) => (
        <h3 id={id} ref={headingRef} tabIndex={-1}>
          <span id={headingId}>
            {count === undefined ? title : t("common.labelWithCount", { label: title, count })}
          </span>
        </h3>
      )}
      isLoading={isLoading}
      failure={state.hasFailed ? t("settings.apps.loadFailed") : undefined}
      onRetry={state.onRetry}
    >
      {isLoading ? <AppRowsSkeleton /> : children(headingId)}
    </Part>
  );
}
