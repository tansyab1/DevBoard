import { useTranslations } from "next-intl";
import { type ComponentProps, type ReactNode, useId, useLayoutEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { PaletteEntries } from "./commands";

const ROWS = 6;

export interface PlainPaletteProps extends PaletteEntries {
  /** The part that searches did not come. */
  hasFailed: boolean;
  query: string;
  onQueryChange: (query: string) => void;
}

/** The palette without the part that searches: first a field to type in, or else every entry as a button. */
export function PlainPalette({ hasFailed, query, onQueryChange, ...entries }: PlainPaletteProps) {
  const t = useTranslations("palette");
  const field = useId();
  const list = useRef<HTMLDivElement>(null);
  const hadFocus = useRef(false);

  // The field goes, and the dialog would take its focus. There the keys do nothing.
  useLayoutEffect(() => {
    if (hasFailed && hadFocus.current) list.current?.querySelector("button")?.focus();
  }, [hasFailed]);

  return (
    <div className="flex min-h-0 flex-col p-1" aria-busy={!hasFailed}>
      {!hasFailed && (
        <>
          <label
            htmlFor={field}
            className="px-2 pt-1 pb-1.5 text-xs font-medium text-muted-foreground"
          >
            {t("label")}
          </label>
          <Field
            id={field}
            hadFocus={hadFocus}
            className="mx-1 mb-2 w-auto shrink-0"
            placeholder={t("placeholder")}
            autoComplete="off"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
          />
        </>
      )}
      <p role="status" className={hasFailed ? "px-2 py-1.5 text-muted-foreground" : "sr-only"}>
        {t(hasFailed ? "searchUnavailable" : "loading")}
      </p>
      {/* Firefox makes a scrolling part a stop for Tab, and this one has buttons inside. */}
      <div ref={list} tabIndex={-1} className="h-80 overflow-y-auto">
        {hasFailed ? <Entries {...entries} /> : <LoadingRows />}
      </div>
    </div>
  );
}

/** Tells at its end whether it had the focus. Its own component, because the effects of a parent end later. */
function Field({
  hadFocus,
  ...props
}: ComponentProps<typeof Input> & { hadFocus: { current: boolean } }) {
  const ref = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const field = ref.current;
    return () => {
      hadFocus.current = document.activeElement === field;
    };
  }, [hadFocus]);
  return <Input ref={ref} {...props} />;
}

export const LoadingRows = () => (
  <div className="flex flex-col gap-1 px-2 py-1.5">
    {Array.from({ length: ROWS }, (_, row) => (
      <Skeleton key={row} variant="row" />
    ))}
  </div>
);

function Entries({ pages, actions, onChoose, onGo }: PaletteEntries) {
  const t = useTranslations("palette.groups");
  return (
    <>
      <Group name={t("goTo")}>
        {pages.map(({ id, label, Icon, href }) => (
          <Entry key={id} onClick={() => onChoose(() => onGo(href))}>
            <Icon />
            {label}
          </Entry>
        ))}
      </Group>
      <Group name={t("actions")}>
        {actions.map(({ id, label, Icon, run }) => (
          <Entry key={id} onClick={() => onChoose(run)}>
            <Icon />
            {label}
          </Entry>
        ))}
      </Group>
    </>
  );
}

function Group({ name, children }: { name: string; children: ReactNode }) {
  const heading = useId();
  return (
    <div role="group" aria-labelledby={heading} className="flex flex-col pb-1">
      <p
        id={heading}
        className="px-2 py-1.5 text-xs font-medium tracking-caps text-muted-foreground uppercase"
      >
        {name}
      </p>
      {children}
    </div>
  );
}

const Entry = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <Button
    variant="ghost"
    onClick={onClick}
    className="justify-start rounded-md px-2 font-normal max-md:h-(--density-control-lg) focus-visible:-outline-offset-2"
  >
    {children}
  </Button>
);
