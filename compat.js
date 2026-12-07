/*
 * Dash2Panel Dock — GNOME Shell 46-51 Compatibility & Mutter 51.1 Clutter Safety
 *
 * Derived from:
 *   - dash2dock-lite, Copyright (C) 2022-2026 icedman
 *   - dash-in-panel,  Copyright (C) 2026 @fthx
 * Unified and modified 2026 by vxxuz for dash2panel-dock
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

import {
  CREATE_ICON_GUARDED_FLAG,
  DESTROY_FLAG,
  DESTROY_GUARDED_FLAG,
  LOG_PREFIX,
} from './constants.js';

let GObject = null;
let Gio = null;
let GioUnix = null;
let GLib = null;
let St = null;
let Clutter = null;
let Config = null;

try {
  GObject = (await import('gi://GObject')).default;
} catch (_err) {
  // GObject unavailable in non-GJS environments
}

try {
  Gio = (await import('gi://Gio')).default;
} catch (_err) {
  // Gio unavailable in minimal mock environments
}

try {
  GioUnix = (await import('gi://GioUnix')).default;
} catch (_err) {
  // GioUnix typelib may be absent on some GNOME 46 installations
}

try {
  GLib = (await import('gi://GLib')).default;
} catch (_err) {
  // GLib unavailable in non-GJS environments
}

try {
  St = (await import('gi://St')).default;
} catch (_err) {
  // St unavailable outside GNOME Shell
}

try {
  Clutter = (await import('gi://Clutter')).default;
} catch (_err) {
  // Clutter unavailable outside GNOME Shell
}

try {
  Config = await import('resource:///org/gnome/shell/misc/config.js');
} catch (_err) {
  // Shell config unavailable in standalone gjs -m test environments
}

const ORIENT_HORIZONTAL = Clutter?.Orientation?.HORIZONTAL ?? 0;
const ORIENT_VERTICAL = Clutter?.Orientation?.VERTICAL ?? 1;
const META_MAXIMIZE_BOTH = 3;
const GUARDED_NODES_PROP = '_d2pdGuardedNodes';
const _destroyingActors = new WeakSet();

/**
 * Parse GNOME Shell major version from Config.PACKAGE_VERSION or a provided string.
 *
 * @param {string|null} [versionString]
 * @returns {number} Major version integer (e.g. 46..51) or 0 when unknown
 */
export function getShellMajorVersion(versionString = null) {
  const raw =
    typeof versionString === 'string'
      ? versionString
      : typeof Config?.PACKAGE_VERSION === 'string'
        ? Config.PACKAGE_VERSION
        : '';
  const match = /^(\d+)/.exec(raw.trim());
  return match ? Number.parseInt(match[1], 10) : 0;
}

export const shellVersion = getShellMajorVersion();

/**
 * Detect whether the GNOME Shell St theme engine supports `-st-accent-color` (GNOME 47+).
 *
 * @param {number|string|null} [versionOverride]
 * @returns {boolean}
 */
export function supportsAccentColor(versionOverride = null) {
  const major =
    typeof versionOverride === 'number'
      ? versionOverride
      : typeof versionOverride === 'string'
        ? getShellMajorVersion(versionOverride)
        : getShellMajorVersion();
  return major >= 47;
}

/**
 * Resolve DesktopAppInfo class with dynamic GioUnix -> Gio fallback for GNOME 46-51.
 *
 * @param {object|null} [overrides] Optional { GioUnix, Gio } for unit tests
 * @returns {object|null}
 */
export function getDesktopAppInfoClass(overrides = null) {
  const unixMod =
    overrides && 'GioUnix' in overrides ? overrides.GioUnix : GioUnix;
  const gioMod = overrides && 'Gio' in overrides ? overrides.Gio : Gio;
  return unixMod?.DesktopAppInfo ?? gioMod?.DesktopAppInfo ?? null;
}

/**
 * Construct a DesktopAppInfo from a .desktop filename safely across GNOME 46-51.
 *
 * @param {string} filename
 * @param {object|null} [overrides]
 * @returns {object|null}
 */
