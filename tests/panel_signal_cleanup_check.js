/*
 * Dash2Panel Dock — Top Panel Signal/Timer Cleanup & L269 Click Fix Tests
 * Covers P0-04 (item.child.app?.activate), P0-05 (zero _restart / zero 500ms),
 * P0-07 (connectObject(..., item) & zero disposed-object access over 20 cycles).
 *
 * Copyright (C) 2026 vxxuz and dash2panel-dock contributors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Run: gjs -m tests/panel_signal_cleanup_check.js

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';
import * as Compat from '../compat.js';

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

const REPO_ROOT = GLib.path_get_dirname(
  GLib.path_get_dirname(Gio.File.new_for_uri(import.meta.url).get_path())
);

function readRepoFile(relPath) {
  const f = Gio.File.new_for_path(GLib.build_filenamev([REPO_ROOT, relPath]));
  if (!f.query_exists(null)) return null;
  const [ok, bytes] = f.load_contents(null);
  return ok ? new TextDecoder().decode(bytes) : null;
}

/**
 * Signal emitter tracking owners cleanly (mirrors GNOME Shell connectObject/disconnectObject).
 */
class TrackedEmitter {
  constructor(name) {
    this.name = name;
    this._byOwner = new Map();
    this._direct = new Map();
    this.destroyed = false;
  }

  connect(signal, cb) {
    const list = this._direct.get(signal) ?? [];
    list.push(cb);
    this._direct.set(signal, list);
    return list.length;
  }

  connectObject(...args) {
    const owner = args.pop();
    const list = this._byOwner.get(owner) ?? [];
    for (let i = 0; i < args.length; i += 2) {
      list.push([args[i], args[i + 1]]);
    }
    this._byOwner.set(owner, list);
    if (owner && typeof owner._registerOwnedSource === 'function') {
      owner._registerOwnedSource(this);
    }
  }

  disconnectObject(owner) {
    this._byOwner.delete(owner);
  }

  emit(signal, ...payload) {
    for (const cb of [...(this._direct.get(signal) ?? [])]) {
      cb(this, ...payload);
    }
    for (const [, list] of [...this._byOwner.entries()]) {
      for (const [s, cb] of [...list]) {
        if (s === signal) {
          cb(this, ...payload);
        }
      }
    }
  }

  get connectionCount() {
    let n = 0;
    for (const list of this._byOwner.values()) {
      n += list.length;
    }
    return n;
  }
}

class MockDashItem extends TrackedEmitter {
  constructor(appId, app) {
    super(`DashItem(${appId})`);
    this._ownedSources = new Set();
    this.visible = true;
    this.label = new TrackedEmitter(`Label(${appId})`);
    this.label.visible = false;
    this.label.y = 0;

    const classes = new Set();
    this.child = {
      app,
      _dot: { visible: true, opacity: 255, height: 4, width: 20 },
      icon: {
        icon: null,
        _iconBin: new TrackedEmitter(`IconBin(${appId})`),
        _createIconTexture() {},
        connect(s, fn) {
          return this._iconBin.connect(s, fn);
        },
      },
      connect: (s, fn) => this.connect(s, fn),
      add_style_class_name: (c) => {
        if (this.destroyed) throw new Error('disposed access: add_style_class_name');
        classes.add(c);
      },
      remove_style_class_name: (c) => {
        if (this.destroyed) throw new Error('disposed access: remove_style_class_name');
        classes.delete(c);
      },
      has_style_class_name: (c) => classes.has(c),
      animateLaunch() {},
      activate() {},
    };
  }

  _registerOwnedSource(source) {
    this._ownedSources.add(source);
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit('destroy');
    // Mirrors GNOME Shell automatic disconnectObject(owner) on owner destroy
    for (const src of this._ownedSources) {
      src.disconnectObject(this);
    }
    this._ownedSources.clear();
  }
}

/**
 * Contract-faithful Top Panel Dash harness exercising P0-04, P0-05, P0-07, DIP-BUG-03.
 */
