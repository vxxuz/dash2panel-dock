/*
 * Dash2Panel Dock — Shared Meta.Window Signal Tracker (Zero Expandos)
 *
 * Original work Copyright (C) 2022-2026 icedman (dash2dock-lite)
 * Modified 2026 by vxxuz for dash2panel-dock (GNOME Shell 46-51 unification,
 * _destroyed guard, d2pd log namespace)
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

// Window connections for autohide dodge, owned by the extension and shared by
// all docks: one connection set per Meta.Window, no expandos on the window.
// A window is released on 'unmanaged', on untrack(), and on clear()/destroy().
export class WindowTracker {
  constructor(onChange) {
    this._onChange = onChange;
    this._windows = new Set();
    this._destroyed = false;
  }

  get size() {
    return this._windows.size;
  }

  track(window) {
    if (
      this._destroyed ||
      !window ||
      !this._onChange ||
      this._windows.has(window)
    ) {
      return;
    }
    const changed = () => {
      if (!this._destroyed) {
        this._onChange?.();
      }
    };
    window.connectObject(
      'position-changed',
      changed,
      'size-changed',
      changed,
      'unmanaged',
      () => this.untrack(window),
      this
    );
    this._windows.add(window);
  }

  untrack(window) {
    if (!this._windows.delete(window)) return;
    try {
      window.disconnectObject(this);
    } catch (e) {
      console.error('d2pd: window tracker untrack', e);
    }
  }

  clear() {
    for (const window of this._windows) {
      this.untrack(window);
    }
  }

  destroy() {
    this._destroyed = true;
    this.clear();
    this._onChange = null;
  }
}
