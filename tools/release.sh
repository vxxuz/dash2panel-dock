#!/usr/bin/env bash
# Dash2Panel Dock — Local Pre-Release Verification & Tagging Helper (Zero gh/zip)
# Original work Copyright (C) 2022-2026 icedman (dash2dock-lite)
# Modified 2026 by vxxuz for dash2panel-dock
# SPDX-License-Identifier: GPL-3.0-or-later

set -Eeuo pipefail

readonly REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

log_info() { printf '[d2pd-release] %s\n' "$*"; }
log_err() { printf '[d2pd-release] ERROR: %s\n' "$*" >&2; }

usage() {
  cat <<EOF
Dash2Panel Dock Release Helper (zero gh / zero zip dependency)
Automated GitHub Release publishing runs via .github/workflows/release.yml on tag push.

Usage:
  ./tools/release.sh check              Run L1-L4 gates and verify manifest version sync
  ./tools/release.sh package [VERSION]  Build EGO + versioned .zip + SHA256SUMS
  ./tools/release.sh prepare <VERSION>  Verify SemVer, CHANGELOG, and manifest alignment
  ./tools/release.sh tag <VERSION>      Create annotated local tag v<VERSION> (does not push)
EOF
}

verify_version_sync() {
  local expected="${1:-}"
  python3 - "${REPO_ROOT}" "${expected}" <<'PY'
import json
import os
import re
import sys

root = sys.argv[1]
expected = sys.argv[2].lstrip('v')

with open(os.path.join(root, 'metadata.json'), encoding='utf-8') as f:
    meta = json.load(f)
with open(os.path.join(root, 'package.json'), encoding='utf-8') as f:
    pkg = json.load(f)
with open(os.path.join(root, 'CHANGELOG.md'), encoding='utf-8') as f:
    changelog = f.read()

meta_ver = str(meta.get('version-name', ''))
pkg_ver = str(pkg.get('version', ''))

semver_re = re.compile(r'^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$')
if not semver_re.match(meta_ver):
    print(f'ERROR: metadata.json version-name {meta_ver!r} is not valid SemVer', file=sys.stderr)
    sys.exit(1)
if meta_ver != pkg_ver:
    print(f'ERROR: version mismatch metadata.json ({meta_ver}) != package.json ({pkg_ver})', file=sys.stderr)
    sys.exit(1)
if expected and expected != meta_ver:
    print(f'ERROR: requested version ({expected}) != metadata.json ({meta_ver})', file=sys.stderr)
    sys.exit(1)
if f'## [{meta_ver}]' not in changelog:
    print(f'ERROR: CHANGELOG.md missing heading "## [{meta_ver}]"', file=sys.stderr)
    sys.exit(1)

print(f'Version sync OK: v{meta_ver} (metadata.json == package.json == CHANGELOG.md)')
PY
}

cmd_check() {
  cd "${REPO_ROOT}"
  verify_version_sync ""
  log_info "Checking shell and Python script syntax..."
  bash -n install.sh tools/*.sh
  PYTHONPYCACHEPREFIX="${TMPDIR:-/tmp}/d2pd-pycache" python3 -B -m py_compile tools/*.py tests/sa3_static_audit.py && rm -rf "${TMPDIR:-/tmp}/d2pd-pycache"
  log_info "Running full L1-L4 quality gates via make check-all..."
  make check-all
  log_info "All local pre-release checks passed."
}

cmd_package() {
  local ver="${1:-}"
  cd "${REPO_ROOT}"
  verify_version_sync "${ver}"
  ./tools/package.sh ${ver:+"${ver}"}
  log_info "Artifacts ready under dist/:"
  ls -lh dist/
}

cmd_prepare() {
  local ver="${1:-}"
  if [[ -z "${ver}" ]]; then
    log_err "prepare requires <VERSION> (e.g. 1.0.0)"
    exit 2
  fi
  cd "${REPO_ROOT}"
  verify_version_sync "${ver}"
  log_info "Pre-release checklist for v${ver#v}:"
  log_info "  1. Run: ./tools/release.sh check"
  log_info "  2. Run: make smoke  (3-profile headless GNOME Shell 51.2 strict leak check)"
  log_info "  3. Run: ./tools/release.sh tag ${ver#v}"
  log_info "  4. Push tag: git push origin v${ver#v}  (triggers .github/workflows/release.yml)"
}

cmd_tag() {
  local ver="${1:-}"
  if [[ -z "${ver}" ]]; then
    log_err "tag requires <VERSION> (e.g. 1.0.0)"
    exit 2
  fi
  local clean_ver="${ver#v}"
  local tag_name="v${clean_ver}"
  cd "${REPO_ROOT}"
  verify_version_sync "${clean_ver}"

  if [[ -n "$(git status --porcelain)" ]]; then
    log_err "Working tree is dirty; commit or stash changes before tagging ${tag_name}."
    exit 1
  fi
  if git rev-parse "${tag_name}" >/dev/null 2>&1; then
    log_err "Git tag ${tag_name} already exists."
    exit 1
  fi

  git tag -a "${tag_name}" -m "Release ${tag_name} — Unified Dash2Panel Dock for GNOME Shell 46-51"
  log_info "Created annotated tag ${tag_name}. Push with: git push origin ${tag_name}"
}

main() {
  local cmd="${1:-}"
  shift || true
  case "${cmd}" in
    check) cmd_check "$@" ;;
    package) cmd_package "$@" ;;
    prepare) cmd_prepare "$@" ;;
    tag) cmd_tag "$@" ;;
    -h|--help|"")
      usage
      [[ -n "${cmd}" ]] && exit 0 || exit 2
      ;;
    *)
      log_err "Unknown command: ${cmd}"
      usage >&2
      exit 2
      ;;
  esac
}

main "$@"
