import { OctagonAlertIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/components/ui/sonner";
import { type Minutes, useSaveInterval } from "./queries";

const INTERVALS: readonly Minutes[] = [5, 10, 15];

/** Saves each choice at once. `id` is that of the control, for its label. */
export function IntervalSelect({ id, minutes }: { id: string; minutes: Minutes }) {
  const t = useTranslations();
  const { mutate, variables, isPending, isError } = useSaveInterval();
  const [helpId, errorId] = [`${id}-help`, `${id}-error`];

  const save = (choice: Minutes) =>
    mutate(choice, {
      // Only for the last choice: an earlier one does not matter any more.
      onError: () =>
        toast.error(t("settings.sync.intervalFailed"), {
          action: { label: t("common.retry"), onClick: () => save(choice) },
        }),
    });

  return (
    <>
      <p id={helpId} className="text-muted-foreground">
        {t("settings.sync.intervalHelp")}
      </p>
      <Select
        value={String(isPending ? variables : minutes)}
        // The list below has no other values.
        onValueChange={(value) => save(Number(value) as Minutes)}
      >
        <SelectTrigger
          id={id}
          aria-invalid={isError || undefined}
          aria-describedby={isError ? `${helpId} ${errorId}` : helpId}
          className="min-w-40 max-md:h-(--density-control-lg) max-md:w-full"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {INTERVALS.map((count) => (
            <SelectItem key={count} value={String(count)} className="max-md:min-h-11">
              {t("settings.sync.intervalOption", { count })}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {isError && (
        // Not announced here: the toast says the same.
        <p id={errorId} className="flex items-start gap-1.5 text-destructive">
          <OctagonAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {t("settings.sync.intervalFailed")}
        </p>
      )}
    </>
  );
}
