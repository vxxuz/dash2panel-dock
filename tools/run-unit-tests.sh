#!/usr/bin/env bash
# Dash2Panel Dock — Centralized 8-Suite GJS Native Unit & Regression Test Runner
# Copyright (C) 2026 vxxuz and dash2panel-dock contributors
# SPDX-License-Identifier: GPL-3.0-or-later

set -Eeuo pipefail

readonly REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
readonly SUITES=(
  tests/compat_check.js
  tests/destroy_guard_check.js
  tests/panel_signal_cleanup_check.js
  tests/conflict_resolver_check.js
  tests/sa2_subsystems_check.js
  tests/sa3_panel_and_prefs_check.js
  tests/timer_check.js
  tests/window_tracker_check.js
)

if ! command -v gjs >/dev/null 2>&1; then
  printf '[d2pd-test] ERROR: gjs binary not found in PATH.\n' >&2
  exit 1
fi

readonly TOTAL_SUITES="${#SUITES[@]}"
printf '[d2pd-test] Starting L3 GJS Unit & Regression Suite — Total planned: %d suites\n' "${TOTAL_SUITES}"

passed_suites=0
failed_suites=0
total_ok=0
total_fail=0

cd "${REPO_ROOT}"

for suite in "${SUITES[@]}"; do
  if [[ ! -f "${suite}" ]]; then
    printf '[d2pd-test] FAIL  %s (file missing)\n' "${suite}" >&2
    failed_suites=$((failed_suites + 1))
    continue
  fi

  if ! grep -q 'System\.exit(' "${suite}"; then
    printf '[d2pd-test] FAIL  %s (missing mandatory System.exit enforcement)\n' "${suite}" >&2
    failed_suites=$((failed_suites + 1))
    continue
  fi

  printf '\n--- [%d/%d] gjs -m %s ---\n' "$((passed_suites + failed_suites + 1))" "${TOTAL_SUITES}" "${suite}"
  set +e
  output="$(gjs -m "${suite}" 2>&1)"
  rc=$?
  set -e

  printf '%s\n' "${output}"
  suite_ok="$(printf '%s\n' "${output}" | grep -c -E '^(ok  |\[PASS\])' || true)"
  suite_fail="$(printf '%s\n' "${output}" | grep -c -E '^(FAIL|\[FAIL\])' || true)"
  total_ok=$((total_ok + suite_ok))
  total_fail=$((total_fail + suite_fail))

  if [[ "${rc}" -eq 0 && "${suite_fail}" -eq 0 ]]; then
    passed_suites=$((passed_suites + 1))
    printf '[d2pd-test] PASS  %s (%d assertions passed)\n' "${suite}" "${suite_ok}"
  else
    failed_suites=$((failed_suites + 1))
    printf '[d2pd-test] FAIL  %s (exit=%d, ok=%d, fail=%d)\n' "${suite}" "${rc}" "${suite_ok}" "${suite_fail}" >&2
  fi
done

printf '\n[d2pd-test] SUMMARY: %d/%d suites PASSED (%d failed) | Assertions: %d passed, %d failed\n' \
  "${passed_suites}" "${TOTAL_SUITES}" "${failed_suites}" "${total_ok}" "${total_fail}"

if [[ "${failed_suites}" -ne 0 || "${total_fail}" -ne 0 ]]; then
  exit 1
fi
exit 0
