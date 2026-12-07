/*
 * Dash2Panel Dock — Timer Hardening Unit Test Suite (gjs -m)
 *
 * Original work Copyright (C) 2022-2026 icedman (dash2dock-lite)
 * Modified 2026 by vxxuz for dash2panel-dock (P0-07 shutdown subscriber clear,
 * P1-02 100ms loTimer debounce accuracy & GLib.Source.remove, TM-5 runSequence)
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

import { Timer } from '../timer.js';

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

const loop = new GLib.MainLoop(null, false);

let loggedErrors = 0;
let loggedPrefixOk = true;
GLib.log_set_writer_func((level, fields) => {
  const domain = fields.GLIB_DOMAIN
    ? new TextDecoder().decode(fields.GLIB_DOMAIN)
    : '';
  // Ignore unrelated GLib-GIO LowMemoryMonitor debug/info messages in GJS 1.90+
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
  if (!msg.startsWith('d2pd: timer check subscriber thrower')) {
    loggedPrefixOk = false;
    print(`unexpected log (${domain}): ${msg}`);
  }
  return GLib.LogWriterOutput.HANDLED;
});

// T1. Throwing subscriber must not kill the GLib source
const timer = new Timer('check');
timer.initialize(10);
let count = 0;
let throwsCount = 0;
timer.runLoop(
  () => {
    throwsCount++;
    throw new Error('expected test error');
  },
  10,
  'thrower'
);
timer.runLoop(() => {
  count++;
}, 10, 'counter');

// T2. runOnce fires exactly once and unsubscribes
let selfRemoved = 0;
timer.runOnce(() => {
  selfRemoved++;
}, 10, 'once');

// T3. Stale handle from an old Timer gets re-owned & fresh id
const oldTimer = new Timer('old');
oldTimer.initialize(10);
let staleRuns = 0;
let stale = oldTimer.runDebounced(() => {
  staleRuns++;
}, 10, 'stale');
oldTimer.shutdown();
// T6a. P0-07: shutdown() clears _subscribers & resets _paused
check(
  oldTimer._subscribers.length === 0 && !oldTimer.is_running() && !oldTimer._paused,
  'T6a P0-07 shutdown() empties _subscribers and stops timer'
);
const oldId = stale._id;
const other = timer.runLoop(() => {}, 1000, 'other');
stale = timer.runDebounced(stale);
check(
  stale._timer === timer && stale._id !== oldId && stale._id !== other._id,
  'T3 stale handle re-owned with unique fresh id'
);

// T4. runAnimation(handle) re-subscribes without duplicating
let animFrames = 0;
const anim = timer.runAnimation([
  {
    _duration: 30,
    _func: () => {
      animFrames++;
    },
  },
]);
const nSubs = timer._subscribers.length;
const reAnim = timer.runAnimation(anim);
check(
  reAnim._id === anim._id && timer._subscribers.length === nSubs,
  'T4 runAnimation(handle) re-subscribes without duplication'
);

// T5. P1-02 (B-24): _loTimer at 100ms fires 120ms debounce in <= 250ms
const loTimer = new Timer('lo-test');
loTimer.initialize(100);
const loStartUs = GLib.get_monotonic_time();
let loFiredMs = -1;
loTimer.runDebounced(
  () => {
    loFiredMs = Math.round((GLib.get_monotonic_time() - loStartUs) / 1000);
  },
  120,
  'debounce120'
);

// T7. TM-5: runSequence resets s._time = 0 (not -current.delay)
const seqTimer = new Timer('seq-test');
seqTimer.initialize(10);
const seqTimestamps = [];
const seqStartUs = GLib.get_monotonic_time();
seqTimer.runSequence([
  {
    delay: 30,
    func: () => {
      seqTimestamps.push(
        Math.round((GLib.get_monotonic_time() - seqStartUs) / 1000)
      );
    },
  },
  {
    delay: 30,
    func: () => {
      seqTimestamps.push(
        Math.round((GLib.get_monotonic_time() - seqStartUs) / 1000)
      );
    },
  },
]);

// T8. autoHibernate stops GLib source when idle
const hibTimer = new Timer('hib-test');
hibTimer.initialize(10);
hibTimer._hibernateWait = 40;
hibTimer.runOnce(() => {}, 10, 'quick');

// T9. stop() + restart with >1 live subscribers works cleanly with GLib.Source.remove
const t2 = new Timer('restart');
t2.initialize(10);
let t2count = 0;
t2.runLoop(() => {
  t2count++;
}, 10, 'a');
t2.stop();
t2.runLoop(() => {}, 10, 'b');
check(
  t2.is_running() && t2._subscribers.length === 2,
  'T9 stop() + subscribe restarts timer cleanly with >1 subscribers'
);

let countAt150 = 0;
GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
  countAt150 = count;
  return GLib.SOURCE_REMOVE;
});

GLib.timeout_add(GLib.PRIORITY_DEFAULT, 320, () => {
  check(
    throwsCount > 1 &&
      loggedErrors === throwsCount &&
      loggedPrefixOk &&
      count > countAt150 &&
      countAt150 > 0,
    `T1 exception isolation & d2pd prefix (throws=${throwsCount}, count=${countAt150}->${count})`
  );
  check(
    selfRemoved === 1 &&
      staleRuns === 1 &&
      !timer._subscribers.some((s) => s._id === stale._id),
    'T2 runOnce and stale debounce fired exactly once and unsubscribed'
  );
  check(animFrames > 0, `T4b runAnimation executed frames (${animFrames})`);
  check(
    loFiredMs >= 100 && loFiredMs <= 280,
    `T5 B-24 100ms loTimer fired 120ms debounce promptly (${loFiredMs}ms)`
  );
  check(
    seqTimestamps.length === 2 && seqTimestamps[1] - seqTimestamps[0] < 60,
    `T7 TM-5 runSequence spacing accurate (${seqTimestamps.join(', ')}ms)`
  );
  check(
    !hibTimer.is_running() && hibTimer._hibernating === true,
    'T8 autoHibernate stopped GLib source when subscriber list emptied'
  );
  check(t2count > 0, `T9b restarted timer ticked (${t2count})`);

  // T10. is_running() becomes false when source returns SOURCE_REMOVE and after shutdown()
  timer.onUpdate = () => false;
  GLib.timeout_add(GLib.PRIORITY_DEFAULT, 50, () => {
    const stoppedAfterReturn = !timer.is_running();
    timer.shutdown();
    loTimer.shutdown();
    seqTimer.shutdown();
    hibTimer.shutdown();
    t2.shutdown();
    check(
      stoppedAfterReturn &&
        !timer.is_running() &&
        timer._subscribers.length === 0 &&
        t2._subscribers.length === 0,
      'T10 is_running() false after source termination and shutdown()'
    );
    loop.quit();
    return GLib.SOURCE_REMOVE;
  });
  return GLib.SOURCE_REMOVE;
});

GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 4, () => {
  print('FAIL timeout');
  failures++;
  loop.quit();
  return GLib.SOURCE_REMOVE;
});

loop.run();
print(
  `timer_check: ${passed}/${passed + failures} checks passed (${failures} failed)`
);
System.exit(failures ? 1 : 0);
