import { useId } from "react";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

export interface Choice<Value extends string> {
  readonly value: Value;
  readonly label: string;
}

/** One of several, in a menu with its label. */
export function ChoiceSelect<Value extends string>({
  label,
  value,
  choices,
  onChoose,
  className,
}: {
  label: string;
  value: Value;
  choices: readonly Choice<Value>[];
  onChoose: (value: Value) => void;
  className?: string;
}) {
  const id = useId();

  return (
    <div className={cn("flex flex-col gap-1 md:flex-row md:items-center md:gap-2", className)}>
      <Label htmlFor={id} className="shrink-0">
        {label}
      </Label>
      {/* The list has no other values. */}
      <Select value={value} onValueChange={(next) => onChoose(next as Value)}>
        <SelectTrigger
          id={id}
          className="max-md:h-(--density-control-lg) max-md:w-full md:min-w-40"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {choices.map((each) => (
            <SelectItem key={each.value} value={each.value} className="max-md:min-h-11">
              {each.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
