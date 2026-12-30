#!/usr/bin/env python3
"""Measure WCAG 2.x contrast for DevBoard semantic colour pairs in design/tokens.json.
Usage: python3 design/tools/contrast.py [tokens.json]  (default: design/tokens.json; exit 1 on any failure)."""
import math, sys

from check_tokens import load, resolve, tokens

def oklch_to_srgb(L, C, H):
    h = math.radians(H)
    a, b = C * math.cos(h), C * math.sin(h)
    l_ = L + 0.3963377774 * a + 0.2158037573 * b
    m_ = L - 0.1055613458 * a - 0.0638541728 * b
    s_ = L - 0.0894841775 * a - 1.2914855480 * b
    l, m, s = l_ ** 3, m_ ** 3, s_ ** 3
    r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s
    g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s
    bb = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
    ok = all(-0.002 <= x <= 1.002 for x in (r, g, bb))
    def enc(c):
        c = min(1, max(0, c))
        return 12.92 * c if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055
    return [enc(x) for x in (r, g, bb)], ok

def parse(v):
    L, C, H = v["components"]
    rgb, ok = oklch_to_srgb(L, C, H)
    return rgb, v.get("alpha", 1), ok

def css(v):
    alpha = v.get("alpha", 1)
    return "oklch(" + " ".join(f"{x:g}" for x in v["components"]) + (f" / {alpha * 100:g}%" if alpha < 1 else "") + ")"

def comp(fg, bg):
    (f, a, _), (b, _, _) = parse(fg), parse(bg)
    return [a * x + (1 - a) * y for x, y in zip(f, b)]

