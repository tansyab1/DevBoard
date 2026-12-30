"use client";

import { Command as CommandPrimitive, defaultFilter, useCommandState } from "cmdk";
import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { cn } from "@/lib/utils";
import { Dialog, DialogContent, type DialogProps, DialogTitle } from "./dialog";
import { Input } from "./input";

/** Accents of Latin, Greek and Cyrillic. The marks of other scripts are letters and stay. */
const ACCENTS = /[\u0300-\u036f]/g;

const fold = (text: string) => text.normalize("NFKD").replace(ACCENTS, "");

/** Fuzzy match without regard to case and accents. 0 is no match, 1 is the same text. */
export const matchScore = (text: string, query: string) => defaultFilter(fold(text), fold(query));

/** An item with keywords is found by them alone, so that its `value` can be an id. */
const filterItem = (value: string, query: string, keywords?: string[]) =>
  matchScore(keywords?.length ? keywords.join(" ") : value, query);

export type CommandProps = Omit<
  ComponentProps<typeof CommandPrimitive>,
  "label" | "vimBindings" | "asChild"
> & {
  /** Visible label above the field. */
  label: string;
};

/**
 * A text field that filters a list. Focus stays in the field, and `aria-activedescendant` names the
 * active option. For a list that the server filters, set `shouldFilter={false}`.
 */
