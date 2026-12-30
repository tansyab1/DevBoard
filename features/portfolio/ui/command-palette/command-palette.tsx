"use client";

import { SearchIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useRef, useState, useTransition } from "react";
import { RouteProgress } from "@/components/devboard/route-progress";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { useIsHydrated } from "@/lib/datetime/use-is-hydrated";
import type { PaletteEntries } from "./commands";
import { loadPalette } from "./load-palette";
import { OPEN_KEYS, useOpenKey } from "./open-key";
import { PlainPalette } from "./plain-palette";
import { useFocusOnOverview } from "./use-focus-on-overview";
import { usePalettePart } from "./use-palette-part";

const OVERVIEW = "/";
const APPLE = /mac|iphone|ipad/i;

/** Before the owner needs it. A failure shows when the palette opens. */
const loadEarly = () => void loadPalette().catch(() => undefined);

export type CommandPaletteProps = Pick<PaletteEntries, "pages" | "actions">;

/**
 * The search button of the top bar, Ctrl K and ⌘K, and the command palette that they open (S7). Only the
 * button and the frame are in every page; the search itself loads on demand.
 */
export function CommandPalette({ pages, actions }: CommandPaletteProps) {
  const t = useTranslations("palette");
  const path = usePathname();
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [isChanging, startTransition] = useTransition();
  const { Search, hasFailed } = usePalettePart(isOpen);
  const expectOverview = useFocusOnOverview(path);
  /** What the owner has chosen. It waits until the palette is gone. */
  const chosen = useRef<() => void>(undefined);

  const open = () => {
    if (chosen.current) return;
    setQuery("");
    setIsOpen(true);
  };
  useOpenKey(open);

  // They stay the same while the owner types: every option of the list depends on them.
  const go = useCallback(
    (href: string) => startTransition(() => router.push(href)),
    [router, startTransition],
  );
  const choose = useCallback((act: () => void) => {
    // A second press while the palette closes changes nothing.
    chosen.current ??= act;
    setIsOpen(false);
  }, []);
  const hide = useCallback(
    (hideApp: () => void) => {
      expectOverview();
      hideApp();
      // "Back" would show the page of the app from the cache of the router, as if it were still there.
      startTransition(() => router.replace(OVERVIEW));
    },
    [expectOverview, router, startTransition],
  );
  const entries: PaletteEntries = { pages, actions, onGo: go, onChoose: choose };
  const act = () => {
    const run = chosen.current;
    if (!run) return;
    // The dialog gives the focus back right after this.
    setTimeout(() => {
      chosen.current = undefined;
      run();
    });
  };

  return (
    <>
      <OpenButton onOpen={open} />
      <RouteProgress active={isChanging} />
      <Dialog open={isOpen} onOpenChange={setIsOpen}>
        <DialogContent
          size="lg"
          closeLabel={null}
          // The same as `CommandDialog`, which would bring the search into every page.
          className="gap-0 p-1 max-lg:max-w-none md:p-2 [&_[data-slot=command-list]]:h-80"
          aria-describedby={undefined}
          onCloseAutoFocus={act}
        >
          <DialogTitle className="sr-only">{t("title")}</DialogTitle>
          {Search ? (
            <Search {...entries} query={query} onQueryChange={setQuery} path={path} onHide={hide} />
          ) : (
            <PlainPalette
              {...entries}
              hasFailed={hasFailed}
              query={query}
              onQueryChange={setQuery}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function OpenButton({ onOpen }: { onOpen: () => void }) {
  const t = useTranslations("shell");
  // The server does not know the keyboard.
  const isApple = useIsHydrated() && APPLE.test(navigator.platform);

  return (
    <Button
      variant="outline"
      aria-keyshortcuts={OPEN_KEYS}
      onPointerEnter={loadEarly}
      onFocus={loadEarly}
      onClick={({ currentTarget }) => {
        // Safari does not focus a pressed button, and the palette returns the focus to what had it.
        currentTarget.focus();
        onOpen();
      }}
      className="shrink-0 gap-2 px-3 max-md:size-(--density-control-lg) max-md:px-0"
    >
      <SearchIcon />
      {/* Text and not `aria-label`: axe compares that with the keys, although they are hidden. */}
      <span className="sr-only">{t("openSearch")}</span>
      <Kbd aria-hidden="true" className="max-md:hidden @max-2xl:hidden">
        {t(isApple ? "searchShortcut" : "searchShortcutOther")}
      </Kbd>
    </Button>
  );
}
