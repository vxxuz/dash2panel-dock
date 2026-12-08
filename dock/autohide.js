/*
 * Dash2Panel Dock — AutoHide, Dodge-Windows & Pressure-Sense Engine
 *
 * Original work Copyright (C) 2022-2026 icedman (dash2dock-lite, adapted from dash-to-dock)
 * Modified 2026 by vxxuz for dash2panel-dock (GNOME Shell 46-51 unification,
 * P1-03 HiDPI quadratic pressure area fix AH-1, disable({ restoreShow }) AH-5,
 * null guards AH-3, TopEdgeGeometryGuard topInset C5, cyclic import elimination)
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

import { isOverlapRect } from '../utils.js';

let Meta = null;
try {
  Meta = (await import('gi://Meta')).default;
} catch {
  // Meta unavailable in standalone GJS unit-test environments
}

let DockPosition = {
  BOTTOM: 'bottom',
  LEFT: 'left',
  RIGHT: 'right',
  TOP: 'top',
};
try {
  const constants = await import('../constants.js');
  if (constants?.DockPosition) {
    DockPosition = constants.DockPosition;
  }
} catch {
  // fallback constants when tested in isolated SA2 workspace
}

export const DEBOUNCE_HIDE_TIMEOUT = 120;
export const PRESSURE_SENSE_DISTANCE = 40;

// Dodge regular windows and their dialogs/tool palettes; panels, menus, and
// splashscreens remain excluded.
const handledWindowTypes = Meta?.WindowType
  ? [
      Meta.WindowType.NORMAL,
      Meta.WindowType.DIALOG,
      Meta.WindowType.MODAL_DIALOG,
      Meta.WindowType.UTILITY,
    ]
  : [0, 3, 4, 5];

/**
 * Compute squared HiDPI-scaled pressure-sense tolerance area (fixes AH-1:
 * upstream multiplied PRESSURE_SENSE_DISTANCE^2 linearly by scale instead of
 * scaling the distance first).
 *
 * @param {number} scale Monitor geometry scale (>= 1)
 * @returns {number}
 */
export function computePressureSenseArea(scale = 1) {
  const effectiveScale =
    typeof scale === 'number' && Number.isFinite(scale) && scale > 0
      ? scale
      : 1;
  const scaledDist = PRESSURE_SENSE_DISTANCE * effectiveScale;
  return scaledDist * scaledDist;
}

/**
 * Evaluate TOP edge pressure-sense band accounting for TopEdgeGeometryGuard
 * topInset (Main.panel.height on primary monitor when dock-location === TOP).
 *
 * @param {number} pointerY Current pointer Y coordinate
 * @param {number} monitorY Monitor top Y coordinate
 * @param {number} topInset Inset reserved by Main.panel (>= 0)
 * @returns {boolean}
 */
export function isTopEdgePressureTriggered(pointerY, monitorY, topInset = 0) {
  const inset = Math.max(0, topInset || 0);
  if (inset > 0) {
    return pointerY >= monitorY + inset && pointerY <= monitorY + inset + 4;
  }
  return pointerY - 4 < monitorY;
}

