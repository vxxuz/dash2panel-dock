#!/usr/bin/env python3
# Dash2Panel Dock — SA3 Static Audit & 4-Way Consistency Validator (T01–T12)
# Copyright (C) 2026 vxxuz and dash2panel-dock contributors
# SPDX-License-Identifier: GPL-3.0-or-later

import json
import re
import subprocess
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
THEMES_DIR = ROOT / "themes"
SCHEMA_FILE = ROOT / "schemas" / "org.gnome.shell.extensions.dash2panel-dock.gschema.xml"
KEYS_JS = ROOT / "preferences" / "keys.js"
SHELL_CSS = ROOT / "stylesheet.css"
PREFS_CSS = ROOT / "preferences" / "prefs.css"

results = []


def record(test_id: str, title: str, ok: bool, detail: str = "") -> None:
    results.append((test_id, title, ok, detail))
    status = "PASS" if ok else "FAIL"
    suffix = f" — {detail}" if detail else ""
    print(f"[{status}] {test_id}: {title}{suffix}")


def run_cmd(argv: list[str], cwd: Path = ROOT) -> tuple[int, str]:
    proc = subprocess.run(argv, cwd=cwd, capture_output=True, text=True)
    out = (proc.stdout + "\n" + proc.stderr).strip()
    return proc.returncode, out


def parse_schema_keys() -> dict[str, dict]:
    tree = ET.parse(SCHEMA_FILE)
    root = tree.getroot()
    schema = root.find("schema")
    assert schema is not None, "Missing <schema> element"
    assert schema.attrib.get("id") == "org.gnome.shell.extensions.dash2panel-dock"
    assert schema.attrib.get("path") == "/org/gnome/shell/extensions/dash2panel-dock/"

    keys: dict[str, dict] = {}
    duplicates: list[str] = []
    for elem in schema.findall("key"):
        name = elem.attrib["name"]
        if name in keys:
            duplicates.append(name)
        gtype = elem.attrib["type"]
        default_text = (elem.findtext("default") or "").strip()
        range_elem = elem.find("range")
        rng = None
        if range_elem is not None:
            rng = (range_elem.attrib["min"], range_elem.attrib["max"])
        keys[name] = {"type": gtype, "default": default_text, "range": rng}
    return {"keys": keys, "duplicates": duplicates}


def normalize_default(gtype: str, text: str):
    if gtype == "b":
        return text == "true"
    if gtype == "i":
        return int(text)
    if gtype == "d":
        return float(text)
    if gtype == "s":
        return text.strip('"')
    if gtype == "(dddd)":
        nums = [float(part.strip()) for part in text.strip("()").split(",")]
        return nums
    return text


def load_keys_js_metadata() -> dict:
    script = f"""
import {{ schemaId, KEY_DEFINITIONS, THEMED_KEYS, RUNNING_INDICATOR_OPTIONS }} from '{KEYS_JS.as_uri()}';
console.log(JSON.stringify({{
  schemaId,
  keys: KEY_DEFINITIONS,
  themedKeys: THEMED_KEYS,
  runningIndicatorOptions: RUNNING_INDICATOR_OPTIONS,
}}));
"""
    code, out = run_cmd(["node", "--input-type=module", "-e", script])
    if code != 0:
        raise RuntimeError(f"Failed loading keys.js via node: {out}")
    return json.loads(out)


def extract_page_keys() -> dict[str, list[str]]:
    pages_dir = ROOT / "preferences" / "pages"
    mapping: dict[str, list[str]] = {}
    key_pattern = re.compile(r"(?:key:\s*|settings\.set_string\(\s*)'([a-z0-9-]+)'")
    palette_pattern = re.compile(r"\['(drawing-[a-z0-9-]+)',")
    for path in sorted(pages_dir.glob("*.js")):
        text = path.read_text(encoding="utf-8")
        found = set(key_pattern.findall(text)) | set(palette_pattern.findall(text))
        mapping[path.name] = sorted(found)
    return mapping


