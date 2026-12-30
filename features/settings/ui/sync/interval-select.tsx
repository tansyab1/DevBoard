import { OctagonAlertIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { type Minutes, useSaveInterval } from "./queries";
import { saveMessage } from "./save-message";

const INTERVALS: readonly Minutes[] = [5, 10, 15];

/** Saves each choice at once. `id` is that of the control, for its label. */
export function IntervalSelect({ id, minutes }: { id: string; minutes: Minutes }) {
  const t = useTranslations();
  const { mutate, variables, isPending, isError } = useSaveInterval({
    onSaved: () => saveMessage.saved(t("settings.sync.intervalSaved")),
    onFailed: (choice) =>
      saveMessage.failed(t("settings.sync.intervalFailed"), {
        label: t("common.retry"),
        onClick: () => save(choice),
      }),
  });
  const [helpId, errorId] = [`${id}-help`, `${id}-error`];

  function save(choice: Minutes): void {
    // Its "Retry" would bring an older choice back.
    saveMessage.close();
    mutate(choice);
  }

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
          className="min-w-[min(100%,--spacing(40))] max-md:min-h-(--density-control-lg) max-md:w-full"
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
