#!/usr/bin/env python3
# Dash2Panel Dock — 4-Way Unified GSettings Consistency Validator (v2)
# Original work Copyright (C) 2022-2026 icedman (dash2dock-lite)
# Modified 2026 by vxxuz for dash2panel-dock
# SPDX-License-Identifier: GPL-3.0-or-later
"""4-way settings consistency validator for Dash2Panel Dock (Python 3 stdlib only).

Cross-checks:
  1. schemas/*.gschema.xml             (117 canonical keys, types, ranges, defaults)
  2. preferences/keys.js               (SettingsKeys registry, defaults, widget_type, themed)
  3. core/reactions.js + extension.js  (REACTIONS <-> 36 ACTION_ORDER <-> flush handlers)
  4. themes/{dark,light}.json          (29 themed keys parity & GVariant types)
  5. preferences/pages/*.js + prefs.js (programmatic GTK4/Libadwaita widget bindings)
  6. runtime JS                        (runtime reads & duplicate switch/case checks)

Exit status: 1 if any ERROR, else 0. Warnings never fail the build.
"""

import argparse
import glob
import json
import math
import os
import re
import subprocess
import sys
import xml.etree.ElementTree as ET

SCHEMA_GLOB = "schemas/*.gschema.xml"
KEYS_JS = "preferences/keys.js"
REACTIONS_JS = "core/reactions.js"
EXTENSION_JS = "extension.js"
THEMES_FILES = ["themes/dark.json", "themes/light.json", "themes/liquid-glass.json"]
PREFS_GLOBS = ["prefs.js", "preferences/widgets.js", "preferences/pages/*.js"]
RUNTIME_GLOBS = [
    "*.js",
    "core/*.js",
    "dock/*.js",
    "dock/widgets/*.js",
    "dock/effects/*.js",
    "panel/*.js",
]
RUNTIME_EXCLUDE = {"prefs.js", "eslint.config.js"}
SWITCH_GLOBS = [
    "*.js",
    "core/*.js",
    "dock/*.js",
    "dock/widgets/*.js",
    "dock/effects/*.js",
    "panel/*.js",
    "preferences/*.js",
    "preferences/pages/*.js",
]
SWITCH_EXCLUDE = {"eslint.config.js"}

WIDGET_TYPE_TO_GVARIANT = {
    "switch": {"b"},
    "spin": {"i"},
    "combo": {"i"},
    "dropdown": {"i"},
    "scale": {"d", "i"},
    "color": {"(dddd)"},
    "string": {"s"},
    "folder": {"s"},
    "entry": {"s"},
    "json": {"s"},
}

FACTORY_TO_GVARIANT = {
    "createSwitchRow": {"b"},
    "createSpinRow": {"i"},
    "createComboRow": {"i"},
    "createScaleRow": {"d"},
    "createColorRow": {"(dddd)"},
    "createFolderRow": {"s"},
}

THEME_META_KEYS = {"name", "description", "meta"}

DEAD_SETTING_ALLOWLIST = {
    "topbar-blur-background",
    "peek-hidden-icons",
    "documents-icon",
    "documents-path",
    "animation-type",
    "debug",
    "theme",
    "migration-state",
    "icon-border-radius",
    "icon-border-color",
    "icon-border-thickness",
    "icon-background-color",
    "animate-icons",
    "monitor-count",
    "msg-to-pref",
    "msg-to-ext",
}


def rel(root, path):
    return os.path.relpath(path, root)


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def line_of(text, pos):
    return text.count("\n", 0, pos) + 1


def expand(root, globs, exclude=()):
    out = []
    seen = set()
    for g in globs:
        for p in sorted(glob.glob(os.path.join(root, g))):
            if os.path.basename(p) in exclude and os.path.dirname(p) == root:
                continue
            if p not in seen and os.path.isfile(p):
                seen.add(p)
                out.append(p)
    return out


# ---------------------------------------------------------------- JS scanning