export function createDesktopAppInfoFromFilename(filename, overrides = null) {
  const DesktopAppInfo = getDesktopAppInfoClass(overrides);
  if (!DesktopAppInfo || !filename) return null;
  try {
    return DesktopAppInfo.new_from_filename(filename);
  } catch (err) {
    console.error(
      `${LOG_PREFIX} compat createDesktopAppInfoFromFilename`,
      err
    );
    return null;
  }
}

/**
 * Construct a DesktopAppInfo from an in-memory GLib.KeyFile safely across GNOME 46-51.
 *
 * @param {object} keyFile
 * @param {object|null} [overrides]
 * @returns {object|null}
 */
export function createDesktopAppInfoFromKeyFile(keyFile, overrides = null) {
  const DesktopAppInfo = getDesktopAppInfoClass(overrides);
  if (!DesktopAppInfo || !keyFile) return null;
  try {
    return DesktopAppInfo.new_from_keyfile(keyFile);
  } catch (err) {
    console.error(
      `${LOG_PREFIX} compat createDesktopAppInfoFromKeyFile`,
      err
    );
    return null;
  }
}

/**
 * Normalize boolean or Clutter.Orientation value into numeric Clutter.Orientation.
 *
 * @param {boolean|number} orientation
 * @returns {number}
 */
export function normalizeOrientation(orientation) {
  if (typeof orientation === 'boolean') {
    return orientation ? ORIENT_VERTICAL : ORIENT_HORIZONTAL;
  }
  return orientation === ORIENT_VERTICAL ? ORIENT_VERTICAL : ORIENT_HORIZONTAL;
}

/**
 * Feature-detect and set orientation on St.BoxLayout across GNOME 46-47 (.vertical)
 * and GNOME 48-51 (.orientation / layout_manager.orientation).
 *
 * @param {object} box
 * @param {boolean|number} isVertical
 */
export function setBoxLayoutOrientation(box, isVertical) {
  if (!box) return;
  const orient = normalizeOrientation(isVertical);
  const verticalBool = orient === ORIENT_VERTICAL;
  try {
    if ('orientation' in box) {
      box.orientation = orient;
    } else if (box.layout_manager && 'orientation' in box.layout_manager) {
      box.layout_manager.orientation = orient;
    } else if ('vertical' in box) {
      box.vertical = verticalBool;
    }
  } catch (err) {
    console.error(`${LOG_PREFIX} compat setBoxLayoutOrientation`, err);
  }
}

export const setBoxOrientation = setBoxLayoutOrientation;

/**
 * Create an St.BoxLayout with cross-version orientation handling.
 *
 * @param {object} [params]
 * @returns {object|null}
 */
export function createBoxLayout(params = {}) {
  if (!St?.BoxLayout) return null;
  const { vertical, orientation, ...rest } = params;
  const box = new St.BoxLayout(rest);
  if (orientation !== undefined || vertical !== undefined) {
    setBoxLayoutOrientation(box, orientation ?? Boolean(vertical));
  }
  return box;
}

/**
 * Resolve favorite app IDs using public AppFavorites APIs before legacy fallback.
 *
 * @param {object} favManager
 * @returns {string[]}
 */
export function getFavoriteAppIds(favManager) {
  if (!favManager) return [];
  if (typeof favManager.getFavorites === 'function') {
    try {
      const apps = favManager.getFavorites();
      if (Array.isArray(apps)) {
        return apps
          .map((app) =>
            typeof app?.get_id === 'function' ? app.get_id() : (app?.id ?? '')
          )
          .filter(Boolean);
      }
    } catch (err) {
      console.error(`${LOG_PREFIX} compat getFavorites`, err);
    }
  }
  if (typeof favManager.getFavoriteMap === 'function') {
    try {
      const map = favManager.getFavoriteMap();
      if (map && typeof map === 'object') {
        return Object.keys(map);
      }
    } catch (err) {
      console.error(`${LOG_PREFIX} compat getFavoriteMap`, err);
    }
  }
  if (typeof favManager._getIds === 'function') {
    try {
      const ids = favManager._getIds();
      return Array.isArray(ids) ? ids : [];
    } catch (err) {
      console.error(`${LOG_PREFIX} compat _getIds`, err);
    }
  }
  return [];
}

