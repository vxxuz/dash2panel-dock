/*
 * Dash2Panel Dock — SA2 Subsystems P0/P1 Unit & Regression Suite (gjs -m)
 *
 * Copyright (C) 2026 vxxuz and dash2panel-dock contributors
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
import Gio from 'gi://Gio';
import System from 'system';

import {
  buildFileExplorerArgv,
  buildOpenArgv,
  tempPath,
  isOverlapRect,
  isInRect,
} from '../utils.js';
import { Vector } from '../vector.js';
import { Drawing } from '../drawing.js';
import { MonitorsConfig } from '../monitors.js';
import { Timer } from '../timer.js';
import {
  computePressureSenseArea,
  isTopEdgePressureTriggered,
  AutoHide,
} from '../dock/autohide.js';
import {
  getScale,
  accumulateBounceFlag,
  computeSlideOutTarget,
  Animator,
} from '../dock/animator.js';
import { Integrations } from '../dock/integrations.js';
import {
  computeDockBorderStyle,
  buildDockStyles,
  formatHex,
} from '../dock/style.js';
import { resolveClockStyle } from '../dock/widgets/clock.js';
import {
  resolveCalendarStyle,
  formatWeekday,
} from '../dock/widgets/calendar.js';
import { arraysEqual } from '../dock/widgets/dot.js';
import {
  getShaderSource,
  compileShaderWithGuard,
} from '../dock/effects/colorShaderEffect.js';
import {
  Linear,
  Bounce,
  QuadraticEaseOut,
  CubicEaseOut,
} from '../dock/effects/easing.js';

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

// Suppress expected test warnings from compileShaderWithGuard failure test
let warnedCount = 0;
GLib.log_set_writer_func((_level, fields) => {
  const msg = new TextDecoder().decode(fields.MESSAGE ?? new Uint8Array());
  if (msg.includes('d2pd: shader compile failed')) {
    warnedCount++;
  }
  return GLib.LogWriterOutput.HANDLED;
});

// =========================================================================
// GROUP 1: P0-02 Command Injection Security (3 tests)
// =========================================================================

// T01: Injection payload `"; touch /tmp/pwn #` stays an isolated literal argv element
{
  const maliciousPath = '/home/user/Downloads/"; touch /tmp/pwn #';
  const argv = buildOpenArgv({ path: maliciousPath, type: 'text/plain' }, 'nautilus');
  check(
    Array.isArray(argv) &&
      argv.length === 2 &&
      argv[0] === 'xdg-open' &&
      argv[1] === maliciousPath &&
      tempPath('test.css').includes('d2pd-test.css'),
    'T01 P0-02 buildOpenArgv isolates `"; touch /tmp/pwn #` payload as literal argv'
  );
}

// T02: Subshell payload `$(id)` & backticks in directory path
{
  const subshellPath = '/home/user/Downloads/$(id)`whoami`';
  const argv = buildOpenArgv(
    { path: subshellPath, type: 'inode/directory' },
    'nautilus --select'
  );
  check(
    Array.isArray(argv) &&
      argv.length === 3 &&
      argv[0] === 'nautilus' &&
      argv[1] === '--select' &&
      argv[2] === subshellPath,
    'T02 P0-02 buildOpenArgv parses custom explorer via GLib.shell_parse_argv & isolates $(id)'
  );
}

// T03: Spaces, single/double quotes, and empty fallback explorer
{
  const quotedPath = `/home/user/My "Docs" '2026'/file name.pdf`;
  const argv1 = buildFileExplorerArgv('', quotedPath);
  const argv2 = buildFileExplorerArgv('dolphin --new-window', quotedPath);
  check(
    argv1.length === 2 &&
      argv1[0] === 'xdg-open' &&
      argv1[1] === quotedPath &&
      argv2.length === 3 &&
      argv2[0] === 'dolphin' &&
      argv2[1] === '--new-window' &&
      argv2[2] === quotedPath,
    'T03 P0-02 buildFileExplorerArgv handles spaces/quotes and fallback cleanly'
  );
}

// =========================================================================
// GROUP 2: P0-03 MonitorsConfig D-Bus Leak & Null-Safety (3 tests)
// =========================================================================

function makeMockDisplayProxy(responseFn) {
  let nextSig = 10;
  const proxy = {
    connectedSignals: new Map(),
    disconnectedIds: [],
    lastCancellable: null,
    pendingCallback: null,
    connectSignal(name, cb) {
      const id = nextSig++;
      this.connectedSignals.set(id, { name, cb });
      return id;
    },
    disconnectSignal(id) {
      this.disconnectedIds.push(id);
      this.connectedSignals.delete(id);
    },
    GetCurrentStateRemote(cb, cancellable) {
      this.lastCancellable = cancellable;
      this.pendingCallback = cb;
      if (responseFn) {
        responseFn(cb, cancellable);
      }
    },
  };
  return proxy;
}

// T04: destroy() disconnects MonitorsChanged signal, cancels Cancellable, suppresses late callback
{
  const proxy = makeMockDisplayProxy(null);
  const mc = new MonitorsConfig({ proxy });
  let updatedEmits = 0;
  mc.connect('updated', () => {
    updatedEmits++;
  });
  const cancellable = proxy.lastCancellable;
  mc.destroy();
  // Fire late D-Bus response after destroy()
  proxy.pendingCallback([1, [], []], null);
  check(
    proxy.connectedSignals.size === 0 &&
      proxy.disconnectedIds.length === 1 &&
      cancellable?.is_cancelled() === true &&
      updatedEmits === 0,
    'T04 P0-03 MonitorsConfig.destroy() disconnects D-Bus signal, cancels Cancellable, suppresses late callback'
  );
}

// T05: Missing display-name property falls back cleanly without TypeError
{
  const proxy = makeMockDisplayProxy((cb) => {
    cb(
      [
        1,
        [[['HDMI-1', 'ACME', 'HeadlessMonitor', 'SN1'], [], {}]],
        [[0, 0, 1.0, 0, true, [['HDMI-1', 'ACME', 'HeadlessMonitor', 'SN1']]]],
      ],
      null
    );
  });
  const mc = new MonitorsConfig({ proxy });
  const mon = mc.monitors[0];
  const ok =
    mc.monitors.length === 1 &&
    mon.displayName === 'ACME HeadlessMonitor' &&
    mon.active === true &&
    mc.primaryMonitor === mon;
  mc.destroy();
  check(ok, 'T05 P0-03 MonitorsConfig handles missing props["display-name"] safely');
}

// T06: Clone mode with null _primaryMonitor activates fallback activeMonitors[0]
{
  const proxy = makeMockDisplayProxy((cb) => {
    cb(
      [
        1,
        [
          [['DP-1', 'V1', 'P1', 'S1'], [], { 'display-name': { unpack: () => 'Mon A' } }],
          [['DP-2', 'V2', 'P2', 'S2'], [], { 'display-name': { unpack: () => 'Mon B' } }],
        ],
        [
          [
            0,
            0,
            1.0,
            0,
            false,
            [['DP-1', 'V1', 'P1', 'S1']],
          ],
          [
            0,
            0,
            1.0,
            0,
            false,
            [['DP-2', 'V2', 'P2', 'S2']],
          ],
        ],
      ],
      null
    );
  });
  // Single logical monitor with 2 physical monitors & isPrimary=false -> clone mode guard
  const cloneProxy = makeMockDisplayProxy((cb) => {
    cb(
      [
        1,
        [
          [['DP-1', 'V1', 'P1', 'S1'], [], { 'display-name': { unpack: () => 'Mon A' } }],
          [['DP-2', 'V2', 'P2', 'S2'], [], { 'display-name': { unpack: () => 'Mon B' } }],
        ],
        [
          [
            0,
            0,
            1.0,
            0,
            false,
            [
              ['DP-1', 'V1', 'P1', 'S1'],
              ['DP-2', 'V2', 'P2', 'S2'],
            ],
          ],
        ],
      ],
      null
    );
  });
  const mc1 = new MonitorsConfig({ proxy });
  const mc2 = new MonitorsConfig({ proxy: cloneProxy });
  const ok =
    mc1.monitors.length === 2 &&
    mc2.monitors.length === 2 &&
    mc2.monitors[0].active === true &&
    mc2.primaryMonitor === null;
  mc1.destroy();
  mc2.destroy();
  check(ok, 'T06 P0-03 MonitorsConfig clone-mode guard survives null _primaryMonitor');
}

// =========================================================================
// GROUP 3: P0-08 Integrations (Blur my Shell v70+ & Compiz Magic Lamp) (4 tests)
// =========================================================================

// T07: BMS v70+ hookBms patches update_size and releaseBms restores & deletes _d2pdOrigUpdateSize
{
  const origUpdateSize = () => 'orig';
  const bmsObj = {
    metadata: { version: 72 },
    stateObj: {
      _dash_to_dock_blur: {
        update_size: origUpdateSize,
      },
    },
  };
  const integrations = new Integrations({
    extensionManager: {
      lookup: (uuid) => (uuid === 'blur-my-shell@aunetx' ? bmsObj : null),
    },
  });
  integrations.extension = {
    dock_enabled: true,
    blur_background: true,
    docks: [],
  };
  integrations.hookBms(true);
  const patched =
    bmsObj.stateObj._dash_to_dock_blur.update_size !== origUpdateSize &&
    bmsObj.stateObj._dash_to_dock_blur._d2pdOrigUpdateSize === origUpdateSize;
  integrations.releaseBms();
  const restored =
    bmsObj.stateObj._dash_to_dock_blur.update_size === origUpdateSize &&
    !('_d2pdOrigUpdateSize' in bmsObj.stateObj._dash_to_dock_blur);
  check(
    patched && restored,
    'T07 P0-08 BMS v70+ hookBms patches & releaseBms restores and deletes _d2pdOrigUpdateSize'
  );
}

// T08: bms_update_size caches animator._bms (no 66Hz scans) & survives null first_child
{
  let getChildrenCalls = 0;
  let clipArgs = null;
  const cornerEffect = { constructor: { name: 'CornerEffect' }, radius: 0 };
  const metaBg = { width: 1920, height: 1080, opacity: 0 };
  const bmsInner = {
    x: 0,
    y: 0,
    first_child: metaBg,
    set_clip: (...args) => {
      clipArgs = args;
    },
    get_effects: () => [cornerEffect],
  };
  let dockRef = null;
  const bmsActor = {
    visible: false,
    x: 0,
    y: 0,
    first_child: bmsInner,
    get_name: () => 'bms-dash-backgroundgroup',
    get_parent: () => dockRef,
  };
  const bmsExt = { metadata: { version: 70 }, stateObj: {} };
  const integrations = new Integrations({
    extensionManager: {
      lookup: (uuid) => (uuid === 'blur-my-shell@aunetx' ? bmsExt : null),
    },
  });
  const ext = {
    dock_enabled: true,
    blur_background: true,
    background_color: [0.1, 0.1, 0.1, 0.5],
    computed_border_radius: 20,
    integrations,
    docks: [],
  };
  integrations.extension = ext;
  integrations.hookBms(true);
  dockRef = {
    extension: ext,
    _position: 'bottom',
    _background: { x: 100, y: 10, width: 400, height: 60 },
    renderArea: { width: 1920, height: 120 },
    get_children: () => {
      getChildrenCalls++;
      return [bmsActor];
    },
  };
  const animator = { dock: dockRef, _bms: null };
  integrations.bms_update_size(animator);
  integrations.bms_update_size(animator);
  // Also verify null first_child does not throw
  bmsActor.first_child = null;
  integrations.bms_update_size(animator);
  check(
    getChildrenCalls === 1 &&
      clipArgs !== null &&
      clipArgs[2] === 400 &&
      clipArgs[3] === 60 &&
      cornerEffect.radius === 20,
    'T08 P0-08 bms_update_size caches animator._bms (1 scan for 3 calls) & handles null first_child'
  );
}

// T08b: Native Blur my Shell v78+ DockSurface / Liquid Glass integration preserves update_size & detaches cleanly
{
  let discoveryCalls = 0;
  let updateSizeCalls = 0;
  let detachCalls = 0;
  let clipCalls = 0;
  let targetSynced = [];
  const fakeDashActor = { name: 'd2pdDash' };
  const surface = {
    dash: fakeDashActor,
    remove_dash_blur() {
      detachCalls++;
      const idx = blurCtrl.dashes.indexOf(surface);
      if (idx >= 0) blurCtrl.dashes.splice(idx, 1);
    },
  };
  const blurCtrl = {
    dashes: [surface],
    try_blur() {},
    queue_discovery() {
      discoveryCalls++;
    },
    update_size() {
      updateSizeCalls++;
    },
  };
  const origUpdateSize = blurCtrl.update_size;
  const bmsExt78 = {
    metadata: { version: 78 },
    stateObj: { _dash_to_dock_blur: blurCtrl },
  };
  const integrations = new Integrations({
    extensionManager: {
      lookup: (uuid) => (uuid === 'blur-my-shell@aunetx' ? bmsExt78 : null),
    },
  });

  let dashBoxRef = null;
  const bmsActor78 = {
    visible: false,
    first_child: {
      set_clip: () => {
        clipCalls++;
      },
    },
    get_name: () => 'bms-dash-backgroundgroup',
    get_parent: () => dashBoxRef,
  };
  dashBoxRef = { get_children: () => [bmsActor78, fakeDashActor] };
  const ext78 = {
    dock_enabled: true,
    blur_background: true,
    overview_transparent_background: true,
    inOverview: false,
    integrations,
    docks: [],
  };
  const dock78 = {
    extension: ext78,
    _dashBox: dashBoxRef,
    fake_dash: fakeDashActor,
    _background: { x: 100, y: 10, width: 420, height: 64, opacity: 255 },
    syncBmsTarget(enabled) {
      targetSynced.push(enabled);
      this.fake_dash.name = enabled ? 'dash' : 'd2pdDash';
    },
    get_children: () => [],
  };
  const animator78 = { dock: dock78, _bms: null };
  dock78.animator = animator78;
  ext78.docks.push(dock78);
  integrations.extension = ext78;

  integrations.hookBms(true);
  integrations.bms_update_size(animator78);
  const activeOk =
    blurCtrl.update_size === origUpdateSize &&
    discoveryCalls === 1 &&
    updateSizeCalls === 1 &&
    fakeDashActor.name === 'dash' &&
    bmsActor78.visible === true &&
    clipCalls === 0;

  // Overview with overview_transparent_background=true hides BMS group cleanly
  ext78.inOverview = true;
  integrations.bms_update_size(animator78);
  const overviewHiddenOk = bmsActor78.visible === false;

  // Release / toggle off restores fake_dash name and detaches DockSurface cleanly
  integrations.releaseBms();
  const detachedOk =
    fakeDashActor.name === 'd2pdDash' &&
    detachCalls === 1 &&
    blurCtrl.dashes.length === 0 &&
    targetSynced[0] === true &&
    targetSynced[1] === false;

  check(
    activeOk && overviewHiddenOk && detachedOk,
    'T08b BMS v78+ native DockSurface/Liquid Glass preserves update_size, skips legacy clip & detaches cleanly'
  );
}

// T09: Compiz uses Compat.getDashBox & Compat.getAppFromDashElement (zero dock.dash._box access)
{
  let getDashBoxCalls = 0;
  let getAppCalls = 0;
  const dashElement = {
    _renderer: { get_transformed_position: () => [500, 1020] },
    child: {
      app: { get_pids: () => [4242] },
    },
  };
  // Deliberately define _box as a throwing getter to PROVE zero direct access!
  const fakeDash = {
    get _box() {
      throw new Error('P0-08 violation: direct dock.dash._box access!');
    },
    _safeBox: {
      get_children: () => [dashElement],
    },
  };
  const fakeCompat = {
    getDashBox: (dash) => {
      getDashBoxCalls++;
      return dash._safeBox;
    },
    getAppFromDashElement: (el) => {
      getAppCalls++;
      return el.child.app;
    },
    isActorDestroying: () => false,
  };
  const monitor = { index: 0, x: 0, y: 0, width: 1920, height: 1080, geometry_scale: 1 };
  const integrations = new Integrations({
    layoutManager: { monitors: [monitor], primaryMonitor: monitor },
    compat: fakeCompat,
  });
  integrations.extension = {
    dock_enabled: true,
    lamp_app_animation: true,
    docks: [
      {
        _monitorIndex: 0,
        _monitor: monitor,
        _position: 'bottom',
        _iconSizeScaledDown: 48,
        dash: fakeDash,
        getMonitor: () => monitor,
      },
    ],
  };
  const rect = integrations.compiz_getIcon({
    meta_window: {
      get_icon_geometry: () => [false, null],
      get_monitor: () => 0,
      get_pid: () => 4242,
    },
  });
  check(
    getDashBoxCalls === 1 &&
      getAppCalls === 1 &&
      rect.x === 524 &&
      rect.y === 1080,
    'T09 P0-08 Compiz uses Compat.getDashBox() & getAppFromDashElement() with zero dock.dash._box access'
  );
}

// T10: Compiz runtime toggle false -> true -> false works & releaseCompiz deletes _d2pdOrigGetIcon
{
  const origGetIcon = () => ({ x: 1, y: 2, width: 0, height: 0 });
  const compizState = { getIcon: origGetIcon };
  const integrations = new Integrations({
    extensionManager: {
      lookup: (uuid) =>
        uuid === 'compiz-alike-magic-lamp-effect@hermes83.github.com'
          ? { stateObj: compizState }
          : null,
    },
  });
  integrations.extension = { dock_enabled: true, lamp_app_animation: false, docks: [] };
  integrations.hookCompiz(true);
  const offInitially = compizState.getIcon === origGetIcon;

  integrations.extension.lamp_app_animation = true;
  integrations.hookCompiz(true);
  const hookedAfterToggleOn = compizState.getIcon !== origGetIcon;

  integrations.extension.lamp_app_animation = false;
  integrations.hookCompiz(true);
  const restoredAfterToggleOff = compizState.getIcon === origGetIcon;

  integrations.releaseCompiz();
  const cleanedProp = !('_d2pdOrigGetIcon' in compizState);
  check(
    offInitially && hookedAfterToggleOn && restoredAfterToggleOff && cleanedProp,
    'T10 P0-08 Compiz runtime toggle false->true->false & releaseCompiz() clean teardown'
  );
}

// =========================================================================
// GROUP 4: P0-07 & P1-03 Animator, AutoHide, Style & Vector (4 tests)
// =========================================================================

// T11: Animator._bounceHandles tracks bounce handles, disable() cancels them, reduced-motion skips bounce
{
  const hiTimer = new Timer('anim-test');
  hiTimer.initialize(50);
  const animator = new Animator();
  const ext = {
    _hiTimer: hiTimer,
    animation_bounce_height: 0.75,
    animation_bounce_frequency: 1,
    reduced_motion: false,
  };
  animator.extension = ext;
  animator.dock = {
    extension: ext,
    _iconSizeScaledDown: 48,
    _position: 'bottom',
    isVertical: () => false,
    _findIcons: () => [],
  };
  animator._target = { remove_all_children: () => {} };

  const handle = animator.bounceIcon({ _id: 'app.desktop', translation_x: 0, translation_y: 0 });
  const tracked = handle !== null && animator._bounceHandles.has(handle) && hiTimer._subscribers.length === 1;
  animator.disable();
  const cancelledOnDisable = animator._bounceHandles.size === 0 && hiTimer._subscribers.length === 0;

  // Reduced-motion mode must skip bounce completely (0 handles)
  ext.reduced_motion = true;
  const skippedHandle = animator.bounceIcon({ _id: 'app.desktop', translation_x: 0, translation_y: 0 });
  animator.destroy();
  hiTimer.shutdown();
  check(
    tracked && cancelledOnDisable && skippedHandle === null,
    'T11 P0-07 Animator._bounceHandles tracked & cancelled on disable(); reduced-motion skips bounce'
  );
}

// T12: didBounce OR-accumulation (AN-2) + 3 magnification curves (Cosine Bell, Linear, Smoothstep)
{
  let didBounce = false;
  didBounce = accumulateBounceFlag(didBounce, true);
  didBounce = accumulateBounceFlag(didBounce, false);
  const sCos = getScale(50, 100, 100, 2.0, 0);
  const sLin = getScale(50, 100, 100, 2.0, 1);
  const sSmo = getScale(50, 100, 100, 2.0, 2);
  const sOut = getScale(250, 100, 100, 2.0, 0);
  check(
    didBounce === true &&
      Math.abs(sCos - (1 + Math.cos(Math.PI / 4))) < 1e-6 &&
      Math.abs(sLin - 1.5) < 1e-6 &&
      Math.abs(sSmo - 1.5) < 1e-6 &&
      sOut === 1.0,
    'T12 P1-03 accumulateBounceFlag OR-accumulates & getScale supports Cosine/Linear/Smoothstep'
  );
}

// T13: Single-scale slide-out (AN-3) & HiDPI quadratic pressure area (AH-1)
{
  const slide2x = computeSlideOutTarget({
    vertical: false,
    position: 'bottom',
    bgWidth: 600,
    bgHeight: 120,
    edgeDistance: 10,
    scaleFactor: 2,
  });
  // Must be 120 + 10 + (8 * 2) = 146, NOT (120 + 20) * 2 = 280
  const area1x = computePressureSenseArea(1);
  const area2x = computePressureSenseArea(2);
  check(
    slide2x.targetY === 146 &&
      slide2x.targetX === 0 &&
      area1x === 1600 &&
      area2x === 6400,
    'T13 P1-03 single-scale slide-out (146px @ 2x) & HiDPI quadratic pressure area (6400 @ 2x)'
  );
}

// T14: AutoHide disable({ restoreShow: false }), topInset TOP edge, ST-4 border style, Style.hex, Vector
{
  let slideInCalled = 0;
  const ah = new AutoHide();
  ah.extension = { _loTimer: null };
  ah.dock = {
    _monitor: { inFullscreen: false },
    slideIn: () => {
      slideInCalled++;
    },
  };
  ah.enable();
  ah.disable({ restoreShow: false });

  const topTriggerBelowPanel =
    isTopEdgePressureTriggered(34, 0, 32) === true &&
    isTopEdgePressureTriggered(10, 0, 32) === false;

  const borderExt = {
    border_thickness: 1,
    border_color: [1, 1, 1, 1],
    panel_mode: true,
    icon_shadow: true,
    border_radius: 3,
    background_color: [0.1, 0.1, 0.1, 0.8],
    customize_label: true,
    label_border_radius: 2,
    label_background_color: [0.1, 0.1, 0.1, 0.9],
    label_border_color: [1, 1, 1, 0.2],
    label_foreground_color: [1, 1, 1, 1],
    label_border_thickness: 1,
    separator_thickness: 1,
    separator_color: [1, 1, 1, 0.55],
  };
  const leftBorder = computeDockBorderStyle(borderExt, 'left');
  const topBorder = computeDockBorderStyle(borderExt, 'top');
  const { rules } = buildDockStyles(borderExt);
  const cssCombined = rules.join('\n');
  const glassRules = buildDockStyles({
    ...borderExt,
    panel_mode: false,
    blur_background: true,
    border_radius: 6,
  });
  const glassCss = glassRules.rules.join('\n');
  const v = new Vector([3, 4, 0]);
  check(
    slideInCalled === 0 &&
      topTriggerBelowPanel &&
      leftBorder.includes('border-left: 0px') &&
      topBorder.includes('border-top: 0px') &&
      cssCombined.includes('.d2pd-dock') &&
      !cssCombined.includes('box-shadow: inset') &&
      !cssCombined.includes('#panelBox #panel *') &&
      glassRules.computedBorderRadius === 32 &&
      glassCss.includes('box-shadow: inset 0 1px 1px rgba(255, 255, 255, 0.42)') &&
      formatHex([5 / 255, 5 / 255, 1, 1]) === '#0505ff' &&
      v.magnitude() === 5 &&
      isOverlapRect([0, 0, 10, 10], [5, 5, 10, 10]) &&
      isInRect([0, 0, 10, 10], [5, 5], 0),
    'T14 AH-5 disable({restoreShow:false}), C5 topInset, ST-4 4-edge borders, Liquid Glass CSS, ST-5 hex, Vector & utils'
  );
}

// T14b: AutoHide respects autohide-dash in Overview / App Grid while keeping hover & drag reveals
{
  const ahOv = new AutoHide();
  ahOv.extension = {
    autohide_dash: true,
    autohide_dodge: true,
    _inOverview: true,
    simulated_pointer: [500, 300],
  };
  let pointerInside = false;
  ahOv.dock = {
    _dragging: false,
    _isWithinDash: () => pointerInside,
  };

  const hidesInOverviewByDefault = ahOv._checkOverlap() === true;
  pointerInside = true;
  const staysUpWhenHovered = ahOv._checkOverlap() === false;
  pointerInside = false;
  ahOv.dock._dragging = true;
  const staysUpWhenDragging = ahOv._checkOverlap() === false;
  ahOv.dock._dragging = false;
  ahOv.extension.autohide_dash = false;
  const staysUpWhenAutohideOff = ahOv._checkOverlap() === false;

  check(
    hidesInOverviewByDefault &&
      staysUpWhenHovered &&
      staysUpWhenDragging &&
      staysUpWhenAutohideOff,
    'T14b AutoHide hides dock in Overview/App Grid when autohide-dash=true, preserves hover/drag & autohide-off'
  );
}

// =========================================================================
// GROUP 5: P1-04 & P1-08 Drawing, Widgets, Effects & Easing (4 tests)
// =========================================================================

// T15: Drawing.set_color Cogl uint8/255 + zero-red object + A11Y-05 light dial guard
{
  const calls = [];
  const fakeCtx = {
    setSourceRGBA: (r, g, b, a) => calls.push([r, g, b, a]),
  };
  Drawing.set_color(fakeCtx, { red: 255, green: 128, blue: 0, alpha: 255 }, 1);
  Drawing.set_color(fakeCtx, { red: 0, green: 255, blue: 255, alpha: 255 }, 1);
  Drawing.set_color(fakeCtx, '#dddddd', 1);

  const guardedAmber = Drawing.ensureContrastColor(
    [1.0, 0.6, 0.0, 1.0],
    [1.0, 1.0, 1.0, 1.0],
    3.0
  );
  const crAfterGuard = Drawing.contrastRatio(guardedAmber, [1.0, 1.0, 1.0, 1.0]);

  check(
    calls.length === 3 &&
      Math.abs(calls[0][0] - 1.0) < 1e-4 &&
      Math.abs(calls[0][1] - 128 / 255) < 1e-4 &&
      calls[1][0] === 0 &&
      Math.abs(calls[1][1] - 1.0) < 1e-4 &&
      Math.abs(calls[1][2] - 1.0) < 1e-4 &&
      Math.abs(calls[2][0] - 0xdd / 255) < 1e-4 &&
      crAfterGuard >= 3.0,
    `T15 P1-04 Drawing Cogl uint8/255, zero-red fix, and A11Y-05 contrast guard (${crAfterGuard.toFixed(2)}:1)`
  );
}

// T16: clock_style % 8 reaches case 7 (Framed 4) + A11Y-05 light dial guard
{
  const style7 = resolveClockStyle({
    clock_style: 7,
    secondary_color: [1.0, 0.6, 0.0, 1.0],
    light_color: [1.0, 1.0, 1.0, 1.0],
  });
  const style8 = resolveClockStyle({ clock_style: 8 });
  const crSec = Drawing.contrastRatio(
    style7.hands.secondary,
    style7.dial.background
  );
  check(
    style7.styleIndex === 7 &&
      style7.isLightDial === true &&
      style7.frame !== null &&
      style7.marks !== null &&
      style7.marks.width === 2 &&
      style8.styleIndex === 0 &&
      crSec >= 3.0,
    `T16 P1-04 clock_style % 8 reaches case 7 (Framed 4) with A11Y-05 contrast (${crSec.toFixed(2)}:1)`
  );
}

// T17: calendar-style 4 variants (Overlay 1/2, Framed 1/2) & Intl localized weekday
{
  const calStyles = [0, 1, 2, 3].map((i) =>
    resolveCalendarStyle({ calendar_style: i })
  );
  const weekday = formatWeekday(new Date(2026, 11, 6), 'en-US');
  check(
    calStyles[0].name === 'Overlay 1' &&
      calStyles[1].name === 'Overlay 2' &&
      calStyles[2].name === 'Framed 1' &&
      calStyles[2].framed === true &&
      calStyles[3].name === 'Framed 2' &&
      calStyles[3].framed === true &&
      typeof weekday === 'string' &&
      weekday.length > 0,
    `T17 P1-04 calendar-style resolves 4 distinct variants & Intl weekday (${weekday})`
  );
}

// T18: D2PDColorShaderEffect compileShaderWithGuard graceful disable + GLSL load + easing + dot arraysEqual
{
  const failingShader = {
    enabled: true,
    set_shader_source: () => false,
    set_enabled(v) {
      this.enabled = v;
    },
  };
  const ok1 = compileShaderWithGuard(failingShader, 'invalid glsl', 'test.glsl');
  const ok2 = compileShaderWithGuard(failingShader, 'invalid glsl', 'test.glsl');

  const baseDir = Gio.File.new_for_path(
    GLib.path_get_dirname(import.meta.url.replace(/^file:\/\//, ''))
  )
    .get_parent()
    .get_path();
  const monoSrc = getShaderSource(baseDir, 'monochrome_effect.glsl');
  const tintSrc = getShaderSource(baseDir, 'tint_effect.glsl');

  check(
    ok1 === false &&
      ok2 === false &&
      failingShader.enabled === false &&
      failingShader._shaderReady === false &&
      warnedCount === 1 &&
      typeof monoSrc === 'string' &&
      monoSrc.includes('cogl_color_out') &&
      typeof tintSrc === 'string' &&
      tintSrc.includes('cogl_color_out') &&
      Linear.easeNone(0.5, 0, 100, 1) === 50 &&
      Math.abs(Bounce.easeOut(1, 0, 100, 1) - 100) < 1e-6 &&
      QuadraticEaseOut(1) === 1 &&
      CubicEaseOut(1) === 1 &&
      arraysEqual([1, 2, 3, 4], [1, 2, 3, 4]) &&
      !arraysEqual([1, 2, 3, 4], [1, 2, 3, 0]),
    'T18 P1-08 shader compile failure disables gracefully (1 warning), GLSL loads, easing & dot arraysEqual valid'
  );
}

// =========================================================================
// GROUP 6: Static Security & Architecture Guardrails (T19–T22)
// =========================================================================
{
  const repoRoot = GLib.path_get_dirname(
    GLib.path_get_dirname(Gio.File.new_for_uri(import.meta.url).get_path())
  );
  const existsRel = (relPath) =>
    Gio.File.new_for_path(GLib.build_filenamev([repoRoot, relPath])).query_exists(null);
  const readRel = (relPath) => {
    const f = Gio.File.new_for_path(GLib.build_filenamev([repoRoot, relPath]));
    if (!f.query_exists(null)) return '';
    const [ok, bytes] = f.load_contents(null);
    return ok ? new TextDecoder().decode(bytes) : '';
  };

  // T19: Legacy apps/recents.js & apps/overlay.js absent; zero /tmp/recents.txt or shell interpolation
  const menuSrc = readRel('dock/dockItemMenu.js');
  const servicesSrc = readRel('dock/services.js');
  const hasShellInterp =
    /xdg-open\s+"?\$\{/.test(menuSrc) ||
    /trySpawnCommandLine\s*\(\s*`[^`]*\$\{/.test(menuSrc);
  check(
    !existsRel('apps/recents.js') &&
      !existsRel('apps/overlay.js') &&
      !menuSrc.includes('/tmp/recents.txt') &&
      !servicesSrc.includes('/tmp/recents.txt') &&
      !hasShellInterp,
    'T19 P0-02/P0-10 zero legacy apps/{recents,overlay}.js, zero /tmp/recents.txt, zero shell interpolation'
  );

  // T20: Zero static `import GioUnix` and zero `Clutter.Canvas` across dock/*.js
  const dockFiles = [
    'dock/dock.js',
    'dock/dockItems.js',
    'dock/dockItemMenu.js',
    'dock/services.js',
    'dock/animator.js',
    'dock/autohide.js',
    'dock/integrations.js',
    'dock/widgets/clock.js',
    'dock/widgets/calendar.js',
    'dock/widgets/dot.js',
  ];
  let p010Violations = 0;
  for (const relPath of dockFiles) {
    const src = readRel(relPath);
    if (
      /import\s+.*from\s+['"]gi:\/\/GioUnix['"]/.test(src) ||
      src.includes('Clutter.Canvas')
    ) {
      p010Violations++;
    }
  }
  check(
    p010Violations === 0,
    `T20 P0-10 zero static GioUnix imports and zero Clutter.Canvas across ${dockFiles.length} dock modules`
  );

  // T21: BMS dashtodockContainer + real St.Bin _slider + fake_dash preserved in dock/dock.js; zero direct dock.dash._box in integrations.js
  const dockSrc = readRel('dock/dock.js');
  const intSrc = readRel('dock/integrations.js');
  check(
    dockSrc.includes('dashtodockContainer') &&
      dockSrc.includes('fake_dash') &&
      dockSrc.includes('new St.Bin(') &&
      !intSrc.includes('dock.dash._box') &&
      intSrc.includes('getDashBox'),
    'T21 P0-08 dock/dock.js preserves dashtodockContainer+St.Bin _slider+fake_dash; dock/integrations.js uses getDashBox()'
  );

  // T22: dock/widgets/clock.js uses modulo 8 (not % 7 in executable code) and monitors.js has destroy() + disconnectSignal + Cancellable
  const clockSrc = readRel('dock/widgets/clock.js')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
  const monitorsSrc = readRel('monitors.js');
  const clockMod8 =
    clockSrc.includes('% 8') ||
    (clockSrc.includes('CLOCK_STYLE_COUNT = 8') &&
      clockSrc.includes('% CLOCK_STYLE_COUNT'));
  check(
    !clockSrc.includes('% 7') &&
      clockMod8 &&
      monitorsSrc.includes('destroy(') &&
      monitorsSrc.includes('disconnectSignal') &&
      monitorsSrc.includes('Cancellable'),
    'T22 P0-03/P1-04 clock.js uses modulo 8 and monitors.js implements destroy()+disconnectSignal()+Cancellable'
  );
}

print(
  `sa2_subsystems_check: ${passed}/${passed + failures} checks passed (${failures} failed)`
);
System.exit(failures ? 1 : 0);
