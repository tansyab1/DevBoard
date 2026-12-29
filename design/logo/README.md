# DevBoard logo

Status: the user chose direction **A** on 2026-12-29 (`openspec/changes/open-questions-2026-12-29`, L). The app does not use these files yet; T-173 builds them in. **No trademark search has been made.**
See `overview.png` or open `overview.html`: every direction, light and dark, at 16, 32, 64 and 256 px.

## Directions

| Direction | Idea | Weak point |
|---|---|---|
| **A. Rows** (chosen) | Three rows form a D. The middle row ends in a dot: the one app that needs you. | The D is cut up; some people may first see an E or a list. |
| **B. Focus** (not chosen) | A square bracket and a curve frame one point. Together they read as a D. | Its thin lines make it the lightest mark at 16 px. |
| **C. Flap** (not chosen) | One tile of a departure board. Its fold and a terminal prompt sign meet as an arrow: what is next. | The arrow is read before the board and is close to a sign-in icon. The fold is blurred at 16 px. |

**Why A.** It shows what the product does: many apps in rows, one of them marked. It follows the design direction "one primary signal, everything else quiet", works in one colour because the dot is separated by a gap, and is the clearest of the three at 16 px.

## Files (direction A)

| File | Use |
|---|---|
| `devboard-symbol-{light,dark,black,white}.svg` | Symbol alone, for example in the collapsed sidebar |
| `devboard-wordmark-{light,dark,black,white}.svg` | Name alone |
| `devboard-horizontal-{light,dark,black,white}.svg` | Symbol and name: open sidebar, sign-in page |
| `favicon.svg`, `favicon.ico` (16, 32, 48) | Browser tab; a separate drawing on the 16 px grid |
| `app-icon.svg` | Phone home screen; a full square, because the phone rounds the corners |
| `directions/` | Symbol and horizontal logo of A, B and C, light and dark |

`light` and `dark` name the theme the file is for. `black` and `white` are the one-colour versions.

## Rules

- **Clear space:** at least the diameter of the dot on every side, a quarter of the height of the symbol file. The files hold part of it: 1/16 of the height above and below the symbol, 1/8 to its left.
- **Smallest size:** symbol 16 px, horizontal logo 24 px high, wordmark 16 px high.
- **Sharp sizes:** the edges fall on whole pixels when the symbol file is 16, 32, 48 or 64 px high. At 20, 24 and 28 px the gaps between the rows are slightly soft on a screen without high density.
- Do not add effects, turn it, change its proportions or give the dot a status colour (green, amber, red). The dot is part of the logo, not a status.

## Colours

The hex values are the sRGB conversion of the tokens in `design/tokens.json`.

| Part | Light | Dark |
|---|---|---|
| Rows and name | `foreground` (`slate.910`) `#12161f` | `foreground` (`slate.980`) `#eef0f4` |
| Dot | `primary` (`indigo.600`) `#3453d3` | `primary` (`indigo.400`) `#839ffc` |

Tile of favicon and app icon: `indigo.600` with the mark in `indigo.50` `#f8fafe`, the same in both themes.

| Contrast | On `background` | On `sidebar` |
|---|---|---|
| Dot, light / dark | 6.05:1 / 7.65:1 | 5.79:1 / 7.38:1 |
| Rows and name, light / dark | 17.33:1 / 16.91:1 | 16.58:1 / 16.30:1 |
| Mark on the indigo tile | 6.05:1 | the same |

The tile against a dark browser tab (`#202124`) has 2.5:1. The light mark inside carries the recognition there.

## Type and rights

The name is set in Inter, weight 650, spacing -0.02 em, converted to paths. Inter is licensed under the SIL Open Font License 1.1, which allows this. The symbols are drawn for this project and copy no other mark. No trademark search has been made.