/**
 * Check whether an app ID is present in AppFavorites.
 *
 * @param {object} favManager
 * @param {string} appId
 * @returns {boolean}
 */
export function isFavoriteApp(favManager, appId) {
  if (!favManager || !appId) return false;
  if (typeof favManager.isFavorite === 'function') {
    try {
      return Boolean(favManager.isFavorite(appId));
    } catch (_err) {
      // Fall back to list lookup below
    }
  }
  return getFavoriteAppIds(favManager).includes(appId);
}

/**
 * Resolve an application ID from a DashIcon / AppIcon instance.
 *
 * @param {object} appwell
 * @returns {string}
 */
export function getAppId(appwell) {
  if (!appwell) return '';
  if (typeof appwell.getId === 'function') {
    try {
      const id = appwell.getId();
      if (id) return id;
    } catch (_err) {
      // Ignore and try next accessor
    }
  }
  if (appwell.app && typeof appwell.app.get_id === 'function') {
    try {
      const id = appwell.app.get_id();
      if (id) return id;
    } catch (_err) {
      // Ignore and try next accessor
    }
  }
  if (appwell.id) return appwell.id;
  if (appwell._id) return appwell._id;
  return '';
}

/**
 * Check whether a GJS GObject wrapper points to an already-disposed or
 * finalized native GObject without emitting any Gjs-CRITICAL log.
 *
 * @param {unknown} obj
 * @returns {boolean}
 */
export function isDisposedGObject(obj) {
  if (!obj || typeof obj !== 'object' || !GObject?.Object) return false;
  try {
    if (!(obj instanceof GObject.Object)) return false;
    const tag = GObject.Object.prototype.toString.call(obj);
    return tag.includes('(DISPOSED)') || tag.includes('FINALIZED');
  } catch (_err) {
    return false;
  }
}

function _markNodeDestroying(node) {
  if (!node || typeof node !== 'object') return;
  _destroyingActors.add(node);
  if (Object.prototype.hasOwnProperty.call(node, DESTROY_FLAG)) {
    const desc = Object.getOwnPropertyDescriptor(node, DESTROY_FLAG);
    if (desc?.writable) {
      node[DESTROY_FLAG] = true;
    }
    return;
  }
  if (!isDisposedGObject(node) && Object.isExtensible(node)) {
    node[DESTROY_FLAG] = true;
  }
}

function _getOwnGuardedNodes(actor) {
  if (!actor || typeof actor !== 'object') return null;
  if (!Object.prototype.hasOwnProperty.call(actor, GUARDED_NODES_PROP)) {
    return null;
  }
  const nodes = actor[GUARDED_NODES_PROP];
  return Array.isArray(nodes) || nodes instanceof Set ? nodes : null;
}

function _captureDashItemNodes(item) {
  const appwell = item.child ?? null;
  const appwellLive = Boolean(appwell && !isDisposedGObject(appwell));
  const appwellChild = appwellLive ? (appwell.child ?? null) : null;
  const baseIcon = (appwellLive ? appwell.icon : null) ?? item.icon ?? null;
  const baseIconLive = Boolean(baseIcon && !isDisposedGObject(baseIcon));
  const iconBin = baseIconLive ? (baseIcon._iconBin ?? null) : null;
  const iconBinLive = Boolean(iconBin && !isDisposedGObject(iconBin));
  const stIcon =
    (baseIconLive ? baseIcon.icon : null) ??
    (iconBinLive ? iconBin.child : null) ??
    item._icon ??
    null;

  return {
    appwell,
    appwellLive,
    appwellChild,
    baseIcon,
    baseIconLive,
    iconBin,
    iconBinLive,
    stIcon,
  };
}