def skip_string(src, i):
    q = src[i]
    i += 1
    n = len(src)
    while i < n:
        c = src[i]
        if c == "\\":
            i += 2
            continue
        if c == q:
            return i + 1
        if c == "\n" and q != "`":
            return i
        i += 1
    return n


def strip_js_comments(src):
    out = []
    i, n = 0, len(src)
    while i < n:
        c = src[i]
        nxt = src[i + 1] if i + 1 < n else ""
        if c == "/" and nxt == "/":
            j = src.find("\n", i)
            j = n if j < 0 else j
            out.append(" " * (j - i))
            i = j
        elif c == "/" and nxt == "*":
            j = src.find("*/", i + 2)
            j = n if j < 0 else j + 2
            out.append(re.sub(r"[^\n]", " ", src[i:j]))
            i = j
        elif c in "'\"`":
            j = skip_string(src, i)
            out.append(src[i:j])
            i = j
        else:
            out.append(c)
            i += 1
    return "".join(out)


def switch_cases(path):
    src = strip_js_comments(read(path))
    cases = []
    stack = []
    pending_switch = None
    i, n = 0, len(src)
    case_re = re.compile(r'case\s+(\'[^\'\n]*\'|"[^"\n]*"|[\w.$]+)\s*:')
    switch_re = re.compile(r"switch\s*\(")
    while i < n:
        c = src[i]
        if c in "'\"`":
            i = skip_string(src, i)
            continue
        if c == "/" and i > 0:
            prev = src[:i].rstrip()[-1:] if src[:i].strip() else ""
            if prev and prev in "(,=:[!&|?{};":
                j = i + 1
                while j < n and src[j] not in "/\n":
                    j += 2 if src[j] == "\\" else 1
                i = j + 1
                continue
        if (c.isalpha() or c == "_") and (
            i == 0 or not (src[i - 1].isalnum() or src[i - 1] in "_$.")
        ):
            m = switch_re.match(src, i)
            if m:
                depth, j = 1, m.end()
                while j < n and depth:
                    if src[j] in "'\"`":
                        j = skip_string(src, j)
                        continue
                    depth += {"(": 1, ")": -1}.get(src[j], 0)
                    j += 1
                pending_switch = line_of(src, i)
                i = j
                continue
            m = case_re.match(src, i)
            if m:
                sw = next((s for s in reversed(stack) if s is not None), None)
                if sw is not None:
                    cases.append((m.group(1), line_of(src, i), sw["line"]))
                i = m.end()
                continue
            j = i
            while j < n and (src[j].isalnum() or src[j] in "_$"):
                j += 1
            i = j
            continue
        if c == "{":
            if pending_switch is not None:
                stack.append({"line": pending_switch})
                pending_switch = None
            else:
                stack.append(None)
        elif c == "}":
            if stack:
                stack.pop()
        i += 1
    return cases


def find_duplicate_cases(cases):
    seen = {}
    for label, ln, sw in cases:
        if (sw, label) in seen:
            yield label, seen[(sw, label)], ln, sw
        else:
            seen[(sw, label)] = ln


# ---------------------------------------------------------------- GVariant helpers


def _parse_bool_gvariant(s, raw):
    if s == "true":
        return True
    if s == "false":
        return False
    raise ValueError(f"invalid boolean {raw!r}")


def _parse_string_gvariant(s, _raw):
    if (s.startswith("'") and s.endswith("'")) or (
        s.startswith('"') and s.endswith('"')
    ):
        return s[1:-1]
    return s


def _parse_rgba_gvariant(s, raw):
    m = re.fullmatch(r"\(\s*([^)]+)\s*\)", s)
    if not m:
        raise ValueError(f"invalid (dddd) tuple {raw!r}")
    parts = [float(p.strip()) for p in m.group(1).split(",")]
    if len(parts) != 4:
        raise ValueError(f"expected 4 elements in (dddd), got {len(parts)}")
    return parts


