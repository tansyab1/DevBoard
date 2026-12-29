# Design System — DevBoard

Follows `standards/design-system.md`. Tokens: `design/tokens.json` (DTCG format 2025.10, source of truth).

| Field | Value |
|---|---|
| Owner | Design stage, BMAD UX designer role (autopilot). The DevBoard maintainer owns the system after approval. |
| Version | 0.5.0 |
| Themes | light / dark / system (FR-29). Both themes are designed and contrast-checked. |
| Token build | **Style Dictionary 5** with `design/tools/style-dictionary.config.mjs`: `design/tokens.json` → `theme.css`, imported by `app/globals.css`. It emits `:root` (from `shadcn.light`, `feedback.light`, `component.light` and the theme-independent groups), `.dark` (from the three `dark` groups) and an `@theme inline` block that maps `--color-*`, `--radius-*`, `--font-*`, `--text-*`, `--shadow-*` and `--spacing`. Primitives (`color.*`) are inlined, not emitted. See "Token format and verification" below. |
| Component base | shadcn/ui (Radix + Tailwind v4) — `components.json` style: `new-york`, baseColor: `slate` (then overridden by the custom tokens above; `slate` is the closest stock base to the cool-neutral ramp) |
| Font | Inter variable (SIL OFL 1.1), self-hosted; mono: JetBrains Mono variable (SIL OFL 1.1), self-hosted |
| Icons | Lucide (ISC) |

### Token format and verification
- **Tiers.** `color.*` holds literal values. `shadcn.light|dark` and `feedback.light|dark` alias primitives (`"$value": "{color.indigo.600}"`). `component.light|dark` alias the semantic tier of the same theme (`{shadcn.dark.muted-foreground}`). `component.base` holds theme-independent sizes (row heights, app shell). In CSS, a component colour becomes `var(--muted-foreground)`, so it follows the theme.
- **Value format.** Colours are `{ "colorSpace": "oklch", "components": [L, C, H], "alpha" }`; dimensions and durations are `{ "value", "unit" }`. The build prints colours as `oklch(L C H / A%)`.
- **What DTCG can't express** sits in `$extensions["dev.devboard"]`: `fluid` (the `clamp()` inputs of `font.size.display`, `space.section` and `space.page-gutter`, whose `$value` is the maximum), `unit: "em"` (letter spacing) and `icons` (the fixed Lucide name per status).
- **Checks.** `python3 design/tools/check_tokens.py` validates every value against its type, resolves every alias, enforces the tier rule and compares the light and dark key sets. `python3 design/tools/contrast.py` measures contrast. Both default to `design/tokens.json` and exit 1 on failure.

Output on 2026-12-23. Style Dictionary and Terrazzo were installed in a temporary directory outside the repo:

```text
$ python3 design/tools/check_tokens.py
tokens: 278  aliases: 133  types: ['color', 'cubicBezier', 'dimension', 'duration', 'fontFamily', 'fontWeight', 'number', 'shadow']
light: shadcn 32, feedback 11, component 23
dark: shadcn 32, feedback 11, component 23
ERRORS: 0

$ TOKENS_OUT=<tmp>/out/ style-dictionary build --config design/tools/style-dictionary.config.mjs    # 5.8.1, brokenReferences: throw
css
✔︎ <tmp>/out/theme.css

$ node tz.mjs    # @terrazzo/parser 2.11.0, an independent DTCG parser
terrazzo parsed tokens: 278 aliased: 133
component.light.status.building.fg -> color.blue.700 {"colorSpace":"oklch","components":[0.4,0.1,245],"alpha":1}
component.dark.status.building.fg -> color.blue.200 {"colorSpace":"oklch","components":[0.85,0.08,240],"alpha":1}
```

## Third-party assets & licences
| Asset | Source | Licence | Commercial use |
|---|---|---|---|
| shadcn/ui | ui.shadcn.com | MIT | Yes |
| Radix UI primitives | radix-ui.com | MIT | Yes |
| Tailwind CSS v4 | tailwindcss.com | MIT | Yes |
| Inter (variable, via `@fontsource-variable/inter`) | rsms.me/inter | SIL OFL 1.1 | Yes |
| JetBrains Mono (variable, via `@fontsource-variable/jetbrains-mono`) | jetbrains.com/lp/mono | SIL OFL 1.1 | Yes |
| Lucide (`lucide-react`) | lucide.dev | ISC | Yes |
| Sonner | sonner.emilkowal.ski | MIT | Yes |
| Recharts (via shadcn `chart`) | recharts.org | MIT | Yes |
| TanStack Table (via shadcn Data Table pattern) | tanstack.com/table | MIT | Yes |
| cmdk (via shadcn `command`) | cmdk.paco.me | MIT | Yes |
| Style Dictionary (build-time only) | styledictionary.com | Apache-2.0 | Yes |
| DevBoard logo | `design/logo/`, drawn for this project; the name is set in Inter and converted to paths | Own work; the letters from Inter, SIL OFL 1.1 | Yes. **No trademark search has been made** |
| GitHub logo | not used: the sign-in button uses the Lucide `log-in` icon | — | — |
| GitHub avatars (runtime content, not bundled) | avatars.githubusercontent.com | User content shown under GitHub's terms; displayed, not redistributed | Display only; no bundled copies |
| Illustrations / photos | none — empty states use Lucide icons only | — | — |

## 1. Direction
- Style direction: **"Instrument panel" — Swiss/International grid discipline with terminal-grade data density.** Cool slate surfaces, one saturated "Commit Indigo" signal colour, tabular numerals, mono only for machine identifiers (slugs, tags, SHAs, paths). Hierarchy comes from scale contrast (one big numeral per screen) and an asymmetric 8/4 and 9/3 grid, not from decoration. Depth is a 3-step surface ladder plus hairline borders, with shadows only for overlays.
- Brand attributes: **focused**, **trustworthy**, **developer-native**
  - *Focused:* one primary signal per screen (attention), everything else quiet.
  - *Trustworthy:* provenance and freshness on every fact; status never colour-only; calm palette.
  - *Developer-native:* keyboard-first, mono identifiers, dense tables, GitHub vocabulary.
- Anti-goals:
  - The stock shadcn neutral theme (black primary, gray everything).
  - Dashboard-by-numbers (sidebar + 4 equal KPI cards + 2 charts).
  - Uniform card grids for the portfolio.
  - Gradient blobs or glassmorphism.
  - Gamified colour noise (rainbow status pills).
  - Marketing-site airiness inside the app.
  - Neon "hacker" dark mode.
  - Charts as decoration without a data-table alternative.

| Reference | What we borrow |
|---|---|
| Linear (issue list, inbox) | Row density, keyboard model (`⌘K`, `g`-chords), quiet chrome with a single accent, inbox triage rhythm |
| Vercel dashboard (projects, deployments) | Freshness and status vocabulary next to each row, mono identifiers, monochrome-plus-one-accent restraint |
| GitHub Projects / GitHub UI | Familiar icons and terms (PR, issue, release, first-time contributor), external-link conventions |
| Stripe Dashboard (home) | One dominant numeral with supporting inline stats instead of equal KPI cards; tabular numbers |
| Swiss/International typographic posters (Müller-Brockmann grid systems) | Strict column grid, left-aligned ragged-right text, hierarchy by size and weight rather than colour |

## 2. Color
### Primitives
Defined in `design/tokens.json` → `color` (never used directly by components):

- **slate** (`0`–`980`): cool neutrals, hue 262–270, chroma 0–0.045. They are tinted toward the brand hue, so surfaces feel cool and intentional rather than stock gray. Light theme surfaces use 0–200; dark theme surfaces use 800–950.
- **indigo** (`50`–`950`): "Commit Indigo", hue 268–270. `600` = light primary/ring, `400` = dark primary/ring, `100` = light accent tint (the dark accent is `slate.800`).
- **green / amber / blue / red** (`50`–`900`): feedback hues (success / warning / info / danger). Each has a solid text step (`600` light, `400`/`300` dark), a subtle surface (`50` light, `900` dark) and a foreground-on-subtle step (`700` light, `200` dark).
- **teal, magenta** (`400`, `600`): chart-only hues.
- **white-alpha** `10`: dark-theme hairline borders.

All primitive values are inside the sRGB gamut, verified by the contrast script below, so measured ratios equal rendered ratios.

**Customisation vs the stock theme:**

