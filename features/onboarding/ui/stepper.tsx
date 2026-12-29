"use client";

import { CheckIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useRef } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { reloadWhenRestored } from "@/lib/leave-owner-pages";
import { cn } from "@/lib/utils";

const STEPS = ["connect", "scope", "import"] as const;
export type Step = (typeof STEPS)[number];

/** Where the owner is in the onboarding. It is not a navigation (design-system.md §8). */
export function Stepper({ current }: { current: Step }) {
  const t = useTranslations("onboarding");
  const position = STEPS.indexOf(current);
  const label = t(`steps.${current}`);

  return (
    <>
      <p className="text-sm text-muted-foreground md:hidden">
        {t("stepOf", { step: position + 1, total: STEPS.length, label })}
      </p>
      <ol
        aria-label={t("stepper")}
        className="flex flex-wrap gap-x-6 gap-y-2 text-sm max-md:hidden"
      >
        {STEPS.map((step, index) => (
          <li
            key={step}
            aria-current={step === current ? "step" : undefined}
            className={cn(
              "flex items-center gap-2",
              step === current ? "font-semibold" : "text-muted-foreground",
            )}
          >
            <Badge variant={step === current ? "default" : "outline"} className="min-w-5">
              {index < position ? <CheckIcon aria-hidden="true" /> : index + 1}
            </Badge>
            {t(`steps.${step}`)}
            {index < position && <span className="sr-only">{t("stepDone")}</span>}
          </li>
        ))}
      </ol>
    </>
  );
}

const HEADING = {
  connect: "connect.heading",
  scope: "scope.heading",
  import: "import.heading",
} as const satisfies Record<Step, string>;

/** The card of a step with its heading, which gets the focus when the step changes. */
export function StepCard({ step, children }: { step: Step; children: ReactNode }) {
  const t = useTranslations("onboarding");
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef(step);

  // The page has no owner menu, which does this on the other pages.
  useEffect(reloadWhenRestored, []);

  useEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    heading.current?.focus();
  }, [step]);

  return (
    <Card data-step={step}>
      <CardHeader>
        <CardTitle ref={heading} id={STEP_HEADING} headingLevel={2} tabIndex={-1}>
          {t(HEADING[step])}
        </CardTitle>
      </CardHeader>
      {children}
    </Card>
  );
}

/** The heading of the open step. */
export const STEP_HEADING = "step-heading";
