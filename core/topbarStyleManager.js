/*
 * Dash2Panel Dock — Single-Owner Scoped Topbar & Runtime CSS Style Manager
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

import {
  CSS_CLASS_DOCK,
  CSS_CLASS_GNOME46,
  CSS_CLASS_HIGH_CONTRAST,
  CSS_CLASS_PANEL_DASH_BUTTON,
  CSS_CLASS_PANEL_SHOW_APPS_BUTTON,
  CSS_CLASS_REDUCED_MOTION,
  CSS_CLASS_TOPBAR_LIGHT,
  CSS_CLASS_TOPBAR_OVERVIEW_TRANSPARENT,
  DOCK_BORDER_RADII,
  DOCK_LOCATIONS,
  DockPosition,
  LABEL_BORDER_RADII,
  LOG_PREFIX,
  STYLE_SHEET_ID,
  WCAG_LUMINANCE_THRESHOLD,
} from '../constants.js';
import * as Compat from '../compat.js';

const WHITE_RGBA = Object.freeze([1.0, 1.0, 1.0, 1.0]);
const BLACK_RGBA = Object.freeze([0.0, 0.0, 0.0, 1.0]);

const MANAGED_PANEL_CLASSES = Object.freeze([
  CSS_CLASS_TOPBAR_OVERVIEW_TRANSPARENT,
  CSS_CLASS_TOPBAR_LIGHT,
  CSS_CLASS_GNOME46,
  CSS_CLASS_HIGH_CONTRAST,
  CSS_CLASS_REDUCED_MOTION,
]);

function clamp01(value) {
  const num = Number(value);
  return Number.isFinite(num) ? Math.min(1, Math.max(0, num)) : 0;
}

function clampInt(value, min, max, fallback = min) {
  const num = Number(value);
  return Number.isFinite(num) ? Math.min(max, Math.max(min, Math.floor(num))) : fallback;
}

export function linearizeSrgbChannel(channel) {
  const c = clamp01(channel);
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(rgb) {
  const color = Array.isArray(rgb) ? rgb : [0, 0, 0];
  return (
    0.2126 * linearizeSrgbChannel(color[0] ?? 0) +
    0.7152 * linearizeSrgbChannel(color[1] ?? 0) +
    0.0722 * linearizeSrgbChannel(color[2] ?? 0)
  );
}

export const computeRelativeLuminance = relativeLuminance;

export function contrastRatio(rgbA, rgbB) {
  const l1 = relativeLuminance(rgbA);
  const l2 = relativeLuminance(rgbB);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

export function computeAutoContrastForeground(bgRgba) {
  const lum = relativeLuminance(bgRgba);
  const isLightBackground = lum >= WCAG_LUMINANCE_THRESHOLD;
  const rgba = isLightBackground ? BLACK_RGBA : WHITE_RGBA;
  const fgLum = isLightBackground ? 0.0 : 1.0;
  const cr = (Math.max(lum, fgLum) + 0.05) / (Math.min(lum, fgLum) + 0.05);

  return { rgba, isLightBackground, luminance: lum, contrastRatio: cr };
}

export const resolveTopbarAutoContrast = computeAutoContrastForeground;

export function formatRgba(color) {
  const tuple = Array.isArray(color) && color.length >= 3 ? color : WHITE_RGBA;
  const r = Math.round(clamp01(tuple[0]) * 255);
  const g = Math.round(clamp01(tuple[1]) * 255);
  const b = Math.round(clamp01(tuple[2]) * 255);
  const a = Number(clamp01(tuple[3] ?? 1).toFixed(3));
  return `${r}, ${g}, ${b}, ${a}`;
}

export function computeDockBorderStyle(config, dockPosition = DockPosition.BOTTOM) {
  const thickness = clampInt(config?.border_thickness ?? 0, 0, 3, 0);
  if (thickness <= 0) return '';

  const baseBorder = `border: ${thickness}px solid rgba(${formatRgba(config?.border_color ?? WHITE_RGBA)}) !important;`;
  if (!config?.panel_mode) return baseBorder;

  const pos =
    typeof dockPosition === 'number'
      ? (DOCK_LOCATIONS[dockPosition] ?? DockPosition.BOTTOM)
      : dockPosition;

  switch (pos) {
    case DockPosition.TOP:
      return `${baseBorder} border-top: 0px; border-left: 0px; border-right: 0px;`;
    case DockPosition.LEFT:
      return `${baseBorder} border-top: 0px; border-left: 0px; border-bottom: 0px;`;
    case DockPosition.RIGHT:
      return `${baseBorder} border-top: 0px; border-right: 0px; border-bottom: 0px;`;
    case DockPosition.BOTTOM:
    default:
      return `${baseBorder} border-left: 0px; border-right: 0px; border-bottom: 0px;`;
  }
}

function buildDockAndLabelRules(config, toRgba, computedBorderRadius) {
  const rules = [];
  if (config.dock_enabled !== false) {
    if (config.icon_shadow) {
      rules.push(
        `.${CSS_CLASS_DOCK} #d2pdIcon, #DockItemList StIcon { icon-shadow: 0 3px 6px rgba(0, 0, 0, 0.45); }`
      );
    }

    const bgRgba = toRgba(config.background_color ?? [0, 0, 0, 0.25]);
    const glassShadow =
      config.blur_background && !config.panel_mode
        ? ' box-shadow: inset 0 1px 1px rgba(255, 255, 255, 0.42);'
        : '';
    rules.push(
      `.${CSS_CLASS_DOCK} #dash #d2pdBackground, .${CSS_CLASS_DOCK} #d2pdBackground { ` +
        `border-radius: ${computedBorderRadius}px; background: rgba(${bgRgba});${glassShadow} }`
    );

    const sepThickness = clampInt(config.separator_thickness ?? 0, 0, 3, 0);
    if (sepThickness > 0) {
      const sepRgba = toRgba(config.separator_color ?? WHITE_RGBA);
      rules.push(
        `.${CSS_CLASS_DOCK} .dash-separator { width: ${sepThickness}px; background-color: rgba(${sepRgba}); }`
      );
    }
  }

  if (config.customize_label) {
    const radiusIdx = clampInt(
      Math.floor(config.label_border_radius ?? 0),
      0,
      LABEL_BORDER_RADII.length - 1,
      0
    );
    const labelRadius = LABEL_BORDER_RADII[radiusIdx];
    const borderPx = clampInt(config.label_border_thickness ?? 0, 0, 3, 0);
    const bgRgba = toRgba(config.label_background_color ?? [0, 0, 0, 0.25]);
    const borderRgba = toRgba(config.label_border_color ?? WHITE_RGBA);
    const fgRgba = toRgba(config.label_foreground_color ?? WHITE_RGBA);

    rules.push(
      `.${CSS_CLASS_DOCK} .dash-label, #DockItemList .dash-label, .d2pd-panel-label.dash-label { ` +
        `border-radius: ${labelRadius}px; border: ${borderPx}px solid rgba(${borderRgba}); ` +
        `background-color: rgba(${bgRgba}); color: rgba(${fgRgba}); }`
    );
  }

  return rules;
}

function buildTopbarScopedRules(config, toRgba) {
  if (!config.customize_topbar) {
    return { rules: [], isLightTopbar: false, resolvedTopbarForeground: null };
  }

  const rules = [];
  const decls = [];
  const borderPx = clampInt(config.topbar_border_thickness ?? 0, 0, 3, 0);
  if (borderPx > 0) {
    const borderRgba = toRgba(config.topbar_border_color ?? WHITE_RGBA);
    decls.push(
      `border: ${borderPx}px solid rgba(${borderRgba}); border-top: 0px; border-left: 0px; border-right: 0px;`
    );
  }

  const bgTuple = config.topbar_background_color ?? [0, 0, 0, 0.25];
  decls.push(`background: rgba(${toRgba(bgTuple)});`);
  rules.push(`#panelBox #panel { ${decls.join(' ')} }`);

  const autoContrast = computeAutoContrastForeground(bgTuple);
  const configuredFg = config.topbar_foreground_color;
  const resolvedTopbarForeground =
    Array.isArray(configuredFg) && (configuredFg[3] ?? 0) > 0
      ? configuredFg
      : autoContrast.rgba;

  const notDashBtn = `:not(.${CSS_CLASS_PANEL_DASH_BUTTON})`;
  rules.push(
    `.panel-status-indicator-icon, ` +
      `#panelBox #panel .panel-button${notDashBtn}, ` +
      `#panelBox #panel .panel-button${notDashBtn} StLabel, ` +
      `#panelBox #panel .panel-button${notDashBtn} .system-status-icon, ` +
      `#panelBox #panel .${CSS_CLASS_PANEL_DASH_BUTTON} .${CSS_CLASS_PANEL_SHOW_APPS_BUTTON} StIcon ` +
      `{ color: rgba(${toRgba(resolvedTopbarForeground)}); }`
  );
  rules.push(
    `#panelBox #panel.${CSS_CLASS_TOPBAR_OVERVIEW_TRANSPARENT} { border: 0px; background: transparent; }`
  );

  return {
    rules,
    isLightTopbar: autoContrast.isLightBackground,
    resolvedTopbarForeground,
  };
}

export function buildDynamicStyles(config = {}, styleHelper = null) {
  const toRgba = (clr) =>
    typeof styleHelper?.rgba === 'function' ? styleHelper.rgba(clr) : formatRgba(clr);

  const radiusIdx = clampInt(
    Math.floor(config.border_radius ?? 3),
    0,
    DOCK_BORDER_RADII.length - 1,
    3
  );
  const computedBorderRadius = config.panel_mode ? 0 : DOCK_BORDER_RADII[radiusIdx];
  const dockRules = buildDockAndLabelRules(config, toRgba, computedBorderRadius);
  const topbar = buildTopbarScopedRules(config, toRgba);

  return {
    styles: [...dockRules, ...topbar.rules],
    computedBorderRadius,
    isLightTopbar: topbar.isLightTopbar,
    resolvedTopbarForeground: topbar.resolvedTopbarForeground,
  };
}

function setActorStyleClass(actor, className, enabled) {
  if (!actor || !className) return;
  try {
    if (enabled) {
      actor.add_style_class_name?.(className);
    } else {
      actor.remove_style_class_name?.(className);
    }
  } catch (err) {
    console.error(`${LOG_PREFIX} TopbarStyleManager class ${className}`, err);
  }
}

export class TopbarStyleManager {
  constructor({ getPanel = null, style = null, shellMajorVersion = null } = {}) {
    this._getPanel = typeof getPanel === 'function' ? getPanel : () => null;
    this._style = style;
    this._shellMajorVersion =
      typeof shellMajorVersion === 'number'
        ? shellMajorVersion
        : Compat.getShellMajorVersion();
    this._lastResult = null;
    this._lastConfig = null;
    this._overviewTransparent = false;
    this._highContrast = false;
    this._reducedMotion = false;
    this._isGnome46 = this._shellMajorVersion > 0 && this._shellMajorVersion < 47;
  }

  get computedBorderRadius() {
    return this._lastResult?.computedBorderRadius ?? 20;
  }

  get isLightTopbar() {
    return Boolean(this._lastResult?.isLightTopbar);
  }

  applyStyles(config = {}) {
    this._lastConfig = config;
    const result = buildDynamicStyles(config, this._style);
    this._lastResult = result;

    if (this._style && typeof this._style.build === 'function') {
      try {
        this._style.build(STYLE_SHEET_ID, result.styles);
      } catch (err) {
        console.error(`${LOG_PREFIX} TopbarStyleManager style.build`, err);
      }
    }

    setActorStyleClass(
      this._getPanel(),
      CSS_CLASS_TOPBAR_LIGHT,
      Boolean(config.customize_topbar && result.isLightTopbar)
    );
    return result;
  }

  syncOverviewState(inOverview, config = null) {
    const cfg = config ?? this._lastConfig ?? {};
    const transparent = Boolean(
      inOverview &&
        cfg.customize_topbar &&
        cfg.overview_transparent_topbar_background
    );
    this._overviewTransparent = transparent;
    setActorStyleClass(
      this._getPanel(),
      CSS_CLASS_TOPBAR_OVERVIEW_TRANSPARENT,
      transparent
    );
    return transparent;
  }

  syncA11yAndCompatClasses({
    gnome46 = null,
    highContrast = false,
    reducedMotion = false,
  } = {}) {
    this._isGnome46 = typeof gnome46 === 'boolean' ? gnome46 : this._isGnome46;
    this._highContrast = Boolean(highContrast);
    this._reducedMotion = Boolean(reducedMotion);

    const panel = this._getPanel();
    setActorStyleClass(panel, CSS_CLASS_GNOME46, this._isGnome46);
    setActorStyleClass(panel, CSS_CLASS_HIGH_CONTRAST, this._highContrast);
    setActorStyleClass(panel, CSS_CLASS_REDUCED_MOTION, this._reducedMotion);
  }

  getEffectiveTopbarBorderPx(config = {}, scaleFactor = 1) {
    if (!config.customize_topbar) return 0;
    const thickness = clampInt(config.topbar_border_thickness ?? 0, 0, 3, 0);
    if (thickness <= 0) return 0;
    const safeScale =
      typeof scaleFactor === 'number' && Number.isFinite(scaleFactor) && scaleFactor > 0
        ? scaleFactor
        : 1;
    return Math.round(thickness * safeScale);
  }

  computeDockBorderStyle(config = {}, dockPosition = DockPosition.BOTTOM) {
    return computeDockBorderStyle(config, dockPosition);
  }

  restore() {
    const panel = this._getPanel();
    for (const className of MANAGED_PANEL_CLASSES) {
      setActorStyleClass(panel, className, false);
    }
    this._overviewTransparent = false;
    this._lastResult = null;
  }

  destroy() {
    this.restore();
    this._style = null;
  }

  getDebugState() {
    return {
      computedBorderRadius: this.computedBorderRadius,
      isLightTopbar: this.isLightTopbar,
      overviewTransparent: this._overviewTransparent,
      isGnome46: this._isGnome46,
      highContrast: this._highContrast,
      reducedMotion: this._reducedMotion,
    };
  }
}
