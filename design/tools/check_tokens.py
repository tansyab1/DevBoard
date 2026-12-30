#!/usr/bin/env python3
"""Validate design/tokens.json against the DTCG 2025.10 format and resolve every alias in both themes.
Usage: python3 design/tools/check_tokens.py [tokens.json]  (default: design/tokens.json; exit 1 on any error)."""
import json
import re
import sys
from pathlib import Path

DEFAULT_PATH = Path(__file__).resolve().parents[1] / "tokens.json"
ALIAS = re.compile(r"\{([^{}]+)\}")
THEMES = ("light", "dark")
THEMED_GROUPS = ("shadcn", "feedback", "component")


def load(path=None):
    return json.loads(Path(path or DEFAULT_PATH).read_text(encoding="utf-8"))


def tokens(node, path=(), inherited=None):
    """Yield (path, token, type) for every token; $type is inherited from parent groups."""
    kind = node.get("$type", inherited)
    if "$value" in node:
        yield ".".join(path), node, kind
        return
    for key, child in node.items():
        if not key.startswith("$") and isinstance(child, dict):
            yield from tokens(child, path + (key,), kind)


def resolve(value, index, seen=()):
    """Follow aliases to a literal value. Raises KeyError (missing) or ValueError (cycle)."""
    match = ALIAS.fullmatch(value) if isinstance(value, str) else None
    if not match:
        return value
    target = match[1]
    if target in seen:
        raise ValueError(f"circular alias {' -> '.join(seen + (target,))}")
    if target not in index:
        raise KeyError(f"alias {{{target}}} does not resolve")
    return resolve(index[target][0]["$value"], index, seen + (target,))


def is_number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def is_unit(v, units):
    return isinstance(v, dict) and set(v) == {"value", "unit"} and is_number(v["value"]) and v["unit"] in units


def is_dimension(v):
    return is_unit(v, ("px", "rem"))


def is_color(v):
    if not isinstance(v, dict) or v.get("colorSpace") != "oklch" or set(v) - {"colorSpace", "components", "alpha", "hex"}:
        return False
    c = v.get("components")
    if not (isinstance(c, list) and len(c) == 3 and all(is_number(x) for x in c)):
        return False
    alpha = v.get("alpha", 1)
    return 0 <= c[0] <= 1 and c[1] >= 0 and 0 <= c[2] < 360 and is_number(alpha) and 0 <= alpha <= 1


def is_shadow(v):
    keys = ("offsetX", "offsetY", "blur", "spread")
    return isinstance(v, dict) and set(v) == {"color", *keys} and is_color(v["color"]) and all(is_dimension(v[k]) for k in keys)


CHECKS = {
    "color": is_color,
    "dimension": is_dimension,
    "duration": lambda v: is_unit(v, ("ms", "s")),
    "number": is_number,
    "fontWeight": lambda v: is_number(v) and 1 <= v <= 1000,
    "fontFamily": lambda v: isinstance(v, str) or (isinstance(v, list) and bool(v) and all(isinstance(x, str) for x in v)),
    "cubicBezier": lambda v: isinstance(v, list) and len(v) == 4 and all(is_number(x) for x in v) and 0 <= v[0] <= 1 and 0 <= v[2] <= 1,
    "shadow": is_shadow,
}


def check_alias_tier(path, value):
    """Semantic colours alias primitives; component colours alias the semantic tier of the same theme."""
    parts = path.split(".")
    if len(parts) < 3 or parts[0] not in THEMED_GROUPS or parts[1] not in THEMES:
        return None
    match = ALIAS.fullmatch(value) if isinstance(value, str) else None
    allowed = [f"shadcn.{parts[1]}.", f"feedback.{parts[1]}."] if parts[0] == "component" else ["color."]
    if match and any(match[1].startswith(a) for a in allowed):
        return None
    return f"{path}: must alias one of {allowed}, found {value!r}"


def validate(tree):
    index = {p: (t, k) for p, t, k in tokens(tree)}
    errors, aliases = [], 0
    for path, (token, kind) in index.items():
        value = token["$value"]
        aliases += isinstance(value, str) and bool(ALIAS.fullmatch(value))
        try:
            literal = resolve(value, index)
        except (KeyError, ValueError) as exc:
            errors.append(f"{path}: {exc.args[0]}")
            continue
        if kind not in CHECKS:
            errors.append(f"{path}: $type {kind!r} is not used or not a DTCG type")
        elif not CHECKS[kind](literal):
            errors.append(f"{path}: invalid {kind} value {literal!r}")
        tier_error = check_alias_tier(path, value)
        if tier_error:
            errors.append(tier_error)
    for group in THEMED_GROUPS:
        keys = [{p for p, _, _ in tokens(tree[group][theme])} for theme in THEMES]
        if keys[0] != keys[1]:
            errors.append(f"{group}: light and dark differ: {sorted(keys[0] ^ keys[1])}")
    return index, aliases, errors


def main(argv):
    path = argv[1] if len(argv) > 1 else DEFAULT_PATH
    tree = load(path)
    index, aliases, errors = validate(tree)
    for error in errors:
        print("ERROR", error)
    print(f"tokens: {len(index)}  aliases: {aliases}  types: {sorted({k for _, k in index.values() if k})}")
    for theme in THEMES:
        print(f"{theme}: " + ", ".join(f"{g} {sum(1 for _ in tokens(tree[g][theme]))}" for g in THEMED_GROUPS))
    print("ERRORS:", len(errors))
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