function _connectDestroySignal(node, handler) {
  if (!node || isDisposedGObject(node) || typeof node.connect !== 'function') {
    return;
  }
  if (GObject?.Object && node instanceof GObject.Object) {
    const gtype = node.constructor?.$gtype;
    if (gtype && GObject.signal_lookup('destroy', gtype) === 0) {
      return;
    }
  }
  node.connect('destroy', handler);
}

function _wrapCreateIconTexture(
  item,
  appwell,
  baseIcon,
  iconBin,
  registerLiveNode
) {
  if (
    !baseIcon ||
    isDisposedGObject(baseIcon) ||
    typeof baseIcon._createIconTexture !== 'function' ||
    baseIcon[CREATE_ICON_GUARDED_FLAG]
  ) {
    return;
  }
  baseIcon[CREATE_ICON_GUARDED_FLAG] = true;
  const origCreateIconTexture = baseIcon._createIconTexture;
  baseIcon._createIconTexture = function (size) {
    if (
      isActorDestroying(this) ||
      isActorDestroying(item) ||
      (appwell && isActorDestroying(appwell)) ||
      (iconBin && isActorDestroying(iconBin)) ||
      (this._iconBin && isActorDestroying(this._iconBin))
    ) {
      return;
    }
    const result = origCreateIconTexture.call(this, size);
    const createdIcon =
      (!isDisposedGObject(this) ? this.icon : null) ??
      (iconBin && !isDisposedGObject(iconBin) ? iconBin.child : null) ??
      (this._iconBin && !isDisposedGObject(this._iconBin)
        ? this._iconBin.child
        : null) ??
      null;
    registerLiveNode(createdIcon);
    return result;
  };
}

/**
 * Check whether an actor is null, marked as destroying, or already disposed.
 *
 * @param {object|null|undefined} actor
 * @returns {boolean}
 */
export function isActorDestroying(actor) {
  if (!actor) return true;
  if (typeof actor !== 'object') return false;
  if (_destroyingActors.has(actor) || actor[DESTROY_FLAG] === true) {
    return true;
  }
  return isDisposedGObject(actor);
}

/**
 * Mark an actor and its entire icon/child subtree as destroying before
 * clutter_actor_destroy_all_children() runs (prevents Mutter 51.1 SIGABRT)
 * without accessing C getters or methods on already-disposed GObjects.
 *
 * @param {object|null|undefined} actor
 * @param {Set<object>} [visited]
 * @param {number} [depth]
 */
export function markActorTreeDestroying(
  actor,
  visited = new Set(),
  depth = 0
) {
  if (!actor || typeof actor !== 'object' || visited.has(actor) || depth > 8) {
    return;
  }
  visited.add(actor);
  _markNodeDestroying(actor);

  const guardedNodes = _getOwnGuardedNodes(actor);
  if (guardedNodes) {
    for (const node of guardedNodes) {
      if (node && typeof node === 'object') {
        _markNodeDestroying(node);
        if (!visited.has(node) && depth < 8) {
          markActorTreeDestroying(node, visited, depth + 1);
        }
      }
    }
  }

  if (isDisposedGObject(actor)) {
    return;
  }

  const { appwell, appwellChild, baseIcon, iconBin, stIcon } =
    _captureDashItemNodes(actor);

  const directNodes = [
    appwell,
    appwellChild,
    actor._appwell,
    actor._grid,
    actor._dashContainer,
    actor._showAppsIcon,
    actor._box,
    baseIcon,
    iconBin,
    stIcon,
  ];
  for (const node of directNodes) {
    if (node && typeof node === 'object') {
      markActorTreeDestroying(node, visited, depth + 1);
    }
  }

  if (typeof actor.get_children === 'function') {
    try {
      const children = actor.get_children();
      if (Array.isArray(children)) {
        for (const child of children) {
          markActorTreeDestroying(child, visited, depth + 1);
        }
      }
    } catch (_err) {
      // Actor may already be partially disposed
    }
  }
}

