/*
 * Dash2Panel Dock — Mutter 51.1 Clutter Anti-SIGABRT Destroy Guard Tests (P0-01)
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

// Run: gjs -m tests/destroy_guard_check.js

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import System from 'system';
import * as Compat from '../compat.js';

const capturedCriticals = [];
GLib.log_set_writer_func((level, fields) => {
  if ((level & GLib.LogLevelFlags.LEVEL_CRITICAL) !== 0) {
    const decoder = new TextDecoder();
    const domain = fields.GLIB_DOMAIN
      ? decoder.decode(fields.GLIB_DOMAIN)
      : '';
    const msg = fields.MESSAGE ? decoder.decode(fields.MESSAGE) : '';
    capturedCriticals.push(`${domain}: ${msg}`);
    return GLib.LogWriterOutput.HANDLED;
  }
  return GLib.LogWriterOutput.UNHANDLED;
});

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

/**
 * Strict Mutter 51.1 ClutterActor/StBin simulator enforcing:
 *   g_assert(n_children < prev_n_children)
 * inside clutter_actor_destroy_all_children().
 */
class StrictActor {
  constructor(name) {
    this.name = name;
    this._handlers = new Map();
    this._children = [];
    this.destroyed = false;
    this.parent = null;
  }

  connect(signal, fn) {
    const list = this._handlers.get(signal) ?? [];
    list.push(fn);
    this._handlers.set(signal, list);
    return list.length;
  }

  listenerCount(signal) {
    return (this._handlers.get(signal) ?? []).length;
  }

  emit(signal) {
    const list = [...(this._handlers.get(signal) ?? [])];
    for (const fn of list) {
      fn(this);
    }
  }

  add_child(child) {
    if (!child) return;
    child.parent = this;
    this._children.push(child);
  }

  remove_child(child) {
    const idx = this._children.indexOf(child);
    if (idx >= 0) {
      this._children.splice(idx, 1);
      child.parent = null;
    }
  }

  get_children() {
    return [...this._children];
  }

  get_n_children() {
    return this._children.length;
  }

  destroyAllChildren() {
    while (this._children.length > 0) {
      const prevN = this._children.length;
      const first = this._children[0];
      first.destroy();
      const idx = this._children.indexOf(first);
      if (idx >= 0) {
        this._children.splice(idx, 1);
        first.parent = null;
      }
      const nextN = this._children.length;
      if (!(nextN < prevN)) {
        throw new Error(
          `SIGABRT: clutter_actor_destroy_all_children assertion failed on ${this.name} ` +
            `(n_children=${nextN} !< prev_n_children=${prevN})`
        );
      }
    }
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit('destroy');
    this.destroyAllChildren();
  }
}

class StrictIconBin extends StrictActor {
  constructor() {
    super('StBin(_iconBin)');
  }

  get child() {
    return this._children[0] ?? null;
  }

  set child(actor) {
    this._children = [];
    if (actor) {
      this.add_child(actor);
    }
  }
}

function createDashItemFixture(reentrantOnIconDestroy = true) {
  let textureCreateCount = 0;
  const iconBin = new StrictIconBin();
  const stIcon = new StrictActor('StIcon');
  stIcon.isStIcon = true;
  iconBin.child = stIcon;

  const baseIcon = new StrictActor('BaseIcon');
  baseIcon._iconBin = iconBin;
  baseIcon.iconSize = 48;
  baseIcon.icon = null;
  baseIcon.add_child(iconBin);
  baseIcon.setIconSize = function (sz) {
    this.iconSize = sz;
    this._createIconTexture(sz);
  };
  baseIcon._createIconTexture = function () {
    textureCreateCount++;
    const replacement = new StrictActor(`StIcon-recreated-${textureCreateCount}`);
    replacement.isStIcon = true;
    this._iconBin.child = replacement;
  };

  if (reentrantOnIconDestroy) {
    // Reproduces Mutter 51.1 crash trigger: StIcon::destroy triggers style/theme
    // cascade that re-entrantly calls BaseIcon._createIconTexture().
    stIcon.connect('destroy', () => {
      baseIcon._createIconTexture(48);
    });
  }

  const appwell = new StrictActor('AppIcon');
  appwell.icon = baseIcon;
  appwell.add_child(baseIcon);

  const item = new StrictActor('DashItemContainer');
  item.child = appwell;
  item.add_child(appwell);

  return {
    item,
    appwell,
    baseIcon,
    iconBin,
    stIcon,
    getTextureCreateCount: () => textureCreateCount,
  };
}

