import { useTranslations } from "next-intl";
import { type RefObject, useId, useLayoutEffect } from "react";
import { SearchInput } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { QUERY_MAX_LENGTH } from "../../domain/url-state";

/** A field had the focus when its toolbar went. */
let isHandedOver = false;

/**
 * The toolbar that shows while the apps load is replaced by another one when they are there. The owner may
 * be typing just then, so the new field takes the focus over, if it comes in the same step.
 */
function useFocusHandover(field: RefObject<HTMLInputElement | null>): void {
  useLayoutEffect(() => {
    const input = field.current;
    if (!input) return;
    if (isHandedOver) input.focus({ preventScroll: true });
    isHandedOver = false;
    return () => {
      if (document.activeElement !== input) return;
      isHandedOver = true;
      queueMicrotask(() => (isHandedOver = false));
    };
  }, [field]);
}

export interface SearchFieldProps {
  fieldRef: RefObject<HTMLInputElement | null>;
  query: string;
  onType: (query: string) => void;
  /** The focus leaves the field. */
  onLeave: () => void;
}

export function SearchField({ fieldRef, query, onType, onLeave }: SearchFieldProps) {
  const t = useTranslations();
  const id = useId();
  useFocusHandover(fieldRef);

  return (
    <div className="flex max-w-full flex-col gap-1 md:flex-row md:items-center md:gap-2">
      <Label htmlFor={id} className="shrink-0">
        {t("overview.toolbar.filter")}
      </Label>
      <SearchInput
        id={id}
        ref={fieldRef}
        value={query}
        onValueChange={onType}
        onBlur={onLeave}
        maxLength={QUERY_MAX_LENGTH}
        placeholder={t("overview.toolbar.filterPlaceholder")}
        clearLabel={t("common.clearSearch")}
        autoComplete="off"
        spellCheck={false}
        className="min-w-0 md:w-64 max-md:[&_input]:h-(--density-control-lg)"
      />
    </div>
  );
}