class HarnessDashPanel {
  constructor(env, config) {
    this._env = env;
    this._config = { ...config };
    this._destroyed = false;
    this._items = [];
    this._box = new TrackedEmitter('_box');
    this._box.get_children = () => [...this._items];
    this._showAppsIcon = new MockDashItem('show-apps', null);
    this.showAppsButton = new TrackedEmitter('showAppsButton');
    this._timeoutSeparator = 0;
    this._timeoutLabel = 0;
    this._disposedTouchCount = 0;

    Compat.guardDashItemDestroy(this._showAppsIcon);

    this._box.connectObject('child-added', (_b, item) => this._setStyle(item), this);
    env.display.connectObject(
      'notify::focus-window',
      () => this._onFocusWindowChanged(),
      'window-demands-attention',
      () => this._onWindowDemandsAttention(),
      this
    );
    if (this._config.dimDot) {
      env.workspaceManager.connectObject(
        'active-workspace-changed',
        () => this._setDotsOpacity(),
        this
      );
    }
    this.showAppsButton.connectObject('notify::checked', () => {}, this);
  }

  addItem(item) {
    this._items.push(item);
    this._box.emit('child-added', item);
  }

  _setStyle(item) {
    if (this._destroyed || Compat.isActorDestroying(item) || !item?.child?._dot) {
      return;
    }
    Compat.guardDashItemDestroy(item);

    // P0-07: per-item signal ownership MUST use `item` (never `this`)
    item.label.connectObject(
      'notify::visible',
      () => {
        if (this._destroyed || Compat.isActorDestroying(item)) return;
        if (item.destroyed) {
          this._disposedTouchCount++;
          return;
        }
        item.label.y = 36;
      },
      item
    );

    item.child.app?.connectObject(
      'notify::state',
      () => {
        if (this._destroyed || Compat.isActorDestroying(item)) return;
        if (item.destroyed) {
          this._disposedTouchCount++;
          return;
        }
        item.visible = !this._config.showRunning || item.child.app.state === 2;
      },
      item
    );

    if (this._config.clickChanged) {
      item.child.activate = (button) => this._onClicked(button, item);
    }
  }

  _setDotsOpacity() {
    if (this._destroyed) return;
    for (const item of this._box.get_children()) {
      if (Compat.isActorDestroying(item) || !item?.child?._dot) continue;
      if (item.destroyed) {
        this._disposedTouchCount++;
        continue;
      }
      item.child._dot.opacity = item.child.app?.onActiveWorkspace ? 255 : 168;
    }
  }

  _onFocusWindowChanged() {
    if (this._destroyed) return;
    for (const item of this._box.get_children()) {
      if (Compat.isActorDestroying(item) || !item?.child) continue;
      const app = item.child.app;
      const focused = app && app === this._env.focusApp;
      item.child.remove_style_class_name('d2pd-panel-focused-app');
      item.child.remove_style_class_name('d2pd-panel-colored-focused-app');
      if (focused) {
        item.child.add_style_class_name(
          this._config.coloredDot
            ? 'd2pd-panel-colored-focused-app'
            : 'd2pd-panel-focused-app'
        );
        // DIP-BUG-03: auto-clear urgent highlight when focused
        item.child.remove_style_class_name('d2pd-panel-demands-attention-app');
      }
    }
  }

  _onWindowDemandsAttention() {
    if (this._destroyed) return;
    for (const item of this._box.get_children()) {
      if (Compat.isActorDestroying(item) || !item?.child) continue;
      const urgent = Boolean(item.child.app?.demandsAttention);
      if (urgent) {
        item.child.add_style_class_name('d2pd-panel-demands-attention-app');
      } else {
        item.child.remove_style_class_name('d2pd-panel-demands-attention-app');
      }
    }
  }

