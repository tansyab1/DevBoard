"use client";

import { EllipsisIcon, ExternalLinkIcon, EyeOffIcon, RefreshCwIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { githubPage } from "@/lib/github-addresses";
import { isWebAddress } from "@/lib/web-address";
import type { components } from "@/platform/http/api-types.gen";

export interface AppActionsMenuProps {
  app: Pick<components["schemas"]["App"], "owner" | "name" | "links">;
  context?: "row" | "header";
  /** Without it there is no "Refresh app". */
  onRefresh?: (() => void) | undefined;
  /** The app syncs now, so it cannot be refreshed. */
  isSyncing?: boolean;
  /** Hides the app at once, and moves the focus: the button is usually gone after it. */
  onHide: (trigger: HTMLButtonElement) => void;
}

/** design-system.md §7. The header needs 44 px below 768 px and 32 px from there on (accessibility.md §2). */
const SIZES = { row: "icon-xs", header: "icon-lg" } as const;

/** Every link and action of one app (ux-spec.md S2). Purge is only in Settings › Apps. */
export function AppActionsMenu({
  app: { owner, name, links },
  context = "row",
  onRefresh,
  isSyncing = false,
  onHide,
}: AppActionsMenuProps) {
  const t = useTranslations("appActions");
  const common = useTranslations("common");
  const trigger = useRef<HTMLButtonElement>(null);
  // The address of a link can be free text of `.devboard.yml`.
  const external = links.filter(({ url }) => isWebAddress(url));

  const hide = () => {
    // After the item has given the focus back to the button. The menu does not take it back again.
    queueMicrotask(() => trigger.current && onHide(trigger.current));
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          ref={trigger}
          variant="ghost"
          size={SIZES[context]}
          className={context === "header" ? "md:size-(--density-control-sm)" : undefined}
          aria-label={t("menu", { app: `${owner}/${name}` })}
        >
          <EllipsisIcon aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {external.length > 0 && (
          <>
            <DropdownMenuGroup>
              <DropdownMenuLabel>{t("links")}</DropdownMenuLabel>
              {external.map(({ type, label, url }) => (
                <DropdownMenuItem key={`${type} ${url}`} asChild>
                  <a href={url} target="_blank" rel="noopener noreferrer">
                    <ExternalLinkIcon aria-hidden="true" />
                    <span>
                      {/* The label of a package is only its name. */}
                      {type === "package" && `${t("link.package")} `}
                      <bdi>{label}</bdi>{" "}
                      <span className="text-muted-foreground">
                        {common(githubPage(url) ? "opensGithub" : "opensExternalSite")}
                      </span>
                    </span>
                  </a>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuGroup>
          <DropdownMenuLabel>{t("app")}</DropdownMenuLabel>
          {onRefresh && (
            <DropdownMenuItem disabled={isSyncing} onSelect={onRefresh}>
              <RefreshCwIcon aria-hidden="true" />
              {t("refresh")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={hide}>
            <EyeOffIcon aria-hidden="true" />
            {t("hide")}
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