GVARIANT_PARSERS = {
    "b": _parse_bool_gvariant,
    "i": lambda s, _raw: int(s),
    "d": lambda s, _raw: float(s),
    "s": _parse_string_gvariant,
    "(dddd)": _parse_rgba_gvariant,
}


def parse_gvariant_value(gtype, raw):
    s = raw.strip()
    parser = GVARIANT_PARSERS.get(gtype)
    return parser(s, raw) if parser else s


def parse_js_literal(raw):
    s = raw.strip().rstrip(",").strip()
    if s == "true":
        return True
    if s == "false":
        return False
    if (s.startswith("'") and s.endswith("'")) or (
        s.startswith('"') and s.endswith('"')
    ):
        return s[1:-1]
    if s.startswith("[") and s.endswith("]"):
        inner = s[1:-1].strip()
        if not inner:
            return []
        return [float(x.strip()) for x in inner.split(",")]
    if re.fullmatch(r"-?\d+", s):
        return int(s)
    if re.fullmatch(r"-?(?:\d+\.\d*|\.\d+)(?:[eE][+-]?\d+)?", s):
        return float(s)
    return None


def _is_number(val):
    return isinstance(val, (int, float)) and not isinstance(val, bool)


VALUE_COMPARATORS = {
    "b": lambda sv, jv: isinstance(jv, bool) and sv is jv,
    "i": lambda sv, jv: _is_number(jv) and float(sv) == float(jv),
    "d": lambda sv, jv: (
        _is_number(jv) and math.isclose(float(sv), float(jv), abs_tol=1e-6)
    ),
    "s": lambda sv, jv: isinstance(jv, str) and sv == jv,
    "(dddd)": lambda sv, jv: (
        isinstance(jv, list)
        and len(jv) == 4
        and all(math.isclose(float(a), float(b), abs_tol=1e-6) for a, b in zip(sv, jv))
    ),
}


def values_equal(gtype, schema_val, js_val):
    if js_val is None:
        return True
    comparator = VALUE_COMPARATORS.get(gtype)
    return comparator(schema_val, js_val) if comparator else schema_val == js_val


JSON_TYPE_VALIDATORS = {
    "b": lambda val: isinstance(val, bool),
    "i": lambda val: isinstance(val, int) and not isinstance(val, bool),
    "d": _is_number,
    "s": lambda val: isinstance(val, str),
    "(dddd)": lambda val: (
        isinstance(val, list) and len(val) == 4 and all(_is_number(x) for x in val)
    ),
}


def json_matches_gtype(gtype, val):
    validator = JSON_TYPE_VALIDATORS.get(gtype)
    return validator(val) if validator else True


# ---------------------------------------------------------------- Parsers


def parse_schema(root, paths, add):
    keys = {}
    for path in paths:
        rpath = rel(root, path)
        tree = ET.parse(path)
        for key in tree.getroot().iter("key"):
            name = key.get("name")
            gtype = key.get("type") or ""
            if name in keys:
                add(
                    "ERROR",
                    "duplicate-schema-key",
                    f"'{name}' duplicated in {rpath} (first seen in {keys[name]['file']})",
                )
                continue
            default_el = key.find("default")
            raw_default = (
                (default_el.text or "").strip() if default_el is not None else ""
            )
            try:
                parsed_default = parse_gvariant_value(gtype, raw_default)
            except ValueError as exc:
                add(
                    "ERROR",
                    "invalid-gvariant-range",
                    f"'{name}' ({rpath}) invalid default {raw_default!r} for type {gtype!r}: {exc}",
                )
                parsed_default = None

            range_el = key.find("range")
            rmin = rmax = None
            if range_el is not None:
                try:
                    rmin = float(range_el.get("min"))
                    rmax = float(range_el.get("max"))
                    if rmin > rmax:
                        add(
                            "ERROR",
                            "invalid-gvariant-range",
                            f"'{name}' ({rpath}) range min {rmin} > max {rmax}",
                        )
                    elif parsed_default is not None and isinstance(
                        parsed_default, (int, float)
                    ):
                        if parsed_default < rmin or parsed_default > rmax:
                            add(
                                "ERROR",
                                "invalid-gvariant-range",
                                f"'{name}' ({rpath}) default {parsed_default} outside [{rmin}, {rmax}]",
                            )
                except (TypeError, ValueError) as exc:
                    add(
                        "ERROR",
                        "invalid-gvariant-range",
                        f"'{name}' ({rpath}) unparseable <range>: {exc}",
                    )

            choices_el = key.find("choices")
            if choices_el is not None and parsed_default is not None:
                valid = [c.get("value") for c in choices_el.findall("choice")]
                if str(parsed_default) not in valid:
                    add(
                        "ERROR",
                        "invalid-gvariant-range",
                        f"'{name}' ({rpath}) default {parsed_default!r} not in choices {valid}",
                    )

            keys[name] = {
                "file": rpath,
                "type": gtype,
                "raw_default": raw_default,
                "default": parsed_default,
                "min": rmin,
                "max": rmax,
            }
    return keys