def test_t01_xmllint_schema() -> None:
    code, out = run_cmd(["xmllint", "--noout", str(SCHEMA_FILE)])
    record("T01", "xmllint --noout on unified GSettings schema", code == 0, out or "valid XML")


def test_t02_glib_compile_schemas() -> None:
    code, out = run_cmd(["glib-compile-schemas", "--strict", "--dry-run", str(ROOT / "schemas")])
    record("T02", "glib-compile-schemas --strict --dry-run", code == 0, out or "strict compile OK")


def test_t03_schema_117_keys_and_bounds() -> None:
    parsed = parse_schema_keys()
    keys = parsed["keys"]
    duplicates = parsed["duplicates"]
    errors = []

    if duplicates:
        errors.append(f"duplicate keys: {duplicates}")
    if len(keys) != 117:
        errors.append(f"expected 117 keys, found {len(keys)}")
    if keys.get("icon-size", {}).get("type") != "d":
        errors.append("Dock icon-size must be type 'd'")
    if keys.get("panel-icon-size", {}).get("type") != "i":
        errors.append("Panel panel-icon-size must be type 'i'")

    expected_defaults = {
        "dock-enabled": True,
        "panel-enabled": True,
        "panel-show-running": True,
        "autohide-dash": True,
        "panel-height": 32,
        "panel-icon-size": 20,
        "panel-button-margin": 2,
        "overview-dash-visibility": 0,
    }
    for key, exp in expected_defaults.items():
        actual = normalize_default(keys[key]["type"], keys[key]["default"])
        if actual != exp:
            errors.append(f"{key}: expected default {exp!r}, got {actual!r}")

    for name, info in keys.items():
        if info["range"]:
            lo, hi = info["range"]
            val = normalize_default(info["type"], info["default"])
            lo_num = int(lo) if info["type"] == "i" else float(lo)
            hi_num = int(hi) if info["type"] == "i" else float(hi)
            if not (lo_num <= val <= hi_num):
                errors.append(f"{name}: default {val} outside [{lo_num}, {hi_num}]")

    record(
        "T03",
        "Exact 117 keys, 0 duplicates, icon-size/panel-icon-size separation & range bounds",
        not errors,
        "; ".join(errors) if errors else "117/117 valid",
    )


SKIP_DIRS = {"node_modules", "dist", "build", ".git", "__pycache__"}


def _is_skipped(path: Path) -> bool:
    return any(part in SKIP_DIRS for part in path.relative_to(ROOT).parts)


def test_t04_node_syntax_check() -> None:
    js_files = sorted(p for p in ROOT.rglob("*.js") if not _is_skipped(p))
    failures = []
    for js_file in js_files:
        code, out = run_cmd(["node", "--experimental-default-type=module", "--check", str(js_file)])
        if code != 0:
            failures.append(f"{js_file.relative_to(ROOT)}: {out}")
    record(
        "T04",
        f"node ESM --check across all {len(js_files)} JS files",
        not failures,
        "; ".join(failures) if failures else f"{len(js_files)}/{len(js_files)} syntax OK",
    )


