#!/usr/bin/env bash
# Dash2Panel Dock — Headless GNOME Shell 3-Profile Smoke & Strict Leak Gate
# Original work Copyright (C) 2022-2026 icedman (dash2dock-lite)
# Modified 2026 by vxxuz for dash2panel-dock
# SPDX-License-Identifier: GPL-3.0-or-later
#
# Usage:
#   ./tools/smoke-shell.sh [TOGGLES]
#   ./tools/smoke-shell.sh --all-profiles [TOGGLES]
#
# Env:
#   D2PD_SMOKE_LOG           Shell log path (default /tmp/d2pd-smoke.log)
#   D2PD_SMOKE_BASELINE      Known error signatures (default tests/smoke-baseline.txt)
#   D2PD_SMOKE_UPDATE=1      Overwrite baseline with this run's signatures
#   D2PD_SMOKE_REAL_DCONF=1  Use real dconf instead of isolated memory backend
#   D2PD_PROBE               Passed to shell (default 1)
#   D2PD_SMOKE_SETTLE        Seconds after each enable (default 2)
#   D2PD_SMOKE_SETTINGS      'key=value ...' applied by probe.js on each enable
#   D2PD_SMOKE_STRICT_LEAKS=1  Fail on any non-stage after-disable delta != 0,
#                              probe line count mismatch, or shutdown criticals > 0

set -Eeuo pipefail

readonly UUID="dash2panel-dock@vxxuz.github.com"
readonly SCRIPT_PATH="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"
readonly REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ "${1:-}" == "--all-profiles" ]]; then
  shift
  toggles="${1:-5}"
  printf '[d2pd-smoke] Starting 3-profile headless smoke matrix (%s toggles/profile)\n' "${toggles}"
  profiles=(
    "Profile-A-Dock-Only|dock-enabled=true panel-enabled=false"
    "Profile-B-Panel-Only|dock-enabled=false panel-enabled=true panel-move-date=true panel-show-activities=false panel-show-label=true"
    "Profile-C-Dual-Default|dock-enabled=true panel-enabled=true panel-show-running=true autohide-dash=true"
  )
  passed=0
  failed=0
  for entry in "${profiles[@]}"; do
    pname="${entry%%|*}"
    psettings="${entry#*|}"
    printf '\n=== [d2pd-smoke] %s (%s) ===\n' "${pname}" "${psettings}"
    if D2PD_SMOKE_SETTINGS="${psettings}" \
       D2PD_SMOKE_LOG="${D2PD_SMOKE_LOG:-/tmp/d2pd-smoke}-${pname}.log" \
       "${SCRIPT_PATH}" "${toggles}"; then
      passed=$((passed + 1))
    else
      failed=$((failed + 1))
    fi
  done
  printf '\n[d2pd-smoke] MATRIX SUMMARY: %d/3 profiles PASSED (%d failed)\n' "${passed}" "${failed}"
  [[ "${failed}" -eq 0 ]]
  exit $?
fi

TOGGLES="${1:-5}"
LOG="${D2PD_SMOKE_LOG:-/tmp/d2pd-smoke.log}"
BASELINE="${D2PD_SMOKE_BASELINE:-${REPO}/tests/smoke-baseline.txt}"
FLAG="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/gnome-shell-disable-extensions"

if [[ -z "${D2PD_SMOKE_INNER:-}" ]]; then
  rm -f "${FLAG}"
  D2PD_SMOKE_INNER=1 exec dbus-run-session -- "${SCRIPT_PATH}" "${TOGGLES}" 2>"${LOG}.bus"
fi

: >"${LOG}"
if [[ "${D2PD_SMOKE_REAL_DCONF:-0}" == "1" ]]; then
  printf 'mode: real dconf\n'
  BACKEND="dconf"
else
  printf 'mode: isolated (memory GSettings, only %s)\n' "${UUID}"
  BACKEND="memory"
fi

PROBE="${D2PD_PROBE:-1}"
SETTLE="${D2PD_SMOKE_SETTLE:-2}"
SETTINGS=""
if [[ -n "${D2PD_SMOKE_SETTINGS:-}" ]]; then
  if [[ "${BACKEND}" != "memory" ]]; then
    printf 'note: D2PD_SMOKE_SETTINGS ignored with real dconf\n'
  elif [[ "${PROBE}" != "1" ]]; then
    printf 'note: D2PD_SMOKE_SETTINGS ignored without D2PD_PROBE=1\n'
  else
    SETTINGS="${D2PD_SMOKE_SETTINGS}"
    printf 'smoke settings: %s\n' "${SETTINGS}"
  fi
fi

D2PD_PROBE="${PROBE}" D2PD_SMOKE_SETTINGS="${SETTINGS}" GSETTINGS_BACKEND="${BACKEND}" \
  MUTTER_DEBUG_DUMMY_MODE_SPECS=1200x800 \
  gnome-shell --headless --no-x11 --virtual-monitor 1200x800 >>"${LOG}" 2>&1 &
SHELL_PID=$!

