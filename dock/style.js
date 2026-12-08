/*
 * Dash2Panel Dock — Dynamic Dock Stylesheet Manager & Scoped CSS Builder
 *
 * Original work Copyright (C) 2022-2026 icedman (dash2dock-lite)
 * Modified 2026 by vxxuz for dash2panel-dock (GNOME Shell 46-51 unification,
 * P0-09 d2pd-*.css 0o700 runtime dir + .d2pd-dock scoping + topbar delegation,
 * ST-4 per-dock border style, ST-5 fixed hex())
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

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

let St = null;
try {
  St = (await import('gi://St')).default;
} catch {
  // St unavailable in standalone GJS unit-test environments
}

export const DOCK_BORDER_RADII = Object.freeze([
  0, 8, 16, 20, 24, 28, 32, 36, 40, 42,
]);

export const LABEL_BORDER_RADII = Object.freeze([0, 2, 6, 10, 12, 16, 20]);

const INSTANCE_ID = (() => {
  try {
    return new Gio.Credentials().get_unix_pid();
  } catch {
    return GLib.uuid_string_random();
  }
})();

function _clampByte(v) {
  const num = Number(v);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(255, Math.round(255 * num)));
}

/**
 * Format an RGBA tuple [r, g, b, a] (0..1) into a CSS `r,g,b,a` parameter string.
 *
 * @param {number[]} color Normalized RGBA tuple
 * @returns {string}
 */
export function formatRgba(color) {
  const clr = Array.isArray(color) && color.length >= 3 ? color : [1, 1, 1, 1];
  const r = _clampByte(clr[0]);
  const g = _clampByte(clr[1]);
  const b = _clampByte(clr[2]);
  const alpha =
    typeof clr[3] === 'number' && Number.isFinite(clr[3])
      ? Math.max(0, Math.min(1, clr[3]))
      : 1;
  return `${r},${g},${b},${alpha.toFixed(2)}`;
}

/**
 * Format an RGB/RGBA tuple (0..1) into a lowercase `#rrggbb` hex string (ST-5 fix).
 *
 * @param {number[]} color Normalized RGB/RGBA tuple
 * @returns {string}
 */
export function formatHex(color) {
  const clr = Array.isArray(color) && color.length >= 3 ? color : [1, 1, 1];
  const r = _clampByte(clr[0]).toString(16).padStart(2, '0');
  const g = _clampByte(clr[1]).toString(16).padStart(2, '0');
  const b = _clampByte(clr[2]).toString(16).padStart(2, '0');
  return `#${r}${g}${b}`;
}

/**
 * Compute per-dock inline border style using dock._position (fixes upstream ST-4
 * where `this._position` was evaluated on the extension instead of each Dock).
 *
 * @param {object} ext Extension/host settings provider
 * @param {string} dockPosition 'bottom' | 'top' | 'left' | 'right'
 * @returns {string}
 */
export function computeDockBorderStyle(ext, dockPosition = 'bottom') {
  if (!ext) {
    return '';
  }

  let borderStyle = '';
  const thickness = ext.border_thickness || 0;
  if (thickness > 0) {
    const rgba = formatRgba(ext.border_color);
    borderStyle = `border: ${thickness}px solid rgba(${rgba}) !important;`;
  }

  let panelBorders = '';
  if (ext.panel_mode) {
    switch (dockPosition) {
      case 'top':
        // Keep only desktop-facing bottom edge border
        panelBorders = 'border-left: 0px; border-right: 0px; border-top: 0px;';
        break;
      case 'left':
        // Keep only desktop-facing right edge border
        panelBorders =
          'border-left: 0px; border-top: 0px; border-bottom: 0px;';
        break;
      case 'right':
        // Keep only desktop-facing left edge border
        panelBorders =
          'border-top: 0px; border-right: 0px; border-bottom: 0px;';
        break;
      case 'bottom':
      default:
        // Keep only desktop-facing top edge border
        panelBorders =
          'border-left: 0px; border-right: 0px; border-bottom: 0px;';
        break;
    }
  }

  return `${borderStyle} ${panelBorders}`.trim();
}

/**
 * Build strictly scoped Dock-only dynamic CSS rules (P0-09).
 * Topbar CSS (#panelBox #panel) is exclusively owned by core/topbarStyleManager.js;
 * this builder emits zero wildcard topbar or dock descendant rules.
 *
 * @param {object} ext Extension/host settings provider
 * @returns {{ rules: string[], computedBorderRadius: number }}
 */