def parse_keys_js(path):
    if not os.path.isfile(path):
        return {}
    # Primary path: evaluate KEY_DEFINITIONS via node with PrefKeys stub (exact 100% fidelity)
    js_loader = (
        "import fs from 'node:fs';"
        f"const src = fs.readFileSync({json.dumps(path)}, 'utf8')"
        ".replace(\"import { PrefKeys } from './prefKeys.js';\", 'class PrefKeys { setKeys(){} }');"
        "const mod = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'));"
        "console.log(JSON.stringify(mod.KEY_DEFINITIONS ?? {}));"
    )
    try:
        proc = subprocess.run(
            ["node", "--input-type=module", "-e", js_loader],
            capture_output=True,
            text=True,
            check=False,
        )
        if proc.returncode == 0 and proc.stdout.strip():
            raw_defs = json.loads(proc.stdout)
            if isinstance(raw_defs, dict) and raw_defs:
                src_text = read(path)
                keys = {}
                for name, info in raw_defs.items():
                    m = re.search(rf"['\"]{re.escape(name)}['\"]\s*:", src_text)
                    ln = line_of(src_text, m.start()) if m else 1
                    dv = info.get("default_value")
                    keys[name] = {
                        "widget_type": info.get("widget_type"),
                        "default_raw": json.dumps(dv) if dv is not None else None,
                        "default": dv,
                        "themed": bool(info.get("themed", False)),
                        "line": ln,
                    }
                return keys
    except (
        OSError,
        subprocess.SubprocessError,
        ValueError,
        json.JSONDecodeError,
    ) as exc:
        sys.stderr.write(
            f"check-settings: node keys.js loader fallback ({exc}); parsing via regex\n"
        )

    # Fallback regex parser when node is unavailable
    src = strip_js_comments(read(path))
    start = src.find("setKeys(")
    body = src[start:] if start >= 0 else src
    off = start if start >= 0 else 0
    key_re = re.compile(r"^[ \t]{2,6}['\"]([a-z0-9-]+)['\"]\s*:\s*\{", re.M)
    matches = list(key_re.finditer(body))
    keys = {}
    for idx, m in enumerate(matches):
        end = matches[idx + 1].start() if idx + 1 < len(matches) else len(body)
        chunk = body[m.end() : end]
        wt = re.search(r"widget_type\s*:\s*['\"]([^'\"]*)['\"]", chunk)
        dv = re.search(
            r"(?:default_value|default)\s*:\s*(\[[^\]]*\]|'[^']*'|\"[^\"]*\"|true|false|-?\d+(?:\.\d*)?)",
            chunk,
        )
        themed_m = re.search(r"\bthemed\s*:\s*(true|false)\b", chunk)
        keys[m.group(1)] = {
            "widget_type": wt.group(1) if wt else None,
            "default_raw": dv.group(1) if dv else None,
            "default": parse_js_literal(dv.group(1)) if dv else None,
            "themed": themed_m.group(1) == "true" if themed_m else False,
            "line": line_of(src, off + m.start()),
        }
    return keys