def test_t05_four_way_consistency() -> None:
    schema_keys = parse_schema_keys()["keys"]
    # Load keys.js without importing gi://GLib by parsing exported data cleanly via node stub
    js_data_script = f"""
import fs from 'node:fs';
const src = fs.readFileSync('{KEYS_JS}', 'utf8')
  .replace("import {{ PrefKeys }} from './prefKeys.js';", "class PrefKeys {{ setKeys(){{}} }}");
const dataUrl = 'data:text/javascript;base64,' + Buffer.from(src).toString('base64');
const mod = await import(dataUrl);
console.log(JSON.stringify({{
  schemaId: mod.schemaId,
  keys: mod.KEY_DEFINITIONS,
  themedKeys: mod.THEMED_KEYS,
  runningOpts: mod.RUNNING_INDICATOR_OPTIONS,
}}));
"""
    code, out = run_cmd(["node", "--input-type=module", "-e", js_data_script])
    if code != 0:
        record("T05", "4-way schema <-> keys.js <-> 5 pages consistency", False, out)
        return

    meta = json.loads(out)
    js_keys = meta["keys"]
    errors = []

    if meta["schemaId"] != "org.gnome.shell.extensions.dash2panel-dock":
        errors.append(f"unexpected schemaId: {meta['schemaId']}")

    if set(schema_keys.keys()) != set(js_keys.keys()):
        missing_js = sorted(set(schema_keys.keys()) - set(js_keys.keys()))
        extra_js = sorted(set(js_keys.keys()) - set(schema_keys.keys()))
        errors.append(f"key set mismatch: missing_in_js={missing_js}, extra_in_js={extra_js}")

    widget_to_gtype = {
        "switch": "b",
        "spin": "i",
        "dropdown": "i",
        "scale": "d",
        "color": "(dddd)",
        "string": "s",
    }

    for name, sinfo in schema_keys.items():
        if name not in js_keys:
            continue
        jinfo = js_keys[name]
        s_def = normalize_default(sinfo["type"], sinfo["default"])
        j_def = jinfo["default_value"]
        if sinfo["type"] != jinfo["gvariant_type"]:
            errors.append(f"{name}: gvariant_type drift XML={sinfo['type']} vs JS={jinfo['gvariant_type']}")
        if widget_to_gtype.get(jinfo["widget_type"]) != sinfo["type"]:
            errors.append(f"{name}: widget_type {jinfo['widget_type']} incompatible with {sinfo['type']}")
        if s_def != j_def:
            errors.append(f"{name}: default drift XML={s_def!r} vs JS={j_def!r}")

    if meta["runningOpts"][0] != "None" or len(meta["runningOpts"]) != 14:
        errors.append("running-indicator-style must have 14 items with index 0 == 'None'")

    page_keys = extract_page_keys()
    expected_counts = {
        "dockPage.js": 20,
        "topPanelPage.js": 23,
        "appearancePage.js": 35,
        "widgetsPage.js": 17,
        "advancedPage.js": 7,
    }
    all_ui_keys: list[str] = []
    for fname, exp_cnt in expected_counts.items():
        found = page_keys.get(fname, [])
        if len(found) != exp_cnt:
            errors.append(f"{fname}: expected {exp_cnt} keys, found {len(found)}")
        all_ui_keys.extend(found)

    if len(all_ui_keys) != 102 or len(set(all_ui_keys)) != 102:
        errors.append(f"expected 102 unique UI keys across 5 pages, found {len(set(all_ui_keys))}")

    internal_keys = sorted(set(schema_keys.keys()) - set(all_ui_keys))
    if len(internal_keys) != 15:
        errors.append(f"expected 15 internal/parity keys, found {len(internal_keys)}")

    dock_text = (ROOT / "preferences" / "pages" / "dockPage.js").read_text(encoding="utf-8")
    if "Full-Width Edge Mode (Panel Style)" not in dock_text:
        errors.append("dockPage.js missing R6 disambiguated label for panel-mode")

    app_text = (ROOT / "preferences" / "pages" / "appearancePage.js").read_text(encoding="utf-8")
    if "settings.get_int('running-indicator-style') > 0" not in app_text:
        errors.append("appearancePage.js missing running-indicator-style > 0 gating")

    record(
        "T05",
        "4-way schema <-> keys.js <-> 5 pages consistency (102 UI + 15 internal = 117, 0 drift)",
        not errors,
        "; ".join(errors) if errors else "102 UI + 15 internal = 117 keys, 0 drift",
    )