export function buildDockStyles(ext) {
  const rules = [];
  if (!ext) {
    return { rules, computedBorderRadius: 20 };
  }

  // Dock icon shadow (strictly scoped to .d2pd-dock and #DockItemList)
  if (ext.icon_shadow) {
    rules.push(
      '.d2pd-dock #d2pdIcon, #DockItemList StIcon { icon-shadow: 0 3px 6px rgba(0, 0, 0, 0.45); }'
    );
  }

  // Dock background container
  const radIdx = Math.max(
    0,
    Math.min(DOCK_BORDER_RADII.length - 1, Math.floor(ext.border_radius ?? 3))
  );
  const computedBorderRadius = ext.panel_mode ? 0 : DOCK_BORDER_RADII[radIdx];
  const bgRgba = formatRgba(ext.background_color);
  const glassShadow =
    ext.blur_background && !ext.panel_mode
      ? ' box-shadow: inset 0 1px 1px rgba(255, 255, 255, 0.42);'
      : '';
  rules.push(
    `.d2pd-dock #dash #d2pdBackground, .d2pd-dock #d2pdBackground { border-radius: ${computedBorderRadius}px; background: rgba(${bgRgba});${glassShadow} }`
  );

  // Scoped dock hover labels (zero leak to overview dash)
  if (ext.customize_label) {
    const labelIdx = Math.max(
      0,
      Math.min(
        LABEL_BORDER_RADII.length - 1,
        Math.floor(ext.label_border_radius ?? 2)
      )
    );
    const labelRadius = LABEL_BORDER_RADII[labelIdx];
    const labelBg = formatRgba(ext.label_background_color);
    const labelBorder = formatRgba(ext.label_border_color);
    const labelFg = formatRgba(ext.label_foreground_color);
    const labelBorderThickness = ext.label_border_thickness ?? 0;

    rules.push(
      `.d2pd-dock .dash-label, #DockItemList .dash-label { border-radius: ${labelRadius}px; background-color: rgba(${labelBg}); border: ${labelBorderThickness}px solid rgba(${labelBorder}); color: rgba(${labelFg}); }`
    );
  }

  // Scoped dock separator (zero leak to .d2pd-panel-separator)
  if (ext.separator_thickness > 0) {
    const sepRgba = formatRgba(ext.separator_color);
    rules.push(
      `.d2pd-dock .dash-separator { width: ${ext.separator_thickness}px; background-color: rgba(${sepRgba}); }`
    );
  }

  return { rules, computedBorderRadius };
}

export const Style = class {
  constructor() {
    this.styles = {};
    this.style_contents = {};
  }

  _getTheme() {
    if (!St?.ThemeContext || typeof global === 'undefined' || !global?.stage) {
      return null;
    }
    const ctx = St.ThemeContext.get_for_stage(global.stage);
    return ctx ? ctx.get_theme() : null;
  }

  _unloadStylesheet(theme, fn, context) {
    if (theme && fn) {
      try {
        theme.unload_stylesheet(fn);
      } catch (err) {
        console.error(`d2pd: style ${context} unload_stylesheet`, err);
      }
    }
  }

  _deleteStylesheetFile(fn, context) {
    if (!fn) return;
    try {
      fn.delete(null);
    } catch (err) {
      if (
        !(
          err?.matches &&
          err.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND)
        )
      ) {
        console.error(`d2pd: style ${context}`, err);
      }
    }
  }

  unloadAll() {
    const theme = this._getTheme();
    Object.keys(this.styles).forEach((k) => {
      const fn = this.styles[k];
      this._unloadStylesheet(theme, fn, 'unloadAll');
      this._deleteStylesheetFile(fn, 'unloadAll');
    });
    this.styles = {};
    this.style_contents = {};
  }

  build(name, styleArray) {
    const theme = this._getTheme();
    const content = (styleArray || []).reduce((acc, rule) => `${acc}\n${rule}`, '');

    if (this.style_contents[name] === content) {
      return this.styles[name]?.get_path?.() ?? null;
    }

    const runtimeDir = GLib.get_user_runtime_dir() || GLib.get_tmp_dir();
    GLib.mkdir_with_parents(runtimeDir, 0o700);
    const targetPath = GLib.build_filenamev([
      runtimeDir,
      `d2pd-${name}-${INSTANCE_ID}.css`,
    ]);

    let fn = this.styles[name];
    if (fn) {
      this._unloadStylesheet(theme, fn, 'build');
      if (fn.get_path() !== targetPath) {
        this._deleteStylesheetFile(fn, 'build cleanup');
        fn = Gio.File.new_for_path(targetPath);
        this.styles[name] = fn;
      }
    } else {
      fn = Gio.File.new_for_path(targetPath);
      this.styles[name] = fn;
    }

    this.style_contents[name] = content;
    fn.replace_contents(
      content,
      null,
      false,
      Gio.FileCreateFlags.REPLACE_DESTINATION,
      null
    );

    if (theme) {
      theme.load_stylesheet(fn);
    }

    return targetPath;
  }

  rgba(color) {
    return formatRgba(color);
  }

  hex(color) {
    return formatHex(color);
  }
};
