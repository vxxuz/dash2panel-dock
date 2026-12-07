/*
 * Dash2Panel Dock — Runtime Self-Test & Diagnostics Runner
 *
 * Original work Copyright (C) 2022-2026 icedman (dash2dock-lite)
 * Modified 2026 by vxxuz for dash2panel-dock (GNOME Shell 46-51 unification,
 * ESLint 9 no-var compliance, Panel-Only null-safety, dump-timers/dump-owners)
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

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { getPointer, warpPointer } from './utils.js';

const logDiag = (msg) => {
  console.log(`d2pd: diagnostics ${msg}`);
  if (Main.lookingGlass && Main.lookingGlass.isOpen) {
    Main.lookingGlass.close();
  }
};

function getPrimaryDock(extension) {
  if (!extension) return null;
  return extension.dock ?? extension.docks?.[0] ?? null;
}

function addMessage(seqs, msg, delay) {
  seqs.push({
    func: () => logDiag(msg),
    delay,
  });
}

function addMovePointer(seqs, x, y, delay, ext) {
  seqs.push({
    x,
    y,
    func: (t) => {
      const p = getPointer();
      warpPointer(p, t.x, t.y, ext);
    },
    delay,
  });

  seqs.push({
    x,
    y,
    func: () => {
      ext.simulated_pointer = null;
    },
    delay: 5,
  });
}

function addSlidePointer(seqs, ext, { x, y, x2, y2, intervals, delay }) {
  const dd = delay / intervals;
  const dx = (x2 - x) / intervals;
  const dy = (y2 - y) / intervals;
  let curX = x;
  let curY = y;

  for (let i = 0; i < intervals; i++) {
    seqs.push({
      x: curX,
      y: curY,
      func: (t) => {
        const p = getPointer();
        warpPointer(p, t.x, t.y, ext);
      },
      delay: dd,
    });
    curX += dx;
    curY += dy;
  }

  seqs.push({
    x: curX,
    y: curY,
    func: () => {
      ext.simulated_pointer = null;
    },
    delay: 5,
  });
}

function addTestValues(seqs, extension, settings, name, value, values) {
  const k = settings.getKey(name);
  const testValues = k?.test?.values ?? values;

  testValues.forEach((c) => {
    seqs.push({
      func: () => {
        settings.setValue(name, c);
      },
      delay: 1000,
    });

    const dock = getPrimaryDock(extension);
    if (k?.test && dock) {
      const x = dock.position?.x ?? dock.x ?? 0;
      const y = dock.position?.y ?? dock.y ?? 0;
      const w = dock.width ?? 0;
      const h = dock.height ?? 0;
      switch (k.test.pointer) {
        case 'slide-through':
          addSlidePointer(seqs, extension, {
            x,
            y: y + h / 2,
            x2: x + w,
            y2: y + h / 2,
            intervals: 20,
            delay: 1.0,
          });
          addMovePointer(seqs, 0, 0, 0.5, extension);
          break;
        default:
          break;
      }
    }
  });

  seqs.push({
    func: () => {
      settings.setValue(name, value);
    },
    delay: 500,
  });
}

function addBooleanTest(seqs, extension, settings, name, value) {
  addTestValues(seqs, extension, settings, name, value, [true, false, true]);
}

function addScaleTest(seqs, extension, settings, name, value) {
  addTestValues(
    seqs,
    extension,
    settings,
    name,
    value,
    [0, 0.125, 0.25, 0.5, 0.75, 1]
  );
}

function addColorTest(seqs, extension, settings, name, value) {
  const colors = [
    [0, 0, 0, 0],
    [0, 0, 0, 0.5],
    [0, 0, 0, 1],
    [1, 1, 1, 0.5],
    [1, 1, 1, 1],
    [1, 0, 1, 0.5],
    [1, 0, 1, 1],
  ];
  addTestValues(seqs, extension, settings, name, value, colors);
}

function addDropdownTest(seqs, extension, settings, name, value) {
  addTestValues(seqs, extension, settings, name, value, [0, 1, 2, 3]);
}

function addMotionTests(seqs, extension, settings) {
  const dock = getPrimaryDock(extension);
  if (!dock) {
    addMessage(seqs, 'skip motion tests (dock surface disabled)', 0);
    return;
  }

  const anim = settings.getValue('animate-icons');
  const hide = settings.getValue('autohide-dash');

  addMessage(seqs, 'begin motion tests', 0);
  seqs.push({
    func: () => {
      settings.setValue('animate-icons', true);
      settings.setValue('autohide-dash', false);
    },
    delay: 500,
  });

  addMovePointer(seqs, 0, 0, 0.5, extension);

  const x = dock.position?.x ?? dock.x ?? 0;
  const y = dock.position?.y ?? dock.y ?? 0;
  const w = dock.width ?? 0;
  const h = dock.height ?? 0;
  const addDockSweep = (returnY) => {
    addSlidePointer(seqs, extension, {
      x,
      y: y + h / 2,
      x2: x + w,
      y2: y + h / 2,
      intervals: 40,
      delay: 1.8,
    });
    addSlidePointer(seqs, extension, {
      x: x + w,
      y: returnY,
      x2: x,
      y2: returnY,
      intervals: 40,
      delay: 1.8,
    });
    addMovePointer(seqs, 0, 0, 0.5, extension);
  };

  addDockSweep(y + h / 2);

  seqs.push({
    func: () => {
      settings.setValue('animate-icons', true);
      settings.setValue('autohide-dash', true);
    },
    delay: 1000,
  });

  addMovePointer(seqs, 0, 0, 1, extension);
  addDockSweep(y + h);

  seqs.push({
    func: () => {
      settings.setValue('animate-icons', anim);
      settings.setValue('autohide-dash', hide);
    },
    delay: 500,
  });

  seqs.push({
    func: () => {
      extension.simulated_pointer = null;
    },
    delay: 500,
  });

  addMessage(seqs, 'motion tests done', 0);
}

function addPreferenceTests(seqs, extension, settings) {
  addMessage(seqs, 'begin preference tests', 0);

  const keys = settings.keys();
  Object.keys(keys).forEach((name) => {
    const k = keys[name];
    if (!k) return;
    k._value = k.value;

    addMessage(seqs, `${k.name} ${k.value}`, 0);
    switch (k.widget_type) {
      case 'switch':
        addBooleanTest(seqs, extension, settings, k.name, k.value);
        break;
      case 'scale':
        addScaleTest(seqs, extension, settings, k.name, k.value);
        break;
      case 'color':
        addColorTest(seqs, extension, settings, k.name, k.value);
        break;
      case 'dropdown':
        addDropdownTest(seqs, extension, settings, k.name, k.value);
        break;
      default:
        break;
    }
  });

  addMessage(seqs, 'preference tests done', 0);
}

export const dumpTimers = (extension) => {
  if (!extension) return;
  const timers = [
    extension._timer,
    extension._hiTimer,
    extension._loTimer,
    extension._diagnosticTimer,
  ];
  timers.forEach((timer) => {
    if (!timer) return;
    logDiag(
      `timer=${timer._name ?? 'unnamed'} running=${timer.is_running()} subscribers=[${timer.subscriberNames().join(',')}]`
    );
    timer.dumpSubscribers();
  });
};

export const dumpOwners = (extension) => {
  if (!extension) return;
  const summary = {
    dockEnabled: Boolean(extension.dock_enabled),
    panelEnabled: Boolean(extension.panel_enabled),
    docksCount: extension.docks?.length ?? 0,
    overviewDashPolicy: extension._overviewDashOwner?.getState?.() ?? null,
    panelOwnerMounted: extension._panelOwner?.isMounted?.() ?? false,
  };
  logDiag(`owners=${JSON.stringify(summary)}`);
};

export const runTests = (extension, settings) => {
  if (!extension?._diagnosticTimer || !settings) {
    logDiag('cannot run tests: diagnostic timer or settings unavailable');
    return;
  }
  const seqs = [];
  addMotionTests(seqs, extension, settings);
  addPreferenceTests(seqs, extension, settings);
  extension._diagnosticTimer.runSequence(seqs);
};