def lum(rgb):
    def ch(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    r, g, b = map(ch, rgb)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b

def ratio(fg, bg):
    bgrgb = parse(bg)[0]
    l1, l2 = lum(comp(fg, bg)), lum(bgrgb)
    hi, lo = max(l1, l2), min(l1, l2)
    return (hi + 0.05) / (lo + 0.05)

T = load(sys.argv[1] if len(sys.argv) > 1 else None)
INDEX = {p: (t, k) for p, t, k in tokens(T)}
# (fg, bg, min, kind)
PAIRS = [
    ("foreground", "background", 4.5, "text"),
    ("card-foreground", "card", 4.5, "text"),
    ("popover-foreground", "popover", 4.5, "text"),
    ("primary-foreground", "primary", 4.5, "text"),
    ("primary", "background", 4.5, "text (links)"),
    ("primary", "card", 4.5, "text (links)"),
    ("secondary-foreground", "secondary", 4.5, "text"),
    ("muted-foreground", "background", 4.5, "text"),
    ("muted-foreground", "muted", 4.5, "text"),
    ("muted-foreground", "card", 4.5, "text"),
    ("accent-foreground", "accent", 4.5, "text"),
    ("foreground", "accent", 4.5, "text (hovered/selected row)"),
    ("muted-foreground", "accent", 4.5, "text (meta in selected row)"),
    ("foreground", "muted", 4.5, "text"),
    ("muted-foreground", "secondary", 4.5, "text"),
    ("muted-foreground", "sidebar", 4.5, "text"),
    ("destructive", "background", 4.5, "text"),
    ("destructive", "card", 4.5, "text"),
    ("destructive-foreground", "destructive", 4.5, "text"),
    ("ring", "background", 3.0, "focus UI"),
    ("ring", "card", 3.0, "focus UI"),
    ("input", "background", 3.0, "input boundary"),
    ("input", "card", 3.0, "input boundary"),
    ("border", "background", 1.0, "decorative divider (exempt)"),
    ("chart-1", "card", 3.0, "graphic"),
    ("chart-2", "card", 3.0, "graphic"),
    ("chart-3", "card", 3.0, "graphic"),
    ("chart-4", "card", 3.0, "graphic"),
    ("chart-5", "card", 3.0, "graphic"),
    ("sidebar-foreground", "sidebar", 4.5, "text"),
    ("sidebar-primary-foreground", "sidebar-primary", 4.5, "text"),
    ("sidebar-accent-foreground", "sidebar-accent", 4.5, "text"),
    ("sidebar-ring", "sidebar", 3.0, "focus UI"),
    ("sidebar-primary", "sidebar", 3.0, "active nav indicator"),
    ("chart-1", "background", 3.0, "graphic"),
    ("chart-3", "background", 3.0, "graphic"),
    ("chart-2", "background", 3.0, "graphic"),
    ("chart-4", "background", 3.0, "graphic"),
    ("chart-5", "background", 3.0, "graphic"),
    ("muted-foreground", "popover", 4.5, "text (menu and palette meta)"),
    ("primary", "popover", 4.5, "text (links)"),
    ("destructive", "popover", 4.5, "text (destructive menu item)"),
    ("input", "popover", 3.0, "input boundary"),
    ("ring", "popover", 3.0, "focus UI"),
    ("ring", "muted", 3.0, "focus UI"),
    ("ring", "accent", 3.0, "focus UI (hovered row)"),
    ("ring", "warning-subtle", 3.0, "focus UI (stale banner)"),
    ("ring", "danger-subtle", 3.0, "focus UI (error alert)"),
    ("ring", "info-subtle", 3.0, "focus UI (info alert)"),
    ("primary", "muted", 3.0, "graphic (meter fill on track)"),
    ("sidebar-primary", "sidebar-accent", 3.0, "active nav indicator"),
    ("sidebar-ring", "sidebar-accent", 3.0, "focus UI"),
    ("warning-foreground", "background", 4.5, "text (waiting time)"),
    ("warning-foreground", "card", 4.5, "text (waiting time)"),
    ("warning-foreground", "accent", 4.5, "text (hovered row)"),
    ("danger-foreground", "background", 4.5, "text (Sync failed)"),
    ("danger-foreground", "accent", 4.5, "text (hovered row)"),
    ("primary", "accent", 4.5, "text (links)"),
    ("danger-foreground", "popover", 4.5, "text (errors in menus)"),
    ("success", "muted", 4.5, "text"),
    ("warning", "accent", 3.0, "row attention bar (hovered row)"),
]
# Combinations the design forbids. Measured for the record, not counted as failures.
FORBIDDEN = [
    ("input", "muted", 3.0, "input boundary"),
    ("input", "warning-subtle", 3.0, "input boundary"),
    ("input", "danger-subtle", 3.0, "input boundary"),
    ("input", "info-subtle", 3.0, "input boundary"),
]
FPAIRS = [
    ("success", "background", 4.5), ("success", "card", 4.5), ("success-foreground", "success-subtle", 4.5),
    ("warning", "background", 4.5), ("warning", "card", 4.5), ("warning-foreground", "warning-subtle", 4.5),
    ("info", "background", 4.5), ("info", "card", 4.5), ("info-foreground", "info-subtle", 4.5),
    ("danger-foreground", "danger-subtle", 4.5),
]
fail = 0
rows = []
forbidden = {}
for theme in ("light", "dark"):
    allv = {k: resolve(v["$value"], INDEX) for g in ("shadcn", "feedback") for k, v in T[g][theme].items()}
    for k, v in allv.items():
        if not parse(v)[2]:
            print("OUT OF GAMUT (clipped):", theme, k, css(v))
            fail += 1
    for fg, bg, mn, kind in PAIRS + [(a, b, c, "text") for a, b, c in FPAIRS]:
        r = ratio(allv[fg], allv[bg])
        ok = r >= mn
        fail += not ok
        rows.append((theme, fg, bg, kind, mn, r, ok, css(allv[fg]), css(allv[bg])))
    for fg, bg, mn, kind in FORBIDDEN:
        forbidden.setdefault((fg, bg), []).append(ratio(allv[fg], allv[bg]))
pairs = {}
for theme, fg, bg, kind, mn, r, ok, fv, bv in rows:
    pairs.setdefault((fg, bg, kind, mn), {})[theme] = (r, ok, fv, bv)
print("| Token | Light value | Dark value | On / against (light / dark value) | Use, min | Contrast (L / D) | Passes |")
print("|---|---|---|---|---|---|---|")
for (fg, bg, kind, mn), d in pairs.items():
    l, dk = d["light"], d["dark"]
    p = "AA" if l[1] and dk[1] else "FAIL"
    if mn == 1.0: p = "n/a (decorative)"
    print(f"| `{fg}` | `{l[2]}` | `{dk[2]}` | `{bg}` (`{l[3]}` / `{dk[3]}`) | {kind}, {mn:g}:1 | {l[0]:.2f}:1 / {dk[0]:.2f}:1 | {p} |")
print()
for (fg, bg), (lt, dk) in forbidden.items():
    print(f"FORBIDDEN BY DESIGN: `{fg}` on `{bg}` {lt:.2f}:1 / {dk:.2f}:1")
print(f"PAIRS: {len(pairs)}  MEASUREMENTS: {len(rows)}")
print("FAILURES:", fail)
sys.exit(1 if fail else 0)
sys.exit(1 if fail else 0)
