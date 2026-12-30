import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { ChoiceSelectProps } from "./choice-select";

/** The menu of `ChoiceSelect`. */
export function ChoiceMenu<Value extends string>({
  id,
  value,
  choices,
  onChoose,
}: Pick<ChoiceSelectProps<Value>, "value" | "choices" | "onChoose"> & { id: string }) {
  return (
    // The list has no other values.
    <Select value={value} onValueChange={(next) => onChoose(next as Value)}>
      <SelectTrigger id={id} className="w-full max-md:min-h-(--density-control-lg) md:w-40">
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
  );
}
