import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import type { ReactNode } from "react";
import { preload } from "react-dom";
import { ThemeSync } from "@/features/settings/ui/preferences/theme-sync";
import { CATALOGUE } from "@/i18n/catalogue";
import { readPreferences, THEME_SCRIPT } from "@/lib/preferences";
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

/** `proxy.ts` (T-011) makes one per request and puts it into this header. */
const NONCE_HEADER = "x-nonce";

export default async function RootLayout({ children }: { children: ReactNode }) {
  preload(INTER_LATIN.pathname, { as: "font", type: "font/woff2", crossOrigin: "anonymous" });

  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
  const { theme, density } = readPreferences((name) => cookieStore.get(name)?.value);

  return (
    // The script changes the class before React starts, so the two may differ.
    <html
      lang="en"
      className={theme === "dark" ? "dark" : undefined}
      data-theme={theme}
      data-density={density}
      suppressHydrationWarning
    >
      <head>
        {theme === "system" && (
          // The browser hides the nonce from scripts, so React would find another value here.
          <script
            nonce={requestHeaders.get(NONCE_HEADER) ?? undefined}
            suppressHydrationWarning
            dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }}
          />
        )}
      </head>
      <body>
        <ThemeSync theme={theme} density={density} />
        {/* No provider: every page loads what stands here, also the sign-in page with its 150 kB. The layout
            of the owner has `ClientMessages`, and so must a public page whose client components need texts. */}
        {children}
      </body>
    </html>
  );
}
