import { CheckIcon, ChevronsUpDownIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { type KeyboardEvent, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
  matchScore,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import type { InboxItemData } from "@/components/devboard/inbox-item";

export type InboxApp = InboxItemData["app"];

export interface AppFilterProps {
  /** The visible apps, as soon as they are known. */
  apps: readonly InboxApp[] | undefined;
  /** The ID of the chosen app. */
  app: string | undefined;
  onChoose: (app: string | undefined) => void;
}

const ALL = "all";

/** One app, or all of them: a field that finds apps by their name, and the list of what it has found. */
export function AppFilter({ apps, app, onChoose }: AppFilterProps) {
  const t = useTranslations("inbox.filters");
  const id = useId();
  const [isOpen, setIsOpen] = useState(false);
  const chosen = apps?.find((each) => each.id === app);

  const choose = (next: string | undefined) => {
    setIsOpen(false);
    onChoose(next);
  };
  const openWithArrow = (event: KeyboardEvent) => {
    if (event.key !== "ArrowDown") return;
    event.preventDefault();
    setIsOpen(true);
  };

  return (
    <div className="flex max-w-full min-w-0 flex-col gap-1 md:flex-row md:items-center md:gap-2">
      <span id={`${id}-label`} className="text-sm font-medium">
        {t("app")}
      </span>
      <Popover open={isOpen} onOpenChange={setIsOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            aria-labelledby={`${id}-label ${id}-value`}
            onKeyDown={openWithArrow}
            // A fixed width, so that nothing moves when the name of the app arrives.
            className="w-full justify-between max-md:h-(--density-control-lg) md:w-44"
          >
            <bdi id={`${id}-value`} className="min-w-0 truncate font-normal">
              {app === undefined ? t("allApps") : (chosen?.name ?? t("appsSelected", { count: 1 }))}
            </bdi>
            <ChevronsUpDownIcon aria-hidden="true" className="text-muted-foreground" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" aria-label={t("app")} className="p-0">
          <Apps apps={apps} app={app} onChoose={choose} />
        </PopoverContent>
      </Popover>
    </div>
  );
}

/**
 * Filters by itself: `Command` alone leaves no option active when the text arrives in one go, as with the first
 * letter, and then Enter does nothing.
 */
function Apps({ apps, app, onChoose }: AppFilterProps) {
  const t = useTranslations("inbox.filters");
  const [text, setText] = useState("");
  const query = text.trim();
  const all = { value: ALL, id: undefined, name: t("allApps"), owner: "" };
  const found = [all, ...(apps ?? []).map((each) => ({ ...each, value: each.id }))]
    .map((each) => ({ ...each, score: matchScore(`${each.name} ${each.owner}`, query) }))
    .filter(({ score }) => query === "" || score > 0);
  if (query !== "") found.sort((one, other) => other.score - one.score);

  return (
    <Command label={t("searchApps")} shouldFilter={false}>
      <CommandInput value={text} onValueChange={setText} />
      <CommandList label={t("app")}>
        {apps && <CommandEmpty>{t("noApps")}</CommandEmpty>}
        {found.map(({ value, id, name, owner }) => (
          <Choice
            key={value}
            value={value}
            keywords={[]}
            isChosen={id === app}
            onSelect={() => onChoose(id)}
          >
            <bdi>{name}</bdi>
            {owner && <bdi className="text-xs text-muted-foreground"> {owner}</bdi>}
          </Choice>
        ))}
      </CommandList>
    </Command>
  );
}

function Choice({
  isChosen,
  children,
  ...props
}: {
  value: string;
  keywords: string[];
  isChosen: boolean;
  onSelect: () => void;
  children: React.ReactNode;
}) {
  return (
    <CommandItem aria-checked={isChosen} {...props}>
      <CheckIcon aria-hidden="true" className={cn(!isChosen && "invisible")} />
      <span className="min-w-0">{children}</span>
    </CommandItem>
  );
}