- primary is indigo `oklch(0.5 0.2 268)`, not neutral black;
- neutrals are cool-tinted slate;
- the dark background is blue-black `oklch(0.165 0.012 265)`, not pure neutral;
- the chart palette is a custom 5-hue categorical set;
- `input` is set to at least 3.1:1 in both themes (lowest: 3.11:1, dark, on `popover`) so input boundaries are perceivable (stock is about 1.3:1);
- radius is 0.375rem (stock 0.625rem);
- `destructive-foreground` and feedback tokens are added.

**Status colour mapping** (component tier `component.light|dark.status` / `.health`; icon names in `component.$extensions`). Every entry always comes with its icon and text label:

| Signal | Text label | Lucide icon | Colour pair |
|---|---|---|---|
| Idea | "Idea" | `lightbulb` | `muted-foreground` on `muted` |
| Building | "Building" | `hammer` | `info-foreground` on `info-subtle` |
| Released | "Released" | `rocket` | `success-foreground` on `success-subtle` |
| Maintained | "Maintained" | `shield-check` | `accent-foreground` on `accent` |
| Archived | "Archived" | `archive` | `muted-foreground` on `secondary` |
| Needs attention | "Needs attention" + reason | `circle-alert` | `warning-foreground` on `warning-subtle` |
| Fresh | "Synced 4 min ago" | `circle-check` | `muted-foreground` (deliberately quiet) |
| Not synced yet | "Not synced yet" | `circle-minus` | `muted-foreground` (deliberately quiet) |
| Unknown | "Sync status unavailable" | `circle-question-mark` | `muted-foreground` (deliberately quiet) |
| Stale | "42 min old" | `clock-alert` | `warning-foreground` on `warning-subtle` |
| Sync error | "Sync failed" | `circle-x` | `danger-foreground` on `danger-subtle` |
| Syncing | "Syncing…" | `refresh-cw` | `primary` |

Idea and Archived share a colour family on purpose. They are told apart by label and icon, which proves colour is not load-bearing.

