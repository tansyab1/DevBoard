"use client";

import { OctagonAlertIcon } from "lucide-react";
import { Slot } from "radix-ui";
import {
  type ComponentProps,
  createContext,
  use,
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  type ControllerProps,
  type FieldError,
  type FieldPath,
  type FieldValues,
  FormProvider,
  useController,
  useFormContext,
} from "react-hook-form";
import { cn } from "@/lib/utils";
import { Label, type LabelProps } from "./label";

type FieldState = { isInvalid: boolean; message: string | undefined; submitCount: number };
type ItemState = { id: string; hasDescription: boolean; setHasDescription: (has: boolean) => void };

const FieldContext = createContext<FieldState | null>(null);
const ItemContext = createContext<ItemState | null>(null);

function useFormPart() {
  const field = use(FieldContext);
  const item = use(ItemContext);
  if (!field || !item) throw new Error("Form parts belong inside FormField and FormItem.");
  return {
    ...field,
    ...item,
    descriptionId: `${item.id}-description`,
    messageId: `${item.id}-message`,
  };
}

/** Spread the result of `useForm` with `mode: "onTouched"`, and set `noValidate` on the `form`. */
export const Form = FormProvider;

/**
 * After a failed submit, the library asks for focus before React shows the error. This waits for the
 * commit that shows it, so a screen reader reads the error with the field.
 */
function useFocusWithError(shown: FieldError | undefined, getError: () => FieldError | undefined) {
  const lastShown = useRef(shown);
  const waiting = useRef<HTMLElement>(null);

  const focus = useCallback(
    (element: HTMLElement) => {
      const isShown = getError() === lastShown.current;
      waiting.current = isShown ? null : element;
      if (isShown) element.focus();
    },
    [getError],
  );

  useLayoutEffect(() => {
    lastShown.current = shown;
    if (waiting.current) focus(waiting.current);
  }, [shown, focus]);

  return focus;
}

export type FormFieldProps<
  Values extends FieldValues,
  Name extends FieldPath<Values>,
  Result,
> = ControllerProps<Values, Name, Result>;

export function FormField<
  Values extends FieldValues = FieldValues,
  Name extends FieldPath<Values> = FieldPath<Values>,
  Result = Values,
>({ render, ...props }: FormFieldProps<Values, Name, Result>) {
  const { field, fieldState, formState } = useController(props);
  const { name, ref: register } = field;
  const form = useFormContext<Values, unknown, Result>();
  const { getFieldState } = props.control ?? form.control;
  const { error } = fieldState;
  const getError = useCallback(() => getFieldState(name).error, [getFieldState, name]);
  const focus = useFocusWithError(error, getError);

  const ref = useCallback(
    (element: HTMLElement | null) => {
      if (!element) return register(null);
      register({
        focus: () => focus(element),
        select: () => element instanceof HTMLInputElement && element.select(),
      });
    },
    [focus, register],
  );

  const state = {
    isInvalid: fieldState.invalid,
    message: error?.message,
    submitCount: formState.submitCount,
  };
  return (
    <FieldContext value={state}>
      {render({ field: { ...field, ref }, fieldState, formState })}
    </FieldContext>
  );
}

export type FormItemProps = ComponentProps<"div">;

/** Order of the parts: label, description, control, message. */
export function FormItem({ className, ...props }: FormItemProps) {
  const id = useId();
  const [hasDescription, setHasDescription] = useState(false);

  return (
    <ItemContext value={{ id, hasDescription, setHasDescription }}>
      <div
        data-slot="form-item"
        className={cn("group/form-item grid gap-1.5", className)}
        {...props}
      />
    </ItemContext>
  );
}

/** Looks disabled with its field, also when a box surrounds the field, as in `SearchInput`. */
export function FormLabel({ className, ...props }: LabelProps) {
  const { id } = useFormPart();
  return (
    <Label
      data-slot="form-label"
      htmlFor={id}
      className={cn(
        "justify-self-start group-has-[[data-form-control]:disabled]/form-item:cursor-not-allowed group-has-[[data-form-control]:disabled]/form-item:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

export type FormControlProps = ComponentProps<typeof Slot.Root>;

/** Gives its only child, the field, the id, the error state and the links to help and error text. */
export function FormControl({ "aria-describedby": describedBy, ...props }: FormControlProps) {
  const { id, isInvalid, message, hasDescription, descriptionId, messageId } = useFormPart();
  const ids = [describedBy, hasDescription && descriptionId, message && messageId];

  return (
    <Slot.Root
      data-form-control=""
      id={id}
      aria-invalid={isInvalid || undefined}
      aria-describedby={ids.filter(Boolean).join(" ") || undefined}
      {...props}
    />
  );
}

export type FormDescriptionProps = Omit<ComponentProps<"p">, "id">;

export function FormDescription({ className, ...props }: FormDescriptionProps) {
  const { descriptionId, setHasDescription } = useFormPart();
  useLayoutEffect(() => {
    setHasDescription(true);
    return () => setHasDescription(false);
  }, [setHasDescription]);

  return (
    <p
      data-slot="form-description"
      id={descriptionId}
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}

export type FormMessageProps = Omit<ComponentProps<"p">, "id" | "children">;

/**
 * The error of the field. A screen reader hears it once: from this live region, or after a failed
 * submit from the field that gets focus.
 */
export function FormMessage({ className, ...props }: FormMessageProps) {
  const { id, message, messageId, submitCount } = useFormPart();
  const region = useRef<HTMLDivElement>(null);
  const lastSubmit = useRef(submitCount);

  // Before paint and in the same commit as the text, so the region is already right when it changes.
  useLayoutEffect(() => {
    const isFromSubmit = submitCount > lastSubmit.current;
    lastSubmit.current = submitCount;
    const isFieldFocused = document.activeElement?.id === id;
    region.current?.setAttribute("aria-live", isFromSubmit && !isFieldFocused ? "off" : "polite");
  }, [id, message, submitCount]);

  return (
    // Always there, because a region that appears with its text is often not read. Without text, the
    // margin takes back the gap of the item.
    <div ref={region} data-slot="form-message" aria-live="polite" className="-mt-1.5">
      {message && (
        <p
          id={messageId}
          className={cn("flex items-start gap-1.5 pt-1.5 text-sm text-destructive", className)}
          {...props}
        >
          <OctagonAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 wrap-anywhere">{message}</span>
        </p>
      )}
    </div>
  );
}
