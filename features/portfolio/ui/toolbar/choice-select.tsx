import { ChevronDownIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import type { ChoiceMenu } from "./choice-menu";
import { loadChoiceMenu } from "./load-choice-menu";

interface Choice<Value extends string> {
  readonly value: Value;
  readonly label: string;
}

export interface ChoiceSelectProps<Value extends string> {
  label: string;
  value: Value;
  choices: readonly Choice<Value>[];
  onChoose: (value: Value) => void;
  className?: string;
}

/**
 * The menu of the design, which loads after the first view, and until then the control of the browser with
 * the same look. That one does all that the menu does, so a slow part or one that never arrives takes
 * nothing away. The menu comes only while nobody uses the control: it would close an open list and lose
 * the focus.
 */
function useMenu() {
  const [menu, setMenu] = useState<{ Menu: typeof ChoiceMenu }>();
  const control = useRef<HTMLSelectElement>(null);
  const loaded = useRef<typeof ChoiceMenu>(undefined);
  // Safari gives the focus to no control that is clicked.
  const isPressed = useRef(false);

  const takePlace = () => {
    const Menu = loaded.current;
    if (!Menu || !control.current || isPressed.current) return;
    if (document.activeElement === control.current) return;
    // At once, so that no click comes between the question and the change.
    flushSync(() => setMenu({ Menu }));
  };
  useEffect(() => {
    loadChoiceMenu().then(
      ({ ChoiceMenu: Menu }) => {
        loaded.current = Menu;
        takePlace();
      },
      () => undefined, // The control of the browser stays.
    );
  }, []);

  /** After the event, when the focus is where it goes. */
  const release = () => {
    isPressed.current = false;
    setTimeout(takePlace);
  };
  return {
    menu,
    control,
    events: { onPointerDown: () => void (isPressed.current = true), onBlur: release },
    release,
  };
}

/** One of several, in a menu with its label. */
export function ChoiceSelect<Value extends string>({
  label,
  value,
  choices,
  onChoose,
  className,
}: ChoiceSelectProps<Value>) {
  const id = useId();
  const { menu, control, events, release } = useMenu();

  return (
    <div
      className={cn(
        "flex max-w-full flex-col gap-1 md:flex-row md:items-center md:gap-2",
        className,
      )}
    >
      <Label htmlFor={id} className="shrink-0">
        {label}
      </Label>
      {menu ? (
        <menu.Menu id={id} value={value} choices={choices} onChoose={onChoose} />
      ) : (
        <div className="relative w-full md:w-40">
          <select
            ref={control}
            id={id}
            value={value}
            {...events}
            onChange={(event) => {
              // The list has no other values.
              onChoose(event.target.value as Value);
              release();
            }}
            // The look of `SelectTrigger`.
            className="h-(--density-control-lg) w-full appearance-none truncate rounded-md border border-input bg-background ps-3 pe-9 text-base text-foreground hover:border-muted-foreground md:h-(--density-control-md) md:text-sm"
          >
            {choices.map((each) => (
              <option key={each.value} value={each.value}>
                {each.label}
              </option>
            ))}
          </select>
          <ChevronDownIcon
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 end-3 my-auto size-4 text-muted-foreground"
          />
        </div>
      )}
    </div>
  );
}
