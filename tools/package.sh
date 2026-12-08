#!/usr/bin/env bash
# Dash2Panel Dock — Zero-zip Dual-Packer & Post-Pack Manifest Auditor
# Original work Copyright (C) 2022-2026 icedman (dash2dock-lite)
# Modified 2026 by vxxuz for dash2panel-dock
# SPDX-License-Identifier: GPL-3.0-or-later

set -Eeuo pipefail

readonly UUID="dash2panel-dock@vxxuz.github.com"
readonly SCHEMA_REL="schemas/org.gnome.shell.extensions.dash2panel-dock.gschema.xml"
readonly GETTEXT_DOMAIN="dash2panel-dock"
readonly REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
readonly DIST_DIR="${REPO_ROOT}/dist"

readonly REQUIRED_ROOT_FILES=(
  metadata.json
  stylesheet.css
  LICENSE
  NOTICE
  extension.js
  prefs.js
  constants.js
  utils.js
  vector.js
  drawing.js
  compat.js
  timer.js
  windowTracker.js
  monitors.js
  probe.js
  diagnostics.js
)

readonly OPTIONAL_ROOT_FILES=(
  README.md
  CHANGELOG.md
)

readonly REQUIRED_DIRS=(
  core
  dock
  panel
  preferences
  themes
  icons
)

DRY_RUN=0
FALLBACK_ONLY=0
VERIFY_FALLBACK=0
VERSION_ARG=""
TMP_DIR=""

log_info() { printf '[d2pd-pack] %s\n' "$*"; }
log_err() { printf '[d2pd-pack] ERROR: %s\n' "$*" >&2; }

cleanup() {
  if [[ -n "${TMP_DIR}" && -d "${TMP_DIR}" ]]; then
    rm -rf "${TMP_DIR}"
  fi
}
trap cleanup EXIT INT TERM

usage() {
  cat <<EOF
Usage: ./tools/package.sh [OPTIONS] [VERSION]

Options:
  --dry-run          Validate allowlist and metadata without creating archives
  --fallback-only    Force Python stdlib zipfile packer (zero zip binary)
  --verify-fallback  Run both primary and fallback packers and compare manifests
  -h, --help         Show this help message
EOF
}

parse_args() {
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --dry-run) DRY_RUN=1 ;;
      --fallback-only) FALLBACK_ONLY=1 ;;
      --verify-fallback) VERIFY_FALLBACK=1 ;;
      -h|--help)
        usage
        exit 0
        ;;
      -*)
        log_err "Unknown option: $1"
        usage >&2
        exit 2
        ;;
      *)
        if [[ -z "${VERSION_ARG}" ]]; then
          VERSION_ARG="$1"
        else
          log_err "Unexpected extra argument: $1"
          exit 2
        fi
        ;;
    esac
    shift
  done
}

verify_allowlist_present() {
  local missing=0
  local item
  for item in "${REQUIRED_ROOT_FILES[@]}"; do
    if [[ ! -f "${REPO_ROOT}/${item}" ]]; then
      log_err "Missing required root file: ${item}"
      missing=$((missing + 1))
    fi
  done
  for item in "${REQUIRED_DIRS[@]}"; do
    if [[ ! -d "${REPO_ROOT}/${item}" ]]; then
      log_err "Missing required runtime directory: ${item}/"
      missing=$((missing + 1))
    fi
  done
  if [[ ! -f "${REPO_ROOT}/${SCHEMA_REL}" ]]; then
    log_err "Missing required GSettings schema: ${SCHEMA_REL}"
    missing=$((missing + 1))
  fi
  if [[ "${missing}" -gt 0 ]]; then
    log_err "Allowlist preflight failed (${missing} missing item(s))."
    exit 1
  fi
}

resolve_version() {
  if [[ -n "${VERSION_ARG}" ]]; then
    printf '%s\n' "${VERSION_ARG#v}"
    return 0
  fi
  python3 - "${REPO_ROOT}/metadata.json" <<'PY'
import json, sys
with open(sys.argv[1], encoding='utf-8') as f:
    meta = json.load(f)
print(meta.get('version-name') or meta.get('version') or '')
PY
}

