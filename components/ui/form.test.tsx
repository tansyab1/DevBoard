import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES } from "@/tests/helpers/theme";
import { Button } from "./button";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "./form";
import { Input, SearchInput } from "./input";

const LOGIN_ERROR = "Type your GitHub login (maya-dev) to confirm.";
const INTERVAL_ERROR = "Interval must be 5 minutes or more.";
const schema = z.object({
  interval: z.string().refine((value) => Number(value) >= 5, INTERVAL_ERROR),
  login: z.string().refine((value): boolean => value === "maya-dev", LOGIN_ERROR),
});
type Values = z.infer<typeof schema>;

type SettingsProps = {
  onSubmit?: (values: Values) => void;
  values?: Values;
  disabled?: boolean;
};

function Settings({ onSubmit = () => {}, values, disabled }: SettingsProps) {
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    mode: "onTouched",
    defaultValues: values ?? { interval: "", login: "" },
  });
  return (
    <Form {...form}>
      <form
        noValidate
        onSubmit={(event) => void form.handleSubmit((result) => onSubmit(result))(event)}
      >
        <FormField
          control={form.control}
          name="interval"
          disabled={disabled}
          render={({ field }) => (
            <FormItem>
              <FormLabel>Interval</FormLabel>
              <FormDescription>Minimum 5 minutes</FormDescription>
              <FormControl>
                <Input {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="login"
          render={({ field }) => (
            <FormItem>
              <FormLabel requiredText="(required)">Login</FormLabel>
              <FormControl>
                <Input {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <Button type="submit">Save</Button>
      </form>
    </Form>
  );
}

const interval = () => screen.getByLabelText("Interval");
const login = () => screen.getByLabelText("Login (required)");
const save = () => screen.getByRole("button", { name: "Save" });
const regionOf = (text: string) => screen.getByText(text).closest("[aria-live]");

describe.each(THEMES)("Form in the %s theme", (theme) => {
  it("label and help text belong to the field", () => {
    renderInTheme(theme, <Settings />);

    expect(interval()).toHaveAccessibleDescription("Minimum 5 minutes");
    expect(interval()).not.toHaveAttribute("aria-invalid", "true");
    // No reference to help or error text that does not exist.
    expect(login()).not.toHaveAttribute("aria-describedby");
  });

  it("an error is linked and announced", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <Settings />);

    await user.type(interval(), "3");
    await user.tab();

    const message = await screen.findByText(INTERVAL_ERROR);
    expect(interval()).toBeInvalid();
    expect(interval()).toHaveAccessibleDescription(`Minimum 5 minutes ${INTERVAL_ERROR}`);
    expect(message.parentElement?.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(regionOf(INTERVAL_ERROR)).toHaveAttribute("aria-live", "polite");
    expect(document.querySelectorAll("[role=alert], [role=status]")).toHaveLength(0);
  });

  it("the region exists before the error, so that screen readers notice it", async () => {
    const user = userEvent.setup();
    const { container } = renderInTheme(theme, <Settings />);
    const regions = [...container.querySelectorAll("[aria-live=polite]")];
    expect(regions).toHaveLength(2);
    for (const region of regions) expect(region).toBeEmptyDOMElement();

    await user.type(interval(), "3");
    await user.tab();

    await screen.findByText(INTERVAL_ERROR);
    expect(regions).toContain(regionOf(INTERVAL_ERROR));
  });

  it("the error goes when the value is right", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <Settings />);
    await user.type(interval(), "3");
    await user.tab();
    await screen.findByText(INTERVAL_ERROR);

    await user.type(interval(), "0");

    await waitFor(() => expect(screen.queryByText(INTERVAL_ERROR)).toBeNull());
    expect(interval()).toBeValid();
    expect(interval()).toHaveAccessibleDescription("Minimum 5 minutes");
  });

  it("a failed submit moves focus to the first wrong field, once its error is there", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderInTheme(theme, <Settings onSubmit={onSubmit} />);
    const descriptionAtFocus = vi.fn();
    interval().addEventListener("focus", () => {
      descriptionAtFocus(interval().getAttribute("aria-describedby")?.split(" ").length);
    });

    await user.click(save());

    await waitFor(() => expect(interval()).toHaveFocus());
    expect(descriptionAtFocus.mock.calls).toEqual([[2]]);
    expect(onSubmit).not.toHaveBeenCalled();
    // Focus reads the first error, and the next field reads its own: the regions add nothing.
    expect(regionOf(INTERVAL_ERROR)).toHaveAttribute("aria-live", "off");
    expect(regionOf(LOGIN_ERROR)).toHaveAttribute("aria-live", "off");
  });

  it("focus skips a right field", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <Settings values={{ interval: "15", login: "" }} />);

    await user.click(save());

    await waitFor(() => expect(login()).toHaveFocus());
  });

  it("Enter in the wrong field announces the error, because focus does not move", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <Settings values={{ interval: "15", login: "maya" }} />);

    await user.type(login(), "{Enter}");

    await screen.findByText(LOGIN_ERROR);
    expect(login()).toHaveFocus();
    expect(regionOf(LOGIN_ERROR)).toHaveAttribute("aria-live", "polite");
  });

  it("a later error is announced again after a failed submit", async () => {
    const user = userEvent.setup();
    renderInTheme(theme, <Settings />);
    await user.click(save());
    await waitFor(() => expect(interval()).toHaveFocus());

    await user.type(interval(), "5");
    await waitFor(() => expect(screen.queryByText(INTERVAL_ERROR)).toBeNull());
    await user.type(interval(), "{Backspace}");

    await screen.findByText(INTERVAL_ERROR);
    expect(regionOf(INTERVAL_ERROR)).toHaveAttribute("aria-live", "polite");
  });

  it("submitted state", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderInTheme(theme, <Settings onSubmit={onSubmit} />);

    await user.type(interval(), "15");
    await user.type(login(), "maya-dev");
    await user.click(save());

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({ interval: "15", login: "maya-dev" }),
    );
  });

  it("the label of a disabled field looks disabled, also when a box surrounds the field", () => {
    const Search = () => {
      const form = useForm({ defaultValues: { query: "" } });
      return (
        <Form {...form}>
          <FormField
            control={form.control}
            name="query"
            disabled
            render={({ field: { onChange, ...field } }) => (
              <FormItem>
                <FormLabel>Query</FormLabel>
                <FormControl>
                  <SearchInput {...field} onValueChange={onChange} clearLabel="Clear search" />
                </FormControl>
              </FormItem>
            )}
          />
        </Form>
      );
    };
    renderInTheme(theme, <Search />);

    const field = screen.getByRole("searchbox", { name: "Query" });
    expect(field).toBeDisabled();
    // jsdom has no styles, so this proves both halves of the selector.
    expect(field).toHaveAttribute("data-form-control");
    expect(screen.getByText("Query")).toHaveClass(
      "group-has-[[data-form-control]:disabled]/form-item:opacity-50",
    );
    expect(field.closest(String.raw`.group\/form-item`)).toContainElement(
      screen.getByText("Query"),
    );
  });

  it("the field keeps a description of its own", () => {
    const Described = () => {
      const form = useForm({ defaultValues: { name: "" } });
      return (
        <Form {...form}>
          <p id="own">Own text</p>
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Name</FormLabel>
                <FormDescription>Help</FormDescription>
                <FormControl aria-describedby="own">
                  <Input {...field} />
                </FormControl>
              </FormItem>
            )}
          />
        </Form>
      );
    };
    renderInTheme(theme, <Described />);

    expect(screen.getByLabelText("Name")).toHaveAccessibleDescription("Own text Help");
  });

  it("a part outside its parent fails with a clear message", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    expect(() => renderInTheme(theme, <FormMessage />)).toThrow(
      "Form parts belong inside FormField and FormItem.",
    );
  });

  it("axe finds nothing and no class changes the focus style", async () => {
    const user = userEvent.setup();
    const { container } = renderInTheme(theme, <Settings />);
    await expectNoAxeViolations(container);

    await user.click(save());
    await screen.findByText(LOGIN_ERROR);

    await expectNoAxeViolations(container);
    expect(focusOverrides(container)).toEqual([]);
  });
});

