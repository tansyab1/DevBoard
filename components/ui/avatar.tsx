"use client";

import { UserRound } from "lucide-react";
import Image from "next/image";
import { type ComponentProps, createContext, useContext, useState } from "react";
import { cn } from "@/lib/utils";

/** Rendered sizes in px (design-system.md §6). */
type AvatarSize = 20 | 24 | 32 | 40;

const DEFAULT_SIZE = 32;
const SIZE_CLASS: Record<AvatarSize, string> = {
  20: "size-5 text-xs",
  24: "size-6 text-xs",
  32: "size-8 text-xs",
  40: "size-10 text-sm",
};
/** Two wide letters of the smallest text size do not fit into a smaller circle. */
const MIN_SIZE_FOR_TWO_INITIALS = 32;

const AvatarSizeContext = createContext<AvatarSize>(DEFAULT_SIZE);

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const splitGraphemes = (text: string) =>
  Array.from(graphemes.segment(text), ({ segment }) => segment);

function toInitial(word: string): string {
  const [letter = ""] = splitGraphemes(word);
  // The upper case of Georgian letters is for whole words in capitals, and few fonts have it.
  if (/\p{Script=Georgian}/u.test(letter)) return letter;
  const upper = letter.toUpperCase();
  // "ß" would become two letters.
  return splitGraphemes(upper).length === 1 ? upper : letter;
}

/** Initials of the first and the last word; empty when the name has no letter or digit. */
function getInitials(name: string): string {
  const words = name.normalize("NFC").match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu) ?? [];
  return words
    .filter((_, index) => index === 0 || index === words.length - 1)
    .map(toInitial)
    .join("");
}

/**
 * Picture of a person, with initials below it. Silent, because a visible login normally stands
 * beside it. A standalone avatar gets an `aria-label`, which also holds when the picture fails.
 */
function Avatar({
  className,
  size = DEFAULT_SIZE,
  ...props
}: ComponentProps<"span"> & { size?: AvatarSize }) {
  return (
    <AvatarSizeContext value={size}>
      <span
        data-slot="avatar"
        role={props["aria-label"] ? "img" : undefined}
        className={cn(
          "relative inline-flex shrink-0 overflow-hidden rounded-full select-none",
          SIZE_CLASS[size],
          className,
        )}
        {...props}
      />
    </AvatarSizeContext>
  );
}

/**
 * The picture. It covers the initials once it has loaded, because it is positioned and they are not,
 * and goes away when it fails.
 *
 * Not the image of Radix: that one fetches every picture at once with a script, so
 * `loading="lazy"` has no effect. `unoptimized` keeps the server from fetching it (ADR-0006).
 */
function AvatarImage({
  className,
  src,
  ...props
}: { src: string | null | undefined } & Omit<
  ComponentProps<typeof Image>,
  "alt" | "fill" | "height" | "onError" | "onLoad" | "src" | "unoptimized" | "width"
>) {
  const size = useContext(AvatarSizeContext);
  const [result, setResult] = useState<{ src: string; status: "loaded" | "error" }>();
  if (!src) return null;

  // The result of an earlier source does not count.
  const status = result?.src === src ? result.status : "loading";
  if (status === "error") return null;
  return (
    <Image
      // An event of the earlier source must not reach the new one.
      key={src}
      data-slot="avatar-image"
      data-status={status}
      loading="lazy"
      referrerPolicy="no-referrer"
      {...props}
      src={src}
      alt=""
      width={size}
      height={size}
      unoptimized
      onLoad={() => setResult({ src, status: "loaded" })}
      onError={() => setResult({ src, status: "error" })}
      className={cn(
        "absolute inset-0 size-full bg-muted object-cover",
        status === "loading" && "opacity-0",
        className,
      )}
    />
  );
}

/** Initials of `name` in the size of the picture, or an icon when the name has none. */
function AvatarFallback({
  className,
  name,
  ...props
}: Omit<ComponentProps<"span">, "children"> & { name: string }) {
  const size = useContext(AvatarSizeContext);
  const initials = getInitials(name);
  const shown = size < MIN_SIZE_FOR_TWO_INITIALS ? splitGraphemes(initials)[0] : initials;

  return (
    <span
      data-slot="avatar-fallback"
      className={cn(
        "flex size-full items-center justify-center bg-muted font-medium text-muted-foreground",
        className,
      )}
      {...props}
      aria-hidden="true"
    >
      {shown || <UserRound className="size-3/5" />}
    </span>
  );
}

export { Avatar, AvatarFallback, AvatarImage };