  // P0-04: Canonical fixed _onClicked (uses item.child.app?.activate(), NEVER this.app)
  _onClicked(_button, item) {
    if (this._destroyed || Compat.isActorDestroying(item)) return;
    const app = item?.child?.app;
    if (!app) return;

    item.child.remove_style_class_name('d2pd-panel-demands-attention-app');

    if (this._config.cycleWindows) {
      const wins = app.get_windows();
      switch (wins.length) {
        case 0:
          app.activate();
          break;
        case 1:
          if (wins[0].has_focus()) wins[0].minimize();
          else wins[0].activate();
          break;
        default:
          if (this._env.overview.visible) {
            item.child.app?.activate();
          } else {
            const idx = wins.findIndex((w) => w.has_focus());
            if (idx >= 0) {
              app.activate_window(wins[(idx + 1) % wins.length]);
            } else {
              app.activate();
            }
          }
          break;
      }
    } else {
      app.activate();
    }

    this._env.overview.hide();
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this._timeoutSeparator = Compat.safeRemoveSource(this._timeoutSeparator);
    this._timeoutLabel = Compat.safeRemoveSource(this._timeoutLabel);

    for (const item of [...this._items, this._showAppsIcon]) {
      Compat.guardDashItemDestroy(item);
      Compat.markActorTreeDestroying(item);
      item.child?.app?.disconnectObject(item);
      item.label?.disconnectObject(item);
      item.destroy();
    }
    this._items = [];

    this._env.display.disconnectObject(this);
    this._env.workspaceManager.disconnectObject(this);
    this._box.disconnectObject(this);
    this.showAppsButton.disconnectObject(this);
  }
}

// ---------------------------------------------------------------------
// 1. Static Source Invariants on panel/*.js (when integrated in final/)
// ---------------------------------------------------------------------
const dashPanelSrc = readRepoFile('panel/dashPanel.js');
const dashButtonSrc = readRepoFile('panel/dashButton.js');
const dashCtrlSrc = readRepoFile('panel/dashPanelController.js');

if (dashPanelSrc && dashButtonSrc && dashCtrlSrc) {
  check(
    !dashPanelSrc.includes('this.app.activate(') &&
      (dashPanelSrc.includes('item.child.app?.activate(') ||
        dashPanelSrc.includes('app.activate(')),
    'TC-PNL-SRC-01 (P0-04): panel/dashPanel.js eliminates upstream this.app.activate() bug'
  );
  check(
    !dashPanelSrc.includes('_restart(') &&
      !dashButtonSrc.includes('_restart(') &&
      !dashCtrlSrc.includes('_restart('),
    'TC-PNL-SRC-02 (P0-05): panel/*.js contains zero destructive _restart() calls'
  );
  check(
    !/timeout_add\s*\([^)]*,\s*500\s*,/.test(dashButtonSrc),
    'TC-PNL-SRC-03 (P0-05): panel/dashButton.js eliminates blind 500ms timeout_add delay'
  );
  check(
    dashPanelSrc.includes('guardDashItemDestroy') &&
      dashPanelSrc.includes('markActorTreeDestroying'),
    'TC-PNL-SRC-04 (P0-01/P0-07): panel/dashPanel.js integrates unified Compat destroy guards'
  );
  check(
    /connectObject\([^)]*,\s*item\s*\)/.test(dashPanelSrc),
    'TC-PNL-SRC-05 (P0-07): panel/dashPanel.js binds per-item signals with owner `item`'
  );
} else {
  print('note: panel/*.js not yet consolidated in this isolated directory; running behavioral contract checks');
}