// ---------------------------------------------------------------------
// 1. Harness Self-Check: Unguarded Item Reproduces Mutter 51.1 SIGABRT
// ---------------------------------------------------------------------
{
  const unguarded = createDashItemFixture(true);
  let sigabrtCaught = false;
  try {
    unguarded.item.destroy();
  } catch (e) {
    sigabrtCaught = String(e.message).includes('SIGABRT');
  }
  check(
    sigabrtCaught,
    'TC-DGD-00: strict Mutter 51.1 harness catches unguarded re-entrant _createIconTexture SIGABRT'
  );
}

// ---------------------------------------------------------------------
// 2. Idempotency of Compat.guardDashItemDestroy()
// ---------------------------------------------------------------------
{
  const f = createDashItemFixture(false);
  Compat.guardDashItemDestroy(f.item);
  const c1 = f.item.listenerCount('destroy');
  const wrappedFn = f.baseIcon._createIconTexture;
  Compat.guardDashItemDestroy(f.item);
  Compat.guardDashItemDestroy(f.item);

  check(
    f.item._d2pdDestroyGuarded === true &&
      f.baseIcon._d2pdCreateIconGuarded === true,
    'TC-DGD-01a: guardDashItemDestroy sets canonical _d2pdDestroyGuarded and _d2pdCreateIconGuarded flags'
  );
  check(
    f.item.listenerCount('destroy') === c1 &&
      f.baseIcon._createIconTexture === wrappedFn,
    'TC-DGD-01b: repeated guardDashItemDestroy calls are strictly idempotent'
  );
}

// ---------------------------------------------------------------------
// 3. Normal _createIconTexture Execution Prior to Destroy
// ---------------------------------------------------------------------
{
  const f = createDashItemFixture(false);
  Compat.guardDashItemDestroy(f.item);
  f.baseIcon._createIconTexture(64);
  check(
    f.getTextureCreateCount() === 1 && f.iconBin.get_n_children() === 1,
    'TC-DGD-02: guarded _createIconTexture runs normally before destroy'
  );
}

// ---------------------------------------------------------------------
// 4. Destruction Triggered From Each Node Propagates _d2pdDestroying
// ---------------------------------------------------------------------
for (const triggerName of ['item', 'appwell', 'baseIcon', 'iconBin']) {
  const f = createDashItemFixture(false);
  Compat.guardDashItemDestroy(f.item);
  f[triggerName].emit('destroy');
  const allMarked =
    f.item._d2pdDestroying === true &&
    f.appwell._d2pdDestroying === true &&
    f.baseIcon._d2pdDestroying === true &&
    f.iconBin._d2pdDestroying === true;
  f.baseIcon._createIconTexture(48);
  check(
    allMarked &&
      f.getTextureCreateCount() === 0 &&
      Compat.getStIcon(f.appwell) === null,
    `TC-DGD-03 (${triggerName}): destroy signal marks full actor tree and blocks _createIconTexture & getStIcon`
  );
}

// ---------------------------------------------------------------------
// 5. Strict Mutter 51.1 Re-Entrant Destroy Succeeds Without SIGABRT
// ---------------------------------------------------------------------
{
  const f = createDashItemFixture(true);
  Compat.guardDashItemDestroy(f.item);
  let err = null;
  try {
    f.item.destroy();
  } catch (e) {
    err = e;
  }
  check(
    err === null &&
      f.getTextureCreateCount() === 0 &&
      f.iconBin.get_n_children() === 0,
    'TC-DGD-04: guarded DashIcon/BaseIcon/_iconBin destroys cleanly with 0 re-entrant allocations'
  );
}