def test_t06_themed_keys_and_no_sa2_collision() -> None:
    schema_keys = set(parse_schema_keys()["keys"].keys())
    js_data_script = f"""
import fs from 'node:fs';
const src = fs.readFileSync('{KEYS_JS}', 'utf8')
  .replace("import {{ PrefKeys }} from './prefKeys.js';", "class PrefKeys {{ setKeys(){{}} }}");
const dataUrl = 'data:text/javascript;base64,' + Buffer.from(src).toString('base64');
const mod = await import(dataUrl);
console.log(JSON.stringify(mod.THEMED_KEYS));
"""
    code, out = run_cmd(["node", "--input-type=module", "-e", js_data_script])
    actual_themed = set(json.loads(out)) if code == 0 else set()
    errors = []
    if len(actual_themed) != 29:
        errors.append(f"expected 29 themed keys in keys.js, found {len(actual_themed)}")
    missing_schema = sorted(actual_themed - schema_keys)
    if missing_schema:
        errors.append(f"themed keys missing from schema: {missing_schema}")

    # Verify shipped themes/{dark,light,liquid-glass}.json exist relative to repo root & match all 29 themed keys
    preset_key_sets: dict[str, set[str]] = {}
    for theme_name in ("dark.json", "light.json", "liquid-glass.json"):
        tpath = THEMES_DIR / theme_name
        if not tpath.is_file():
            errors.append(f"missing consolidated theme preset: themes/{theme_name}")
            continue
        tdata = json.loads(tpath.read_text(encoding="utf-8"))
        tkeys = {k for k in tdata.keys() if k not in {"name", "description", "meta"}}
        preset_key_sets[theme_name] = tkeys
        if len(tkeys) != 29 or tkeys != actual_themed:
            errors.append(f"themes/{theme_name} key drift: {tkeys ^ actual_themed}")

    if "dark.json" in preset_key_sets:
        for other_name in ("light.json", "liquid-glass.json"):
            if (
                other_name in preset_key_sets
                and preset_key_sets["dark.json"] != preset_key_sets[other_name]
            ):
                errors.append(
                    f"dark.json vs {other_name} drift: {preset_key_sets['dark.json'] ^ preset_key_sets[other_name]}"
                )

    record(
        "T06",
        "29/29 themed keys parity across keys.js, schema & themes/{dark,light,liquid-glass}.json",
        not errors,
        "; ".join(errors) if errors else "29/29 themed keys match dark.json, light.json & liquid-glass.json (standalone-safe)",
    )


def test_t07_shell_css_compliance() -> None:
    css = SHELL_CSS.read_text(encoding="utf-8")
    required_selectors = [
        ".d2pd-dock",
        "#panel .d2pd-panel-dash-button",
        ".d2pd-panel-icon,",
        ".d2pd-panel-show-apps-button",
        ".d2pd-panel-icon:hover,",
        ".d2pd-panel-icon:focus,",
        ".d2pd-panel-icon-colored-dot",
        ".d2pd-panel-focused-app",
        ".d2pd-panel-colored-focused-app",
        ".d2pd-panel-demands-attention-app",
        ".d2pd-panel-separator",
        ".d2pd-topbar-light",
        "#panelBox #panel.d2pd-topbar-overview-transparent",
        ".d2pd-gnome46",
        "#3584e4",
        ".d2pd-high-contrast",
        ".d2pd-reduced-motion",
        "#62a0ea",
        "#9a9996",
        "#ff7b63",
        "#1c71d8",
        "#5e5c64",
        "#c01c28",
    ]
    errors = [sel for sel in required_selectors if sel not in css]
    if re.search(r"#panelBox\s+#panel\s*\*", css):
        errors.append("forbidden wildcard '#panelBox #panel *' found")
    if re.search(r"#dashtodockcontainer\s*\*", css, re.IGNORECASE):
        errors.append("forbidden wildcard '#dashtodockcontainer *' found")

    record(
        "T07",
        "stylesheet.css 8 .d2pd-panel-* blocks + R4 AA hardening + 0 global wildcards",
        not errors,
        "; ".join(errors) if errors else "all selectors & AA tokens present, 0 wildcards",
    )