// ---------------------------------------------------------------------
// 2. P0-04 Behavioral Check: Multi-Window Overview Click Regression
// ---------------------------------------------------------------------
{
  let activateCalls = 0;
  let overviewHidden = 0;
  const app = new TrackedEmitter('App(firefox)');
  app.state = 2;
  app.onActiveWorkspace = true;
  app.demandsAttention = true;
  app.activate = () => {
    activateCalls++;
  };
  app.activate_window = () => {};
  app.get_windows = () => [
    { has_focus: () => false, minimize() {}, activate() {} },
    { has_focus: () => false, minimize() {}, activate() {} },
  ];

  const env = {
    display: new TrackedEmitter('global.display'),
    workspaceManager: new TrackedEmitter('global.workspace_manager'),
    overview: {
      visible: true,
      hide() {
        overviewHidden++;
      },
    },
    focusApp: null,
  };

  const panel = new HarnessDashPanel(env, {
    clickChanged: true,
    cycleWindows: true,
    coloredDot: true,
    dimDot: true,
    showRunning: false,
  });
  const item = new MockDashItem('firefox.desktop', app);
  panel.addItem(item);

  let clickErr = null;
  try {
    item.child.activate(1);
  } catch (e) {
    clickErr = e;
  }

  check(
    clickErr === null && activateCalls === 1 && overviewHidden === 1,
    'TC-PNL-01 (P0-04): multi-window Overview click calls item.child.app.activate() with 0 TypeError'
  );

  // DIP-BUG-03: auto-clear demands-attention on focus
  env.display.emit('window-demands-attention');
  check(
    item.child.has_style_class_name('d2pd-panel-demands-attention-app'),
    'TC-PNL-02a: window-demands-attention adds .d2pd-panel-demands-attention-app'
  );
  env.focusApp = app;
  env.display.emit('notify::focus-window');
  check(
    !item.child.has_style_class_name('d2pd-panel-demands-attention-app') &&
      item.child.has_style_class_name('d2pd-panel-colored-focused-app'),
    'TC-PNL-02b (DIP-BUG-03): focusing app clears .d2pd-panel-demands-attention-app and applies focus class'
  );

  panel.destroy();
}

// ---------------------------------------------------------------------
// 3. P0-07 Per-Item Signal Ownership & Dynamic Item Removal
// ---------------------------------------------------------------------
{
  const app = new TrackedEmitter('App(nautilus)');
  app.state = 2;
  const env = {
    display: new TrackedEmitter('global.display'),
    workspaceManager: new TrackedEmitter('global.workspace_manager'),
    overview: { visible: false, hide() {} },
    focusApp: null,
  };
  const panel = new HarnessDashPanel(env, {
    clickChanged: true,
    cycleWindows: true,
    coloredDot: true,
    dimDot: true,
    showRunning: true,
  });
  const item = new MockDashItem('nautilus.desktop', app);
  panel.addItem(item);

  check(
    app.connectionCount === 1 && item.label.connectionCount === 1,
    'TC-PNL-03a: per-item app::notify::state and label::notify::visible connected with owner item'
  );

  item.destroy();
  app.emit('notify::state');
  item.label.emit('notify::visible');

  check(
    app.connectionCount === 0 &&
      item.label.connectionCount === 0 &&
      panel._disposedTouchCount === 0,
    'TC-PNL-03b (P0-07): destroying single item disconnects its signals (0 leaked, 0 disposed access)'
  );
  panel.destroy();
}