/**
 * Unified idempotent anti-SIGABRT guard for Mutter 51.1 Clutter destroy invariants.
 * Pre-captures live child references at registration time so 'destroy' callbacks
 * never read C GObject properties or get_children() on disposed children
 * (Mutter 51.2), while blocking re-entrant BaseIcon._createIconTexture() calls
 * during clutter_actor_destroy_all_children().
 *
 * @param {object} item DashItemContainer | ShowAppsIcon | DockItemContainer
 */
export function guardDashItemDestroy(item) {
  if (!item || typeof item !== 'object') return;
  if (isDisposedGObject(item)) {
    _markNodeDestroying(item);
    return;
  }
  if (item[DESTROY_GUARDED_FLAG]) return;
  item[DESTROY_GUARDED_FLAG] = true;

  const {
    appwell,
    appwellLive,
    appwellChild,
    baseIcon,
    baseIconLive,
    iconBin,
    iconBinLive,
    stIcon,
  } = _captureDashItemNodes(item);

  const guardedNodes = [];
  const registerLiveNode = (node) => {
    if (!node || typeof node !== 'object') return;
    if (!guardedNodes.includes(node)) {
      guardedNodes.push(node);
    }
    if (
      !isDisposedGObject(node) &&
      Object.isExtensible(node) &&
      node[DESTROY_FLAG] !== true
    ) {
      node[DESTROY_FLAG] = false;
    }
  };

  registerLiveNode(item);
  registerLiveNode(appwell);
  registerLiveNode(appwellChild);
  registerLiveNode(baseIcon);
  registerLiveNode(iconBin);
  registerLiveNode(stIcon);

  if (Object.isExtensible(item)) {
    item[GUARDED_NODES_PROP] = guardedNodes;
  }

  const markDestroying = () => {
    for (const node of guardedNodes) {
      _markNodeDestroying(node);
    }
    const storedNodes = _getOwnGuardedNodes(item);
    if (storedNodes && storedNodes !== guardedNodes) {
      for (const node of storedNodes) {
        _markNodeDestroying(node);
      }
    }
  };

  try {
    _connectDestroySignal(item, markDestroying);
    if (appwellLive) {
      _connectDestroySignal(appwell, markDestroying);
    }
    if (baseIconLive) {
      _connectDestroySignal(baseIcon, markDestroying);
    }
    if (iconBinLive) {
      _connectDestroySignal(iconBin, markDestroying);
    }

    _wrapCreateIconTexture(item, appwell, baseIcon, iconBin, registerLiveNode);
  } catch (err) {
    console.error(`${LOG_PREFIX} compat guardDashItemDestroy`, err);
  }
}

/**
 * Safely extract the St.Icon from a DashIcon/AppIcon or ShowAppsIcon.
 * Never triggers lazy _createIconTexture() when any node in the icon tree is destroying.
 *
 * @param {object} appwell
 * @returns {object|null}
 */
export function getStIcon(appwell) {
  if (!appwell || isActorDestroying(appwell)) return null;
  const baseIcon = appwell.icon;
  if (!baseIcon || isActorDestroying(baseIcon)) return null;
  if (baseIcon._iconBin && isActorDestroying(baseIcon._iconBin)) return null;

  if (St?.Icon && baseIcon instanceof St.Icon) return baseIcon;
  if (baseIcon.isStIcon) return baseIcon;

  if (baseIcon.icon && !isActorDestroying(baseIcon.icon)) {
    return baseIcon.icon;
  }

  if (baseIcon._iconBin?.child && !isActorDestroying(baseIcon._iconBin.child)) {
    return baseIcon._iconBin.child;
  }

  try {
    if (
      typeof baseIcon.setIconSize === 'function' &&
      typeof baseIcon._createIconTexture === 'function' &&
      !isActorDestroying(appwell) &&
      !isActorDestroying(baseIcon) &&
      !(baseIcon._iconBin && isActorDestroying(baseIcon._iconBin))
    ) {
      const size =
        typeof baseIcon.iconSize === 'number' && baseIcon.iconSize > 0
          ? baseIcon.iconSize
          : 48;
      baseIcon._createIconTexture(size);
      if (baseIcon.icon && !isActorDestroying(baseIcon.icon)) {
        return baseIcon.icon;
      }
      if (
        baseIcon._iconBin?.child &&
        !isActorDestroying(baseIcon._iconBin.child)
      ) {
        return baseIcon._iconBin.child;
      }
    }
  } catch (err) {
    console.error(`${LOG_PREFIX} compat getStIcon lazy init`, err);
  }

  return null;
}