describe("Focus after a failed submit", () => {
  afterEach(() => void vi.unstubAllGlobals());

  it("waits for the error and not for a frame, which can come first", async () => {
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callback(0);
      return 0;
    });
    const user = userEvent.setup();
    renderInTheme("light", <Settings />);
    const isLinkedAtFocus = vi.fn();
    interval().addEventListener("focus", () => {
      const message = screen.queryByText(INTERVAL_ERROR)?.parentElement;
      const ids = interval().getAttribute("aria-describedby")?.split(" ");
      isLinkedAtFocus(message ? ids?.includes(message.id) : false);
    });

    await user.click(save());

    await waitFor(() => expect(interval()).toHaveFocus());
    expect(isLinkedAtFocus.mock.calls).toEqual([[true]]);
  });

  it("comes again when the same error is still there", async () => {
    const user = userEvent.setup();
    renderInTheme("light", <Settings />);
    await user.click(save());
    await waitFor(() => expect(interval()).toHaveFocus());

    await user.click(save());

    await waitFor(() => expect(interval()).toHaveFocus());
  });

  it("setFocus of the caller works without an error", async () => {
    const user = userEvent.setup();
    const WithButton = () => {
      const form = useForm({ defaultValues: { name: "" } });
      return (
        <Form {...form}>
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Name</FormLabel>
                <FormControl>
                  <Input {...field} />
                </FormControl>
              </FormItem>
            )}
          />
          <Button onClick={() => form.setFocus("name")}>Edit</Button>
        </Form>
      );
    };
    renderInTheme("light", <WithButton />);

    await user.click(screen.getByRole("button", { name: "Edit" }));

    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveFocus());
  });
});
