import { useTranslations } from "next-intl";
import { NeedsAttentionBadge } from "@/components/devboard/needs-attention-badge";
import { type AppStatus, StatusBadge } from "@/components/devboard/status-badge";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

interface SampleApp {
  readonly key: "trailNotes" | "tinyLedger" | "paperKit";
  readonly status: AppStatus;
  readonly age: { readonly unit: "hours" | "days" | "weeks"; readonly count: number };
  readonly prs: number;
  readonly issues: number;
  readonly waitingPr?: { readonly number: string; readonly days: number };
}

/** Invented apps. Nothing here comes from the data of the owner. */
const SAMPLE_APPS: readonly SampleApp[] = [
  {
    key: "trailNotes",
    status: "released",
    age: { unit: "days", count: 3 },
    prs: 2,
    issues: 5,
    waitingPr: { number: "42", days: 10 },
  },
  {
    key: "tinyLedger",
    status: "building",
    age: { unit: "hours", count: 4 },
    prs: 1,
    issues: 3,
  },
  {
    key: "paperKit",
    status: "maintained",
    age: { unit: "weeks", count: 2 },
    prs: 0,
    issues: 1,
  },
];

/** Dots of 1 px in the colour of borders, 24 px apart (design-system.md §6). */
const DOT_GRID =
  "bg-[radial-gradient(var(--border)_1px,transparent_1px)] bg-size-[var(--space-6)_var(--space-6)]";

/** A small overview of invented apps beside the sign-in. Decoration: hidden from assistive technology. */
export function ProductPreview({ className }: { className?: string }) {
  const t = useTranslations();
  const flagged = SAMPLE_APPS.filter((app) => app.waitingPr).length;

  return (
    <div
      data-slot="product-preview"
      aria-hidden="true"
      className={cn(
        "pointer-events-none items-center justify-center border-s bg-muted p-(--space-page-gutter) select-none",
        DOT_GRID,
        className,
      )}
    >
      <Card className="w-full max-w-2xl overflow-hidden gap-3 py-0 pt-4 md:gap-4 md:py-0 md:pt-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4">
          <p className="text-lg font-semibold tracking-heading">{t("overview.heading")}</p>
          <p className="text-muted-foreground">
            {t("overview.appCount", { count: SAMPLE_APPS.length })}
          </p>
          <Badge variant="warning" className="ms-auto">
            {t("overview.strip.needAttention", { count: flagged })}
          </Badge>
        </div>
        <Table container={false} lines="two">
          <TableHeader>
            <TableRow>
              <TableHead className="ps-4">{t("overview.columns.app")}</TableHead>
              <TableHead>{t("overview.columns.status")}</TableHead>
              <TableHead>{t("overview.columns.latestRelease")}</TableHead>
              <TableHead className="pe-4">{t("overview.columns.prsAndIssues")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {SAMPLE_APPS.map((app) => (
              <SampleRow key={app.key} app={app} />
            ))}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}

function SampleRow({ app }: { app: SampleApp }) {
  const t = useTranslations();

  return (
    <TableRow flagged={app.waitingPr !== undefined}>
      <TableCell className="py-3 ps-4">
        <p className="font-semibold">{t(`signIn.preview.${app.key}.name`)}</p>
        <p className="text-xs text-muted-foreground">
          {t(`signIn.preview.${app.key}.description`)}
        </p>
        {app.waitingPr && (
          <NeedsAttentionBadge
            showReason
            reason={t("attention.reason.pull_request", {
              number: app.waitingPr.number,
              duration: t("time.long.days", { count: app.waitingPr.days }),
            })}
            className="mt-1.5"
          />
        )}
      </TableCell>
      <TableCell>
        <StatusBadge status={app.status} />
      </TableCell>
      <TableCell>
        <p className="font-mono text-xs">{t(`signIn.preview.${app.key}.release`)}</p>
        <p className="text-xs whitespace-nowrap text-muted-foreground">
          {t(`time.ago.${app.age.unit}`, { count: app.age.count })}
        </p>
      </TableCell>
      <TableCell className="pe-4 text-xs whitespace-nowrap">
        <p>{t("overview.row.prs", { count: app.prs })}</p>
        <p className="text-muted-foreground">{t("overview.row.issues", { count: app.issues })}</p>
      </TableCell>
    </TableRow>
  );
}