/**
 * Toggle or open GNOME Shell Overview applications grid.
 *
 * @param {object} overview Main.overview instance
 */
export function showOverviewApps(overview) {
  if (!overview) return;
  try {
    if (overview.visible) {
      if (typeof overview.toggle === 'function') {
        overview.toggle();
      } else if (typeof overview.hide === 'function') {
        overview.hide();
      }
    } else if (typeof overview.showApps === 'function') {
      overview.showApps();
    } else if (typeof overview.toggle === 'function') {
      overview.toggle();
    }
  } catch (err) {
    console.error(`${LOG_PREFIX} compat showOverviewApps`, err);
  }
}

/**
 * Maximize a Meta.Window across GNOME 46-48 (1-arg flags) and GNOME 49-51 (0-arg).
 *
 * @param {object} win
 */
export function maximizeWindow(win) {
  if (!win || typeof win.maximize !== 'function') return;
  try {
    if (win.maximize.length === 0) {
      win.maximize();
    } else {
      win.maximize(META_MAXIMIZE_BOTH);
    }
  } catch (err) {
    try {
      if (win.maximize.length === 0) {
        win.maximize(META_MAXIMIZE_BOTH);
      } else {
        win.maximize();
      }
    } catch (fallbackErr) {
      console.error(
        `${LOG_PREFIX} compat maximizeWindow`,
        err,
        fallbackErr
      );
    }
  }
}

/**
 * Unmaximize a Meta.Window across GNOME 46-48 (1-arg flags) and GNOME 49-51 (0-arg).
 *
 * @param {object} win
 */
export function unmaximizeWindow(win) {
  if (!win || typeof win.unmaximize !== 'function') return;
  try {
    if (win.unmaximize.length === 0) {
      win.unmaximize();
    } else {
      win.unmaximize(META_MAXIMIZE_BOTH);
    }
  } catch (err) {
    try {
      if (win.unmaximize.length === 0) {
        win.unmaximize(META_MAXIMIZE_BOTH);
      } else {
        win.unmaximize();
      }
    } catch (fallbackErr) {
      console.error(
        `${LOG_PREFIX} compat unmaximizeWindow`,
        err,
        fallbackErr
      );
    }
  }
}

/**
 * Check whether a Meta.Window is maximized across GNOME 46-51.
 *
 * @param {object} win
 * @returns {boolean}
 */
export function isWindowMaximized(win) {
  if (!win) return false;
  try {
    if (typeof win.is_maximized === 'function') {
      return Boolean(win.is_maximized());
    }
    if (typeof win.get_maximized === 'function') {
      return win.get_maximized() === META_MAXIMIZE_BOTH;
    }
  } catch (err) {
    console.error(`${LOG_PREFIX} compat isWindowMaximized`, err);
  }
  return false;
}

export function getDashBox(dash) {
  if (!dash) return null;
  return dash._box ?? dash._dashContainer?._box ?? null;
}

export function getDashContainer(dash) {
  if (!dash || isDisposedGObject(dash)) return null;
  return dash._dashContainer ?? dash.last_child ?? null;
}

export function getDashShowAppsIcon(dash) {
  if (!dash) return null;
  return dash._showAppsIcon ?? null;
}

export function getDashBackground(dash) {
  if (!dash) return null;
  return dash._background ?? null;
}

