#!/usr/bin/env bash
# Dash2Panel Dock — Defensive Installer & Legacy Conflict Guard
# Copyright (C) 2026 vxxuz (derived in part from dash2dock-lite by icedman)
# SPDX-License-Identifier: GPL-3.0-or-later

set -Eeuo pipefail

readonly REPO="vxxuz/dash2panel-dock"
readonly REPO_URL="https://github.com/${REPO}"
readonly UUID="dash2panel-dock@vxxuz.github.com"
readonly LEGACY_D2DL="dash2dock-lite@icedman.github.com"
readonly LEGACY_DIP="dash-in-panel@fthx"
readonly INSTALL_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/${UUID}"
readonly SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

LOCAL_TARGET=""
USE_LOCAL=0
RELEASE_VERSION=""
DO_MIGRATE=0
DISABLE_LEGACY=0
ASSUME_YES=0
DRY_RUN=0
FORCE_SHELL_VERSION=0
TMP_DIR=""
ZIP_PATH=""

log_info() { printf '[d2pd-install] %s\n' "$*"; }
log_warn() { printf '[d2pd-install] WARN: %s\n' "$*" >&2; }
log_err() { printf '[d2pd-install] ERROR: %s\n' "$*" >&2; }

cleanup() {
  if [[ -n "${TMP_DIR}" && -d "${TMP_DIR}" ]]; then
    rm -rf "${TMP_DIR}"
  fi
}
trap cleanup EXIT INT TERM

usage() {
  cat <<EOF
Dash2Panel Dock Installer (${UUID})
Repository: ${REPO_URL}

Usage:
  ./install.sh [OPTIONS]

Options:
  --local [ZIP_OR_DIR]   Install from a local .zip bundle or repository checkout
                         (defaults to script directory when argument is omitted)
  --version <TAG>        Download and install a specific GitHub release tag (e.g. v1.0.1)
  --disable-legacy       Disable dash2dock-lite and dash-in-panel before enabling
  --migrate              Run non-destructive dconf migration (implies --disable-legacy prompt)
  --yes, -y              Non-interactive mode (accept defaults / conflict disable)
  --dry-run              Preview all actions without modifying files or dconf
  --force-shell-version  Allow installation on GNOME Shell versions outside 46-51
  -h, --help             Show this help message
EOF
}

parse_args() {
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --local)
        USE_LOCAL=1
        if [[ $# -gt 1 && "${2}" != --* && "${2}" != -* ]]; then
          LOCAL_TARGET="$2"
          shift
        fi
        ;;
      --version)
        if [[ $# -lt 2 ]]; then
          log_err "--version requires a release tag (e.g. v1.0.1)"
          exit 2
        fi
        RELEASE_VERSION="$2"
        shift
        ;;
      --migrate)
        DO_MIGRATE=1
        ;;
      --disable-legacy)
        DISABLE_LEGACY=1
        ;;
      --yes|-y)
        ASSUME_YES=1
        ;;
      --dry-run)
        DRY_RUN=1
        ;;
      --force-shell-version)
        FORCE_SHELL_VERSION=1
        ;;
      -h|--help)
        usage
        exit 0
        ;;
      *)
        log_err "Unknown option: $1"
        usage >&2
        exit 2
        ;;
    esac
    shift
  done
}

confirm() {
  local prompt="$1"
  if [[ "${ASSUME_YES}" -eq 1 ]]; then
    return 0
  fi
  if [[ ! -t 0 ]]; then
    return 1
  fi
  local reply=""
  read -r -p "${prompt} [y/N]: " reply || return 1
  [[ "${reply}" =~ ^[Yy]([Ee][Ss])?$ ]]
}

check_gnome_version() {
  if ! command -v gnome-shell >/dev/null 2>&1; then
    log_warn "gnome-shell binary not found in PATH; continuing installation."
    return 0
  fi
  local ver major
  ver="$(LC_ALL=C gnome-shell --version 2>/dev/null | awk '{print $3}' || true)"
  major="${ver%%.*}"
  if [[ -z "${major}" || ! "${major}" =~ ^[0-9]+$ ]]; then
    log_warn "Could not parse GNOME Shell version ('${ver}'); continuing."
    return 0
  fi
  log_info "Detected GNOME Shell ${ver} (major: ${major})"
  if (( major < 46 || major > 51 )); then
    if [[ "${FORCE_SHELL_VERSION}" -eq 1 ]]; then
      log_warn "GNOME Shell ${major} is outside tested range 46-51 (--force-shell-version active)."
    else
      log_err "GNOME Shell ${major} is outside supported range 46-51. Re-run with --force-shell-version to override."
      exit 1
    fi
  fi
}