### Semantic roles & contrast
Method: OKLCH → linear sRGB (Björn Ottosson's OKLab matrices) → gamma-encoded sRGB → WCAG 2.x relative luminance. Alpha colours are composited over their surface before measuring. The script is `design/tools/contrast.py` (run `python3 design/tools/contrast.py`, with an optional path to another token file); it also fails on any out-of-gamut value. Targets: text 4.5:1, UI/focus/graphics 3:1 (`standards/accessibility.md` §1). Result: **0 failures across 71 pairs × 2 themes (142 measurements).**

| Token | Light value | Dark value | On / against (light / dark value) | Use, min | Contrast (L / D) | Passes |
|---|---|---|---|---|---|---|
| `foreground` | `oklch(0.2 0.02 265)` | `oklch(0.955 0.005 262)` | `background` (`oklch(0.985 0.003 262)` / `oklch(0.165 0.012 265)`) | text, 4.5:1 | 17.35:1 / 16.91:1 | AA |
| `card-foreground` | `oklch(0.2 0.02 265)` | `oklch(0.955 0.005 262)` | `card` (`oklch(1 0 0)` / `oklch(0.2 0.014 265)`) | text, 4.5:1 | 18.11:1 / 15.88:1 | AA |
| `popover-foreground` | `oklch(0.2 0.02 265)` | `oklch(0.955 0.005 262)` | `popover` (`oklch(1 0 0)` / `oklch(0.225 0.015 265)`) | text, 4.5:1 | 18.11:1 / 15.01:1 | AA |
| `primary-foreground` | `oklch(0.985 0.006 268)` | `oklch(0.18 0.03 270)` | `primary` (`oklch(0.5 0.2 268)` / `oklch(0.72 0.14 270)`) | text, 4.5:1 | 6.08:1 / 7.45:1 | AA |
| `primary` | `oklch(0.5 0.2 268)` | `oklch(0.72 0.14 270)` | `background` (`oklch(0.985 0.003 262)` / `oklch(0.165 0.012 265)`) | text (links), 4.5:1 | 6.08:1 / 7.62:1 | AA |
| `primary` | `oklch(0.5 0.2 268)` | `oklch(0.72 0.14 270)` | `card` (`oklch(1 0 0)` / `oklch(0.2 0.014 265)`) | text (links), 4.5:1 | 6.34:1 / 7.16:1 | AA |
| `secondary-foreground` | `oklch(0.26 0.02 265)` | `oklch(0.955 0.005 262)` | `secondary` (`oklch(0.955 0.006 262)` / `oklch(0.27 0.015 265)`) | text, 4.5:1 | 13.64:1 / 13.22:1 | AA |
| `muted-foreground` | `oklch(0.48 0.02 262)` | `oklch(0.72 0.015 262)` | `background` (`oklch(0.985 0.003 262)` / `oklch(0.165 0.012 265)`) | text, 4.5:1 | 6.26:1 / 7.77:1 | AA |
| `muted-foreground` | `oklch(0.48 0.02 262)` | `oklch(0.72 0.015 262)` | `muted` (`oklch(0.955 0.006 262)` / `oklch(0.26 0.014 265)`) | text, 4.5:1 | 5.74:1 / 6.27:1 | AA |
| `muted-foreground` | `oklch(0.48 0.02 262)` | `oklch(0.72 0.015 262)` | `card` (`oklch(1 0 0)` / `oklch(0.2 0.014 265)`) | text, 4.5:1 | 6.54:1 / 7.30:1 | AA |
| `accent-foreground` | `oklch(0.36 0.15 268)` | `oklch(0.9 0.045 270)` | `accent` (`oklch(0.95 0.02 268)` / `oklch(0.29 0.045 270)`) | text, 4.5:1 | 9.77:1 / 10.50:1 | AA |
| `foreground` | `oklch(0.2 0.02 265)` | `oklch(0.955 0.005 262)` | `accent` (`oklch(0.95 0.02 268)` / `oklch(0.29 0.045 270)`) | text (hovered/selected row), 4.5:1 | 15.64:1 / 12.44:1 | AA |
| `muted-foreground` | `oklch(0.48 0.02 262)` | `oklch(0.72 0.015 262)` | `accent` (`oklch(0.95 0.02 268)` / `oklch(0.29 0.045 270)`) | text (meta in selected row), 4.5:1 | 5.65:1 / 5.72:1 | AA |
| `foreground` | `oklch(0.2 0.02 265)` | `oklch(0.955 0.005 262)` | `muted` (`oklch(0.955 0.006 262)` / `oklch(0.26 0.014 265)`) | text, 4.5:1 | 15.89:1 / 13.63:1 | AA |
| `muted-foreground` | `oklch(0.48 0.02 262)` | `oklch(0.72 0.015 262)` | `secondary` (`oklch(0.955 0.006 262)` / `oklch(0.27 0.015 265)`) | text, 4.5:1 | 5.74:1 / 6.08:1 | AA |
| `muted-foreground` | `oklch(0.48 0.02 262)` | `oklch(0.72 0.015 262)` | `sidebar` (`oklch(0.97 0.005 262)` / `oklch(0.185 0.013 265)`) | text, 4.5:1 | 5.99:1 / 7.52:1 | AA |
| `destructive` | `oklch(0.52 0.2 27)` | `oklch(0.7 0.17 22)` | `background` (`oklch(0.985 0.003 262)` / `oklch(0.165 0.012 265)`) | text, 4.5:1 | 5.85:1 / 6.68:1 | AA |
| `destructive` | `oklch(0.52 0.2 27)` | `oklch(0.7 0.17 22)` | `card` (`oklch(1 0 0)` / `oklch(0.2 0.014 265)`) | text, 4.5:1 | 6.11:1 / 6.28:1 | AA |
| `destructive-foreground` | `oklch(0.985 0.006 268)` | `oklch(0.18 0.03 270)` | `destructive` (`oklch(0.52 0.2 27)` / `oklch(0.7 0.17 22)`) | text, 4.5:1 | 5.85:1 / 6.53:1 | AA |
| `ring` | `oklch(0.5 0.2 268)` | `oklch(0.72 0.14 270)` | `background` (`oklch(0.985 0.003 262)` / `oklch(0.165 0.012 265)`) | focus UI, 3:1 | 6.08:1 / 7.62:1 | AA |
| `ring` | `oklch(0.5 0.2 268)` | `oklch(0.72 0.14 270)` | `card` (`oklch(1 0 0)` / `oklch(0.2 0.014 265)`) | focus UI, 3:1 | 6.34:1 / 7.16:1 | AA |
| `input` | `oklch(0.62 0.016 262)` | `oklch(0.52 0.016 262)` | `background` (`oklch(0.985 0.003 262)` / `oklch(0.165 0.012 265)`) | input boundary, 3:1 | 3.49:1 / 3.50:1 | AA |
| `input` | `oklch(0.62 0.016 262)` | `oklch(0.52 0.016 262)` | `card` (`oklch(1 0 0)` / `oklch(0.2 0.014 265)`) | input boundary, 3:1 | 3.64:1 / 3.29:1 | AA |
| `border` | `oklch(0.91 0.007 262)` | `oklch(1 0 0 / 10%)` | `background` (`oklch(0.985 0.003 262)` / `oklch(0.165 0.012 265)`) | decorative divider (exempt), 1:1 | 1.25:1 / 1.28:1 | n/a (decorative) |
| `chart-1` | `oklch(0.5 0.2 268)` | `oklch(0.72 0.14 270)` | `card` (`oklch(1 0 0)` / `oklch(0.2 0.014 265)`) | graphic, 3:1 | 6.34:1 / 7.16:1 | AA |
| `chart-2` | `oklch(0.56 0.095 190)` | `oklch(0.74 0.11 190)` | `card` (`oklch(1 0 0)` / `oklch(0.2 0.014 265)`) | graphic, 3:1 | 4.44:1 / 8.23:1 | AA |
| `chart-3` | `oklch(0.6 0.14 60)` | `oklch(0.8 0.14 70)` | `card` (`oklch(1 0 0)` / `oklch(0.2 0.014 265)`) | graphic, 3:1 | 4.11:1 / 9.47:1 | AA |
| `chart-4` | `oklch(0.55 0.2 340)` | `oklch(0.72 0.17 340)` | `card` (`oklch(1 0 0)` / `oklch(0.2 0.014 265)`) | graphic, 3:1 | 5.43:1 / 6.73:1 | AA |
| `chart-5` | `oklch(0.5 0.03 262)` | `oklch(0.7 0.025 262)` | `card` (`oklch(1 0 0)` / `oklch(0.2 0.014 265)`) | graphic, 3:1 | 6.00:1 / 6.78:1 | AA |
| `sidebar-foreground` | `oklch(0.2 0.02 265)` | `oklch(0.955 0.005 262)` | `sidebar` (`oklch(0.97 0.005 262)` / `oklch(0.185 0.013 265)`) | text, 4.5:1 | 16.61:1 / 16.35:1 | AA |
| `sidebar-primary-foreground` | `oklch(0.985 0.006 268)` | `oklch(0.18 0.03 270)` | `sidebar-primary` (`oklch(0.5 0.2 268)` / `oklch(0.72 0.14 270)`) | text, 4.5:1 | 6.08:1 / 7.45:1 | AA |
| `sidebar-accent-foreground` | `oklch(0.2 0.02 265)` | `oklch(0.955 0.005 262)` | `sidebar-accent` (`oklch(0.93 0.014 266)` / `oklch(0.27 0.03 268)`) | text, 4.5:1 | 14.74:1 / 13.25:1 | AA |
| `sidebar-ring` | `oklch(0.5 0.2 268)` | `oklch(0.72 0.14 270)` | `sidebar` (`oklch(0.97 0.005 262)` / `oklch(0.185 0.013 265)`) | focus UI, 3:1 | 5.82:1 / 7.37:1 | AA |
| `sidebar-primary` | `oklch(0.5 0.2 268)` | `oklch(0.72 0.14 270)` | `sidebar` (`oklch(0.97 0.005 262)` / `oklch(0.185 0.013 265)`) | active nav indicator, 3:1 | 5.82:1 / 7.37:1 | AA |
| `chart-1` | `oklch(0.5 0.2 268)` | `oklch(0.72 0.14 270)` | `background` (`oklch(0.985 0.003 262)` / `oklch(0.165 0.012 265)`) | graphic, 3:1 | 6.08:1 / 7.62:1 | AA |
| `chart-3` | `oklch(0.6 0.14 60)` | `oklch(0.8 0.14 70)` | `background` (`oklch(0.985 0.003 262)` / `oklch(0.165 0.012 265)`) | graphic, 3:1 | 3.94:1 / 10.08:1 | AA |
| `chart-2` | `oklch(0.56 0.095 190)` | `oklch(0.74 0.11 190)` | `background` (`oklch(0.985 0.003 262)` / `oklch(0.165 0.012 265)`) | graphic, 3:1 | 4.25:1 / 8.76:1 | AA |
| `chart-4` | `oklch(0.55 0.2 340)` | `oklch(0.72 0.17 340)` | `background` (`oklch(0.985 0.003 262)` / `oklch(0.165 0.012 265)`) | graphic, 3:1 | 5.20:1 / 7.16:1 | AA |
| `chart-5` | `oklch(0.5 0.03 262)` | `oklch(0.7 0.025 262)` | `background` (`oklch(0.985 0.003 262)` / `oklch(0.165 0.012 265)`) | graphic, 3:1 | 5.75:1 / 7.21:1 | AA |
| `muted-foreground` | `oklch(0.48 0.02 262)` | `oklch(0.72 0.015 262)` | `popover` (`oklch(1 0 0)` / `oklch(0.225 0.015 265)`) | text (menu and palette meta), 4.5:1 | 6.54:1 / 6.90:1 | AA |
| `primary` | `oklch(0.5 0.2 268)` | `oklch(0.72 0.14 270)` | `popover` (`oklch(1 0 0)` / `oklch(0.225 0.015 265)`) | text (links), 4.5:1 | 6.34:1 / 6.76:1 | AA |
| `destructive` | `oklch(0.52 0.2 27)` | `oklch(0.7 0.17 22)` | `popover` (`oklch(1 0 0)` / `oklch(0.225 0.015 265)`) | text (destructive menu item), 4.5:1 | 6.11:1 / 5.93:1 | AA |
| `input` | `oklch(0.62 0.016 262)` | `oklch(0.52 0.016 262)` | `popover` (`oklch(1 0 0)` / `oklch(0.225 0.015 265)`) | input boundary, 3:1 | 3.64:1 / 3.11:1 | AA |
| `ring` | `oklch(0.5 0.2 268)` | `oklch(0.72 0.14 270)` | `popover` (`oklch(1 0 0)` / `oklch(0.225 0.015 265)`) | focus UI, 3:1 | 6.34:1 / 6.76:1 | AA |
| `ring` | `oklch(0.5 0.2 268)` | `oklch(0.72 0.14 270)` | `muted` (`oklch(0.955 0.006 262)` / `oklch(0.26 0.014 265)`) | focus UI, 3:1 | 5.57:1 / 6.14:1 | AA |
| `ring` | `oklch(0.5 0.2 268)` | `oklch(0.72 0.14 270)` | `accent` (`oklch(0.95 0.02 268)` / `oklch(0.29 0.045 270)`) | focus UI (hovered row), 3:1 | 5.48:1 / 5.61:1 | AA |
| `ring` | `oklch(0.5 0.2 268)` | `oklch(0.72 0.14 270)` | `warning-subtle` (`oklch(0.95 0.045 80)` / `oklch(0.29 0.05 70)`) | focus UI (stale banner), 3:1 | 5.47:1 / 5.63:1 | AA |
| `ring` | `oklch(0.5 0.2 268)` | `oklch(0.72 0.14 270)` | `danger-subtle` (`oklch(0.95 0.025 25)` / `oklch(0.28 0.06 25)`) | focus UI (error alert), 3:1 | 5.44:1 / 5.90:1 | AA |
| `ring` | `oklch(0.5 0.2 268)` | `oklch(0.72 0.14 270)` | `info-subtle` (`oklch(0.95 0.025 245)` / `oklch(0.28 0.05 245)`) | focus UI (info alert), 3:1 | 5.50:1 / 5.75:1 | AA |
| `primary` | `oklch(0.5 0.2 268)` | `oklch(0.72 0.14 270)` | `muted` (`oklch(0.955 0.006 262)` / `oklch(0.26 0.014 265)`) | graphic (meter fill on track), 3:1 | 5.57:1 / 6.14:1 | AA |
| `sidebar-primary` | `oklch(0.5 0.2 268)` | `oklch(0.72 0.14 270)` | `sidebar-accent` (`oklch(0.93 0.014 266)` / `oklch(0.27 0.03 268)`) | active nav indicator, 3:1 | 5.16:1 / 5.97:1 | AA |
| `sidebar-ring` | `oklch(0.5 0.2 268)` | `oklch(0.72 0.14 270)` | `sidebar-accent` (`oklch(0.93 0.014 266)` / `oklch(0.27 0.03 268)`) | focus UI, 3:1 | 5.16:1 / 5.97:1 | AA |
| `warning-foreground` | `oklch(0.42 0.1 60)` | `oklch(0.87 0.12 80)` | `background` (`oklch(0.985 0.003 262)` / `oklch(0.165 0.012 265)`) | text (waiting time), 4.5:1 | 8.36:1 / 12.88:1 | AA |
| `warning-foreground` | `oklch(0.42 0.1 60)` | `oklch(0.87 0.12 80)` | `card` (`oklch(1 0 0)` / `oklch(0.2 0.014 265)`) | text (waiting time), 4.5:1 | 8.73:1 / 12.10:1 | AA |
| `warning-foreground` | `oklch(0.42 0.1 60)` | `oklch(0.87 0.12 80)` | `accent` (`oklch(0.95 0.02 268)` / `oklch(0.29 0.045 270)`) | text (hovered row), 4.5:1 | 7.54:1 / 9.48:1 | AA |
| `danger-foreground` | `oklch(0.44 0.17 27)` | `oklch(0.84 0.085 22)` | `background` (`oklch(0.985 0.003 262)` / `oklch(0.165 0.012 265)`) | text (Sync failed), 4.5:1 | 8.13:1 / 11.42:1 | AA |
| `danger-foreground` | `oklch(0.44 0.17 27)` | `oklch(0.84 0.085 22)` | `accent` (`oklch(0.95 0.02 268)` / `oklch(0.29 0.045 270)`) | text (hovered row), 4.5:1 | 7.33:1 / 8.40:1 | AA |
| `warning` | `oklch(0.52 0.115 65)` | `oklch(0.8 0.14 75)` | `accent` (`oklch(0.95 0.02 268)` / `oklch(0.29 0.045 270)`) | row attention bar (hovered row), 3:1 | 4.91:1 / 7.45:1 | AA |
| `success` | `oklch(0.5 0.13 150)` | `oklch(0.75 0.15 150)` | `background` (`oklch(0.985 0.003 262)` / `oklch(0.165 0.012 265)`) | text, 4.5:1 | 5.41:1 / 9.18:1 | AA |
| `success` | `oklch(0.5 0.13 150)` | `oklch(0.75 0.15 150)` | `card` (`oklch(1 0 0)` / `oklch(0.2 0.014 265)`) | text, 4.5:1 | 5.65:1 / 8.63:1 | AA |
| `success-foreground` | `oklch(0.38 0.1 150)` | `oklch(0.85 0.12 150)` | `success-subtle` (`oklch(0.95 0.04 150)` / `oklch(0.28 0.05 150)`) | text, 4.5:1 | 8.39:1 / 9.47:1 | AA |
| `warning` | `oklch(0.52 0.115 65)` | `oklch(0.8 0.14 75)` | `background` (`oklch(0.985 0.003 262)` / `oklch(0.165 0.012 265)`) | text, 4.5:1 | 5.44:1 / 10.13:1 | AA |
| `warning` | `oklch(0.52 0.115 65)` | `oklch(0.8 0.14 75)` | `card` (`oklch(1 0 0)` / `oklch(0.2 0.014 265)`) | text, 4.5:1 | 5.68:1 / 9.51:1 | AA |
| `warning-foreground` | `oklch(0.42 0.1 60)` | `oklch(0.87 0.12 80)` | `warning-subtle` (`oklch(0.95 0.045 80)` / `oklch(0.29 0.05 70)`) | text, 4.5:1 | 7.53:1 / 9.51:1 | AA |
| `info` | `oklch(0.5 0.125 245)` | `oklch(0.74 0.12 240)` | `background` (`oklch(0.985 0.003 262)` / `oklch(0.165 0.012 265)`) | text, 4.5:1 | 5.70:1 / 8.49:1 | AA |
| `info` | `oklch(0.5 0.125 245)` | `oklch(0.74 0.12 240)` | `card` (`oklch(1 0 0)` / `oklch(0.2 0.014 265)`) | text, 4.5:1 | 5.95:1 / 7.98:1 | AA |
| `info-foreground` | `oklch(0.4 0.1 245)` | `oklch(0.85 0.08 240)` | `info-subtle` (`oklch(0.95 0.025 245)` / `oklch(0.28 0.05 245)`) | text, 4.5:1 | 7.93:1 / 9.30:1 | AA |
| `danger-foreground` | `oklch(0.44 0.17 27)` | `oklch(0.84 0.085 22)` | `danger-subtle` (`oklch(0.95 0.025 25)` / `oklch(0.28 0.06 25)`) | text, 4.5:1 | 7.27:1 / 8.84:1 | AA |
| `primary` | `oklch(0.5 0.2 268)` | `oklch(0.72 0.14 270)` | `accent` (`oklch(0.95 0.02 268)` / `oklch(0.29 0.045 270)`) | text (links), 4.5:1 | 5.48:1 / 5.61:1 | AA |
| `danger-foreground` | `oklch(0.44 0.17 27)` | `oklch(0.84 0.085 22)` | `popover` (`oklch(1 0 0)` / `oklch(0.225 0.015 265)`) | text (errors in menus), 4.5:1 | 8.48:1 / 10.14:1 | AA |
| `success` | `oklch(0.5 0.13 150)` | `oklch(0.75 0.15 150)` | `muted` (`oklch(0.955 0.006 262)` / `oklch(0.26 0.014 265)`) | text, 4.5:1 | 4.96:1 / 7.41:1 | AA |

Notes:

- `border` / `sidebar-border` (1.25:1 light, 1.28:1 dark) are **decorative dividers only** (table row separators, card edges on a contrasting surface). WCAG 1.4.11 does not apply because no component's identity depends on them. Any boundary needed to identify a control (inputs, select triggers, checkboxes, switches, outline buttons) uses `input` (≥ 3.11:1 on `background`, `card` and `popover`) instead. This is a deliberate override of the stock shadcn mapping, where inputs use `border-input` at about 1.3:1.
- Shadcn's `destructive` button: light uses `destructive-foreground` (near-white) on `destructive` = 5.85:1; dark uses `destructive-foreground` (indigo-black) on `destructive` = 6.53:1. This replaces the stock `text-white` on `destructive/60` in dark, which is below AA.
- **Where controls may sit.** A control whose boundary is `input` sits only on `background`, `card` or `popover`. Never on `muted` (3.19:1 light, **2.82:1 dark**) or on a feedback surface: `warning-subtle` (3.14 / **2.58**), `danger-subtle` (3.12 / **2.71**), `info-subtle` (3.16 / **2.64**). The script prints these as "FORBIDDEN BY DESIGN". Buttons inside an `Alert` therefore use the `link` variant in the alert's foreground colour, underlined, so they need no boundary.
- `ring` is measured on every surface a focusable element sits on. The lowest value is 5.16:1 (`sidebar-accent`, light).
- Chart colours meet 3:1 against `card` (where charts sit) and `background`. Series are also distinguished by direct labels and a table view, never by hue alone.

## 3. Typography
- Family: Inter variable for all UI, with the OpenType feature `tnum` (tabular numbers) in tables, stats, times and counts. No stylistic sets are used: the Latin files of `@fontsource-variable/inter` 5.3.2 include `tnum` but not `cv11` or `ss01`. Headings use −0.011em tracking and display uses −0.02em. **Pairing:** JetBrains Mono variable only for machine identifiers (`owner/repo`, tags/versions, `#123`, SHAs, file paths, `kbd`). This marks "this came from git" at a glance, which supports the developer-native attribute. That makes 2 families total (the maximum); preload only Inter 400–600 Latin; both use `font-display: swap` and are subset to Latin + Latin-ext + Vietnamese (NFR-11).
- Scale: **Tailwind's default type scale**, plus `2xs` for chart ticks and one fluid `display` size. It is not a single-ratio modular scale: neighbouring steps from `xs` to `3xl` differ by 1.11 to 1.25. It was chosen because shadcn components are built on these steps and the close spacing at 12, 14 and 16 px suits dense UI. The UI base is 14 px; prose uses 16 px:

| Token | Size / line-height | Weight | Use |
|---|---|---|---|
| `display` | clamp(36→48 px) / 1.2, −0.02em | 600 | Sign-in headline only |
| `3xl` | 30 px / 1.2 | 600, tnum | Attention strip numeral, response-time numerals |
| `2xl` | 24 px / 1.2, −0.011em | 600 | Page `h1` |
| `xl` | 20 px / 1.35 | 600 | Section `h2` |
| `lg` | 18 px / 1.35 | 600 | Card titles, `h3` |
| `base` | 16 px / 1.6 | 400 | Prose (README, roadmap, release notes; max 72ch), form inputs < 768 px (prevents iOS zoom) |
| `sm` | 14 px / 1.5 | 400 / 500 | UI default: table cells, controls, nav |
| `xs` | 12 px / 1.5 | 500 | Meta, badges, captions; uppercase group labels at +0.04em |
| `2xs` | 11 px / 1.35 | 500 | Chart ticks, kbd hints only |

  Hierarchy check: `display` is 2.57× the 14 px UI base at its 36 px minimum and 3× the 16 px prose at its 48 px maximum, and `3xl` at 30 px is about 2.1× the 14 px UI base as the in-app anchor. Body prose is 16 px with a 45–75ch measure (`standards/design-system.md` §3). Dense 14 px applies to tabular UI, not to reading text.

## 4. Spacing, grid, radius, elevation
- Space scale: 4px base (Tailwind). Steps used: 0, 2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48, 64 px (tokens `space.0`, `space.0-5`, `space.1` … `space.16`, named after the Tailwind steps). Rhythm: 4–8 px inside a group (icon to label, label to value), 16–24 px between groups, 32–48 px between page sections (`space.section`). The page gutter is `clamp(16px … 32px)`.
- Grid:

| Breakpoint | Columns | Gutter | Shell | Typical composition |
|---|---|---|---|---|
| 320–767 | 4 | 16 px | `BottomTabBar` (56 px), no sidebar | Single column, card lists |
| 768–1023 | 8 | 20 px | Icon rail (48 px); expands as a left `Sheet` (240 px) | Compact Overview table (all FR-5 fields kept); stacked detail |
| 1024–1439 | 12 | 24 px | Sidebar 240 px | Compact Overview table; detail 8/4; inbox 9/3; settings 3/9 |
| ≥ 1440 (`breakpoint.wide`) | 12 (max 1440 px content) | 24 px | Sidebar 240 px | Same, with the wide Overview table |
- Radius: `--radius` 0.375rem (6 px), which reads as precise. Steps are plain dimensions in `radius.*`. `sm` 2 px for badges, kbd and progress bars. `md` 4 px for buttons, inputs, toggles and table row focus. `lg` 6 px for cards, popovers and tooltips. `xl` 10 px for dialogs, sheets and the command palette. `full` for avatars, status dots and switches only. Radius therefore varies by component scale rather than being uniform.
- Elevation (`shadow.0`–`3`, plus the surface ladder):
  - 0 = flat: page, tables, sidebar.
  - 1 = raised: cards and the attention strip; a 1 px shadow plus `border`.
  - 2 = overlay: popover, dropdown, tooltip, combobox.
  - 3 = modal: dialog, sheet, toast.
  - In dark mode, elevation reads mainly through the surface lightness ladder (`background` 0.165 → `card` 0.2 → `popover` 0.225) with hairline `white-alpha.10` borders, because shadows barely show on dark surfaces.
- Layers (`z.*`): base 0 → sticky 100 (top bar, sticky header rows, `BottomTabBar`) → overlay 200 (scrims) → modal 300 (dialogs, sheets) → **dropdown 350** (menus, selects, popovers, tooltips) → toast 400. Menus sit above the sticky bars they open from and above a dialog or sheet that contains them. This differs from the template, where `dropdown` is 50.
- **Scrim:** `foreground` in the light theme and `background` in the dark one, at 60%. A second dialog puts its scrim over the first one.
- Border width: hairline 1 px; focus ring 2 px; selection/indicator bar 2 px.

## 5. Motion
- Durations/easings:
  - Durations: `instant` 100 ms (hover colour, reduced-motion fades), `fast` 150 ms (press, toggle, tooltip), `normal` 200 ms (popover, dropdown, tab indicator), `slow` 300 ms (sheet, dialog).
  - Easings: `standard` [0.2, 0, 0, 1] for most transitions, `out-expo` [0.16, 1, 0.3, 1] for entering overlays, `in` [0.4, 0, 1, 1] for exits.
  - No UI feedback animation exceeds 300 ms (the standard's maximum is 500 ms).
- Patterns:
  - Overlays enter with opacity 0→1 plus a 4 px translate from their anchor side (the Radix data-state animations) and exit at 75% of the enter duration.
  - The tab indicator slides (transform: translateX).
  - Button press uses scale 0.98.
  - The sync icon rotates while syncing.
  - Skeletons use a slow 1.5 s opacity pulse, never a moving shimmer gradient. The 1.5 s is a fixed value of Skeleton, the one exception to the duration tokens.
  - Rows dismissed from the inbox fade out (opacity only), then are removed.
  - Route transitions show no page animation, only `RouteProgress`, a 2 px top bar (transform: scaleX) after 300 ms.
  - Only `transform` and `opacity` are animated.
- Reduced motion (`prefers-reduced-motion: reduce`): all transforms are removed; `RouteProgress` shows as a static full-width bar; overlays and toasts use only a 100 ms opacity fade; the sync spinner becomes a static `refresh-cw` icon + "Syncing…" text; skeleton pulse stops (static `muted` blocks); chart enter animations are disabled (Recharts `isAnimationActive={false}`).

## 6. Iconography & imagery
- **Icons:** Lucide only, 24 px grid, rendered at 16 px (inline with `sm` text), 14 px (`xs` meta) or 20 px (nav, empty states use 32 px), with Lucide's default 2-unit stroke on the 24 px grid (scales with size; no per-icon overrides). Icons inherit `currentColor`. Decorative icons next to text are `aria-hidden`; icon-only buttons have an accessible name and a `Tooltip` with the same text. The status icons in §2 are fixed: one icon per meaning, never reused for another meaning. `refresh-cw` covers both the refresh action and its "Syncing…" state. Neighbouring meanings have their own icons: form errors `octagon-alert`, "Nothing needs attention" `check-check`, waiting too long `hourglass`, approved stage `check`.
- **Logo:** direction A, "Rows", in `design/logo/`: three rows form a D, and the middle one ends in a dot, the one app that needs you.
  - *Use:* the horizontal logo on S0, S0b and S1 and in the open sidebar, the symbol alone in the 48 px rail, and `favicon.svg` with `favicon.ico` in the browser tab.
  - *Clear space:* at least the diameter of the dot on every side, a quarter of the height of the symbol file.
  - *Smallest size:* symbol 16 px, horizontal logo 24 px high, wordmark 16 px high. The symbol is sharp at 16, 32, 48 and 64 px.
  - *Colours:* rows and name `foreground`, dot `primary`. The tile of the browser tab icon is `indigo.600` with the mark in `indigo.50`, the same in both themes.
  - *Not allowed:* effects, turning, other proportions, or a status colour for the dot.
  - No trademark search has been made.
- **Imagery:** no illustrations or stock photos. Empty states use a 32 px Lucide icon in a 56 px `muted` rounded tile, a heading and an action. The only atmosphere is a 1 px dot-grid texture (`border` colour at 24 px pitch, CSS background) behind the sign-in product preview and onboarding header.
- **Avatars:** GitHub avatars from `avatars.githubusercontent.com` at 20, 24, 32 or 40 px, with explicit width/height, `loading="lazy"`, `referrerpolicy="no-referrer"` and an initials `AvatarFallback` (see `ux-spec.md` §6). Images inside repo Markdown are not loaded in the MVP (A-UX8).

## 7. Component inventory (MVP)
Install all with `pnpm dlx shadcn@latest add <name>`. APG = WAI-ARIA Authoring Practices pattern provided by the Radix primitive (or native element). Custom components are compositions of shadcn parts, built in `components/devboard/*`. Their variants and states are in this table; their purpose, anatomy, content rules and API are in "Custom composition specs" below.

| shadcn component | Install | Variants (incl. custom cva) | Sizes | States covered | Status |
|---|---|---|---|---|---|
| Button | `add button` | default (indigo), secondary, outline (uses `input` border), ghost, destructive (`destructive-foreground` text), link; **custom:** `subtle` (accent bg, for toolbar toggles) | xs (24 px, table row actions), sm (32), default (36), lg (44, mobile primary), icon-xs (24) / icon-sm (32) / icon (36) / icon-lg (44). Side padding of xs, sm, default and lg: 12, 14, 16 and 24 px | default, hover (default and destructive: their colour at 90%; `secondary` and `subtle`: at 80%; outline and ghost: `accent`; link: an underline, with the same colour), focus-visible, active (scale .98), disabled (50% opacity), loading (spinner + `aria-busy`, label kept) | Specified — APG: Button (native `button`) |
| Badge | `add badge` | default, secondary, outline, destructive; **custom:** `success`, `warning`, `info`, `status-*` (5 statuses via `StatusBadge`) | default (20 px, `xs`) | default, focus-visible (when used as link), with icon | Specified — non-interactive by default |
| Input | `add input` | default; **custom:** `search` (leading icon, clear button, `/` kbd hint) | sm (32), default (36); 16 px text < 768 | default, hover, focus-visible, disabled, invalid (`aria-invalid`, destructive border + message), read-only | Specified — native `input` |
| Label | `add label` | default | — | default, disabled (peer), required marker (text "(required)") | Specified |
| Form | `add form` | react-hook-form + Zod field wrapper | — | idle, validating, invalid (FormMessage linked via `aria-describedby`), submitted | Specified |
| Select | `add select` | default; trigger uses `input` border | sm, default | closed, open, focus-visible, disabled, invalid, option highlighted/selected | Specified — APG: Listbox (select-only combobox) |
| RadioGroup | `add radio-group` | default; **custom:** `tile` (theme previews in Settings) | default | unchecked, checked, focus-visible, disabled, invalid (red border with `aria-invalid`) | Specified — APG: Radio Group |
| Switch | `add switch` | default | default (20×36, 24 px hit area padded to 44 px on touch) | off, on, focus-visible, disabled, invalid (red border with `aria-invalid`) | Specified — APG: Switch |
| ToggleGroup | `add toggle-group` | default, outline | sm, default | off, on (`aria-checked`, `data-state="on"`), focus-visible, disabled, invalid (red border with `aria-invalid`); counts in label. A single choice cannot be emptied. "On" has a bar at the bottom, as wide as the token for selection bars, 2 px | Specified — single select: Radix renders `role="radio"` items with roving focus |
| Table | `add table` | default; **custom:** `density` compact / comfortable: 36 / 44 px single-line rows, 48 / 56 px minimum for Overview rows, which grow; sticky 36 px header row (Overview only, no `overflow-x-auto` wrapper); row-link | — | default, row hover (`accent`), row focus-within (ring), flagged (2 px `warning` bar, always with `NeedsAttentionBadge`), loading (Skeleton rows), empty (EmptyState row), error | Specified — native `table` (sortable headers with `aria-sort`) |
| Card | `add card` | default (shadow 1); **custom:** `flat` (no shadow), `danger` (destructive border for Danger zone) | — | default, hover (when the whole card is a link: `accent` bg), focus-within | Specified |
| Tabs | `add tabs` | **custom:** `underline` (detail page, 2 px `primary` indicator). Settings navigation is a `nav` of links, not `Tabs` | default | inactive, hover, active (`aria-selected`, indicator + semibold), focus-visible, disabled; one 44 px line that scrolls sideways, never wraps | Specified — APG: Tabs (automatic activation; focus stays on the tab) |
| Dialog | `add dialog` | default | sm (400), default (520), lg (640) | open, closing, focus trapped | Specified — APG: Dialog (Modal) |
| AlertDialog | `add alert-dialog` | default; **custom:** `destructive` (confirm button destructive; Cancel focused first) | default | open, confirm disabled until typed match, pending (confirm loading) | Specified — APG: Alert Dialog |
| Sheet | `add sheet` | right (Sync center, 480 px), bottom (Inbox filters, < 768), left (expanded navigation over the rail, 240 px, 768–1023 only) | default, full (< 768) | open, closing, focus trapped | Specified — APG: Dialog (Modal) |
| DropdownMenu | `add dropdown-menu` | default; items with icon + shortcut; group labels | default | closed, open, item highlighted, item disabled, checkbox/radio items (theme). The page behind it stays usable, except when the menu is inside a dialog | Specified — APG: Menu Button + Menu |
| Popover | `add popover` | default; **custom:** `breakdown` (attention score points), `help` (status rule on S3) | default (max height 320 px, scrolls) | closed, open | Specified — APG: Dialog (non-modal) |
| Command | `add command` | `CommandDialog` (⌘K palette); inline in Popover (app filter combobox) | default | idle, loading (Skeleton items), results, no results, item highlighted | Specified — APG: Combobox (listbox popup) |
| Tooltip | `add tooltip` | default: repeats the name of an icon-only button or rail item. One exception: a relative date's absolute value (pointer hover only, adds no focus stop), which is also visible text on S3 or S4 (`ux-spec.md` §7). Never holds links or information found nowhere else | default | hidden, shown on hover (300 ms delay) and on focus, dismiss on Esc | Specified — APG: Tooltip |
| Sidebar | `add sidebar` | collapsible `icon`; inset | expanded 240 / rail 48 px | expanded (≥ 1024), collapsed rail with tooltips (default at 768–1023, optional at ≥ 1024), expanded over content (left `Sheet`, 768–1023), not rendered < 768 (`BottomTabBar` instead; shadcn's built-in mobile `Sheet` is turned off), item hover, active (`aria-current="page"`, `sidebar-accent` bg + 2 px `sidebar-primary` bar + semibold), focus-visible | Specified — `nav` landmark + links |
| Breadcrumb | `add breadcrumb` | default | default | link, current page (`aria-current="page"`), collapsed (ellipsis menu at 320) | Specified — APG: Breadcrumb |
| Avatar | `add avatar` | default (circle) | 20, 24, 32, 40 px | loading (fallback shown), loaded, error (initials fallback on `muted`: one initial at 20 and 24 px, up to two from 32 px) | Specified — `img` with alt rules (ux-spec §6) |
| Skeleton | `add skeleton` | line, block, row, chart | matches target | pulse; static under reduced motion | Specified — `aria-hidden`, parent region `aria-busy="true"` |
| Alert | `add alert` | default, destructive; **custom:** `warning` (stale banner, parse warnings), `info` | default | default, with actions (`link` buttons in the alert's foreground colour) | Specified — `role="status"` (warning/info) or `role="alert"` (destructive, only when it appears in response to an action) |
| Progress | `add progress` | default; **custom:** `budget` (cap marker at 50%), `milestone` | sm (4 px), default (8 px) | determinate, indeterminate (import start), complete. Unknown progress is a pulsing third in the middle. A complete milestone is green | Specified — `progressbar` with `aria-valuenow` + visible text |
| Separator | `add separator` | horizontal, vertical | — | decorative (`role="none"`) | Specified |
| ScrollArea | `add scroll-area` | vertical | — | idle, scrolling; keyboard scrollable (focusable region with label) | Specified |
| Collapsible | `add collapsible` | default | — | collapsed, expanded (`aria-expanded`) | Specified — APG: Disclosure |
| Chart | `add chart` | area (stars cumulative), line (forks/issues/contributors), bar (response time with 48 h reference line) | panel 200 px (mobile) / 240 px | loading (Skeleton), empty ("No history yet"), partial ("Partial history" badge), error, table-view toggle | Specified — SVG `role="img"` + `aria-label` summary; Table alternative |
| Sonner | `add sonner` | success, error (persistent + action), info, loading → result | default | entering, visible (5 s; 10 s with Undo; errors persist), paused (hover/focus), dismissed. Icons: `circle-check` success, `info` info, `octagon-x` error, `loader-circle` loading. `circle-check` also stands for Fresh. The text beside it tells them apart | Specified — live region (`aria-live="polite"`); Alt+T moves focus to the toasts (Sonner default hotkey) |
| Kbd | `add kbd` | default (mono `2xs`, `sm` radius, `muted` bg, `border`; not a control) | default | static | Specified |
| **Custom: StatusBadge** | composes `Badge` | 5 statuses (see §2 mapping) + visible source text (`.devboard.yml` on S2, "set in .devboard.yml" on S3) | default | default, with source text | Specified — text + icon; icon `aria-hidden` |
| **Custom: AttentionScore** | composes `Button` (ghost) + `Popover` + meter | with meter (≥ 1440 `breakpoint.wide`, cards), without (compact table: "Score 6"); zero (muted "0") | 24 px high | default, hover, focus-visible, open (breakdown), zero, archived (muted "0"; the breakdown says "Archived apps always score 0") | Specified — button with `aria-haspopup="dialog"` and `aria-expanded`; name "Attention score 6, show breakdown" |
| **Custom: NeedsAttentionBadge** | composes `Badge` warning | default | default | default | Specified — accessible name includes reason (FR-9) |
| **Custom: FreshnessIndicator** | composes `Button` ghost + icon + text | fresh, syncing (also "Importing n of N"), stale, error | sm, icon-only (44 px, < 768, with accessible name) | 4 states + focus-visible; opens Sync center | Specified — `button` with `aria-haspopup="dialog"` |
| **Custom: InboxItem** | composes `Avatar`, `Badge`, `Button` | issue, pr; first-time | 56 px row / 2-line card (< 768) | default, hover, focus-within, over-threshold (warning time), dismissing, dismissed (hidden, or shown muted with "Restore" when "Show dismissed" is on) | Specified — `li` with link + Dismiss button |
| **Custom: StageTimeline** | composes list + icons | vertical | default | pending, current (`aria-current="step"`), approved, failed/blocked | Specified — `ol` |
| **Custom: EmptyState** | composes icon tile + heading + text + `Button`s | neutral, positive ("All caught up"), error, not-found | default, compact (in table/card) | — | Specified — heading level set by context |
| **Custom: Prose** | Tailwind typography-like scoped styles on tokens | default | base 16 px | — (content only); headings demoted to `h3`+ | Specified — sanitised HTML only (NFR-7) |
| **Custom: FirstTimeBadge** | composes `Badge` info + `sparkles` icon | default | default | default | Specified — text "First-time contributor" (FR-19c), icon `aria-hidden` |
| **Custom: Stepper** | composes `ol` + Badge | horizontal (≥ 768), compact text (< 768) | default | upcoming, current (`aria-current="step"`), complete | Specified |
| **Custom: BudgetMeter** | composes `Progress` budget | normal (< 40%), near cap (40–50%, warning text), paused (≥ 50%), unavailable | default | 4 states with text; loading (`Skeleton`) | Specified — `progressbar` + text |
| **Custom: BottomTabBar** | plain links on tokens (`card` bg, top `border`) + `Badge` | default | 56 px high + safe area; each item is one third of the width, ≥ 44 px high | default, active (`aria-current="page"`, 2 px `component.*.nav.active-indicator` top bar, semibold), focus-visible (inset 2 px `ring`), pressed (`accent` bg), with count badge ("99+" above 99); rendered only < 768 | Specified — `nav` "Primary" + links (not `tablist`) |
| **Custom: AttentionStrip** | `section` + links + `Separator` | default; all-clear | `3xl` numeral; stats `sm` | default, stat hover (underline), focus-visible, zero stat (muted text, no link), all-clear, loading (`Skeleton`); hidden when S2 fails to load | Specified — `section` with sr-only `h2`; links and one `button` |
| **Custom: RouteProgress** | `div` on tokens | default | 2 px high, full width, `z.sticky` | idle (not rendered), running (after 300 ms), completing (fade out), reduced motion (static bar) | Specified — `aria-hidden`; `main` gets `aria-busy="true"` |
| **Custom: ShortcutDialog** | composes `Dialog`, `Table`, `Kbd`, `Switch` | default | default (520 px); full width minus 16 px < 768 | open, closing, shortcuts off (single-key rows muted with the text "Off") | Specified — APG: Dialog (Modal) |
| **Custom: AppActionsMenu** | composes `Button` icon ghost + `DropdownMenu` | row (S2), header (S3; no Refresh item, because the header has the button) | 24 px in tables, 32 px in the S3 header, 44 px in cards and < 768 | closed, open, item highlighted, Refresh disabled while syncing, focus-visible | Specified — APG: Menu Button + Menu |
| **Custom: AppCard** | composes `Card` flat, `StatusBadge`, `AttentionScore`, `NeedsAttentionBadge`, `AppActionsMenu` | default, flagged (2 px `warning` start bar) | full width; icon buttons 44 px | default, hover (`accent` bg), focus-within, missing values ("—" + sr-only reason), sync failed, description clamped / full, loading (`Skeleton`) | Specified — `li` > `article` with an `h3` link |

### Custom composition specs
The shadcn components above keep their upstream anatomy and API. These are DevBoard's own. All are presentational and controlled by props unless noted; `?` marks an optional prop.

| Component | Purpose (use / don't use) | Anatomy | Content rules | API |
|---|---|---|---|---|
| StatusBadge | The FR-6 status of an app. Don't use it for sync state (FreshnessIndicator). | icon · label · source note? | One of the 5 fixed labels, never truncated. The source is always visible text, never a tooltip. | `status`, `source?: "derived" \| "config"`, `showSource?` |
| AttentionScore | The FR-8 score and why. Don't use it as a general meter. | trigger button · number · meter? · breakdown popover | Integer, tabular. One breakdown line per rule: "+5 PR #42 waiting 10 d". Every line is listed and the points add up to the score; long lists scroll. Archived apps show a muted "0", never "—" (FR-8). | `score`, `breakdown: {points, reason, href?}[]`, `archived?`, `showMeter?` |
| NeedsAttentionBadge | The FR-9 flag. Don't use it for sync errors. | icon · "Needs attention" · reason (sr-only in tables, visible in cards). In tables it sits on its own signals line under the description | Reason in ≤ 60 characters: "PR #42 has waited 10 days". | `reason`, `showReason?` |
| FreshnessIndicator | Age and sync state, global or per app (FR-26). | icon · text | "Synced 4 min ago", "42 min old", "Syncing…", "Sync failed", "Importing 37 of 100". Updates every 60 s without announcing. | `state`, `syncedAt?`, `progress?: {done, total}`, `iconOnly?`, `onOpen?` (no button without it) |
| InboxItem | One waiting issue or PR (FR-19). Don't use it for the S3 activity lists. | type icon · title link · number · meta line · waiting time · open button · dismiss/restore button | Title 1 line, ellipsis. "waiting 3 d". Meta order: app, author, first-time badge, "since" date. | `item`, `dismissed?`, `onDismiss(id)`, `onRestore(id)`, `onOpen(id)` |
| StageTimeline | Read-only workflow stages (FR-14). Don't use it for onboarding steps (Stepper). | `ol` · marker icon · stage name · status text · gate text | Stage names as in `workflow/state.json`, capitalised. Always a status word. | `stages: {name, status, gate?}[]`, `current` |
| EmptyState | A region or page with nothing to show. Don't use it for errors while cached data exists. | icon tile · heading · sentence · actions (0–2) | Heading ≤ 50 characters names the situation; one sentence gives the cause; actions are verbs. A text without a second sentence stays a plain line inside its panel and does not use this component. `compact`: tile 40 px, icon 20 px, heading 16 px. | `icon`, `title`, `description`, `headingLevel`, `variant?`, `compact?`, `actions?` slot |
| Prose | Sanitised repo Markdown. Don't use it for DevBoard's own copy. | source label · content | Max 72ch. Headings start at `h3`. Images become links. Code wraps. A table keeps its words whole. If it is then wider than the text, it scrolls inside its own box, which has a name and can be reached by keyboard. A cell is never wider than the box. | `html` (already sanitised on the server), `sourcePath`, `sourceHref` |
| FirstTimeBadge | Marks a first-time contributor (FR-19c). | icon · label | Always "First-time contributor"; never shortened. | none |
| Stepper | Position in onboarding. Don't use it as navigation. | `ol` · number or check · label | "Step 2 of 3 · Scope" as text below 768. Labels are 1–2 words. | `steps: {id, label}[]`, `current` |
| BudgetMeter | GitHub rate-limit use against the 50% cap (FR-27). | label · bar · cap marker · sentence · retry? | "1,240 of 5,000 requests used this hour (25%). DevBoard stops at 50%. Resets at 14:00." | `used`, `limit`, `resetAt`, `state`, `onRetry?` |
| BottomTabBar | Primary navigation below 768 px. Don't use it for in-page tabs, or together with `Sidebar`. | `nav` · 3 links (icon 20 px over an `xs` label) · count badge | Labels "Overview", "Inbox", "Settings", always visible, never truncated. Accessible name includes the count: "Inbox, 14 items waiting". | `items: {href, label, icon, count?}[]`, `activeHref` |
| AttentionStrip | The one dominant signal on S2. Don't add more than 3 supporting stats or reuse it as KPI cards. | sr-only heading · main stat (icon, numeral, label) · 3 supporting stats · dividers | Numeral + noun: "7 apps need attention", "12 PRs awaiting review", "9 unanswered issues", "2 sync errors". Singular at 1. | `needsAttention`, `prsAwaiting`, `unansweredIssues`, `syncErrors`, `onOpenSyncErrors`, `loading?` |
| RouteProgress | Feedback for a route change over 300 ms. Don't use it for sync or import (they show real progress). | track-less bar | No text. | `active`; the 300 ms delay is internal |
| ShortcutDialog | Lists every keyboard shortcut. | title · table (keys, action) by group · single-key `Switch` · close button | Title "Keyboard shortcuts". Groups "Global", "Overview", "App". Actions in sentence case; keys in `Kbd`. | `open`, `onOpenChange`, `singleKeyEnabled`, `onSingleKeyChange` |
| AppActionsMenu | Every link and action of one app, including Hide (FR-4). Don't put purge here. | trigger (`ellipsis`) · "Links" group · "App" group (Refresh app, Hide app) | Trigger name "Actions for owner/repo". External items carry the icon and "(opens GitHub)" or "(opens external site)". | `app`, `links: {type, label, href}[]`, `context: "row" \| "header" \| "card"`, `syncing?`, `onRefresh(id)?`, `onHide(id)` |
| AppCard | One app with every FR-5 field below 768 px, and the "Cards" view. Don't lay it out as a multi-column grid. | name link + status · description · attention · facts `dl` · links + menu | Description 2 lines unless full. Facts: "Latest release", "Last commit", "PRs to review", "Open issues". | `app`, `fullDescription?`, `onRefresh(id)`, `onHide(id)` |

Install command (implementation stage):
```bash
pnpm dlx shadcn@latest add button badge input label form select radio-group switch toggle-group table card tabs dialog alert-dialog sheet dropdown-menu popover command tooltip sidebar breadcrumb avatar skeleton alert progress separator scroll-area collapsible chart sonner kbd
```

## 8. Patterns
- **Forms:** labels above fields; helper text under the label (instructions before the field); validation on blur/submit and then live; errors in text with an icon, linked via `aria-describedby`; "(required)" in text, not an asterisk only. Settings save per field (optimistic) except destructive flows.
- **Tables/lists:**
  - Dense by default (36 px single-line rows; Overview rows from 48 px; `sm` text, tabular numerals, numbers right-aligned, text left-aligned, ragged right); one primary link per row (the name) and secondary icon buttons.
  - Sortable headers are buttons with `aria-sort`. On the Overview the header row sticks under the 48 px top bar; toolbars are never sticky. Virtualised above 100 rows, keeping the focused row and 5 neighbours on each side mounted.
  - Column widths are set from measured content plus 16 px of padding (`ux-spec.md` S2), not estimated. Re-measure when a label, font or size changes.
  - Row hover uses `accent`. Rows are not selectable in the MVP, so there is no selected state and no `aria-selected`.
  - Below 768 px tables become card lists (no horizontal scroll), including the two tables in Settings › Apps (stacked rows with full-width buttons). No table drops a required field at a narrower width: columns merge instead.
- **Empty states:** `EmptyState` with an icon tile, a heading naming the situation, one sentence of cause (including the paths/sources checked where relevant), and 1–2 actions. Positive empties ("All caught up") use the `success` icon accent. Filtered empties always offer "Clear filters".
- **Error states:** cached data first. If cached data exists, show it under a `warning` Alert with the age and Refresh. Only when there is nothing to show, use the `destructive` Alert with what happened, "your data is safe" where true, and Retry. Section-level parse problems (`.devboard.yml`, `workflow/state.json`) are `warning` Alerts scoped to their section and never block the page. Errors never show tokens, stack traces or raw API payloads.
- **Loading states:** layout-matching `Skeleton`s with the region `aria-busy="true"`; spinners only in buttons and sync rows; no full-page spinners.
- **Partial states:** "Partial history" badge plus explanation (FR-18); "96 of 100 imported" with a failed list (FR-3); "Version unavailable" (FR-16); rate-limit "Deferred until 14:00" (FR-27).
- **Navigation:** `Sidebar` (≥ 1024) / rail that expands as a left `Sheet` (768–1023) / `BottomTabBar` (< 768); breadcrumb on detail pages; ⌘K palette; active item marked by `aria-current="page"` + bar + weight (not colour alone).
- **Dialogs:** `AlertDialog` for destructive confirmation (Cancel focused); `Dialog` for the shortcut list; `Sheet` for Sync center, Inbox filters (< 768) and the expanded navigation (768–1023); focus returns to the trigger on close.
- **Sticky bars:** only single-line, fixed-height bars stick, and scroll padding is computed from their height tokens (`component.base.shell.*`, `component.base.table.header-height`). Rules, per-screen values and measurements are in `accessibility.md` §2.
- **Toasts:** Sonner bottom-right; while visible, their height is reserved so they never cover focus; success 5 s, or 10 s with Undo (paused on hover/focus); error persistent with action; never the only place information appears.
- **Reversible actions:** hide and dismiss apply at once, without a dialog, with Undo in the toast and a permanent way back (Settings › Hidden apps, Inbox "Show dismissed"). See `ux-spec.md` §6.
- **Charts:** a title, the current value as text, a range label, direct series labels, a 48 h reference line labelled in text, a crosshair tooltip on hover/focus, and a Chart/Table toggle; colours from `chart-1…5` only.

## 9. Governance
- Change process: change proposal for breaking visual changes; changelog below. Token changes must pass `python3 design/tools/check_tokens.py` (0 errors) and `python3 design/tools/contrast.py` (0 failures) before merge. New variants are added here (cva in the component file), not forked per feature.
- Visual regression: Playwright screenshots (`toHaveScreenshot`) at 320/768/1024/1440, in light and dark, for S0, S2, S3 (each tab), S4, S5 and S6, plus the state fixtures (loading, empty, error, stale/partial) for S2 and S4.

## Changelog
| Version | Date | Change |
|---|---|---|
| 0.5.0 | 2026-12-29 | Accepted by the user (`openspec/changes/open-questions-2026-12-29`, L): the logo, direction A, with its rules in §6. |
| 0.4.0 | 2026-12-29 | Accepted by the user (`openspec/changes/document-gaps-m0`). Described as built: button sizes, padding and states, scrim colour, stacked scrims, Skeleton pulse, Progress look, ToggleGroup, invalid states, one initial in small avatars, toast icons, menus and the page behind them, two icons for unknown freshness, compact EmptyState. New rule: wide tables in `Prose` scroll inside their own box. |
| 0.3.1 | 2026-12-23 | Third gate-review fixes: `breakpoint.wide` (1440 px) added; tooltip rule covers absolute dates, which are visible text on S3 and S4; archived apps show "0"; `input` contrast figure corrected. |
| 0.3.0 | 2026-12-23 | Second gate-review fixes, checked in a measured mock-up. Sticky bars limited to fixed-height ones, with derived scroll padding; tokens `table.header-height` and `shell.tab-list-height` added. Overview columns re-measured: one compact layout for 768–1439, a signals line for flagged rows. Score breakdown and status rule are popovers. Settings › Apps stacks below 768. `cv11`/`ss01` removed; `z.dropdown` raised to 350; one icon per meaning. |
| 0.2.0 | 2026-12-23 | Gate-review fixes. `tokens.json` moved to DTCG 2025.10 values with real aliases and a per-theme component tier; plain radius steps and `space.*` steps; Style Dictionary build and `check_tokens.py`. Added BottomTabBar, AttentionStrip, RouteProgress, ShortcutDialog, AppActionsMenu and AppCard (17 compositions), and the composition spec table. 21 more contrast pairs. Removed row selection. |
| 0.1.0 | 2026-12-23 | Initial system: Instrument-panel direction, Commit Indigo theme (hue 268, radius 0.375rem), cool slate neutrals, feedback and status tokens, 31 shadcn components + 11 DevBoard compositions (incl. FirstTimeBadge). |
