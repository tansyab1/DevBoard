import { LoaderCircleIcon, LogInIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { GithubLink } from "./github-link";

/** The primary button of S0 and S0b. It looks like a `Button` that can load, but it is a link. */
export function SignInButton({ label }: { label: string }) {
  const t = useTranslations("signIn");

  return (
    <GithubLink
      className={cn(
        buttonVariants({ size: "lg" }),
        // The label may wrap: with large text it is wider than a small screen.
        "h-auto min-h-(--density-control-lg) w-full px-4 py-2 text-center whitespace-normal",
      )}
      pending={
        <>
          <LoaderCircleIcon aria-hidden="true" className="animate-spin" />
          {t("redirecting")}
        </>
      }
    >
      <LogInIcon aria-hidden="true" />
      {label}
    </GithubLink>
  );
}