def parse_reactions_js(path):
    if not os.path.isfile(path):
        return [], {}
    src = strip_js_comments(read(path))
    action_order = []
    ao_m = re.search(
        r"ACTION_ORDER\s*=\s*(?:Object\.freeze\s*\(\s*)?\[([^\]]*)\]",
        src,
        re.S,
    )
    if ao_m:
        action_order = re.findall(r"['\"]([a-z0-9_]+)['\"]", ao_m.group(1))

    reactions = {}
    re_m = re.search(
        r"REACTIONS\s*=\s*(?:Object\.freeze\s*\(\s*)?\{(.*?)\n\}\s*\)?;",
        src,
        re.S,
    )
    if re_m:
        body = re_m.group(1)
        entry_re = re.compile(
            r"(?:['\"]([a-z0-9-]+)['\"]|\b([a-z][a-z0-9_]*))\s*:\s*"
            r"(?:EMPTY_ACTIONS|(?:(?:Object\.freeze|freezeActions)\s*\(\s*)?\[([^\]]*)\])",
            re.S,
        )
        for km in entry_re.finditer(body):
            key_name = km.group(1) or km.group(2)
            raw_list = km.group(3)
            actions = (
                re.findall(r"['\"]([a-z0-9_]+)['\"]", raw_list)
                if raw_list is not None
                else []
            )
            reactions[key_name] = actions
    return action_order, reactions


def _check_shared_adjustments(rpath, src, add):
    adj_assign_re = re.compile(
        r"\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*new\s+Gtk\.Adjustment\b"
    )
    for am in adj_assign_re.finditer(src):
        var_name = am.group(1)
        uses = re.findall(
            r"(?:adjustment\s*:\s*|set_adjustment\s*\(\s*)"
            + re.escape(var_name)
            + r"\b",
            src,
        )
        if len(uses) > 1:
            add(
                "ERROR",
                "shared-adjustment",
                f"{rpath}:{line_of(src, am.start())} Gtk.Adjustment '{var_name}' reused {len(uses)} times",
            )


def _record_typed_binding(ctx, k, label, allowed_types, loc):
    schema, bound_keys, add = ctx
    bound_keys[k] = (label, loc)
    if k not in schema:
        add(
            "ERROR",
            "missing-in-schema",
            f"'{k}' bound via {label} at {loc} is not in {SCHEMA_GLOB}",
        )
    elif schema[k]["type"] not in allowed_types:
        add(
            "ERROR",
            "type-mismatch",
            f"'{k}' bound via {label} at {loc} expects {sorted(allowed_types)}, schema has {schema[k]['type']!r}",
        )


