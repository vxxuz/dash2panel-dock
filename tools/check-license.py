#!/usr/bin/env python3
# Dash2Panel Dock — GPLv3, SPDX, Zero-PNG & Zero-Donation Compliance Validator
# Copyright (C) 2026 vxxuz and dash2panel-dock contributors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Automated GPLv3 & asset hygiene compliance gate for Dash2Panel Dock.

Enforces 7 mandatory compliance rules:
  1. Canonical GNU GPLv3 LICENSE SHA-256 verification.
  2. NOTICE presence and required upstream attribution (@icedman, @fthx, GPL-3.0-or-later).
  3. 100% SPDX-License-Identifier: GPL-3.0-or-later coverage across source/schema/SVG files.
  4. Zero corrupted SPDX or non-SPDX license string regressions.
  5. metadata.json & package.json manifest consistency (zero donations, zero schema-id).
  6. Zero upstream donation touchpoints and zero foreign gettext domain leaks.
  7. Zero raster image files (.png/.jpg/.jpeg/.webp) and zero raster <image>/data:image in .svg.

Exit status: 0 if all 7 rules pass, 1 on any violation.
"""

import argparse
import hashlib
import json
import os
import re
import sys

CANONICAL_GPLV3_SHA256 = (
    "3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986"
)
SPDX_REQUIRED = "SPDX-License-Identifier: GPL-3.0-or-later"
SKIP_DIRS = {".git", "node_modules", "build", "dist", "__pycache__"}
SPDX_SUFFIXES = (
    ".js",
    ".css",
    ".glsl",
    ".sh",
    ".py",
    ".gschema.xml",
    ".svg",
    ".ui",
    ".desktop",
)
RASTER_SUFFIXES = (".png", ".jpg", ".jpeg", ".webp")

# Constructed dynamically so this validator file never trips its own scans.
CORRUPTED_SPDX = "".join(["GPL-_query", "Display"])
LEGACY_PKG_LICENSE = "".join(['"license":', ' "GPLv3"'])
DONATION_PATTERNS = [
    "".join(["buymea", "coffee.com/icedman"]),
    "".join(["ko-fi", ".com/icedman"]),
    "".join(["fthx", "75"]),
    "".join(["qr_", "icedman"]),
]
FOREIGN_DOMAIN_TYPO = "".join(["dash2dock", "-light"])
FOREIGN_BMS_UUID = "".join(["blur-my-shell", "@aunetx"])
FOREIGN_BMS_DOMAIN_RE = re.compile(
    r'(?:gettext-domain|GETTEXT_DOMAIN|\bdomain\s*=)\s*["\':=]?\s*'
    + re.escape(FOREIGN_BMS_UUID)
)
SVG_RASTER_RE = re.compile(r"<image\b|data:image/", re.IGNORECASE)


def walk_files(root, include_dist=False):
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(
            d for d in dirnames if d not in SKIP_DIRS or (include_dist and d == "dist")
        )
        for fn in sorted(filenames):
            yield os.path.join(dirpath, fn)


def rel(root, path):
    return os.path.relpath(path, root)


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def read_text(path):
    try:
        with open(path, encoding="utf-8") as f:
            return f.read()
    except UnicodeDecodeError:
        return None


def validate_root_legal_and_manifests(root, fail):
    license_path = os.path.join(root, "LICENSE")
    if not os.path.isfile(license_path):
        fail("R1-LICENSE", "Missing canonical LICENSE file in repository root")
    else:
        digest = sha256_file(license_path)
        if digest != CANONICAL_GPLV3_SHA256:
            fail(
                "R1-LICENSE",
                f"LICENSE SHA-256 mismatch: got {digest}, expected {CANONICAL_GPLV3_SHA256}",
            )

    notice_path = os.path.join(root, "NOTICE")
    if not os.path.isfile(notice_path):
        fail("R2-NOTICE", "Missing NOTICE file in repository root")
    else:
        notice_txt = read_text(notice_path) or ""
        for token in (
            "@icedman",
            "dash2dock-lite",
            "@fthx",
            "dash-in-panel",
            "GPL-3.0-or-later",
        ):
            if token not in notice_txt:
                fail(
                    "R2-NOTICE", f"NOTICE missing required attribution token: {token!r}"
                )

    validate_manifests(root, fail)

    if os.path.exists(os.path.join(root, ".github", "FUNDING.yml")):
        fail("R6-DONATIONS", "Forbidden upstream .github/FUNDING.yml present")


def validate_manifests(root, fail):
    meta_path = os.path.join(root, "metadata.json")
    if not os.path.isfile(meta_path):
        fail("R5-MANIFEST", "Missing metadata.json")
    else:
        try:
            meta = json.loads(read_text(meta_path) or "")
        except json.JSONDecodeError as exc:
            fail("R5-MANIFEST", f"metadata.json invalid JSON: {exc}")
            meta = {}
        if meta.get("uuid") != "dash2panel-dock@vxxuz.github.com":
            fail(
                "R5-MANIFEST",
                f"metadata.json uuid={meta.get('uuid')!r} != canonical UUID",
            )
        if meta.get("settings-schema") != "org.gnome.shell.extensions.dash2panel-dock":
            fail("R5-MANIFEST", "metadata.json missing canonical 'settings-schema'")
        if "schema-id" in meta:
            fail(
                "R5-MANIFEST", "metadata.json contains forbidden legacy key 'schema-id'"
            )
        if "donations" in meta:
            fail("R5-MANIFEST", "metadata.json contains forbidden key 'donations'")
        if meta.get("original-authors") != ["icedman", "fthx"]:
            fail(
                "R5-MANIFEST",
                f"metadata.json original-authors={meta.get('original-authors')!r} != ['icedman', 'fthx']",
            )
        if meta.get("shell-version") != ["46", "47", "48", "49", "50", "51"]:
            fail(
                "R5-MANIFEST",
                f"metadata.json shell-version={meta.get('shell-version')!r} != ['46'..'51']",
            )
        if meta.get("url") != "https://github.com/vxxuz/dash2panel-dock":
            fail(
                "R5-MANIFEST",
                f"metadata.json url={meta.get('url')!r} != canonical repo URL",
            )

    pkg_path = os.path.join(root, "package.json")
    if not os.path.isfile(pkg_path):
        fail("R5-MANIFEST", "Missing package.json")
    else:
        try:
            pkg = json.loads(read_text(pkg_path) or "")
        except json.JSONDecodeError as exc:
            fail("R5-MANIFEST", f"package.json invalid JSON: {exc}")
            pkg = {}
        if pkg.get("license") != "GPL-3.0-or-later":
            fail(
                "R5-MANIFEST",
                f"package.json license={pkg.get('license')!r} != 'GPL-3.0-or-later'",
            )


def scan_repository_files(root, excluded, fail):
    checked_spdx = 0
    checked_svg = 0
    for path in walk_files(root, include_dist=False):
        rpath = rel(root, path)
        if os.path.normpath(rpath) in excluded:
            continue
        lower = rpath.lower()

        if lower.endswith(RASTER_SUFFIXES):
            fail("R7-ZERO-RASTER", f"Forbidden raster asset present: {rpath}")
            continue

        txt = read_text(path)
        if txt is None:
            continue

        if lower.endswith(SPDX_SUFFIXES):
            checked_spdx += 1
            if SPDX_REQUIRED not in txt:
                fail("R3-SPDX", f'{rpath}: missing "{SPDX_REQUIRED}"')

        if rpath != "CHANGELOG.md":
            if CORRUPTED_SPDX in txt:
                fail("R4-REGRESSION", f"{rpath}: contains corrupted SPDX pattern")
            if LEGACY_PKG_LICENSE in txt:
                fail("R4-REGRESSION", f"{rpath}: contains non-SPDX license string")

        for pat in DONATION_PATTERNS:
            if pat in txt:
                fail(
                    "R6-DONATIONS",
                    f"{rpath}: contains forbidden upstream donation reference",
                )
        if FOREIGN_DOMAIN_TYPO in txt and rpath != "CHANGELOG.md":
            fail("R6-DOMAIN", f"{rpath}: contains upstream typo domain")
        if FOREIGN_BMS_DOMAIN_RE.search(txt):
            fail("R6-DOMAIN", f"{rpath}: contains foreign gettext domain leak")
        if (
            rpath in ("metadata.json", "prefs.js")
            or rpath.startswith("schemas/")
            or rpath.endswith(".ui")
        ) and FOREIGN_BMS_UUID in txt:
            fail(
                "R6-DOMAIN",
                f"{rpath}: foreign extension UUID leak in manifest/schema/prefs",
            )

        if lower.endswith(".svg"):
            checked_svg += 1
            if SVG_RASTER_RE.search(txt):
                fail(
                    "R7-ZERO-RASTER",
                    f"{rpath}: SVG embeds raster <image> or data:image/",
                )

    dist_dir = os.path.join(root, "dist")
    if os.path.isdir(dist_dir):
        for dirpath, _, filenames in os.walk(dist_dir):
            for fn in filenames:
                if fn.lower().endswith(RASTER_SUFFIXES):
                    fail(
                        "R7-ZERO-RASTER",
                        f"Forbidden raster asset in dist/: {rel(root, os.path.join(dirpath, fn))}",
                    )
    return checked_spdx, checked_svg


def main():
    parser = argparse.ArgumentParser(
        description="Dash2Panel Dock GPLv3 compliance validator"
    )
    parser.add_argument(
        "--root",
        default=os.path.normpath(
            os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
        ),
        help="Repository root directory to validate",
    )
    parser.add_argument(
        "--exclude",
        action="append",
        default=[],
        help="Relative path to exclude from scanning (repeatable)",
    )
    args = parser.parse_args()
    root = os.path.abspath(args.root)
    excluded = {os.path.normpath(p) for p in args.exclude}

    errors = []

    def fail(rule, msg):
        errors.append((rule, msg))

    validate_root_legal_and_manifests(root, fail)
    checked_spdx, checked_svg = scan_repository_files(root, excluded, fail)

    print(
        f"check-license: checked {checked_spdx} SPDX source/icon files, "
        f"{checked_svg} SVG files, {len(errors)} violation(s)"
    )
    for rule, msg in errors:
        print(f"  ERROR [{rule}] {msg}")

    if errors:
        return 1
    print("check-license: PASS (7/7 rules verified)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
