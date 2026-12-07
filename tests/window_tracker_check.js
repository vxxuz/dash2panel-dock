/*
 * Dash2Panel Dock — WindowTracker Unit Test Suite (gjs -m)
 *
 * Original work Copyright (C) 2022-2026 icedman (dash2dock-lite)
 * Modified 2026 by vxxuz for dash2panel-dock (d2pd prefix, _destroyed guard)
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
import System from 'system';

import { WindowTracker } from '../windowTracker.js';

let passed = 0;
let failures = 0;

function check(cond, msg) {
  print(`${cond ? 'ok  ' : 'FAIL'} ${msg}`);
  if (cond) {
    passed++;
  } else {
    failures++;
  }
}

let loggedErrors = 0;
let loggedPrefixOk = true;
GLib.log_set_writer_func((level, fields) => {
  const domain = fields.GLIB_DOMAIN
    ? new TextDecoder().decode(fields.GLIB_DOMAIN)
    : '';
  if (
    domain &&
    domain !== 'Gjs-Console' &&
    domain !== 'Gjs' &&
    (level & (GLib.LogLevelFlags.LEVEL_DEBUG | GLib.LogLevelFlags.LEVEL_INFO)) !== 0
  ) {
    return GLib.LogWriterOutput.HANDLED;
  }
  const msg = new TextDecoder().decode(fields.MESSAGE ?? new Uint8Array());
  loggedErrors++;
  if (!msg.startsWith('d2pd: window tracker untrack')) {
    loggedPrefixOk = false;
    print(`unexpected log (${domain}): ${msg}`);
  }
  return GLib.LogWriterOutput.HANDLED;
});

class FakeWindow {
  constructor(name) {
    this.name = name;
    this.handlers = new Map();
    this.connectCalls = 0;
    this.throwOnDisconnect = false;
  }

  connectObject(...args) {
    const owner = args.pop();
    const list = this.handlers.get(owner) ?? [];
    for (let i = 0; i < args.length; i += 2) {
      list.push([args[i], args[i + 1]]);
    }
    this.handlers.set(owner, list);
    this.connectCalls++;
  }

  disconnectObject(owner) {
    if (this.throwOnDisconnect) {
      throw new Error('expected test error');
    }
    this.handlers.delete(owner);
  }

  emit(signal) {
    for (const list of [...this.handlers.values()]) {
      for (const [s, cb] of list) {
        if (s === signal) {
          cb();
        }
      }
    }
  }

  get connectionCount() {
    let n = 0;
    for (const list of this.handlers.values()) {
      n += list.length;
    }
    return n;
  }
}

let changes = 0;
const tracker = new WindowTracker(() => {
  changes++;
});
const a = new FakeWindow('a');
const b = new FakeWindow('b');

// 1. track() is idempotent
tracker.track(a);
tracker.track(a);
tracker.track(a);
check(a.connectCalls === 1, 'T1 track(a) x3 connects once');

// 2. Exact 3 signals connected
check(
  a.connectionCount === 3 &&
    JSON.stringify([...a.handlers.get(tracker)].map(([s]) => s).sort()) ===
      JSON.stringify(['position-changed', 'size-changed', 'unmanaged']),
  'T2 connects exact 3 signals: position-changed, size-changed, unmanaged'
);

// 3. Zero expandos written on window & null ignored
tracker.track(null);
check(
  Object.keys(a).every((k) =>
    ['name', 'handlers', 'connectCalls', 'throwOnDisconnect'].includes(k)
  ) && tracker.size === 1,
  'T3 zero expandos written on Meta.Window and track(null) ignored'
);

// 4. Shared multi-dock tracking & change propagation
a.emit('position-changed');
a.emit('size-changed');
tracker.track(b);
tracker.track(b);
check(
  changes === 2 && b.connectCalls === 1 && tracker.size === 2,
  'T4 position/size signals fire onChange and multi-dock tracking shares 1 connection'
);

// 5. unmanaged releases window & allows re-tracking
b.emit('unmanaged');
const droppedOnUnmanaged = b.connectionCount === 0 && tracker.size === 1;
b.emit('position-changed');
tracker.track(b);
check(
  droppedOnUnmanaged && changes === 2 && b.connectCalls === 2 && tracker.size === 2,
  'T5 unmanaged auto-untracks window and allows clean re-tracking'
);

// 6. untrack() is idempotent
tracker.untrack(b);
tracker.untrack(b);
check(
  b.connectionCount === 0 && tracker.size === 1,
  'T6 untrack() x2 is idempotent'
);

// 7. clear() disconnects all while keeping tracker reusable
tracker.track(b);
tracker.clear();
const clearedAll =
  a.connectionCount === 0 && b.connectionCount === 0 && tracker.size === 0;
tracker.track(a);
check(
  clearedAll && a.connectionCount === 3 && tracker.size === 1,
  'T7 clear() disconnects all windows and remains reusable'
);

// 8. disconnect errors logged with d2pd: prefix + destroy() disables track() & late callbacks
const c = new FakeWindow('c');
tracker.track(c);
c.throwOnDisconnect = true;
tracker.untrack(c);
const errorHandled =
  loggedErrors === 1 && loggedPrefixOk && tracker.size === 1;

// Capture a stale handler reference to verify _destroyed guard inside callback
const capturedCallbacks = [...(a.handlers.get(tracker) ?? [])];
tracker.destroy();
const destroyedClean = a.connectionCount === 0 && tracker.size === 0;
tracker.track(a);
const trackAfterDestroyNoop = a.connectionCount === 0 && tracker.size === 0;
// Invoke captured callback after destroy() to prove _destroyed guard suppresses it
capturedCallbacks.forEach(([sig, cb]) => {
  if (sig === 'position-changed') cb();
});
check(
  errorHandled && destroyedClean && trackAfterDestroyNoop && changes === 2,
  'T8 d2pd error logging, destroy() cleanup, post-destroy no-op, and late callback guard'
);

print(
  `window_tracker_check: ${passed}/${passed + failures} checks passed (${failures} failed)`
);
System.exit(failures ? 1 : 0);