// ---------------------------------------------------------------------
// 6. _showAppsIcon Guard via Compat.setupDashProxy & Direct Guard
// ---------------------------------------------------------------------
{
  const showApps = createDashItemFixture(true);
  const dash = {
    _showAppsIcon: showApps.item,
    _adjustIconSize() {},
    _createAppItem() {
      return createDashItemFixture(true).item;
    },
  };
  Compat.setupDashProxy(dash);
  let err = null;
  try {
    showApps.item.destroy();
  } catch (e) {
    err = e;
  }
  check(
    err === null &&
      showApps.item._d2pdDestroyGuarded === true &&
      showApps.iconBin.get_n_children() === 0,
    'TC-DGD-05: _showAppsIcon is guarded by setupDashProxy and survives re-entrant destroy'
  );
}

// ---------------------------------------------------------------------
// 7. markActorTreeDestroying on DashButton._dashContainer + _showAppsIcon
// ---------------------------------------------------------------------
{
  const f1 = createDashItemFixture(true);
  const f2 = createDashItemFixture(true);
  const dashContainer = new StrictActor('_dashContainer');
  dashContainer.add_child(f1.item);
  dashContainer.add_child(f2.item);

  Compat.guardDashItemDestroy(f1.item);
  Compat.guardDashItemDestroy(f2.item);
  Compat.markActorTreeDestroying(dashContainer);
  for (const child of dashContainer.get_children()) {
    Compat.markActorTreeDestroying(child);
  }

  let err = null;
  try {
    dashContainer.destroy();
  } catch (e) {
    err = e;
  }
  check(
    err === null &&
      Compat.isActorDestroying(dashContainer) === true &&
      dashContainer.get_n_children() === 0 &&
      f1.getTextureCreateCount() === 0 &&
      f2.getTextureCreateCount() === 0,
    'TC-DGD-06: markActorTreeDestroying protects DashButton._dashContainer before super.destroy()'
  );
}

// ---------------------------------------------------------------------
// 8. _cleanupIcon(c, fromIconDestroy) Anti-Sync uiGroup.remove_child Contract
// ---------------------------------------------------------------------
{
  const uiGroup = new StrictActor('Main.uiGroup');
  const labelFromDestroy = new StrictActor('DashLabel-1');
  const labelFromTeardown = new StrictActor('DashLabel-2');
  uiGroup.add_child(labelFromDestroy);
  uiGroup.add_child(labelFromTeardown);

  let syncRemoveDuringIconDestroy = false;
  let inIconDestroyCallback = false;

  const origRemove = uiGroup.remove_child.bind(uiGroup);
  uiGroup.remove_child = (child) => {
    if (inIconDestroyCallback) {
      syncRemoveDuringIconDestroy = true;
    }
    origRemove(child);
  };

  function cleanupIcon(c, fromIconDestroy = false) {
    Compat.markActorTreeDestroying(c);
    if (c._label) {
      if (!fromIconDestroy && c._label.parent) {
        c._label.parent.remove_child(c._label);
      }
      c._label = null;
    }
  }

  const c1 = createDashItemFixture(true);
  c1.item._label = labelFromDestroy;
  Compat.guardDashItemDestroy(c1.item);
  c1.stIcon.connect('destroy', () => {
    inIconDestroyCallback = true;
    cleanupIcon(c1.item, true);
    inIconDestroyCallback = false;
  });
  c1.item.destroy();

  check(
    syncRemoveDuringIconDestroy === false &&
      c1.item._label === null &&
      uiGroup.get_children().includes(labelFromDestroy),
    'TC-DGD-07a: _cleanupIcon(c, true) skips sync uiGroup.remove_child(c._label) inside St.Icon::destroy'
  );

  const c2 = createDashItemFixture(false);
  c2.item._label = labelFromTeardown;
  cleanupIcon(c2.item, false);
  check(
    c2.item._label === null &&
      !uiGroup.get_children().includes(labelFromTeardown),
    'TC-DGD-07b: _cleanupIcon(c, false) detaches c._label cleanly during destroyDash()'
  );
}

