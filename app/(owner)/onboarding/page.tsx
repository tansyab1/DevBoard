import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { readConnection } from "@/app/api/v1/github-connection/connection";
import { Logo } from "@/components/devboard/logo";
import { requireOwnerPage } from "@/features/auth/infrastructure/owner-page";
import { type Connection, ConnectStep } from "@/features/onboarding/ui/connect-step";
import { Import } from "@/features/onboarding/ui/slots/import";
import { Scope } from "@/features/onboarding/ui/slots/scope";
import { StepCard, Stepper } from "@/features/onboarding/ui/stepper";
import { CATALOGUE } from "@/i18n/catalogue";
import { ClientMessages } from "@/i18n/client-messages";
import { getWebDatabase } from "@/platform/db";
import { logger } from "@/platform/logging";

interface OnboardingPageProps {
  searchParams: Promise<{ step?: string | string[] }>;
}

/** The first step for every value that is no step. */
async function readStep(searchParams: OnboardingPageProps["searchParams"]) {
  const { step } = await searchParams;
  return step === "scope" || step === "import" ? step : "connect";
}

export async function generateMetadata({ searchParams }: OnboardingPageProps): Promise<Metadata> {
  await requireOwnerPage();
  const { heading, ...onboarding } = CATALOGUE.onboarding;
  return { title: `${onboarding[await readStep(searchParams)].heading} · ${heading}` };
}

/** S1: connect GitHub, choose what to import, and import it. It has no shell. */
export default async function OnboardingPage({ searchParams }: OnboardingPageProps) {
  await requireOwnerPage();
  const step = await readStep(searchParams);
  const connection = step === "import" ? null : await readFirst();
  if (step === "scope" && connection && connection.status !== "connected") redirect("/onboarding");
  // Only `/github/setup` and a later step lead to this address, the sign-in to the one without a step.
  const isReturn = (await searchParams).step === "connect";

  return (
    <ClientMessages namespaces={["common", "onboarding", "settings", "sync"]}>
      <div className="mx-auto box-content flex max-w-160 flex-col gap-8 px-(--space-page-gutter) py-6 md:py-10">
        <header>
          {/* The drawing has some clear space on its left, so its rows line up with the text below. */}
          <Logo variant="horizontal" className="-ms-1" />
        </header>
        <main tabIndex={-1} className="flex flex-col gap-6 focus-visible:outline-offset-8">
          <h1>{CATALOGUE.onboarding.heading}</h1>
          <Stepper current={step} />
          <StepCard step={step}>
            {step === "connect" && <ConnectStep initial={connection} isReturn={isReturn} />}
            {step === "scope" && <Scope />}
            {step === "import" && <Import />}
          </StepCard>
        </main>
      </div>
    </ClientMessages>
  );
}

/** Never fails: without a state the browser asks the API, and shows its failure with "Retry". */
async function readFirst(): Promise<Connection | null> {
  try {
    return (await readConnection(getWebDatabase())).data;
  } catch (error) {
    logger.error("the GitHub connection could not be read", {}, error);
    return null;
  }
}