extension_is_active() {
  local ext_uuid="$1"
  if ! command -v gnome-extensions >/dev/null 2>&1; then
    return 1
  fi
  local state
  state="$(LC_ALL=C gnome-extensions info "${ext_uuid}" 2>/dev/null | sed -n 's/^ *State: *//p' || true)"
  [[ "${state}" == "ENABLED" || "${state}" == "ACTIVE" || "${state}" == "INITIALIZED" ]]
}

handle_legacy_conflicts() {
  local detected=()
  if extension_is_active "${LEGACY_D2DL}"; then
    detected+=("${LEGACY_D2DL}")
  fi
  if extension_is_active "${LEGACY_DIP}"; then
    detected+=("${LEGACY_DIP}")
  fi

  if [[ "${#detected[@]}" -eq 0 ]]; then
    log_info "Conflict check: no active legacy extensions detected."
    return 0
  fi

  log_warn "Active legacy extension(s) detected: ${detected[*]}"
  log_warn "Running them concurrently with ${UUID} causes Main.overview.dash and Main.panel conflicts."

  local should_disable=0
  if [[ "${DISABLE_LEGACY}" -eq 1 ]]; then
    should_disable=1
  elif [[ "${DO_MIGRATE}" -eq 1 && "${ASSUME_YES}" -eq 1 ]]; then
    should_disable=1
  elif confirm "Disable legacy extension(s) (${detected[*]}) before enabling ${UUID}?"; then
    should_disable=1
  fi

  if [[ "${should_disable}" -eq 1 ]]; then
    local ext
    for ext in "${detected[@]}"; do
      if [[ "${DRY_RUN}" -eq 1 ]]; then
        log_info "[dry-run] Would run: gnome-extensions disable ${ext}"
      else
        log_info "Disabling legacy extension: ${ext}"
        gnome-extensions disable "${ext}" 2>/dev/null || true
      fi
    done
  else
    log_warn "Legacy extensions left enabled. Disable them manually before enabling ${UUID}:"
    local ext
    for ext in "${detected[@]}"; do
      log_warn "  gnome-extensions disable ${ext}"
    done
  fi
}

extract_zip_to_install_dir() {
  local zip_path="$1"
  if [[ ! -f "${zip_path}" ]]; then
    log_err "Extension archive not found: ${zip_path}"
    exit 1
  fi

  if [[ "${DRY_RUN}" -eq 1 ]]; then
    if command -v gnome-extensions >/dev/null 2>&1; then
      log_info "[dry-run] Would install via: gnome-extensions install --force ${zip_path}"
    else
      log_info "[dry-run] Would extract via python3 zipfile into: ${INSTALL_DIR}"
    fi
    return 0
  fi

  if command -v gnome-extensions >/dev/null 2>&1; then
    log_info "Installing archive with gnome-extensions install --force..."
    gnome-extensions install --force "${zip_path}"
  elif command -v python3 >/dev/null 2>&1; then
    log_info "gnome-extensions not found; extracting with python3 zipfile -> ${INSTALL_DIR}"
    rm -rf "${INSTALL_DIR}"
    mkdir -p "${INSTALL_DIR}"
    python3 -m zipfile -e "${zip_path}" "${INSTALL_DIR}"
  else
    log_err "Neither 'gnome-extensions' nor 'python3' is available to install ${zip_path}"
    exit 1
  fi

  # Ensure compiled GSettings schema is present and valid in INSTALL_DIR
  if [[ -d "${INSTALL_DIR}/schemas" && ! -f "${INSTALL_DIR}/schemas/gschemas.compiled" ]]; then
    if command -v glib-compile-schemas >/dev/null 2>&1; then
      log_info "Compiling GSettings schema in ${INSTALL_DIR}/schemas..."
      glib-compile-schemas --strict "${INSTALL_DIR}/schemas"
    else
      log_warn "glib-compile-schemas not found; extension requires precompiled gschemas.compiled."
    fi
  fi
}