// ---------------------------------------------------------------------
// 9. Stress Test: 100 Rapid Create -> Guard -> Re-Entrant Destroy Cycles
// ---------------------------------------------------------------------
{
  let stressErrors = 0;
  let totalLeakedChildren = 0;
  for (let i = 0; i < 100; i++) {
    const f = createDashItemFixture(true);
    Compat.guardDashItemDestroy(f.item);
    try {
      f.item.destroy();
    } catch (_e) {
      stressErrors++;
    }
    totalLeakedChildren += f.iconBin.get_n_children() + f.getTextureCreateCount();
  }
  check(
    stressErrors === 0 && totalLeakedChildren === 0,
    'TC-DGD-08: 100 rapid create->guard->destroy stress cycles pass with 0 SIGABRT and 0 leaked children'
  );
}

// ---------------------------------------------------------------------
// 10. RUNTIME-DISPOSE-01: Zero Gjs-CRITICAL on Disposed GObjects During
//     'destroy' Callbacks & markActorTreeDestroying() (GNOME Shell 51.2)
// ---------------------------------------------------------------------
{
  let disposedPropertyReads = 0;

  class StrictDisposedActor extends StrictActor {
    constructor(name) {
      super(name);
      this.disposed = false;
      this._childRef = null;
      this._iconRef = null;
    }

    get child() {
      if (this.disposed) {
        disposedPropertyReads++;
      }
      return this._childRef;
    }

    set child(actor) {
      this._childRef = actor;
    }

    get icon() {
      if (this.disposed) {
        disposedPropertyReads++;
      }
      return this._iconRef;
    }

    set icon(actor) {
      this._iconRef = actor;
    }

    get_children() {
      if (this.disposed) {
        disposedPropertyReads++;
      }
      return super.get_children();
    }

    toString() {
      if (this.disposed) {
        return `[object (DISPOSED) instance wrapper ${this.name}]`;
      }
      return `[object instance wrapper ${this.name}]`;
    }
  }

  let textureCreateCount = 0;
  const stIcon = new StrictDisposedActor('StIcon');
  stIcon.isStIcon = true;
  const iconBin = new StrictDisposedActor('StBin(_iconBin)');
  iconBin.child = stIcon;
  iconBin.add_child(stIcon);

  const baseIcon = new StrictDisposedActor('BaseIcon');
  baseIcon._iconBin = iconBin;
  baseIcon.iconSize = 48;
  baseIcon.icon = stIcon;
  baseIcon.add_child(iconBin);
  baseIcon._createIconTexture = function () {
    textureCreateCount++;
  };

  const appwell = new StrictDisposedActor('AppIcon');
  appwell.icon = baseIcon;
  appwell.add_child(baseIcon);

  const item = new StrictDisposedActor('DashItemContainer');
  item.child = appwell;
  item.add_child(appwell);

  Compat.guardDashItemDestroy(item);

  // Simulate GNOME Shell 51.2 clutter_actor_dispose() bottom-up order:
  // child actors are already disposed when guardDashItemDestroy 'destroy'
  // callbacks execute; callbacks must only use pre-captured references.
  stIcon.disposed = true;
  iconBin.disposed = true;
  iconBin.emit('destroy');
  baseIcon.disposed = true;
  baseIcon.emit('destroy');
  appwell.disposed = true;
  appwell.emit('destroy');
  item.disposed = true;
  item.emit('destroy');
  baseIcon._createIconTexture(48);

  const allMarked =
    Compat.isActorDestroying(item) &&
    Compat.isActorDestroying(appwell) &&
    Compat.isActorDestroying(baseIcon) &&
    Compat.isActorDestroying(iconBin) &&
    Compat.isActorDestroying(stIcon);

  check(
    disposedPropertyReads === 0 &&
      allMarked &&
      textureCreateCount === 0 &&
      Compat.getStIcon(appwell) === null,
    `TC-DGD-09a (RUNTIME-DISPOSE-01): guardDashItemDestroy 'destroy' handlers avoid property/get_children reads on disposed actors (reads=${disposedPropertyReads})`
  );
}