/**
 * Extract the Shell.App from a DashItemContainer safely across GNOME 46-51.
 *
 * @param {object} element
 * @returns {object|null}
 */
export function getAppFromDashElement(element) {
  if (!element || isDisposedGObject(element)) return null;
  const child = element.child ?? null;
  const childLive = Boolean(child && !isDisposedGObject(child));
  return (
    (childLive ? (child.app ?? child._delegate?.app) : null) ??
    element.app ??
    null
  );
}

/**
 * Extract the application ID from a MessageTray.Source safely across GNOME 46-51.
 *
 * @param {object} source
 * @returns {string}
 */
export function getNotificationSourceAppId(source) {
  if (!source) return '';
  try {
    if (source.app && typeof source.app.get_id === 'function') {
      const id = source.app.get_id();
      if (id) return id;
    }
    if (typeof source.policy?.id === 'string' && source.policy.id) {
      return source.policy.id;
    }
    if (source._app && typeof source._app.get_id === 'function') {
      const id = source._app.get_id();
      if (id) return id;
    }
    if (typeof source._appId === 'string' && source._appId) {
      return source._appId;
    }
  } catch (err) {
    console.error(`${LOG_PREFIX} compat getNotificationSourceAppId`, err);
  }
  return '';
}

/**
 * Resolve scale factor for a monitor with ThemeContext and safe fallback to 1.
 *
 * @param {number|null} [monitorIndex]
 * @param {object|null} [displayOverride]
 * @param {object|null} [themeContextOverride]
 * @returns {number}
 */
export function getMonitorScale(
  monitorIndex = null,
  displayOverride = null,
  themeContextOverride = null
) {
  const g = globalThis.global;
  const display = displayOverride ?? g?.display ?? null;
  try {
    if (display && typeof display.get_monitor_scale === 'function') {
      const idx =
        typeof monitorIndex === 'number' && monitorIndex >= 0
          ? monitorIndex
          : typeof display.get_primary_monitor === 'function'
            ? display.get_primary_monitor()
            : 0;
      const scale = display.get_monitor_scale(idx);
      if (typeof scale === 'number' && Number.isFinite(scale) && scale > 0) {
        return scale;
      }
    }
  } catch (err) {
    console.error(`${LOG_PREFIX} compat getMonitorScale display`, err);
  }

  try {
    const ctx =
      themeContextOverride ??
      (g?.stage ? St?.ThemeContext?.get_for_stage?.(g.stage) : null);
    if (
      ctx &&
      typeof ctx.scale_factor === 'number' &&
      Number.isFinite(ctx.scale_factor) &&
      ctx.scale_factor > 0
    ) {
      return ctx.scale_factor;
    }
  } catch (err) {
    console.error(`${LOG_PREFIX} compat getMonitorScale themeContext`, err);
  }

  return 1;
}

/**
 * Safely read Shell.App / Gio.AppInfo display name without triggering
 * GNOME Shell's fatal C assertion in src/shell-app.c:182
 * (`window_backed_app_get_window: assertion failed: (app->running_state->windows)`)
 * when a window-backed app has transitioned to STOPPED / 0 windows.
 *
 * @param {object} app Shell.App | Gio.AppInfo
 * @returns {string}
 */
export function getSafeAppName(app) {
  if (!app || isDisposedGObject(app)) return '';
  try {
    if (
      typeof app.is_window_backed === 'function' &&
      app.is_window_backed()
    ) {
      if (
        typeof app.get_n_windows === 'function' &&
        app.get_n_windows() <= 0
      ) {
        return '';
      }
      if (
        typeof app.get_windows === 'function' &&
        (app.get_windows()?.length ?? 0) <= 0
      ) {
        return '';
      }
      // Shell.AppState: STOPPED=0, STARTING=1, RUNNING=2
      if (typeof app.state === 'number' && app.state !== 2) {
        return '';
      }
    }
    return app.get_name?.() ?? '';
  } catch (_err) {
    // App may have become invalid or disposed mid-teardown
    return '';
  }
}