prepare_local_zip() {
  local target="${LOCAL_TARGET:-$SCRIPT_DIR}"
  if [[ -f "${target}" && "${target}" == *.zip ]]; then
    ZIP_PATH="${target}"
    return 0
  fi

  if [[ -d "${target}" && -f "${target}/metadata.json" ]]; then
    local existing_zip="${target}/dist/${UUID}.shell-extension.zip"
    if [[ -x "${target}/tools/package.sh" ]]; then
      if [[ "${DRY_RUN}" -eq 1 ]]; then
        log_info "[dry-run] Would build local package from ${target} via tools/package.sh"
        ZIP_PATH="${existing_zip}"
        return 0
      fi
      log_info "Building local extension bundle from ${target}..."
      (cd "${target}" && ./tools/package.sh)
      ZIP_PATH="${existing_zip}"
      return 0
    fi
    log_err "Local directory ${target} is missing executable tools/package.sh"
    exit 1
  fi

  log_err "Invalid --local target: ${target} (expected .zip archive or repository directory)"
  exit 1
}

download_release_zip() {
  if ! command -v curl >/dev/null 2>&1; then
    log_err "curl is required to download GitHub releases. Use --local for offline installation."
    exit 1
  fi
  local tag="${RELEASE_VERSION}"
  local url=""
  if [[ -n "${tag}" ]]; then
    url="${REPO_URL}/releases/download/${tag}/${UUID}.shell-extension.zip"
  else
    url="${REPO_URL}/releases/latest/download/${UUID}.shell-extension.zip"
  fi

  TMP_DIR="$(mktemp -d)"
  local out_zip="${TMP_DIR}/${UUID}.shell-extension.zip"
  if [[ "${DRY_RUN}" -eq 1 ]]; then
    log_info "[dry-run] Would download: ${url} -> ${out_zip}"
    ZIP_PATH="${out_zip}"
    return 0
  fi

  log_info "Downloading release bundle from ${url}..."
  curl -fsSL "${url}" -o "${out_zip}"
  ZIP_PATH="${out_zip}"
}

run_migration() {
  local migrator="${SCRIPT_DIR}/tools/migrate-settings.py"
  if [[ ! -f "${migrator}" ]]; then
    log_warn "Migration tool not found at ${migrator}; skipping CLI migration."
    log_info "You can also run migration inside Preferences -> Advanced -> dconf Migration Assistant."
    return 0
  fi
  if ! command -v python3 >/dev/null 2>&1; then
    log_warn "python3 not found; skipping CLI migration."
    return 0
  fi
  if [[ "${DRY_RUN}" -eq 1 ]]; then
    log_info "[dry-run] Running migration preview:"
    python3 "${migrator}" --dry-run || true
  else
    log_info "Running non-destructive dconf migration..."
    python3 "${migrator}"
  fi
}

main() {
  parse_args "$@"

  log_info "Dash2Panel Dock Installer (${REPO_URL})"
  check_gnome_version

  # Default to local checkout if running inside repo and no --version requested
  if [[ "${USE_LOCAL}" -eq 0 && -z "${RELEASE_VERSION}" && -f "${SCRIPT_DIR}/metadata.json" && -x "${SCRIPT_DIR}/tools/package.sh" ]]; then
    USE_LOCAL=1
    LOCAL_TARGET="${SCRIPT_DIR}"
  fi

  ZIP_PATH=""
  if [[ "${USE_LOCAL}" -eq 1 ]]; then
    prepare_local_zip
  else
    download_release_zip
  fi

  handle_legacy_conflicts

  if [[ "${DRY_RUN}" -eq 1 ]]; then
    log_info "[dry-run] Target archive: ${ZIP_PATH}"
    log_info "[dry-run] Target directory: ${INSTALL_DIR}"
    if [[ "${DO_MIGRATE}" -eq 1 ]]; then
      run_migration
    fi
    log_info "[dry-run] Completed without making changes."
    exit 0
  fi

  extract_zip_to_install_dir "${ZIP_PATH}"

  if [[ "${DO_MIGRATE}" -eq 1 ]]; then
    run_migration
  fi

  if command -v gnome-extensions >/dev/null 2>&1; then
    log_info "Enabling ${UUID}..."
    if ! gnome-extensions enable "${UUID}" 2>/dev/null; then
      log_warn "Could not enable ${UUID} immediately (if newly installed on Wayland, log out and log back in, then run: gnome-extensions enable ${UUID})."
    fi
  fi

  log_info "Installation complete: ${INSTALL_DIR}"
  log_info "Documentation & issue tracker: ${REPO_URL}"
}

main "$@"