export function Command({ className, ...props }: CommandProps) {
  return (
    <CommandPrimitive
      data-slot="command"
      filter={filterItem}
      // Ctrl K opens the palette, and with these keys on it would move the active option.
      vimBindings={false}
      className={cn(
        "flex min-h-0 flex-col p-1",
        // cmdk hides its label with inline styles.
        "[&>[cmdk-label]]:not-sr-only! [&>[cmdk-label]]:px-2! [&>[cmdk-label]]:pt-1! [&>[cmdk-label]]:pb-1.5! [&>[cmdk-label]]:text-xs [&>[cmdk-label]]:font-medium [&>[cmdk-label]]:text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

export type CommandInputProps = Omit<
  ComponentProps<typeof CommandPrimitive.Input>,
  "asChild" | "children" | "size"
>;

/** Without options there is no list to open: cmdk itself always says that there is one. */
const useHasOptions = () => useCommandState((state) => state.filtered.count > 0);

/** The id of the active option. cmdk has it only after an arrow key, and not while the owner types. */
function useActiveOption() {
  const field = useRef<HTMLInputElement>(null);
  const [optionId, setOptionId] = useState<string>();
  useEffect(() => {
    const root = field.current?.closest("[cmdk-root]");
    if (!root) return;
    const find = () => setOptionId(root.querySelector("[cmdk-item][aria-selected=true]")?.id);
    find();
    // The options of a new list become active one step after the state of cmdk has changed.
    const observer = new MutationObserver(find);
    observer.observe(root, { subtree: true, childList: true, attributeFilter: ["aria-selected"] });
    return () => observer.disconnect();
  }, []);
  return { field, optionId };
}

/** Named by the `label` of the `Command`. */
export function CommandInput({ className, ref, ...props }: CommandInputProps) {
  const { field, optionId } = useActiveOption();
  useImperativeHandle<HTMLInputElement | null, HTMLInputElement | null>(ref, () => field.current);
  return (
    <CommandPrimitive.Input data-slot="command-input" {...props} ref={field} asChild>
      <Input
        className={cn("mx-1 mb-2 w-auto shrink-0", className)}
        aria-expanded={useHasOptions()}
        aria-activedescendant={optionId}
      />
    </CommandPrimitive.Input>
  );
}

export type CommandListProps = Omit<
  ComponentProps<typeof CommandPrimitive.List>,
  "label" | "asChild"
> & {
  /** Accessible name of the list. */
  label: string;
};

/** cmdk takes a component and no plain element as the child of its list. */
const ListBox = (props: ComponentProps<"div">) => <div {...props} />;

/**
 * cmdk sorts the elements by their score and leaves them so. Each time that the field is empty again, a new list
 * has its order again. Not when the search begins: cmdk makes the best match active at that moment, and would
 * find no option in a list that is new.
 */
function useListKey(): number {
  const isFiltered = useCommandState((state) => state.search !== "");
  const [last, setLast] = useState({ isFiltered, key: 0 });
  if (last.isFiltered !== isFiltered) setLast({ isFiltered, key: last.key + (isFiltered ? 0 : 1) });
  return last.key;
}

/** While the options load, set `aria-busy` and put `Skeleton`s here instead of `CommandEmpty`. */
export function CommandList({ className, children, ...props }: CommandListProps) {
  // A `listbox` must hold options.
  const role = useHasOptions() ? "listbox" : "group";
  return (
    <CommandPrimitive.List
      key={useListKey()}
      data-slot="command-list"
      className={cn(
        "max-h-80 min-h-24 scroll-py-1 overflow-x-hidden overflow-y-auto overscroll-contain",
        className,
      )}
      {...props}
      asChild
    >
      <ListBox role={role}>{children}</ListBox>
    </CommandPrimitive.List>
  );
}

export type CommandEmptyProps = ComponentProps<typeof CommandPrimitive.Empty>;

export function CommandEmpty({ className, ...props }: CommandEmptyProps) {
  return (
    <CommandPrimitive.Empty
      data-slot="command-empty"
      className={cn("px-2 py-6 text-center text-sm wrap-anywhere text-muted-foreground", className)}
      {...props}
    />
  );
}

export type CommandGroupProps = ComponentProps<typeof CommandPrimitive.Group>;

/** Named by its `heading`. */
export function CommandGroup({ className, ...props }: CommandGroupProps) {
  return (
    <CommandPrimitive.Group
      data-slot="command-group"
      className={cn(
        "pb-1 [&>[cmdk-group-heading]]:px-2 [&>[cmdk-group-heading]]:py-1.5 [&>[cmdk-group-heading]]:text-xs [&>[cmdk-group-heading]]:font-medium [&>[cmdk-group-heading]]:tracking-caps [&>[cmdk-group-heading]]:text-muted-foreground [&>[cmdk-group-heading]]:uppercase",
        className,
      )}
      {...props}
    />
  );
}

export type CommandItemProps = Omit<
  ComponentProps<typeof CommandPrimitive.Item>,
  "value" | "keywords"
> &
  (
    | { value?: undefined; keywords?: undefined }
    /** Two options must not share a `value`. The keywords are every text that finds the option. */
    | { value: string; keywords: string[] }
  );

/** Without `value`, the text of the option is its value and finds it. An icon goes first. */
export function CommandItem({ className, ...props }: CommandItemProps) {
  return (
    <CommandPrimitive.Item
      data-slot="command-item"
      className={cn(
        "relative flex scroll-my-1 items-center gap-2 rounded-md px-2 py-1.5 text-base wrap-anywhere select-none md:text-sm",
        "data-[disabled=true]:cursor-not-allowed data-[disabled=true]:opacity-50",
        "data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground",
        // The active option has no focus and so no outline, and the background alone is too faint.
        "before:absolute before:inset-y-1 before:start-0 before:w-0.5 before:rounded-full data-[selected=true]:before:bg-primary forced-colors:data-[selected=true]:before:bg-[Highlight]",
        "[&>svg]:size-4 [&>svg]:shrink-0",
        className,
      )}
      {...props}
    />
  );
}

export type CommandShortcutProps = ComponentProps<"span">;

/** Place for a `Kbd` at the end of an option. Name the key in `aria-keyshortcuts` of the option. */
export function CommandShortcut({ className, ...props }: CommandShortcutProps) {
  return (
    <span
      data-slot="command-shortcut"
      aria-hidden="true"
      className={cn("ms-auto ps-4 text-xs text-muted-foreground", className)}
      {...props}
    />
  );
}

export type CommandDialogProps = DialogProps & {
  /** Accessible name of the dialog. */
  title: string;
  /** One `Command`. */
  children: ReactNode;
};

/** Closes with Escape and with a press outside. The list keeps its height while the owner types. */
export function CommandDialog({ title, children, ...props }: CommandDialogProps) {
  return (
    <Dialog {...props}>
      <DialogContent
        size="lg"
        closeLabel={null}
        className="gap-0 p-1 max-lg:max-w-none md:p-2 [&_[data-slot=command-list]]:h-80"
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        {children}
      </DialogContent>
    </Dialog>
  );
}
