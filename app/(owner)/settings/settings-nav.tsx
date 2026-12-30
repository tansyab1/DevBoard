"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const PAGES = ["sync", "apps", "appearance", "account"] as const;

/** Links and not tabs, because each one is a page of its own (ux-spec.md, S5). */
export function SettingsNav({ className }: { className?: string }) {
  const t = useTranslations("settings");
  const path = usePathname();

  return (
    <nav aria-label={t("navigation")} className={className}>
      <ul className="flex flex-wrap gap-1 lg:@xl:flex-col">
        {PAGES.map((page) => {
          const href = `/settings/${page}`;
          const isOpen = path === href;
          return (
            <li key={page}>
              <Link
                href={href}
                prefetch={false}
                aria-current={isOpen ? "page" : undefined}
                className={cn(
                  "flex h-(--density-control-lg) items-center rounded-full px-4 text-sm font-medium md:h-(--density-control-md) lg:@xl:rounded-md lg:@xl:px-3",
                  isOpen
                    ? "bg-accent font-semibold text-accent-foreground"
                    : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                )}
              >
                {t(`${page}.heading`)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