stage_allowlist() {
  local stage_dir="$1"
  mkdir -p "${stage_dir}/schemas"
  local item
  for item in "${REQUIRED_ROOT_FILES[@]}"; do
    cp -p "${REPO_ROOT}/${item}" "${stage_dir}/${item}"
  done
  for item in "${OPTIONAL_ROOT_FILES[@]}"; do
    if [[ -f "${REPO_ROOT}/${item}" ]]; then
      cp -p "${REPO_ROOT}/${item}" "${stage_dir}/${item}"
    fi
  done
  for item in "${REQUIRED_DIRS[@]}"; do
    cp -a "${REPO_ROOT}/${item}" "${stage_dir}/${item}"
  done
  cp -p "${REPO_ROOT}/${SCHEMA_REL}" "${stage_dir}/${SCHEMA_REL}"

  # Ensure no stray compiled schemas or Python cache files enter staging
  find "${stage_dir}" -name '__pycache__' -type d -exec rm -rf {} + 2>/dev/null || true
  rm -f "${stage_dir}/schemas/gschemas.compiled"
}

pack_with_gnome_extensions() {
  local stage_dir="$1"
  local out_dir="$2"
  mkdir -p "${out_dir}"
  local extra_args=()
  local item
  for item in \
    constants.js utils.js vector.js drawing.js compat.js timer.js \
    windowTracker.js monitors.js probe.js diagnostics.js \
    core dock panel preferences themes icons LICENSE NOTICE; do
    extra_args+=("--extra-source=${item}")
  done
  for item in "${OPTIONAL_ROOT_FILES[@]}"; do
    if [[ -f "${stage_dir}/${item}" ]]; then
      extra_args+=("--extra-source=${item}")
    fi
  done

  log_info "Packing with primary packer: gnome-extensions pack"
  gnome-extensions pack \
    --force \
    --out-dir="${out_dir}" \
    --schema="${SCHEMA_REL}" \
    --gettext-domain="${GETTEXT_DOMAIN}" \
    "${extra_args[@]}" \
    "${stage_dir}"

  # GNOME Shell 50/51 gnome-extensions pack validates --schema with --strict
  # without always bundling schemas/gschemas.compiled. Ensure parity across
  # GNOME 46-51 and manual unpackers using Python stdlib zipfile (zero zip bin).
  local packed_zip="${out_dir}/${UUID}.shell-extension.zip"
  local has_compiled
  has_compiled="$(python3 - "${packed_zip}" <<'PY'
import sys, zipfile
with zipfile.ZipFile(sys.argv[1], 'r') as zf:
    print('1' if 'schemas/gschemas.compiled' in zf.namelist() else '0')
PY
)"
  if [[ "${has_compiled}" != "1" ]]; then
    if ! command -v glib-compile-schemas >/dev/null 2>&1; then
      log_err "glib-compile-schemas is required to bundle schemas/gschemas.compiled."
      exit 1
    fi
    log_info "Bundling compiled schemas/gschemas.compiled for GNOME 46-51 archive parity..."
    glib-compile-schemas --strict --targetdir="${stage_dir}/schemas" "${stage_dir}/schemas"
    python3 - "${packed_zip}" "${stage_dir}/schemas/gschemas.compiled" <<'PY'
import stat, sys, zipfile
zip_path, compiled_path = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(zip_path, 'a', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
    zi = zipfile.ZipInfo('schemas/gschemas.compiled', date_time=(2026, 1, 1, 0, 0, 0))
    zi.compress_type = zipfile.ZIP_DEFLATED
    zi.external_attr = (0o644 & 0xFFFF) << 16
    with open(compiled_path, 'rb') as f:
        zf.writestr(zi, f.read())
PY
  fi
}