def _scan_prefs_file(rpath, src, schema, bound_keys, add):
    _check_shared_adjustments(rpath, src, add)
    ctx = (schema, bound_keys, add)
    factory_re = re.compile(
        r"\b(createSwitchRow|createSpinRow|createComboRow|createScaleRow|createColorRow|createFolderRow)\s*\(([^;]{0,600}?)\)",
        re.S,
    )
    row_spec_re = re.compile(
        r"type\s*:\s*['\"](switch|spin|combo|dropdown|scale|color|folder|string|entry)['\"]\s*,\s*"
        r"key\s*:\s*['\"]([a-z][a-z0-9-]+)['\"]",
        re.S,
    )
    row_spec_rev_re = re.compile(
        r"key\s*:\s*['\"]([a-z][a-z0-9-]+)['\"]\s*,\s*"
        r"type\s*:\s*['\"](switch|spin|combo|dropdown|scale|color|folder|string|entry)['\"]",
        re.S,
    )

    for fm in factory_re.finditer(src):
        fname, args_str = fm.group(1), fm.group(2)
        key_m = re.search(
            r"key\s*:\s*['\"]([a-z][a-z0-9-]+)['\"]", args_str
        ) or re.search(r"['\"]([a-z][a-z0-9-]+)['\"]", args_str)
        if key_m:
            loc = f"{rpath}:{line_of(src, fm.start())}"
            _record_typed_binding(
                ctx, key_m.group(1), f"{fname}()", FACTORY_TO_GVARIANT[fname], loc
            )

    for rm in row_spec_re.finditer(src):
        rtype, k = rm.group(1), rm.group(2)
        loc = f"{rpath}:{line_of(src, rm.start())}"
        _record_typed_binding(
            ctx, k, f"row:{rtype}", WIDGET_TYPE_TO_GVARIANT[rtype], loc
        )

    for rm in row_spec_rev_re.finditer(src):
        bound_keys.setdefault(
            rm.group(1), (f"row:{rm.group(2)}", f"{rpath}:{line_of(src, rm.start())}")
        )
    for pm in re.finditer(r"\[\s*['\"](drawing-[a-z0-9-]+)['\"]\s*,", src):
        bound_keys.setdefault(
            pm.group(1), ("createColorRow", f"{rpath}:{line_of(src, pm.start())}")
        )
    for sm in re.finditer(r"settings\.set_string\(\s*['\"]([a-z0-9-]+)['\"]", src):
        bound_keys.setdefault(
            sm.group(1), ("settings.set_string", f"{rpath}:{line_of(src, sm.start())}")
        )
    for bm in re.finditer(r"\.bind\(\s*['\"]([a-z0-9-]+)['\"]", src):
        k, ln = bm.group(1), line_of(src, bm.start())
        bound_keys.setdefault(k, ("settings.bind", f"{rpath}:{ln}"))
        if k not in schema:
            add(
                "ERROR",
                "missing-in-schema",
                f"'{k}' bound via settings.bind() at {rpath}:{ln} is not in {SCHEMA_GLOB}",
            )


def scan_prefs_bindings(root, paths, schema, add):
    bound_keys = {}
    for path in paths:
        _scan_prefs_file(
            rel(root, path), strip_js_comments(read(path)), schema, bound_keys, add
        )
    return bound_keys


def runtime_reads(root, paths, names):
    reads = {k: [] for k in names}
    snake = {k.replace("-", "_"): k for k in names}
    prop_re = re.compile(r"\.([a-z][a-z0-9_]*)\b")
    str_re = re.compile(
        r"(?:getValue|_getBool|_getInt|_getDouble|_getString|get_[a-z0-9_]+|get_boolean|get_int|get_double|get_string|get_value)\(\s*['\"]([a-z0-9-]+)['\"]"
    )
    for path in paths:
        rpath = rel(root, path)
        src = strip_js_comments(read(path))
        for m in prop_re.finditer(src):
            k = snake.get(m.group(1))
            if k:
                reads[k].append(f"{rpath}:{line_of(src, m.start())}")
        for m in str_re.finditer(src):
            if m.group(1) in reads:
                reads[m.group(1)].append(f"{rpath}:{line_of(src, m.start())}")
    return reads