export const AutoHide = class {
  constructor() {
    this._enabled = false;
    this._shown = true;
    this._dwell = 0;
    this._debounceCheckSeq = null;
    this.last_pointer = null;
  }

  enable() {
    if (this._enabled) return;
    this._enabled = true;
    this._shown = true;
    this._dwell = 0;
  }

  disable({ restoreShow = true } = {}) {
    // _debounceCheckHide() may also run while autohide is off, so always cancel
    this.extension?._loTimer?.cancel(this._debounceCheckSeq);
    this._debounceCheckSeq = null;
    this.last_pointer = null;
    this._dwell = 0;

    if (!this._enabled) return;

    if (restoreShow) {
      this.show();
    }

    this._enabled = false;
  }

  _getScaleFactor() {
    return this.dock?._monitor?.geometry_scale || 1;
  }

  _onMotionEvent() {
    if (!this.extension?.pressure_sense || this._shown) {
      return;
    }
    const monitor = this.dock?._monitor;
    if (!monitor) {
      return;
    }

    let pointer =
      this.extension.simulated_pointer
        ? [...this.extension.simulated_pointer]
        : global.get_pointer();

    const sw = monitor.width;
    const sh = monitor.height;
    const scale = this._getScaleFactor();
    const area = computePressureSenseArea(scale);

    let dx = 0;
    let dy = 0;
    if (this.last_pointer) {
      dx = pointer[0] - this.last_pointer[0];
      dx = dx * dx;
      dy = pointer[1] - this.last_pointer[1];
      dy = dy * dy;
    }

    const dwellCount =
      80 - 60 * (this.extension.pressure_sense_sensitivity || 0);

    if (this.dock.isVertical()) {
      if (
        (this.dock._position === DockPosition.RIGHT &&
          dy < area &&
          pointer[0] > monitor.x + sw - 4) ||
        (this.dock._position === DockPosition.LEFT &&
          dy < area &&
          pointer[0] < monitor.x + 4)
      ) {
        this._dwell++;
      } else {
        this._dwell = 0;
        this.last_pointer = pointer;
      }
    } else {
      const topInset = this.dock.getTopEdgeInset?.() ?? 0;
      if (
        (this.dock._position === DockPosition.BOTTOM &&
          dx < area &&
          pointer[1] + 4 > monitor.y + sh) ||
        (this.dock._position === DockPosition.TOP &&
          dx < area &&
          isTopEdgePressureTriggered(pointer[1], monitor.y, topInset))
      ) {
        this._dwell++;
      } else {
        this._dwell = 0;
        this.last_pointer = pointer;
      }
    }

    if (this._dwell > dwellCount) {
      this.show();
    }
  }

  _onEnterEvent() {
    if (!this.extension?.pressure_sense) {
      this.show();
    }
  }

  _onLeaveEvent() {
    if (this._shown) {
      this._dwell = 0;
      this._debounceCheckHide();
    }
  }

  _onFocusWindow() {
    this._debounceCheckHide();
  }

  _onFullScreen() {
    this._debounceCheckHide();
  }

  show() {
    if (!this.dock?._monitor || this.dock._monitor.inFullscreen) {
      return;
    }
    this._dwell = 0;
    this.frameDelay = 0;
    this._shown = true;
    this.dock.slideIn();
  }

  hide() {
    this._dwell = 0;
    this.frameDelay = 10;
    this._shown = false;
    this.dock?.slideOut?.();
  }

  _checkOverlap() {
    if (!this.extension || !this.dock) {
      return false;
    }

    if (!this.extension.autohide_dash) {
      return false;
    }

    if (this.dock._dragging) {
      return false;
    }

    const pointer = this.extension.simulated_pointer
      ? [...this.extension.simulated_pointer]
      : global.get_pointer();

    // Only a shown dock is kept up by the pointer (_isWithinDash is false while
    // hidden); a hidden dock is revealed solely through the dwell edge strip.
    if (this.dock._isWithinDash(pointer)) {
      return false;
    }

    // In Overview / App Grid, follow autohide-dash so the dock hides by default
    // instead of crowding the bottom of the App Grid; users can still summon it
    // on demand via the screen-edge dwell strip.
    if (this.extension._inOverview) {
      return true;
    }

    if (!this.extension.autohide_dodge) {
      return true;
    }

    const monitor = this.dock._monitor;
    if (!monitor || !this.dock.struts) {
      return false;
    }

    if (monitor.inFullscreen) {
      return true;
    }

    const actors = global.get_window_actors();
    const workspace = global.workspace_manager.get_active_workspace_index();
    const windows = actors
      .map((a) => a?.get_meta_window?.())
      .filter(
        (w) =>
          Boolean(w) &&
          typeof w.can_close === 'function' &&
          w.can_close() &&
          w.get_monitor() === monitor.index &&
          (w.is_on_all_workspaces() ||
            w.get_workspace()?.index() === workspace) &&
          w.showing_on_its_workspace() &&
          handledWindowTypes.includes(w.get_window_type())
      );

    let isOverlapped = false;
    const strutsPos = this.dock.struts.get_transformed_position();
    const dockRect = [
      strutsPos[0],
      strutsPos[1],
      this.dock.struts.width,
      this.dock.struts.height,
    ];

    windows.forEach((w) => {
      this.extension.windowTracker?.track(w);
      if (isOverlapped) return;

      const frame = w.get_frame_rect();
      const win = [frame.x, frame.y, frame.width, frame.height];
      if (isOverlapRect(dockRect, win)) {
        isOverlapped = true;
      }
    });

    return isOverlapped;
  }

  _debounceCheckHide() {
    if (this.extension?._loTimer) {
      if (!this._debounceCheckSeq) {
        this._debounceCheckSeq = this.extension._loTimer.runDebounced(
          () => {
            this._checkHide();
          },
          DEBOUNCE_HIDE_TIMEOUT,
          'debounceCheckHide'
        );
      } else {
        this._debounceCheckSeq = this.extension._loTimer.runDebounced(
          this._debounceCheckSeq
        );
      }
    }
  }

  _checkHide() {
    if (this._enabled) {
      if (this._checkOverlap()) {
        this.hide();
      } else {
        this.show();
      }
    }
  }
};
