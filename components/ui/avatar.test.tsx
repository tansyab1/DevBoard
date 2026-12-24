import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { Avatar, AvatarFallback, AvatarImage } from "./avatar";

const SIZES = [20, 24, 32, 40] as const;
const SRC = "https://avatars.example/u/1?s=80";
const LOGIN = "octo-owner";

function renderAvatar({
  size,
  src = SRC,
  label,
}: { size?: (typeof SIZES)[number]; src?: string | null; label?: string } = {}) {
  const content = (source: string | null) => (
    <Avatar size={size} aria-label={label} data-testid="avatar">
      <AvatarImage src={source} />
      <AvatarFallback name={LOGIN} />
    </Avatar>
  );
  const { container, rerender } = render(content(src));
  return {
    container,
    avatar: screen.getByTestId("avatar"),
    image: () => container.querySelector("img"),
    changeSource: (source: string) => rerender(content(source)),
  };
}

/** The image, for tests in which it must be there. */
function imageOf({ image }: ReturnType<typeof renderAvatar>): HTMLImageElement {
  const element = image();
  if (!element) throw new Error("no image");
  return element;
}

const boxClasses = (element: Element) =>
  [...element.classList].filter((name) => /^(?:size|w|h|shrink)-/.test(name));

describe.each(["light", "dark"])("Avatar in the %s theme", (theme) => {
  beforeEach(() => {
    document.documentElement.className = theme;
  });

  it.each(SIZES)("every variant renders: %i px", (size) => {
    const view = renderAvatar({ size });

    expect(view.avatar).toHaveClass(`size-${size / 4}`, "rounded-full");
    expect(imageOf(view)).toHaveAttribute("width", String(size));
    expect(imageOf(view)).toHaveAttribute("height", String(size));
  });

  it("axe finds nothing while loading, when loaded and after an error", async () => {
    const view = renderAvatar({ label: LOGIN });
    await expectNoAxeViolations(view.container);

    fireEvent.load(imageOf(view));
    await waitFor(() => expect(imageOf(view)).toHaveAttribute("data-status", "loaded"));
    await expectNoAxeViolations(view.container);

    fireEvent.error(imageOf(view));
    await waitFor(() => expect(view.image()).toBeNull());
    await expectNoAxeViolations(view.container);
  });
});

describe("Avatar image", () => {
  it("a blocked image shows initials in the same size", async () => {
    const view = renderAvatar({ size: 40 });
    const before = boxClasses(view.avatar);

    fireEvent.error(imageOf(view));

    await waitFor(() => expect(view.image()).toBeNull());
    expect(screen.getByText("OO")).toBeInTheDocument();
    expect(boxClasses(view.avatar)).toEqual(before);
    expect(before).toEqual(["shrink-0", "size-10"]);
  });

  it("a slow image shows initials until it has loaded", async () => {
    const view = renderAvatar();
    expect(screen.getByText("OO")).toBeInTheDocument();
    expect(imageOf(view)).toHaveClass("opacity-0");

    fireEvent.load(imageOf(view));

    await waitFor(() => expect(imageOf(view)).not.toHaveClass("opacity-0"));
    // Opaque, so that the initials do not show through a transparent picture.
    expect(imageOf(view)).toHaveClass("bg-muted");
  });

  it("the image takes no space and is painted over the initials", () => {
    const view = renderAvatar();

    expect(imageOf(view)).toHaveClass("absolute", "inset-0");
    // Two positioned layers would be painted in the order of the DOM, with the initials on top.
    expect(screen.getByText("OO")).not.toHaveClass("absolute");
    expect(screen.getByText("OO")).toHaveClass("size-full");
  });

  it("no source gives the initials and no request", () => {
    const view = renderAvatar({ src: null });

    expect(view.image()).toBeNull();
    expect(screen.getByText("OO")).toBeInTheDocument();
  });

  it("a new source is tried after an error", async () => {
    const view = renderAvatar();
    fireEvent.error(imageOf(view));
    await waitFor(() => expect(view.image()).toBeNull());

    view.changeSource("https://avatars.example/u/2");

    expect(imageOf(view)).toHaveAttribute("src", "https://avatars.example/u/2");
    expect(imageOf(view)).toHaveClass("opacity-0");
  });

  it("loads late, tells the host no address and asks the host itself", () => {
    const image = imageOf(renderAvatar());

    expect(image).toHaveAttribute("src", SRC);
    expect(image).toHaveAttribute("loading", "lazy");
    expect(image).toHaveAttribute("decoding", "async");
    expect(image).toHaveAttribute("referrerpolicy", "no-referrer");
  });
});

describe("accessible name", () => {
  it("is silent beside a visible login", () => {
    const view = renderAvatar();

    expect(imageOf(view)).toHaveAttribute("alt", "");
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.getByText("OO")).toHaveAttribute("aria-hidden", "true");
  });

  it("a standalone avatar keeps its name when the image fails", async () => {
    const view = renderAvatar({ label: LOGIN });
    expect(screen.getByRole("img", { name: LOGIN })).toBe(view.avatar);

    fireEvent.error(imageOf(view));

    await waitFor(() => expect(view.image()).toBeNull());
    expect(screen.getByRole("img", { name: LOGIN })).toBe(view.avatar);
  });
});

describe("initials", () => {
  it.each([
    [20, "O"],
    [24, "O"],
    [32, "OO"],
    [40, "OO"],
  ] as const)("at %i px show %s", (size, initials) => {
    renderAvatar({ size });

    expect(screen.getByText(initials)).toBeInTheDocument();
  });

  it.each([
    ["a login", "octo-owner", "OO"],
    ["one word", "octo", "O"],
    ["first and last of many words", "Ana Maria de Souza", "AS"],
    ["extra separators", "--octo__owner..", "OO"],
    ["a digit", "42-octo", "4O"],
    ["Vietnamese, composed", "Ông Văn Ất", "ÔẤ"],
    ["Vietnamese, decomposed", "Ông Ất".normalize("NFD"), "ÔẤ"],
    ["Cyrillic", "иван петров", "ИП"],
    ["Greek", "άννα ωμέγα", "ΆΩ"],
    ["Chinese without a space", "王小明", "王"],
    ["Japanese with a space", "山田 太郎", "山太"],
    ["Korean", "김 민준", "김민"],
    ["Arabic", "محمد علي", "مع"],
    ["Devanagari with a vowel sign", "किरण शर्मा", "किश"],
    ["a letter outside the basic plane", "𠮷野 家", "𠮷家"],
    ["a letter that upper case makes two", "ßeta", "ß"],
    ["Georgian, which has no title case", "ნინო", "ნ"],
    ["a word that starts with punctuation", "(octo) 'owner'", "OO"],
    ["an emoji beside a word", "🙂 octo", "O"],
  ])("%s", (_, name, expected) => {
    render(
      <Avatar size={40} data-testid="avatar">
        <AvatarFallback name={name} />
      </Avatar>,
    );

    expect(screen.getByTestId("avatar").textContent).toBe(expected);
  });

  it.each(["", "  ", "🙂"])("the name %j has none and gives an icon", (name) => {
    const { container } = render(
      <Avatar>
        <AvatarFallback name={name} />
      </Avatar>,
    );

    expect(container.textContent).toBe("");
    expect(container.querySelector("svg")).toBeInTheDocument();
  });
});
