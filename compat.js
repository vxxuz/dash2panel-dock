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

let Gio = null;
let GioUnix = null;
let GLib = null;
let St = null;
let Clutter = null;
let Config = null;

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
 * Check whether an actor is null or already marked as destroying.
 *
 * @param {object|null|undefined} actor
 * @returns {boolean}
 */
export function isActorDestroying(actor) {
  return Boolean(!actor || actor[DESTROY_FLAG]);
}

/**
 * Mark an actor and its entire icon/child subtree as destroying before
 * clutter_actor_destroy_all_children() runs (prevents Mutter 51.1 SIGABRT).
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
  actor[DESTROY_FLAG] = true;

  const appwell = actor.child ?? null;
  const baseIcon = appwell?.icon ?? actor.icon ?? null;
  const iconBin = baseIcon?._iconBin ?? null;
  const stIcon = baseIcon?.icon ?? iconBin?.child ?? actor._icon ?? null;

  const directNodes = [
    appwell,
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
 * Prevents BaseIcon._createIconTexture() from re-inserting an St.Icon into _iconBin
 * while clutter_actor_destroy_all_children() is tearing down the item hierarchy.
 *
 * @param {object} item DashItemContainer | ShowAppsIcon | DockItemContainer
 */
export function guardDashItemDestroy(item) {
  if (!item || item[DESTROY_GUARDED_FLAG]) return;
  item[DESTROY_GUARDED_FLAG] = true;
  if (item[DESTROY_FLAG] !== true) {
    item[DESTROY_FLAG] = false;
  }

  const appwell = item.child ?? null;
  const baseIcon = appwell?.icon ?? item.icon ?? null;
  const iconBin = baseIcon?._iconBin ?? null;

  const markDestroying = () => {
    markActorTreeDestroying(item);
  };

  try {
    if (typeof item.connect === 'function') {
      item.connect('destroy', markDestroying);
    }
    if (typeof appwell?.connect === 'function') {
      appwell.connect('destroy', markDestroying);
    }
    if (typeof baseIcon?.connect === 'function') {
      baseIcon.connect('destroy', markDestroying);
    }
    if (typeof iconBin?.connect === 'function') {
      iconBin.connect('destroy', markDestroying);
    }

    if (
      baseIcon &&
      typeof baseIcon._createIconTexture === 'function' &&
      !baseIcon[CREATE_ICON_GUARDED_FLAG]
    ) {
      baseIcon[CREATE_ICON_GUARDED_FLAG] = true;
      const origCreateIconTexture = baseIcon._createIconTexture;
      baseIcon._createIconTexture = function (size) {
        if (
          this[DESTROY_FLAG] ||
          item[DESTROY_FLAG] ||
          appwell?.[DESTROY_FLAG] ||
          this._iconBin?.[DESTROY_FLAG]
        ) {
          return;
        }
        return origCreateIconTexture.call(this, size);
      };
    }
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
  if (!dash) return null;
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
  if (!element) return null;
  return (
    element.child?.app ??
    element.child?._delegate?.app ??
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
        if (item?.child) {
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
  if (!overviewDash) return;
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