pack_with_python_zipfile() {
  local stage_dir="$1"
  local out_zip="$2"
  mkdir -p "$(dirname "${out_zip}")"
  if ! command -v glib-compile-schemas >/dev/null 2>&1; then
    log_err "glib-compile-schemas is required for fallback packaging."
    exit 1
  fi
  log_info "Compiling GSettings schema (--strict) in staging directory..."
  glib-compile-schemas --strict --targetdir="${stage_dir}/schemas" "${stage_dir}/schemas"

  log_info "Packing with zero-zip fallback packer: python3 zipfile -> ${out_zip}"
  python3 - "${stage_dir}" "${out_zip}" <<'PY'
import os
import stat
import sys
import zipfile

stage_dir, out_zip = sys.argv[1], sys.argv[2]
entries = []
for dirpath, dirnames, filenames in os.walk(stage_dir):
    dirnames.sort()
    for fn in sorted(filenames):
        full = os.path.join(dirpath, fn)
        arc = os.path.relpath(full, stage_dir).replace(os.sep, '/')
        entries.append((arc, full))

with zipfile.ZipFile(out_zip, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
    for arc, full in sorted(entries):
        st = os.stat(full)
        zi = zipfile.ZipInfo(arc, date_time=(2026, 1, 1, 0, 0, 0))
        zi.compress_type = zipfile.ZIP_DEFLATED
        zi.external_attr = (stat.S_IMODE(st.st_mode) & 0xFFFF) << 16
        with open(full, 'rb') as f:
            zf.writestr(zi, f.read())
PY
}

audit_zip_manifest() {
  local zip_path="$1"
  log_info "Auditing archive manifest: ${zip_path}"
  python3 - "${zip_path}" <<'PY'
import fnmatch
import json
import sys
import zipfile

zip_path = sys.argv[1]
required = [
    'metadata.json',
    'extension.js',
    'prefs.js',
    'stylesheet.css',
    'constants.js',
    'compat.js',
    'LICENSE',
    'NOTICE',
    'schemas/org.gnome.shell.extensions.dash2panel-dock.gschema.xml',
    'schemas/gschemas.compiled',
    'core/overviewDashOwner.js',
    'core/panelOwner.js',
    'core/topbarStyleManager.js',
    'core/reactions.js',
    'dock/dock.js',
    'panel/dashPanelController.js',
    'panel/dashPanel.js',
    'panel/dashButton.js',
    'preferences/keys.js',
    'preferences/pages/dockPage.js',
    'preferences/pages/topPanelPage.js',
    'preferences/pages/appearancePage.js',
    'preferences/pages/widgetsPage.js',
    'preferences/pages/advancedPage.js',
    'themes/dark.json',
    'themes/light.json',
    'themes/liquid-glass.json',
    'icons/hicolor/scalable/apps/dash2panel-dock-logo.svg',
]
forbidden_globs = [
    'tests/*', 'tools/*', 'node_modules/*', '.git/*', '.github/*',
    'Makefile', 'eslint.config.js', 'package.json', 'package-lock.json',
    '*.png', '*.jpg', '*.jpeg', '*.webp',
    'apps/recents.js', 'apps/overlay.js',
    '*dash2dock-lite*', '*dash-in-panel*',
]

errors = []
with zipfile.ZipFile(zip_path, 'r') as zf:
    names = sorted(n for n in zf.namelist() if not n.endswith('/'))
    name_set = set(names)

    for req in required:
        if req not in name_set:
            errors.append(f'missing required file: {req}')

    action_svgs = [n for n in names if fnmatch.fnmatch(n, 'icons/hicolor/scalable/actions/*.svg')]
    if len(action_svgs) < 16:
        errors.append(f'expected >=16 symbolic action SVGs, found {len(action_svgs)}')

    for n in names:
        for pat in forbidden_globs:
            if fnmatch.fnmatch(n, pat) or fnmatch.fnmatch(n.lower(), pat):
                errors.append(f'forbidden entry in zip ({pat}): {n}')
                break

    if 'metadata.json' in name_set:
        meta = json.loads(zf.read('metadata.json').decode('utf-8'))
        if meta.get('uuid') != 'dash2panel-dock@vxxuz.github.com':
            errors.append(f"invalid metadata uuid: {meta.get('uuid')!r}")
        if meta.get('settings-schema') != 'org.gnome.shell.extensions.dash2panel-dock':
            errors.append(f"invalid metadata settings-schema: {meta.get('settings-schema')!r}")
        if 'donations' in meta:
            errors.append("forbidden 'donations' key in metadata.json")
        if 'schema-id' in meta:
            errors.append("forbidden legacy 'schema-id' key in metadata.json")
        if meta.get('shell-version') != ['46', '47', '48', '49', '50', '51']:
            errors.append(f"invalid shell-version: {meta.get('shell-version')!r}")

if errors:
    for e in errors:
        print(f'  AUDIT ERROR: {e}', file=sys.stderr)
    sys.exit(1)

print(f'  AUDIT PASS: {len(names)} files ({len(action_svgs)} action SVGs), 0 forbidden entries')
PY
}

compare_archives() {
  local zip_a="$1"
  local zip_b="$2"
  python3 - "${zip_a}" "${zip_b}" <<'PY'
import sys
import zipfile

with zipfile.ZipFile(sys.argv[1]) as za, zipfile.ZipFile(sys.argv[2]) as zb:
    sa = {n for n in za.namelist() if not n.endswith('/')}
    sb = {n for n in zb.namelist() if not n.endswith('/')}

only_a = sorted(sa - sb)
only_b = sorted(sb - sa)
if only_a or only_b:
    print(f'Archive mismatch: only in primary={only_a}, only in fallback={only_b}', file=sys.stderr)
    sys.exit(1)
print(f'  DUAL-PACKER PARITY PASS: {len(sa)} identical archive paths')
PY
}

write_checksums() {
  local files=("$@")
  local sum_file="${DIST_DIR}/SHA256SUMS"
  (
    cd "${DIST_DIR}"
    if command -v sha256sum >/dev/null 2>&1; then
      sha256sum "${files[@]}" > "${sum_file}"
    else
      python3 - "${files[@]}" > "${sum_file}" <<'PY'
import hashlib, sys
for fn in sys.argv[1:]:
    h = hashlib.sha256()
    with open(fn, 'rb') as f:
        for chunk in iter(lambda: f.read(65536), b''):
            h.update(chunk)
    print(f'{h.hexdigest()}  {fn}')
PY
    fi
  )
  log_info "Generated ${sum_file}"
}

main() {
  parse_args "$@"
  verify_allowlist_present

  local version
  version="$(resolve_version)"

  if [[ "${DRY_RUN}" -eq 1 ]]; then
    log_info "[dry-run] Allowlist verified (${#REQUIRED_ROOT_FILES[@]} root files, ${#REQUIRED_DIRS[@]} dirs, schema)."
    log_info "[dry-run] Version: ${version:-unversioned}"
    if [[ "${FALLBACK_ONLY}" -eq 1 ]] || ! command -v gnome-extensions >/dev/null 2>&1; then
      log_info "[dry-run] Packer selected: python3 zipfile fallback"
    else
      log_info "[dry-run] Packer selected: gnome-extensions pack (fallback available: python3 zipfile)"
    fi
    exit 0
  fi

  TMP_DIR="$(mktemp -d)"
  local stage_primary="${TMP_DIR}/stage-primary"
  local stage_fallback="${TMP_DIR}/stage-fallback"
  local ego_zip="${DIST_DIR}/${UUID}.shell-extension.zip"
  mkdir -p "${DIST_DIR}"

  if [[ "${FALLBACK_ONLY}" -eq 1 ]]; then
    stage_allowlist "${stage_fallback}"
    pack_with_python_zipfile "${stage_fallback}" "${ego_zip}"
    audit_zip_manifest "${ego_zip}"
  elif [[ "${VERIFY_FALLBACK}" -eq 1 ]]; then
    stage_allowlist "${stage_fallback}"
    local fallback_zip="${TMP_DIR}/${UUID}.fallback.zip"
    pack_with_python_zipfile "${stage_fallback}" "${fallback_zip}"
    audit_zip_manifest "${fallback_zip}"

    if command -v gnome-extensions >/dev/null 2>&1; then
      stage_allowlist "${stage_primary}"
      pack_with_gnome_extensions "${stage_primary}" "${DIST_DIR}"
      audit_zip_manifest "${ego_zip}"
      compare_archives "${ego_zip}" "${fallback_zip}"
    else
      cp -p "${fallback_zip}" "${ego_zip}"
      log_info "gnome-extensions not installed; fallback archive promoted to ${ego_zip}"
    fi
  else
    if command -v gnome-extensions >/dev/null 2>&1; then
      stage_allowlist "${stage_primary}"
      pack_with_gnome_extensions "${stage_primary}" "${DIST_DIR}"
      audit_zip_manifest "${ego_zip}"
    else
      stage_allowlist "${stage_fallback}"
      pack_with_python_zipfile "${stage_fallback}" "${ego_zip}"
      audit_zip_manifest "${ego_zip}"
    fi
  fi

  local checksum_targets=("$(basename "${ego_zip}")")
  if [[ -n "${version}" ]]; then
    local ver_zip="${DIST_DIR}/dash2panel-dock-v${version}.zip"
    cp -p "${ego_zip}" "${ver_zip}"
    checksum_targets+=("$(basename "${ver_zip}")")
  fi

  write_checksums "${checksum_targets[@]}"
  log_info "Packaging complete: ${ego_zip}"
}

main "$@"