def test_t08_prefs_gtk4_css() -> None:
    css = PREFS_CSS.read_text(encoding="utf-8")
    errors = []
    for required in [
        "var(--",
        "color-mix(",
        "@media (prefers-color-scheme: dark)",
        "@media (prefers-contrast: more)",
        ".d2pd-scale-box",
        ".d2pd-scale-value",
        ".d2pd-status-pill",
        ":focus-visible",
    ]:
        if required not in css:
            errors.append(f"missing {required}")

    forbidden_macro = "@" + "define-color"
    if forbidden_macro in css:
        errors.append("forbidden GTK3 color macro found")
    if re.search(r"(?<![a-zA-Z0-9_-])filter\s*:", css):
        errors.append("forbidden CSS filter property found")
    # Check for @var GTK3 syntax outside @media
    for line in css.splitlines():
        stripped = line.strip()
        if stripped.startswith("@media"):
            continue
        if re.search(r"@[a-zA-Z_][a-zA-Z0-9_-]*", stripped):
            errors.append(f"GTK3 @variable syntax found: {stripped}")

    record(
        "T08",
        "preferences/prefs.css modern GTK4/Libadwaita 1.5+ (0 legacy macros, 0 filter)",
        not errors,
        "; ".join(errors) if errors else "100% modern GTK4 CSS",
    )


def test_t09_process_and_layer_isolation() -> None:
    errors = []
    prefs_files = [ROOT / "prefs.js"] + sorted((ROOT / "preferences").rglob("*.js"))
    for path in prefs_files:
        text = path.read_text(encoding="utf-8")
        for forbidden in ["gi://St", "gi://Clutter", "gi://Shell", "ui/main.js", "ui/dash.js"]:
            if forbidden in text:
                errors.append(f"{path.relative_to(ROOT)} imports Shell API {forbidden}")

    panel_files = sorted((ROOT / "panel").glob("*.js"))
    for path in panel_files:
        text = path.read_text(encoding="utf-8")
        for forbidden in ["gi://Gtk", "gi://Adw", "gi://Gdk", "../dock/", "_restart("]:
            if forbidden in text:
                errors.append(f"{path.relative_to(ROOT)} contains forbidden reference {forbidden}")
        if "addToStatusArea" in text:
            errors.append(f"{path.relative_to(ROOT)} directly calls addToStatusArea")
        if re.search(r"Main\.overview\.dash\.(hide|show|setMaxSize)\s*\(", text):
            errors.append(f"{path.relative_to(ROOT)} directly mutates Main.overview.dash")

    record(
        "T09",
        "Process isolation (Shell vs GTK4 Prefs), zero dock<->panel cross-import, zero _restart()",
        not errors,
        "; ".join(errors) if errors else "isolation & single-owner boundaries clean",
    )


def test_t10_pure_svg_icons() -> None:
    actions_dir = ROOT / "icons" / "hicolor" / "scalable" / "actions"
    apps_dir = ROOT / "icons" / "hicolor" / "scalable" / "apps"
    symbolic = sorted(actions_dir.glob("*-symbolic.svg"))
    apps = sorted(apps_dir.glob("*.svg"))
    all_svgs = symbolic + apps
    errors = []

    if len(symbolic) != 17:
        errors.append(f"expected 17 symbolic SVGs, found {len(symbolic)}")
    if len(apps) != 1 or apps[0].name != "dash2panel-dock-logo.svg":
        errors.append(f"expected 1 brand logo SVG, found {[p.name for p in apps]}")

    raster_exts = {".png", ".jpg", ".jpeg", ".webp"}
    rasters = [p for p in ROOT.rglob("*") if p.suffix.lower() in raster_exts]
    if rasters:
        errors.append(f"forbidden raster assets found: {rasters}")

    for svg in all_svgs:
        code, out = run_cmd(["xmllint", "--noout", str(svg)])
        if code != 0:
            errors.append(f"xmllint failed on {svg.name}: {out}")
        content = svg.read_text(encoding="utf-8")
        if "<image" in content or "data:image" in content or "base64" in content:
            errors.append(f"embedded raster detected in {svg.name}")
        if "SPDX-License-Identifier: GPL-3.0-or-later" not in content:
            errors.append(f"missing SPDX header in {svg.name}")

    record(
        "T10",
        "18/18 pure-vector SVG icons valid XML + SPDX + zero raster assets",
        not errors,
        "; ".join(errors) if errors else "17 symbolic + 1 logo SVG verified, 0 raster",
    )