/**
 * Safely remove a GLib.Source ID and always return 0 for clean handle reset.
 *
 * @param {number|null|undefined} sourceId
 * @param {object|null} [glibOverride]
 * @returns {number} Always 0
 */
export function safeRemoveSource(sourceId, glibOverride = null) {
  if (typeof sourceId === 'number' && sourceId > 0) {
    const glibMod = glibOverride ?? GLib;
    try {
      if (typeof glibMod?.Source?.remove === 'function') {
        glibMod.Source.remove(sourceId);
      }
    } catch (err) {
      console.error(`${LOG_PREFIX} compat safeRemoveSource`, err);
    }
  }
  return 0;
}

/**
 * Configure a private Shell Dash instance for proxy rendering with Mutter 51.1 destroy guards.
 *
 * @param {object} dash
 */
export function setupDashProxy(dash) {
  if (!dash) return;
  try {
    dash._adjustIconSize = () => {};
    guardDashItemDestroy(getDashShowAppsIcon(dash));

    const origCreateAppItem = dash._createAppItem;
    if (typeof origCreateAppItem === 'function') {
      dash._createAppItem = function (app) {
        const item = origCreateAppItem.call(this, app);
        this.opacity = 0;
        if (item && !isDisposedGObject(item) && item.child) {
          item.child.visible = false;
        }
        guardDashItemDestroy(item);
        return item;
      };
    }
  } catch (err) {
    console.error(`${LOG_PREFIX} compat setupDashProxy`, err);
  }
}

/**
 * Update orientation on a Shell Dash container and icons box.
 *
 * @param {object} dash
 * @param {boolean|number} orientation
 */
export function setDashOrientation(dash, orientation) {
  if (!dash) return;
  const orient = normalizeOrientation(orientation);
  setBoxLayoutOrientation(getDashContainer(dash), orient);
  setBoxLayoutOrientation(getDashBox(dash), orient);
}

/**
 * Update text direction on a Shell Dash container (RTL/LTR) while keeping icon box LTR.
 *
 * @param {object} dash
 * @param {boolean} isRtl
 */
export function setDashLayoutDirection(dash, isRtl) {
  if (!dash) return;
  try {
    const container = getDashContainer(dash);
    if (container) {
      container.text_direction = isRtl ? 2 : 1;
    }
    const box = getDashBox(dash);
    if (box) {
      box.text_direction = 1;
    }
  } catch (err) {
    console.error(`${LOG_PREFIX} compat setDashLayoutDirection`, err);
  }
}

/**
 * Control visibility, interactivity, and opacity of the stock overview dash
 * without attaching legacy expandos.
 *
 * @param {object} overviewDash Main.overview.dash instance
 * @param {boolean} show
 * @param {object|null} [state] Persistent tracker { hiddenChild: null }
 */
export function setOverviewDashVisibility(overviewDash, show, state = null) {
  if (!overviewDash || isDisposedGObject(overviewDash)) return;
  try {
    overviewDash.opacity = show ? 255 : 0;

    const bg = getDashBackground(overviewDash);
    if (bg) {
      bg.style = show ? '' : 'background: transparent !important;';
    }

    const box = getDashBox(overviewDash);
    if (box && typeof box.get_children === 'function') {
      for (const child of box.get_children()) {
        child.opacity = show ? 255 : 0;
        child.visible = show;
        if (child.child) {
          child.child.reactive = show;
          child.child.track_hover = show;
        }
      }
    }

    const showApps = getDashShowAppsIcon(overviewDash);
    if (showApps) {
      showApps.opacity = show ? 255 : 0;
      if (showApps.child) {
        showApps.child.reactive = show;
        showApps.child.track_hover = show;
      }
    }

    if (show && state?.hiddenChild) {
      state.hiddenChild.visible = true;
      state.hiddenChild = null;
    }
  } catch (err) {
    console.error(`${LOG_PREFIX} compat setOverviewDashVisibility`, err);
  }
}
