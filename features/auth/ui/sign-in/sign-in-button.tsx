import { LoaderCircleIcon, LogInIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { GithubLink } from "./github-link";

const START = "/auth/github/start";

/**
 * The primary button of S0 and S0b. It looks like a `Button` that can load, but it is a link. With
 * `choosesAccount`, GitHub shows its account picker instead of agreeing at once for the same account.
 */
export function SignInButton({
  label,
  choosesAccount = false,
}: {
  label: string;
  choosesAccount?: boolean;
}) {
  const t = useTranslations("signIn");

  return (
    <GithubLink
      href={choosesAccount ? `${START}?account=other` : START}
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
