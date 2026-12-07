/*
 * Dash2Panel Dock — GNOME 46-51 Compatibility Layer Unit Tests
 *
 * Original work Copyright (C) 2022-2026 icedman (dash2dock-lite)
 * Modified 2026 by vxxuz for dash2panel-dock
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Run: gjs -m tests/compat_check.js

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

// ---------------------------------------------------------------------
// 1. App ID Resolution (GNOME 46-51)
// ---------------------------------------------------------------------
const appwell50 = {
  _id: 'org.gnome.Nautilus.desktop',
  app: { get_id: () => 'org.gnome.Nautilus.desktop' },
  getId() {
    return this.app.get_id();
  },
};
const appwellLegacy = {
  _id: 'org.gnome.Terminal.desktop',
  app: { get_id: () => 'org.gnome.Terminal.desktop' },
};
const appwellDirectId = {
  id: 'org.gnome.TextEditor.desktop',
  _id: 'fallback.desktop',
};
const appwellPrivate = {
  _id: 'org.gnome.Calculator.desktop',
};
const appwellThrowing = {
  getId() {
    throw new Error('broken getter');
  },
  app: { get_id: () => 'org.gnome.Recovered.desktop' },
};

check(
  Compat.getAppId(appwell50) === 'org.gnome.Nautilus.desktop',
  'TC-CMP-01a: getAppId resolves via getId() on GNOME 50/51 AppIcon'
);
check(
  Compat.getAppId(appwellLegacy) === 'org.gnome.Terminal.desktop',
  'TC-CMP-01b: getAppId falls back to app.get_id()'
);
check(
  Compat.getAppId(appwellDirectId) === 'org.gnome.TextEditor.desktop',
  'TC-CMP-01c: getAppId falls back to .id before ._id'
);
check(
  Compat.getAppId(appwellPrivate) === 'org.gnome.Calculator.desktop',
  'TC-CMP-01d: getAppId falls back to ._id'
);
check(
  Compat.getAppId(appwellThrowing) === 'org.gnome.Recovered.desktop',
  'TC-CMP-01e: getAppId recovers cleanly when getId() throws'
);
check(
  Compat.getAppId(null) === '' && Compat.getAppId({}) === '',
  'TC-CMP-01f: getAppId handles null and empty objects'
);

// ---------------------------------------------------------------------
// 2. AppFavorites Queries (getFavorites -> getFavoriteMap -> _getIds)
// ---------------------------------------------------------------------
const mockFavApps = [
  { get_id: () => 'org.gnome.Nautilus.desktop' },
  { get_id: () => 'org.gnome.Software.desktop' },
  { get_id: () => 'org.gnome.Settings.desktop' },
];
const mockFavPublic = {
  getFavorites: () => mockFavApps,
  getFavoriteMap: () => ({
    'org.gnome.Nautilus.desktop': mockFavApps[0],
    'org.gnome.Software.desktop': mockFavApps[1],
    'org.gnome.Settings.desktop': mockFavApps[2],
  }),
  isFavorite: (id) => mockFavApps.some((a) => a.get_id() === id),
};
const mockFavMapOnly = {
  getFavoriteMap: () => ({ 'a.desktop': {}, 'b.desktop': {} }),
};
const mockFavLegacyOnly = {
  _getIds: () => ['legacy1.desktop', 'legacy2.desktop'],
};

const pubFavs = Compat.getFavoriteAppIds(mockFavPublic);
check(
  pubFavs.length === 3 && pubFavs[0] === 'org.gnome.Nautilus.desktop',
  'TC-CMP-02a: getFavoriteAppIds uses public getFavorites()'
);
const mapFavs = Compat.getFavoriteAppIds(mockFavMapOnly);
check(
  mapFavs.length === 2 && mapFavs.includes('a.desktop'),
  'TC-CMP-02b: getFavoriteAppIds falls back to getFavoriteMap()'
);
const legFavs = Compat.getFavoriteAppIds(mockFavLegacyOnly);
check(
  legFavs.length === 2 && legFavs[0] === 'legacy1.desktop',
  'TC-CMP-02c: getFavoriteAppIds falls back to legacy _getIds()'
);
check(
  Compat.getFavoriteAppIds(null).length === 0,
  'TC-CMP-02d: getFavoriteAppIds returns [] on null'
);
check(
  Compat.isFavoriteApp(mockFavPublic, 'org.gnome.Nautilus.desktop') === true &&
    Compat.isFavoriteApp(mockFavPublic, 'missing.desktop') === false &&
    Compat.isFavoriteApp(mockFavLegacyOnly, 'legacy2.desktop') === true,
  'TC-CMP-02e: isFavoriteApp supports public API and fallback membership check'
);

// ---------------------------------------------------------------------
// 3. BaseIcon -> St.Icon Extraction (GNOME 46-51 + _d2pdDestroying)
// ---------------------------------------------------------------------
const stIcon50 = { isStIcon: true, name: 'st-icon-50' };
const stIcon46 = { isStIcon: true, name: 'st-icon-46' };
const stIconDirect = { isStIcon: true, name: 'st-icon-direct' };
const stIconLazy = { isStIcon: true, name: 'st-icon-lazy' };

check(
  Compat.getStIcon({ icon: { icon: null, _iconBin: { child: stIcon50 } } }) ===
    stIcon50,
  'TC-CMP-03a: getStIcon extracts GNOME 50/51 _iconBin.child'
);
check(
  Compat.getStIcon({ icon: { icon: stIcon46, _iconBin: null } }) === stIcon46,
  'TC-CMP-03b: getStIcon extracts GNOME 46-48 baseIcon.icon'
);
check(
  Compat.getStIcon({ icon: stIconDirect }) === stIconDirect,
  'TC-CMP-03c: getStIcon returns direct St.Icon immediately'
);

let lazyCalls = 0;
const lazyAppwell = {
  icon: {
    icon: null,
    _iconBin: { child: null },
    iconSize: 48,
    setIconSize(sz) {
      this._createIconTexture(sz);
    },
    _createIconTexture() {
      lazyCalls++;
      this._iconBin.child = stIconLazy;
    },
  },
};
check(
  Compat.getStIcon(lazyAppwell) === stIconLazy && lazyCalls === 1,
  'TC-CMP-03d: getStIcon initializes lazy BaseIcon via _createIconTexture when live'
);

let blockedLazyCalls = 0;
const destroyingAppwell = {
  _d2pdDestroying: true,
  icon: {
    icon: null,
    _iconBin: { child: null },
    iconSize: 48,
    setIconSize() {},
    _createIconTexture() {
      blockedLazyCalls++;
    },
  },
};
check(
  Compat.getStIcon(destroyingAppwell) === null && blockedLazyCalls === 0,
  'TC-CMP-03e: getStIcon returns null without calling _createIconTexture when _d2pdDestroying'
);
check(
  Compat.getStIcon(null) === null && Compat.getStIcon({}) === null,
  'TC-CMP-03f: getStIcon handles null/empty appwell'
);

// ---------------------------------------------------------------------
// 4. Overview ShowApps Compatibility
// ---------------------------------------------------------------------
let ovShown = 0;
let ovToggled = 0;
const mockOverview = {
  visible: false,
  showApps() {
    ovShown++;
  },
  toggle() {
    ovToggled++;
  },
};
Compat.showOverviewApps(mockOverview);
check(
  ovShown === 1 && ovToggled === 0,
  'TC-CMP-04a: showOverviewApps invokes showApps() when overview hidden'
);
mockOverview.visible = true;
Compat.showOverviewApps(mockOverview);
check(
  ovToggled === 1,
  'TC-CMP-04b: showOverviewApps invokes toggle() when overview visible'
);

// ---------------------------------------------------------------------
// 5. Meta.Window Maximize / Unmaximize Arity (46-48 vs 49-51)
// ---------------------------------------------------------------------
let legacyMaxArg = null;
Compat.maximizeWindow({
  maximize(flags) {
    legacyMaxArg = flags;
  },
});
check(
  legacyMaxArg === 3,
  'TC-CMP-05a: maximizeWindow passes flag 3 for GNOME 46-48 arity 1'
);

let modernMaxArgs = -1;
Compat.maximizeWindow({
  maximize() {
    modernMaxArgs = arguments.length;
  },
});
check(
  modernMaxArgs === 0,
  'TC-CMP-05b: maximizeWindow passes 0 args for GNOME 49-51 arity 0'
);

let legacyUnmaxArg = null;
Compat.unmaximizeWindow({
  unmaximize(flags) {
    legacyUnmaxArg = flags;
  },
});
check(
  legacyUnmaxArg === 3,
  'TC-CMP-05c: unmaximizeWindow passes flag 3 for GNOME 46-48 arity 1'
);

let modernUnmaxArgs = -1;
Compat.unmaximizeWindow({
  unmaximize() {
    modernUnmaxArgs = arguments.length;
  },
});
check(
  modernUnmaxArgs === 0,
  'TC-CMP-05d: unmaximizeWindow passes 0 args for GNOME 49-51 arity 0'
);

if (typeof Compat.isWindowMaximized === 'function') {
  check(
    Compat.isWindowMaximized({ is_maximized: () => true }) === true &&
      Compat.isWindowMaximized({ get_maximized: () => 3 }) === true &&
      Compat.isWindowMaximized({ get_maximized: () => 1 }) === false,
    'TC-CMP-05e: isWindowMaximized supports is_maximized() and get_maximized()'
  );
}

// ---------------------------------------------------------------------
// 6. Dynamic GioUnix DesktopAppInfo Compat (P0-10)
// ---------------------------------------------------------------------
if (typeof Compat.getDesktopAppInfoClass === 'function') {
  const cls = Compat.getDesktopAppInfoClass();
  check(
    cls !== null && typeof cls.new_from_keyfile === 'function',
    'TC-CMP-06a: getDesktopAppInfoClass resolves GioUnix/Gio DesktopAppInfo dynamically'
  );
}
if (typeof Compat.createDesktopAppInfoFromFilename === 'function') {
  check(
    Compat.createDesktopAppInfoFromFilename(null) === null,
    'TC-CMP-06b: createDesktopAppInfoFromFilename(null) returns null safely'
  );
}

// ---------------------------------------------------------------------
// 7. St.BoxLayout Orientation, Dash Encapsulation & Proxy Setup
// ---------------------------------------------------------------------
if (typeof Compat.setBoxOrientation === 'function') {
  const modernBox = { orientation: 0 };
  const layoutMgrBox = { layout_manager: { orientation: 0 } };
  const legacyBox = { vertical: false };

  Compat.setBoxOrientation(modernBox, 1);
  Compat.setBoxOrientation(layoutMgrBox, true);
  Compat.setBoxOrientation(legacyBox, true);

  check(
    modernBox.orientation === 1,
    'TC-CMP-07a: setBoxOrientation sets .orientation on GNOME 48-51 St.BoxLayout'
  );
  check(
    layoutMgrBox.layout_manager.orientation === 1,
    'TC-CMP-07b: setBoxOrientation falls back to layout_manager.orientation'
  );
  check(
    legacyBox.vertical === true,
    'TC-CMP-07c: setBoxOrientation falls back to .vertical on GNOME 46-47'
  );
}

const mockBox = {
  get_children: () => [],
  layout_manager: { orientation: 0 },
  text_direction: 1,
};
const mockContainer = {
  last_child: mockBox,
  layout_manager: { orientation: 0 },
  text_direction: 1,
};
const mockShowApps = {
  visible: true,
  opacity: 255,
  child: { reactive: true, track_hover: true },
  connect: () => 1,
};
const mockBg = { visible: true, style: '', first_child: null };
const mockDash = {
  _box: mockBox,
  _dashContainer: mockContainer,
  last_child: mockContainer,
  _showAppsIcon: mockShowApps,
  _background: mockBg,
  _adjustIconSize() {
    return 48;
  },
  _createAppItem(app) {
    return { child: { visible: true, connect: () => 1 }, app, connect: () => 1 };
  },
};

check(
  Compat.getDashBox(mockDash) === mockBox &&
    Compat.getDashContainer(mockDash) === mockContainer &&
    Compat.getDashShowAppsIcon(mockDash) === mockShowApps &&
    Compat.getDashBackground(mockDash) === mockBg,
  'TC-CMP-08a: Dash encapsulation accessors resolve without private leakage'
);

Compat.setupDashProxy(mockDash);
mockDash._adjustIconSize();
const proxyItem = mockDash._createAppItem('org.gnome.Test.desktop');
check(
  proxyItem.child.visible === false &&
    proxyItem._d2pdDestroyGuarded === true &&
    mockDash.opacity === 0,
  'TC-CMP-08b: setupDashProxy hides proxy item, installs destroy guard, resets dash opacity'
);

Compat.setDashOrientation(mockDash, 1);
check(
  mockContainer.layout_manager.orientation === 1 &&
    mockBox.layout_manager.orientation === 1,
  'TC-CMP-08c: setDashOrientation updates both container and box'
);

Compat.setDashLayoutDirection(mockDash, true);
check(
  mockContainer.text_direction === 2 && mockBox.text_direction === 1,
  'TC-CMP-08d: setDashLayoutDirection applies RTL on container and LTR on box'
);

const visState = { hiddenChild: mockContainer };
Compat.setOverviewDashVisibility(mockDash, false, visState);
check(
  mockDash.opacity === 0 &&
    mockBg.style.includes('transparent') &&
    mockShowApps.opacity === 0 &&
    mockShowApps.child.reactive === false,
  'TC-CMP-08e: setOverviewDashVisibility(false) hides dash, background, and showApps'
);

Compat.setOverviewDashVisibility(mockDash, true, visState);
check(
  mockDash.opacity === 255 &&
    mockBg.style === '' &&
    mockShowApps.opacity === 255 &&
    mockShowApps.child.reactive === true &&
    visState.hiddenChild === null &&
    !('__box' in mockDash),
  'TC-CMP-08f: setOverviewDashVisibility(true) restores all state with zero __box expando'
);

if (typeof Compat.safeRemoveSource === 'function') {
  check(
    Compat.safeRemoveSource(0) === 0 && Compat.safeRemoveSource(null) === 0,
    'TC-CMP-09: safeRemoveSource returns 0 cleanly for inactive IDs'
  );
}

// Regression: window-backed Shell.App with 0 windows / STOPPED state must
// NEVER invoke app.get_name() (prevents fatal g_assert in src/shell-app.c:182).
{
  let stoppedNameCalls = 0;
  const stoppedWindowBacked = {
    state: 0,
    is_window_backed: () => true,
    get_n_windows: () => 0,
    get_windows: () => [],
    get_name: () => {
      stoppedNameCalls++;
      throw new Error('shell-app.c:182 SIGABRT simulation');
    },
  };
  check(
    Compat.getSafeAppName(stoppedWindowBacked) === '' &&
      stoppedNameCalls === 0,
    'TC-CMP-10a: getSafeAppName skips get_name() on STOPPED/0-window window-backed app'
  );

  let runningNameCalls = 0;
  const runningWindowBacked = {
    state: 2,
    is_window_backed: () => true,
    get_n_windows: () => 1,
    get_windows: () => [{}],
    get_name: () => {
      runningNameCalls++;
      return 'Transient Window';
    },
  };
  check(
    Compat.getSafeAppName(runningWindowBacked) === 'Transient Window' &&
      runningNameCalls === 1,
    'TC-CMP-10b: getSafeAppName reads name for RUNNING window-backed app with live windows'
  );

  let desktopNameCalls = 0;
  const desktopStopped = {
    state: 0,
    is_window_backed: () => false,
    get_n_windows: () => 0,
    get_windows: () => [],
    get_name: () => {
      desktopNameCalls++;
      return 'Firefox';
    },
  };
  check(
    Compat.getSafeAppName(desktopStopped) === 'Firefox' &&
      desktopNameCalls === 1,
    'TC-CMP-10c: getSafeAppName still reads name for .desktop-backed STOPPED app'
  );
}

print(`compat_check: ${passed}/${passed + failures} assertions passed`);
System.exit(failures ? 1 : 0);
