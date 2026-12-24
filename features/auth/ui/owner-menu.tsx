"use client";

import { LogOutIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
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
import { reloadWhenRestored } from "@/lib/leave-owner-pages";
import type { OwnerAccount } from "../domain/session";
import { useSignOut } from "./sign-out";

const AVATAR_SIZE = 32;

/** The picture in twice its size on the screen (ux-spec.md §6). */
function sharpAvatar(address: string): string {
  const url = new URL(address);
  url.searchParams.set("s", String(2 * AVATAR_SIZE));
  return url.href;
}

export type OwnerMenuProps = Pick<OwnerAccount, "login" | "displayName" | "avatarUrl">;

/** The avatar in the top bar, and the menu of the account that it opens (ux-spec.md §2). */
export function OwnerMenu({ login, displayName, avatarUrl }: OwnerMenuProps) {
  const t = useTranslations("shell");
  const { signOut, isPending } = useSignOut();
  useEffect(reloadWhenRestored, []);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-lg"
          // Outside the button, the top edge of the window would cut the ring off.
          className="rounded-full focus-visible:-outline-offset-2"
        >
          {/* Text and not `aria-label`: axe compares that with the initials, although they are hidden. */}
          <span className="sr-only">{t("accountMenu", { login })}</span>
          <Avatar size={AVATAR_SIZE}>
            <AvatarImage src={avatarUrl && sharpAvatar(avatarUrl)} />
            <AvatarFallback name={displayName ?? login} />
          </Avatar>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuGroup>
          {/* Names keep their own capitals, unlike other labels. */}
          <DropdownMenuLabel className="text-sm tracking-normal wrap-anywhere normal-case">
            {displayName && (
              <>
                <bdi className="block text-popover-foreground">{displayName}</bdi>{" "}
              </>
            )}
            <span className="block font-normal">{`@${login}`}</span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={isPending}
            onSelect={() => void signOut()}
            className="min-h-(--density-control-lg)"
          >
            <LogOutIcon aria-hidden="true" />
            {isPending ? t("signOut.pending") : t("signOut.label")}
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