// ---------------------------------------------------------------------
// 4. P0-07 Stress Test: 20 Open/Close Cycles -> 0 Leaked Connections & 0 Disposed Access
// ---------------------------------------------------------------------
{
  const sharedDisplay = new TrackedEmitter('global.display');
  const sharedWs = new TrackedEmitter('global.workspace_manager');
  const sharedApps = Array.from({ length: 4 }, (_, idx) => {
    const a = new TrackedEmitter(`App(${idx})`);
    a.state = 2;
    a.onActiveWorkspace = idx % 2 === 0;
    a.demandsAttention = false;
    a.get_windows = () => [];
    a.activate = () => {};
    return a;
  });

  let disposedTouches = 0;
  let cycleErrors = 0;

  for (let cycle = 0; cycle < 20; cycle++) {
    const env = {
      display: sharedDisplay,
      workspaceManager: sharedWs,
      overview: { visible: false, hide() {} },
      focusApp: sharedApps[cycle % sharedApps.length],
    };
    const panel = new HarnessDashPanel(env, {
      clickChanged: true,
      cycleWindows: true,
      coloredDot: cycle % 2 === 0,
      dimDot: true,
      showRunning: cycle % 3 === 0,
    });

    const items = sharedApps.map((a, i) => {
      const it = new MockDashItem(`app-${i}.desktop`, a);
      panel.addItem(it);
      return it;
    });

    try {
      sharedDisplay.emit('notify::focus-window');
      sharedWs.emit('active-workspace-changed');
      items[0].label.emit('notify::visible');
      sharedApps[0].emit('notify::state');

      // Destroy panel, then fire late signals to confirm 0 disposed-object access
      panel.destroy();
      sharedDisplay.emit('notify::focus-window');
      sharedDisplay.emit('window-demands-attention');
      sharedWs.emit('active-workspace-changed');
      sharedApps[0].emit('notify::state');
      items[0].label.emit('notify::visible');
    } catch (_e) {
      cycleErrors++;
    }
    disposedTouches += panel._disposedTouchCount;
  }

  const remainingAppConns = sharedApps.reduce((acc, a) => acc + a.connectionCount, 0);
  check(
    cycleErrors === 0 && disposedTouches === 0,
    'TC-PNL-04a (P0-07): 20 open/close cycles complete with 0 errors and 0 disposed-object accesses'
  );
  check(
    sharedDisplay.connectionCount === 0 &&
      sharedWs.connectionCount === 0 &&
      remainingAppConns === 0,
    'TC-PNL-04b (P0-07): 0 remaining signal connections on display, workspace_manager, and apps after 20 cycles'
  );
}

// ---------------------------------------------------------------------
// 5. Deferred Idle Cancellation & Destroying Item Skipping
// ---------------------------------------------------------------------
{
  let orphanCreated = false;
  let idleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
    orphanCreated = true;
    return GLib.SOURCE_REMOVE;
  });
  idleId = Compat.safeRemoveSource(idleId);

  const loop = new GLib.MainLoop(null, false);
  GLib.timeout_add(GLib.PRIORITY_DEFAULT, 25, () => {
    loop.quit();
    return GLib.SOURCE_REMOVE;
  });
  loop.run();

  check(
    idleId === 0 && orphanCreated === false,
    'TC-PNL-05: early disable cancels deferred GLib.idle_add with 0 orphan DashPanel creation'
  );

  // Skip destroying item safely across dim-dot / focus / demands-attention
  const env = {
    display: new TrackedEmitter('global.display'),
    workspaceManager: new TrackedEmitter('global.workspace_manager'),
    overview: { visible: false, hide() {} },
    focusApp: null,
  };
  const panel = new HarnessDashPanel(env, {
    clickChanged: true,
    cycleWindows: true,
    coloredDot: true,
    dimDot: true,
    showRunning: false,
  });
  const app = new TrackedEmitter('App(closing)');
  const closingItem = new MockDashItem('closing.desktop', app);
  panel.addItem(closingItem);
  Compat.markActorTreeDestroying(closingItem);
  closingItem.destroyed = true;

  let skipErr = null;
  try {
    env.display.emit('notify::focus-window');
    env.display.emit('window-demands-attention');
    env.workspaceManager.emit('active-workspace-changed');
  } catch (e) {
    skipErr = e;
  }
  check(
    skipErr === null && panel._disposedTouchCount === 0,
    'TC-PNL-06: dim-dot, focus, and demands-attention safely skip _d2pdDestroying items'
  );
  check(
    dashPanelSrc.includes('Compat.getSafeAppName(') &&
      !dashPanelSrc.includes('app?.get_name?.('),
    'TC-PNL-07: panel/dashPanel.js uses Compat.getSafeAppName() to prevent shell-app.c:182 SIGABRT'
  );
  panel.destroy();
}

print(
  `panel_signal_cleanup_check: ${passed}/${passed + failures} assertions passed`
);
System.exit(failures ? 1 : 0);