def test_t11_zero_deprecated_and_zero_donations() -> None:
    deprecated_tokens = [
        "Gtk.Color" + "Button",
        "Gtk.show_" + "uri",
        "Gtk.Message" + "Dialog",
        "Gtk.FileChooser" + "Dialog",
        "AdwHeader" + "Bar",
        "color-" + "set",
    ]
    bms_uuid = "blur-my-shell@" + "aunetx"
    bms_domain_re = re.compile(
        r'(?:gettext-domain|GETTEXT_DOMAIN|\bdomain\s*=)\s*["\':=]?\s*' + re.escape(bms_uuid)
    )
    forbidden_upstream = [
        "buymea" + "coffee.com/icedman",
        "ko-" + "fi.com/icedman",
        "fthx" + "75",
        "qr_" + "icedman",
        "dash2dock-" + "light",
        "PowerProfile" + "Preferences",
    ]
    errors = []
    prod_files = [
        p for p in ROOT.rglob("*")
        if p.is_file()
        and not _is_skipped(p)
        and p.suffix in {".js", ".css", ".xml", ".svg"}
        and "tests" not in p.parts
    ]
    for path in prod_files:
        rpath = path.relative_to(ROOT).as_posix()
        text = path.read_text(encoding="utf-8")
        for tok in deprecated_tokens + forbidden_upstream:
            if tok in text:
                errors.append(f"{rpath} contains forbidden token {tok!r}")
        if bms_domain_re.search(text) or (
            bms_uuid in text and rpath != "dock/integrations.js"
        ):
            errors.append(f"{rpath} contains forbidden foreign BMS UUID/domain {bms_uuid!r}")

    record(
        "T11",
        "Zero deprecated GTK 4.10+ APIs, zero AdwHeaderBar walk, zero upstream donations/domains",
        not errors,
        "; ".join(errors) if errors else f"{len(prod_files)} production files clean",
    )


def test_t12_spdx_license_headers() -> None:
    expected_spdx = "SPDX-License-Identifier: GPL-3.0-or-later"
    corrupted = "GPL-_query" + "Display"
    checked = 0
    errors = []
    for path in sorted(ROOT.rglob("*")):
        if not path.is_file() or _is_skipped(path):
            continue
        if path.suffix not in {".js", ".css", ".xml", ".svg", ".py"}:
            continue
        checked += 1
        text = path.read_text(encoding="utf-8")
        if expected_spdx not in text:
            errors.append(f"missing SPDX in {path.relative_to(ROOT)}")
        if corrupted in text:
            errors.append(f"corrupted SPDX in {path.relative_to(ROOT)}")

    record(
        "T12",
        f"100% SPDX GPL-3.0-or-later coverage across {checked} source/asset files",
        not errors,
        "; ".join(errors) if errors else f"{checked}/{checked} files carry valid SPDX",
    )


def main() -> int:
    print("Running SA3 Static Audit (T01–T12: 12 tests)...")
    test_t01_xmllint_schema()
    test_t02_glib_compile_schemas()
    test_t03_schema_117_keys_and_bounds()
    test_t04_node_syntax_check()
    test_t05_four_way_consistency()
    test_t06_themed_keys_and_no_sa2_collision()
    test_t07_shell_css_compliance()
    test_t08_prefs_gtk4_css()
    test_t09_process_and_layer_isolation()
    test_t10_pure_svg_icons()
    test_t11_zero_deprecated_and_zero_donations()
    test_t12_spdx_license_headers()

    passed = sum(1 for _, _, ok, _ in results if ok)
    total = len(results)
    print(f"SA3 Static Audit Summary: {passed}/{total} tests PASSED ({total - passed} failed)")
    return 0 if passed == total else 1


if __name__ == "__main__":
    sys.exit(main())