cleanup() {
  if [[ "${BACKEND}" == "dconf" ]]; then
    gnome-extensions enable "${UUID}" >/dev/null 2>&1 || true
  fi
  kill "${SHELL_PID}" 2>/dev/null || true
  wait "${SHELL_PID}" 2>/dev/null || true
  rm -f "${FLAG}"
}
trap cleanup EXIT INT TERM

state() {
  LC_ALL=C gnome-extensions info "${UUID}" 2>/dev/null | sed -n 's/^ *State: *//p' || true
}

wait_toggle() {
  local cmd="$1" target="$2" tnum="$3"
  gnome-extensions "${cmd}" "${UUID}" || true
  local attempt=0 step s
  while (( attempt < 2 )); do
    step=0
    while (( step < 20 )); do
      s="$(state)"
      if [[ "${target}" == "ACTIVE" ]]; then
        [[ "${s}" == "ACTIVE" ]] && return 0
      else
        [[ -n "${s}" && "${s}" != "ACTIVE" ]] && return 0
      fi
      sleep 0.25
      step=$((step + 1))
    done
    attempt=$((attempt + 1))
    if (( attempt < 2 )); then
      gnome-extensions "${cmd}" "${UUID}" || true
    fi
  done

  printf 'FAIL: %s not applied (toggle %s)\n' "${cmd}" "${tnum}"
  RESULT=1
  return 1
}

# Wait for GNOME Shell D-Bus Extensions API (up to 30 s)
i=0
until gnome-extensions list >/dev/null 2>&1; do
  i=$((i + 1))
  if (( i > 60 )) || ! kill -0 "${SHELL_PID}" 2>/dev/null; then
    printf 'FAIL: gnome-shell did not start (see %s)\n' "${LOG}"
    if [[ -f "${LOG}" ]]; then
      printf '--- last 60 lines of %s ---\n' "${LOG}"
      tail -n 60 "${LOG}" || true
    fi
    exit 2
  fi
  sleep 0.5
done

RESULT=0
if [[ "${BACKEND}" == "memory" ]]; then
  gnome-extensions enable "${UUID}" || true
fi
sleep "${SETTLE}"
S="$(state)"
printf 'initial state: %s\n' "${S}"
if [[ "${S}" != "ACTIVE" ]]; then
  printf 'FAIL: extension not ACTIVE after startup\n'
  RESULT=1
fi

n=1
while (( n <= TOGGLES )); do
  wait_toggle disable NOT_ACTIVE "${n}" || true
  wait_toggle enable ACTIVE "${n}" || true
  sleep "${SETTLE}"
  n=$((n + 1))
done

sleep 2
S="$(state)"
printf 'state after %s toggles: %s\n' "${TOGGLES}" "${S}"
if [[ "${S}" != "ACTIVE" ]]; then
  printf 'FAIL: extension not ACTIVE after toggling\n'
  RESULT=1
fi

alive() {
  [[ -r "/proc/$1/status" ]] && ! grep -q '^State:[[:space:]]*Z' "/proc/$1/status"
}
if ! alive "${SHELL_PID}"; then
  printf 'FAIL: gnome-shell died\n'
  RESULT=1
fi

if [[ "${BACKEND}" == "dconf" ]]; then
  gnome-extensions enable "${UUID}" >/dev/null 2>&1 || true
fi
MARK='d2pd-smoke: stopping shell'
printf '%s\n' "${MARK}" >>"${LOG}"
kill -TERM "${SHELL_PID}" 2>/dev/null || true
i=0
while alive "${SHELL_PID}" && (( i < 20 )); do
  sleep 0.5
  i=$((i + 1))
done
if alive "${SHELL_PID}"; then
  printf 'note: gnome-shell ignored SIGTERM for 10 s; killing\n'
  kill -KILL "${SHELL_PID}" 2>/dev/null || true
fi
wait "${SHELL_PID}" 2>/dev/null || true

runlog() { sed "/^${MARK}\$/,\$d" "${LOG}"; }
downlog() { sed -n "/^${MARK}\$/,\$p" "${LOG}"; }

SHUTDOWN_CRIT="$(downlog | grep -c -E 'CRITICAL|sweeping phase of GC' || true)"
SWEEP="$(downlog | grep -c 'sweeping phase of GC' || true)"
printf 'shutdown criticals: %s (sweeping phase of GC: %s)\n' "${SHUTDOWN_CRIT}" "${SWEEP}"
if [[ "${D2PD_SMOKE_STRICT_LEAKS:-0}" == "1" ]] && (( SHUTDOWN_CRIT > 0 )); then
  printf 'FAIL: shutdown criticals > 0 (D2PD_SMOKE_STRICT_LEAKS=1)\n'
  RESULT=1
fi

ENABLED="$(grep -c -E 'dash2panel-dock enabled|d2pd: enabled' "${LOG}" || true)"
DISABLED="$(grep -c -E 'dash2panel-dock disabled|d2pd: disabled' "${LOG}" || true)"
printf 'enable/disable messages: %s/%s (expect %d/%s)\n' "${ENABLED}" "${DISABLED}" "$((TOGGLES + 1))" "${TOGGLES}"

