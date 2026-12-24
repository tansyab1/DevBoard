import type { Metadata } from "next";
import type { ReactNode } from "react";
import { preload } from "react-dom";
import { IntlProvider } from "@/i18n/intl-provider";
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
        {/* A page gives its client components their texts with `ClientMessages`. */}
        <IntlProvider messages={null}>{children}</IntlProvider>
      </body>
    </html>
  );
}
