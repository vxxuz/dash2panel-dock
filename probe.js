/*
 * Dash2Panel Dock — Lifecycle & Actor Leak Instrumentation Probe
 *
 * Derived from:
 *   - dash2dock-lite, Copyright (C) 2022-2026 icedman
 * Unified and modified 2026 by vxxuz for dash2panel-dock
 * (D2PD_PROBE / D2PD_SMOKE_SETTINGS namespace, panelDashMounted & livePanelDash metrics)
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

'use strict';

import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const STATUS_AREA_ROLE = 'dash2panel-dock-panel';

// Live instance counts: stage walks cannot see actors that were unparented
// but never destroyed. Always counted with negligible integer overhead.
const liveCounts = {};

export function live(kind, delta) {
  liveCounts[kind] = (liveCounts[kind] ?? 0) + delta;
}

export function getLiveCounts() {
  return { ...liveCounts };
}

// Smoke-only settings hook: D2PD_SMOKE_SETTINGS='key=value key=value', values
// in GVariant text format (strings quoted). Active only with D2PD_PROBE=1 and
// the in-memory GSettings backend so it can never mutate the user's dconf.
export function applySmokeSettings(settings) {
  if (
    GLib.getenv('D2PD_PROBE') !== '1' ||
    GLib.getenv('GSETTINGS_BACKEND') !== 'memory'
  ) {
    return;
  }

  const spec = (GLib.getenv('D2PD_SMOKE_SETTINGS') ?? '').trim();
  if (!spec) {
    return;
  }

  const applied = [];
  for (const pair of spec.split(/\s+/)) {
    try {
      const eq = pair.indexOf('=');
      if (eq < 1) {
        throw new Error(`malformed '${pair}' (want key=value)`);
      }
      const key = pair.slice(0, eq);
      if (!settings.settings_schema.has_key(key)) {
        throw new Error(`unknown key '${key}'`);
      }
      const type = settings.settings_schema.get_key(key).get_value_type();
      const value = GLib.Variant.parse(type, pair.slice(eq + 1), null, null);
      if (!settings.get_value(key).equal(value)) {
        settings.set_value(key, value);
      }
      applied.push(`${key}=${value.print(false)}`);
    } catch (e) {
      console.error('d2pd: probe settings', e);
    }
  }
  console.log('d2pd-probe settings applied: ' + applied.join(' '));
}

// Dev/CI leak & regression probe. Zero-overhead no-op unless D2PD_PROBE=1.
export function probe(ext, phase, timers) {
  if (GLib.getenv('D2PD_PROBE') !== '1') {
    return;
  }

  try {
    const resolvedTimers = timers ?? {
      loop: ext?._timer,
      hi: ext?._hiTimer,
      lo: ext?._loTimer,
    };

    let stage = 0;
    let dashes = 0;
    const stack = [global.stage];
    while (stack.length) {
      const actor = stack.pop();
      for (
        let child = actor.get_first_child();
        child;
        child = child.get_next_sibling()
      ) {
        stage++;
        if (child.constructor?.name === 'Dash') {
          dashes++;
        }
        stack.push(child);
      }
    }

    const subscribers = (timer) => timer?._subscribers?.length ?? 0;
    const panelDashMounted =
      ext?._panelOwner?.isMounted?.() ||
      Boolean(Main.panel?.statusArea?.[STATUS_AREA_ROLE])
        ? 1
        : 0;

    console.log(
      'd2pd-probe ' +
        JSON.stringify({
          phase,
          uiGroup: Main.uiGroup.get_n_children(),
          stage,
          dashes,
          docks: ext?.docks?.length ?? 0,
          panelDashMounted,
          hi: subscribers(resolvedTimers.hi),
          lo: subscribers(resolvedTimers.lo),
          loop: subscribers(resolvedTimers.loop),
          liveDock: liveCounts.dock ?? 0,
          liveDash: liveCounts.dash ?? 0,
          livePanelDash: liveCounts.panelDash ?? 0,
          liveAnimator: liveCounts.animator ?? 0,
        })
    );
  } catch (e) {
    console.error('d2pd: probe', e);
  }
}