probe_table() {
  local phase="$1"
  sed -n 's/.*d2pd-probe //p' "${LOG}" | grep -F "\"phase\":\"${phase}\"" | awk '
  {
    line = $0
    gsub(/[{}"]/, "", line)
    n = split(line, kv, ",")
    row = ""
    c = 0
    for (i = 1; i <= n; i++) {
      split(kv[i], p, ":")
      if (p[1] == "phase") continue
      c++
      if (NR == 1) {
        keys[++nk] = p[1]; first[p[1]] = p[2]
        fmt[nk] = "%" (length(p[1]) < 9 ? 9 : length(p[1]) + 1) "s"
      }
      last[p[1]] = p[2]
      row = row sprintf(fmt[c], p[2])
    }
    if (NR == 1) {
      hdr = ""
      for (k = 1; k <= nk; k++) hdr = hdr sprintf(fmt[k], keys[k])
      print "    #  " hdr
    }
    printf "    %-3d%s\n", NR, row
  }
  END {
    if (NR == 0) { print "    (no probe lines)"; exit 0 }
    row = ""
    bad = 0
    for (k = 1; k <= nk; k++) {
      d = last[keys[k]] - first[keys[k]]
      if (keys[k] != "stage" && d != 0) bad = 1
      row = row sprintf(fmt[k], (d > 0 ? "+" : "") d)
    }
    print "  delta" row
    exit bad
  }'
}

if [[ "${PROBE}" == "1" ]]; then
  PE="$(grep -c 'd2pd-probe .*"phase":"after-enable"' "${LOG}" || true)"
  PD="$(grep -c 'd2pd-probe .*"phase":"after-disable"' "${LOG}" || true)"
  printf 'probe lines after-enable/after-disable: %s/%s (expect %d/%s)\n' "${PE}" "${PD}" "$((TOGGLES + 1))" "${TOGGLES}"
  if [[ "${D2PD_SMOKE_STRICT_LEAKS:-0}" == "1" ]] && { (( PE != TOGGLES + 1 )) || (( PD != TOGGLES )); }; then
    printf 'FAIL: probe line counts != expected (D2PD_SMOKE_STRICT_LEAKS=1)\n'
    RESULT=1
  fi
  printf 'probe after-enable:\n'
  probe_table after-enable || true
  printf 'probe after-disable (leak deltas first->last):\n'
  if ! probe_table after-disable; then
    if [[ "${D2PD_SMOKE_STRICT_LEAKS:-0}" == "1" ]]; then
      printf 'FAIL: probe after-disable deltas != 0 (D2PD_SMOKE_STRICT_LEAKS=1)\n'
      RESULT=1
    else
      printf 'note: probe deltas != 0 (not failing without D2PD_SMOKE_STRICT_LEAKS=1)\n'
    fi
  fi
fi

SIG="${LOG}.sig"
{
  runlog | grep -E 'JS ERROR|JS WARNING|had error|unable to layout|(GLib-GObject|Gjs|Clutter|St|GLib)-(CRITICAL|WARNING)|TypeError|ReferenceError|extensions/' || true
  downlog | grep -E 'JS ERROR|JS WARNING|TypeError|ReferenceError' | grep -v 'CRITICAL' || true
} |
  grep -v -E 'cogl_|GnomeDesktop|portal|transient scope' |
  sed -E 's/\((gnome-shell|process):[0-9]+\)//; s/[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]+//; s/[0-9]+/N/g; s/^[: ]+//' |
  sort -u >"${SIG}" || true

if [[ "${D2PD_SMOKE_UPDATE:-0}" == "1" ]]; then
  cp "${SIG}" "${BASELINE}"
  printf 'baseline updated: %s (%s signatures)\n' "${BASELINE}" "$(wc -l <"${SIG}")"
elif [[ -f "${BASELINE}" ]]; then
  NEW="$(comm -23 "${SIG}" "${BASELINE}" || true)"
  GONE="$(comm -13 "${SIG}" "${BASELINE}" || true)"
  if [[ -n "${NEW}" ]]; then
    printf 'NEW error signatures (regression):\n'
    printf '%s\n' "${NEW}" | sed 's/^/  + /'
    RESULT=1
  fi
  if [[ -n "${GONE}" ]]; then
    printf 'baseline signatures no longer seen:\n'
    printf '%s\n' "${GONE}" | sed 's/^/  - /'
  fi
  if [[ -z "${NEW}" ]]; then
    printf 'no new error signatures (%s known)\n' "$(wc -l <"${SIG}")"
  fi
else
  printf 'no baseline at %s; signatures this run:\n' "${BASELINE}"
  sed 's/^/  ? /' "${SIG}"
fi

if [[ "${RESULT}" -eq 0 ]]; then
  printf 'SMOKE: PASS\n'
else
  printf 'SMOKE: FAIL (log: %s)\n' "${LOG}"
fi
exit "${RESULT}"