def check_themes(root, schema, keys, add):
    theme_data = {}
    for rel_path in THEMES_FILES:
        full = os.path.join(root, rel_path)
        if not os.path.isfile(full):
            add(
                "ERROR",
                "missing-theme-file",
                f"Required theme preset missing: {rel_path}",
            )
            continue
        try:
            data = json.loads(read(full))
        except json.JSONDecodeError as exc:
            add("ERROR", "invalid-theme-json", f"{rel_path}: {exc}")
            continue
        if not isinstance(data, dict):
            add(
                "ERROR", "invalid-theme-json", f"{rel_path}: root must be a JSON object"
            )
            continue
        setting_entries = {k: v for k, v in data.items() if k not in THEME_META_KEYS}
        theme_data[rel_path] = setting_entries
        for k, val in sorted(setting_entries.items()):
            if k not in schema:
                add(
                    "ERROR",
                    "missing-in-schema",
                    f"'{k}' in {rel_path} is not in {SCHEMA_GLOB}",
                )
            elif not json_matches_gtype(schema[k]["type"], val):
                add(
                    "ERROR",
                    "type-mismatch",
                    f"'{k}' in {rel_path} has value {val!r}, incompatible with GVariant {schema[k]['type']!r}",
                )

    if len(theme_data) >= 2:
        paths = list(theme_data.keys())
        base_path = paths[0]
        k0 = set(theme_data[base_path])
        for other_path in paths[1:]:
            k1 = set(theme_data[other_path])
            if k0 != k1:
                only0 = sorted(k0 - k1)
                only1 = sorted(k1 - k0)
                add(
                    "ERROR",
                    "theme-key-drift",
                    f"{base_path} vs {other_path} mismatch: only in {base_path}={only0}, only in {other_path}={only1}",
                )
        themed_in_keys = {k for k, info in keys.items() if info.get("themed")}
        if themed_in_keys and k0 != themed_in_keys:
            missing_theme = sorted(themed_in_keys - k0)
            extra_theme = sorted(k0 - themed_in_keys)
            add(
                "ERROR",
                "theme-key-drift",
                f"themes/*.json ({len(k0)} keys) diverge from themed:true in {KEYS_JS} ({len(themed_in_keys)} keys): missing={missing_theme}, extra={extra_theme}",
            )
    return theme_data


# ---------------------------------------------------------------- main


def validate_keys_against_schema(schema, keys, add):
    for k in sorted(set(keys) - set(schema)):
        add(
            "ERROR",
            "missing-in-schema",
            f"'{k}' ({KEYS_JS}:{keys[k]['line']}) has no <key> in {SCHEMA_GLOB}",
        )
    for k in sorted(set(schema) - set(keys)):
        add(
            "WARN",
            "missing-in-keys",
            f"'{k}' ({schema[k]['file']}) is not in {KEYS_JS}",
        )

    for k in sorted(set(keys) & set(schema)):
        sinfo = schema[k]
        kinfo = keys[k]
        wt = kinfo["widget_type"]
        if wt and wt in WIDGET_TYPE_TO_GVARIANT:
            if sinfo["type"] not in WIDGET_TYPE_TO_GVARIANT[wt]:
                add(
                    "ERROR",
                    "type-mismatch",
                    f"'{k}' ({KEYS_JS}:{kinfo['line']}): widget_type {wt!r} incompatible with schema type {sinfo['type']!r}",
                )
        if kinfo["default_raw"] is not None and sinfo["default"] is not None:
            if not values_equal(sinfo["type"], sinfo["default"], kinfo["default"]):
                add(
                    "ERROR",
                    "default-value-drift",
                    f"'{k}' ({KEYS_JS}:{kinfo['line']}): default {kinfo['default']!r} != schema default {sinfo['default']!r}",
                )


def validate_reactions(root, schema, add):
    action_order, reactions = parse_reactions_js(os.path.join(root, REACTIONS_JS))
    if len(action_order) != len(set(action_order)):
        seen_ao = set()
        for act in action_order:
            if act in seen_ao:
                add(
                    "ERROR",
                    "unknown-reaction-action",
                    f"duplicate action '{act}' in ACTION_ORDER",
                )
            seen_ao.add(act)
    ao_set = set(action_order)
    for k, acts in sorted(reactions.items()):
        if k not in schema:
            add(
                "ERROR",
                "missing-in-schema",
                f"'{k}' in {REACTIONS_JS} is not in {SCHEMA_GLOB}",
            )
        for act in acts:
            if act not in ao_set:
                add(
                    "ERROR",
                    "unknown-reaction-action",
                    f"'{k}' in {REACTIONS_JS} references unknown action '{act}' not in ACTION_ORDER",
                )

    ext_path = os.path.join(root, EXTENSION_JS)
    if os.path.isfile(ext_path) and action_order:
        ext_src = strip_js_comments(read(ext_path))
        for act in action_order:
            if (
                f"'{act}'" not in ext_src
                and f'"{act}"' not in ext_src
                and f"{act}:" not in ext_src
            ):
                add(
                    "ERROR",
                    "unknown-reaction-action",
                    f"ACTION_ORDER action '{act}' has no handler reference in {EXTENSION_JS}",
                )
    return action_order, reactions


