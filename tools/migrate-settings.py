#!/usr/bin/env python3
# Dash2Panel Dock — Non-Destructive dconf Settings & Theme Migrator
# Copyright (C) 2026 vxxuz and dash2panel-dock contributors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Non-destructive dconf migration CLI for Dash2Panel Dock (Python 3 stdlib only).

Migrates user-modified GSettings from legacy upstream extensions:
  - /org/gnome/shell/extensions/dash2dock-lite/  (97 dock keys -> 1:1 preserved)
  - /org/gnome/shell/extensions/dash-in-panel/   (16 panel keys -> panel-* prefix)
into:
  - /org/gnome/shell/extensions/dash2panel-dock/

Guarantees:
  * Never deletes or modifies upstream dconf trees (instant rollback preserved).
  * Saves backups to ~/.local/state/dash2panel-dock-backup/ before writing.
  * Clamps numeric ranges (panel-height 16..64, panel-icon-size 12..56, panel-button-margin 0..20).
  * Copies custom themes from ~/.config/d2da/themes/*.json -> ~/.config/dash2panel-dock/themes/.
  * Writes idempotent JSON stamp to 'migration-state'.
"""

import argparse
import datetime
import json
import os
import re
import shutil
import subprocess
import sys

TARGET_PATH = "/org/gnome/shell/extensions/dash2panel-dock/"
D2DL_PATH = "/org/gnome/shell/extensions/dash2dock-lite/"
DIP_PATH = "/org/gnome/shell/extensions/dash-in-panel/"

SKIP_D2DL_KEYS = {"msg-to-ext", "msg-to-pref", "monitor-count"}

DIP_KEY_MAP = {
    "show-overview": ("panel-show-overview", "b", None),
    "show-dash": ("panel-show-dash", "b", None),
    "show-activities": ("panel-show-activities", "b", None),
    "move-date": ("panel-move-date", "b", None),
    "center-dash": ("panel-center-dash", "b", None),
    "show-label": ("panel-show-label", "b", None),
    "show-running": ("panel-show-running", "b", None),
    "dim-dot": ("panel-dim-dot", "b", None),
    "show-apps": ("panel-show-apps", "b", None),
    "scroll-panel": ("panel-scroll-panel", "b", None),
    "click-changed": ("panel-click-changed", "b", None),
    "cycle-windows": ("panel-cycle-windows", "b", None),
    "colored-dot": ("panel-colored-dot", "b", None),
    "button-margin": ("panel-button-margin", "i", (0, 20)),
    "panel-height": ("panel-height", "i", (16, 64)),
    "icon-size": ("panel-icon-size", "i", (12, 56)),
}


def run_dconf(args):
    try:
        proc = subprocess.run(
            ["dconf", *args],
            check=False,
            capture_output=True,
            text=True,
        )
        return proc.returncode, proc.stdout, proc.stderr
    except FileNotFoundError:
        return 127, "", "dconf binary not found"


def parse_dconf_dump(dump_text):
    """Parse root section [/] of `dconf dump` output into {key: raw_gvariant}."""
    entries = {}
    in_root = False
    for raw_line in dump_text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("[") and line.endswith("]"):
            in_root = line == "[/]"
            continue
        if not in_root or "=" not in line:
            continue
        key, val = line.split("=", 1)
        entries[key.strip()] = val.strip()
    return entries


def clamp_int_gvariant(raw_val, bounds):
    m = re.match(r"^(?:int32\s+)?(-?\d+)$", raw_val.strip())
    if not m:
        return None
    v = int(m.group(1))
    lo, hi = bounds
    return str(max(lo, min(hi, v)))


def valid_bool_gvariant(raw_val):
    v = raw_val.strip()
    return v if v in ("true", "false") else None


def map_legacy_entries(d2dl_entries, dip_entries, panel_only=False):
    """Compute target GSettings writes {target_key: gvariant_str}."""
    writes = {}
    sources = []

    if d2dl_entries:
        sources.append("dash2dock-lite")
        for k, val in sorted(d2dl_entries.items()):
            if k in SKIP_D2DL_KEYS:
                continue
            writes[k] = val

    if dip_entries:
        sources.append("dash-in-panel")
        for old_k, raw_val in sorted(dip_entries.items()):
            spec = DIP_KEY_MAP.get(old_k)
            if not spec:
                continue
            new_k, gtype, bounds = spec
            if gtype == "b":
                norm = valid_bool_gvariant(raw_val)
            elif gtype == "i" and bounds is not None:
                norm = clamp_int_gvariant(raw_val, bounds)
            else:
                norm = raw_val
            if norm is not None:
                writes[new_k] = norm

    # Surface activation inference
    if "dash2dock-lite" in sources and "dash-in-panel" in sources:
        writes["dock-enabled"] = "true"
        writes["panel-enabled"] = "true"
    elif "dash-in-panel" in sources:
        writes["panel-enabled"] = "true"
        if panel_only:
            writes["dock-enabled"] = "false"
    elif "dash2dock-lite" in sources:
        writes["dock-enabled"] = "true"

    # Respect show-dash=true under OverviewDashOwner Auto policy
    if writes.get("panel-show-dash") == "true":
        writes["overview-dash-visibility"] = "0"

    return writes, sources


def backup_legacy(backup_dir, d2dl_raw, dip_raw, dry_run=False):
    if dry_run:
        print(f"[dry-run] Would write non-destructive backups under {backup_dir}")
        return
    os.makedirs(backup_dir, exist_ok=True)
    if d2dl_raw.strip():
        with open(
            os.path.join(backup_dir, "dash2dock-lite.dconf"), "w", encoding="utf-8"
        ) as f:
            f.write(d2dl_raw)
    if dip_raw.strip():
        with open(
            os.path.join(backup_dir, "dash-in-panel.dconf"), "w", encoding="utf-8"
        ) as f:
            f.write(dip_raw)
    xdg_cfg = os.environ.get("XDG_CONFIG_HOME") or os.path.join(
        os.path.expanduser("~"), ".config"
    )
    legacy_cfg = os.path.join(xdg_cfg, "d2da")
    backup_cfg = os.path.join(backup_dir, "d2da-config")
    if os.path.isdir(legacy_cfg) and not os.path.exists(backup_cfg):
        shutil.copytree(legacy_cfg, backup_cfg)


def copy_custom_themes(dry_run=False):
    xdg_cfg = os.environ.get("XDG_CONFIG_HOME") or os.path.join(
        os.path.expanduser("~"), ".config"
    )
    src_dir = os.path.join(xdg_cfg, "d2da", "themes")
    dst_dir = os.path.join(xdg_cfg, "dash2panel-dock", "themes")
    if not os.path.isdir(src_dir):
        return 0
    copied = 0
    for fn in sorted(os.listdir(src_dir)):
        if not fn.endswith(".json"):
            continue
        src = os.path.join(src_dir, fn)
        dst = os.path.join(dst_dir, fn)
        if not os.path.isfile(src) or os.path.exists(dst):
            continue
        if dry_run:
            print(f"[dry-run] Would copy custom theme: {src} -> {dst}")
        else:
            os.makedirs(dst_dir, exist_ok=True)
            shutil.copy2(src, dst)
        copied += 1
    return copied


def gvariant_string_literal(text):
    escaped = text.replace("\\", "\\\\").replace("'", "\\'")
    return f"'{escaped}'"


def parse_args():
    parser = argparse.ArgumentParser(
        description="Non-destructive dconf migrator: dash2dock-lite + dash-in-panel -> dash2panel-dock"
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Preview mapped keys without writing to dconf or copying themes",
    )
    parser.add_argument(
        "--source",
        choices=("both", "dash2dock-lite", "dash-in-panel"),
        default="both",
        help="Select legacy upstream source(s) to migrate",
    )
    parser.add_argument(
        "--backup-dir",
        default=os.path.expanduser("~/.local/state/dash2panel-dock-backup"),
        help="Directory for non-destructive legacy backups",
    )
    parser.add_argument(
        "--no-backup",
        action="store_true",
        help="Skip writing backup files under --backup-dir",
    )
    parser.add_argument(
        "--no-themes",
        action="store_true",
        help="Skip copying custom ~/.config/d2da/themes/*.json files",
    )
    parser.add_argument(
        "--panel-only",
        action="store_true",
        help="Set dock-enabled=false when migrating exclusively from dash-in-panel",
    )
    return parser.parse_args()


def load_legacy_dumps(source):
    d2dl_raw = dip_raw = ""
    d2dl_entries = {}
    dip_entries = {}

    if source in ("both", "dash2dock-lite"):
        rc, out, err = run_dconf(["dump", D2DL_PATH])
        if rc == 127:
            print(f"migrate-settings: ERROR: {err}", file=sys.stderr)
            return None
        d2dl_raw = out
        d2dl_entries = parse_dconf_dump(out)

    if source in ("both", "dash-in-panel"):
        rc, out, err = run_dconf(["dump", DIP_PATH])
        if rc == 127:
            print(f"migrate-settings: ERROR: {err}", file=sys.stderr)
            return None
        dip_raw = out
        dip_entries = parse_dconf_dump(out)

    return d2dl_raw, d2dl_entries, dip_raw, dip_entries


def apply_writes(writes, dry_run):
    if dry_run:
        for k, v in sorted(writes.items()):
            print(f"  [dry-run] {TARGET_PATH}{k} = {v}")
        return 0
    failed = 0
    for k, v in sorted(writes.items()):
        rc, _, err = run_dconf(["write", f"{TARGET_PATH}{k}", v])
        if rc != 0:
            print(f"  WARN: failed to write {k}={v}: {err.strip()}", file=sys.stderr)
            failed += 1
    if failed:
        print(
            f"migrate-settings: completed with {failed} write warning(s)",
            file=sys.stderr,
        )
        return 1
    print(f"migrate-settings: wrote {len(writes)} key(s) to {TARGET_PATH}")
    return 0


def main():
    args = parse_args()
    loaded = load_legacy_dumps(args.source)
    if loaded is None:
        return 1
    d2dl_raw, d2dl_entries, dip_raw, dip_entries = loaded

    writes, sources = map_legacy_entries(
        d2dl_entries, dip_entries, panel_only=args.panel_only
    )
    if not sources:
        print(
            "migrate-settings: no legacy dconf settings found for dash2dock-lite or dash-in-panel."
        )
        if not args.no_themes:
            copy_custom_themes(dry_run=args.dry_run)
        return 0

    print(
        f"migrate-settings: detected {len(d2dl_entries)} dash2dock-lite key(s), "
        f"{len(dip_entries)} dash-in-panel key(s) -> {len(writes)} target key(s)"
    )
    if not args.no_backup:
        backup_legacy(args.backup_dir, d2dl_raw, dip_raw, dry_run=args.dry_run)

    stamp = json.dumps(
        {
            "version": 1,
            "sources": sources,
            "migratedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
            "migratedKeys": len(writes),
        },
        separators=(",", ":"),
    )
    writes["migration-state"] = gvariant_string_literal(stamp)

    rc = apply_writes(writes, args.dry_run)
    if rc != 0:
        return rc

    if not args.no_themes:
        copied = copy_custom_themes(dry_run=args.dry_run)
        if copied:
            print(f"migrate-settings: processed {copied} custom theme file(s)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
