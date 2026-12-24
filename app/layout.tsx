import type { Metadata } from "next";
import type { ReactNode } from "react";
import { preload } from "react-dom";
import { CATALOGUE } from "@/i18n/catalogue";
import "./fonts.css";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: CATALOGUE.app.name, template: CATALOGUE.app.titleTemplate },
};

/** The same file as in fonts.css, so the build gives both the same address. */
const INTER_LATIN = new URL(
  "../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  import.meta.url,
);

export default function RootLayout({ children }: { children: ReactNode }) {
  preload(INTER_LATIN.pathname, { as: "font", type: "font/woff2", crossOrigin: "anonymous" });

  return (
    <html lang="en">
      <body>
        {/* No provider: every page loads what stands here, also the sign-in page with its 150 kB. The layout
            of the owner has `ClientMessages`, and so must a public page whose client components need texts. */}
        {children}
      </body>
    </html>
  );
}