{
  // Real GJS GObject subclass whose child/icon/get_children read native C
  // GObject state (this.ref_count), so accessing them after run_dispose()
  // emits a genuine Gjs-CRITICAL caught by GLib.log_set_writer_func.
  const MockDisposedGActor = GObject.registerClass(
    {
      Signals: { destroy: {} },
    },
    class MockDisposedGActor extends GObject.Object {
      _init() {
        super._init();
        this._mockChild = null;
        this._mockIcon = null;
        this._mockChildren = [];
      }

      get child() {
        void this.ref_count;
        return this._mockChild;
      }

      set child(actor) {
        this._mockChild = actor;
      }

      get icon() {
        void this.ref_count;
        return this._mockIcon;
      }

      set icon(actor) {
        this._mockIcon = actor;
      }

      get_children() {
        void this.ref_count;
        return [...this._mockChildren];
      }
    }
  );

  const critBefore = capturedCriticals.length;
  let textureCreateCount = 0;

  const stIcon = new MockDisposedGActor();
  stIcon.isStIcon = true;
  const iconBin = new MockDisposedGActor();
  iconBin.child = stIcon;
  iconBin._mockChildren.push(stIcon);

  const baseIcon = new MockDisposedGActor();
  baseIcon._iconBin = iconBin;
  baseIcon.iconSize = 48;
  baseIcon.icon = stIcon;
  baseIcon._mockChildren.push(iconBin);
  baseIcon._createIconTexture = function () {
    textureCreateCount++;
  };

  const appwell = new MockDisposedGActor();
  appwell.icon = baseIcon;
  appwell._mockChildren.push(baseIcon);

  const item = new MockDisposedGActor();
  item.child = appwell;
  item._mockChildren.push(appwell);

  Compat.guardDashItemDestroy(item);
  item.connect('destroy', () => {
    Compat.markActorTreeDestroying(item);
  });

  // Real bottom-up GObject disposal sequence matching Mutter 51.2 teardown
  stIcon.run_dispose();
  iconBin.emit('destroy');
  iconBin.run_dispose();
  baseIcon.emit('destroy');
  baseIcon.run_dispose();
  appwell.emit('destroy');
  appwell.run_dispose();
  item.emit('destroy');
  item.run_dispose();

  // Direct post-dispose invocations must also produce 0 Gjs-CRITICAL
  Compat.markActorTreeDestroying(item);
  Compat.markActorTreeDestroying(appwell);
  baseIcon._createIconTexture(48);
  const resolvedIcon = Compat.getStIcon(appwell);

  const critDelta = capturedCriticals.length - critBefore;
  const allDestroying =
    Compat.isActorDestroying(item) &&
    Compat.isActorDestroying(appwell) &&
    Compat.isActorDestroying(baseIcon) &&
    Compat.isActorDestroying(iconBin) &&
    Compat.isActorDestroying(stIcon);

  check(
    critDelta === 0 &&
      allDestroying &&
      textureCreateCount === 0 &&
      resolvedIcon === null,
    `TC-DGD-09b (RUNTIME-DISPOSE-01): real disposed GObject hierarchy emits 0 Gjs-CRITICAL during destroy & markActorTreeDestroying (criticals=${critDelta})`
  );

  // Direct unguarded disposed C GObject + MockDisposedGActor safety check
  const critBeforeUnguarded = capturedCriticals.length;
  const rawAction = new Gio.SimpleAction({ name: 'd2pd-disposed-action' });
  const rawActor = new MockDisposedGActor();
  rawAction.run_dispose();
  rawActor.run_dispose();

  Compat.markActorTreeDestroying(rawAction);
  Compat.markActorTreeDestroying(rawActor);
  const rawActionDestroying = Compat.isActorDestroying(rawAction);
  const rawActorDestroying = Compat.isActorDestroying(rawActor);
  const critDeltaUnguarded = capturedCriticals.length - critBeforeUnguarded;

  check(
    critDeltaUnguarded === 0 && rawActionDestroying && rawActorDestroying,
    `TC-DGD-09c (RUNTIME-DISPOSE-01): markActorTreeDestroying & isActorDestroying on unguarded disposed GObjects emit 0 Gjs-CRITICAL (criticals=${critDeltaUnguarded})`
  );
}

print(`destroy_guard_check: ${passed}/${passed + failures} assertions passed`);
System.exit(failures ? 1 : 0);
