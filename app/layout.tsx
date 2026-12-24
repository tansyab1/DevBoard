import type { Metadata } from "next";
import type { ReactNode } from "react";
import { preload } from "react-dom";
import "./fonts.css";
import "./globals.css";

export const metadata: Metadata = { title: "DevBoard" };

/** The same file as in fonts.css, so the build gives both the same address. */
const INTER_LATIN = new URL(
  "../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  import.meta.url,
);

export default function RootLayout({ children }: { children: ReactNode }) {
  preload(INTER_LATIN.pathname, { as: "font", type: "font/woff2", crossOrigin: "anonymous" });

  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