def validate_runtime_and_switches(root, schema, keys, reactions, bound_keys, add):
    for path in expand(root, SWITCH_GLOBS, SWITCH_EXCLUDE):
        cases = switch_cases(path)
        for label, first, dup, sw in find_duplicate_cases(cases):
            add(
                "ERROR",
                "duplicate-case",
                f"{rel(root, path)}: case {label} at line {dup} repeats line {first} (switch at line {sw})",
            )

    all_keys = sorted(set(keys) | set(schema))
    reads = runtime_reads(root, expand(root, RUNTIME_GLOBS, RUNTIME_EXCLUDE), all_keys)
    for k in all_keys:
        if k in DEAD_SETTING_ALLOWLIST:
            continue
        if not reads[k] and k not in reactions:
            where = "UI-bound" if k in bound_keys else "no widget"
            add("WARN", "dead-setting", f"'{k}' never read at runtime [{where}]")


def emit_report(issues, summary):
    order = [
        "duplicate-schema-key",
        "invalid-gvariant-range",
        "missing-in-schema",
        "default-value-drift",
        "type-mismatch",
        "shared-adjustment",
        "duplicate-case",
        "unknown-reaction-action",
        "missing-theme-file",
        "invalid-theme-json",
        "theme-key-drift",
        "missing-in-keys",
        "dead-setting",
    ]
    theme_counts = (
        ", ".join(f"{k}={len(v)}" for k, v in summary["themes"].items()) or "none"
    )
    print(
        f"check-settings: {summary['schema']} schema keys, {summary['keys']} keys.js keys, "
        f"{summary['action_order']} ACTION_ORDER, {summary['reactions']} REACTIONS, "
        f"{summary['bound_keys']} UI bindings, themes({theme_counts})"
    )
    n_err = n_warn = 0
    for sev in ("ERROR", "WARN"):
        for cls in order:
            msgs = issues.get((sev, cls))
            if not msgs:
                continue
            print(f"\n{sev} {cls} ({len(msgs)})")
            for m in msgs:
                print("  " + m)
            if sev == "ERROR":
                n_err += len(msgs)
            else:
                n_warn += len(msgs)
    print(f"\ncheck-settings: {n_err} error(s), {n_warn} warning(s)")
    return 1 if n_err else 0


def main():
    parser = argparse.ArgumentParser(
        description="Dash2Panel Dock 4-way settings validator"
    )
    parser.add_argument(
        "--root",
        default=os.path.normpath(
            os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
        ),
        help="Repository root directory to validate",
    )
    args = parser.parse_args()
    root = os.path.abspath(args.root)

    issues = {}

    def add(sev, cls, msg):
        issues.setdefault((sev, cls), []).append(msg)

    schema_paths = expand(root, [SCHEMA_GLOB])
    if not schema_paths:
        add("ERROR", "missing-in-schema", f"No schema files matched {SCHEMA_GLOB}")
    schema = parse_schema(root, schema_paths, add)
    keys = parse_keys_js(os.path.join(root, KEYS_JS))

    validate_keys_against_schema(schema, keys, add)
    action_order, reactions = validate_reactions(root, schema, add)
    theme_data = check_themes(root, schema, keys, add)
    bound_keys = scan_prefs_bindings(root, expand(root, PREFS_GLOBS), schema, add)
    validate_runtime_and_switches(root, schema, keys, reactions, bound_keys, add)
    return emit_report(
        issues,
        {
            "schema": len(schema),
            "keys": len(keys),
            "action_order": len(action_order),
            "reactions": len(reactions),
            "bound_keys": len(bound_keys),
            "themes": theme_data,
        },
    )


if __name__ == "__main__":
    sys.exit(main())
