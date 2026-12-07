/*
 * Dash2Panel Dock — Canonical Layer 0 Constants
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

export const EXTENSION_UUID = 'dash2panel-dock@vxxuz.github.com';
export const SCHEMA_ID = 'org.gnome.shell.extensions.dash2panel-dock';
export const SCHEMA_PATH = '/org/gnome/shell/extensions/dash2panel-dock/';
export const DCONF_PATH = SCHEMA_PATH;
export const GETTEXT_DOMAIN = 'dash2panel-dock';
export const STATUS_AREA_ROLE = 'dash2panel-dock-panel';
export const STYLE_SHEET_ID = 'custom';
export const CONFIG_DIR_NAME = 'dash2panel-dock';
export const USER_CONFIG_DIR_NAME = CONFIG_DIR_NAME;
export const DESKTOP_WMCLASS_SUFFIX = '-dash2panel-dock';
export const LOG_PREFIX = 'd2pd:';

// Unified Mutter 51.1 Clutter destroy-guard expando keys
export const DESTROY_FLAG = '_d2pdDestroying';
export const DESTROY_GUARDED_FLAG = '_d2pdDestroyGuarded';
export const CREATE_ICON_GUARDED_FLAG = '_d2pdCreateIconGuarded';

// Mandatory Blur my Shell v70+ actor detection exceptions
export const BMS_CONTAINER_NAME = 'dashtodockContainer';
export const BMS_FAKE_DASH_NAME = 'dash';
export const BMS_FAKE_DASH_STYLE_CLASS = 'dash-background';

// WCAG 2.2 AA optimal linearized sRGB threshold: sqrt(1.05 * 0.05) - 0.05
export const WCAG_LUMINANCE_THRESHOLD = 0.179129;

export const DockPosition = Object.freeze({
  BOTTOM: 'bottom',
  LEFT: 'left',
  RIGHT: 'right',
  TOP: 'top',
});

export const DOCK_LOCATIONS = Object.freeze([
  DockPosition.BOTTOM,
  DockPosition.LEFT,
  DockPosition.RIGHT,
  DockPosition.TOP,
]);

export const DockAlignment = Object.freeze({
  CENTER: 'center',
  START: 'start',
  END: 'end',
});

export const OverviewDashMode = Object.freeze({
  AUTO: 0,
  ALWAYS_HIDE: 1,
  ALWAYS_SHOW: 2,
});

export const OverviewDashVisibility = OverviewDashMode;

export const DOCK_BORDER_RADII = Object.freeze([
  0, 8, 16, 20, 24, 28, 32, 36, 40, 42,
]);

export const LABEL_BORDER_RADII = Object.freeze([0, 2, 6, 10, 12, 16, 20]);

export const PANEL_HEIGHT_RANGE = Object.freeze({
  MIN: 16,
  MAX: 64,
  DEFAULT: 32,
});

export const PANEL_ICON_SIZE_RANGE = Object.freeze({
  MIN: 12,
  MAX: 56,
  DEFAULT: 20,
});

export const PANEL_BUTTON_MARGIN_RANGE = Object.freeze({
  MIN: 0,
  MAX: 20,
  DEFAULT: 2,
});

export const INACTIVE_WORKSPACE_DOT_OPACITY = 168;
export const HC_INACTIVE_WORKSPACE_DOT_OPACITY = 217;

export const CSS_CLASS_DOCK = 'd2pd-dock';
export const CSS_CLASS_PANEL_DASH_BUTTON = 'd2pd-panel-dash-button';
export const CSS_CLASS_PANEL_SHOW_APPS_BUTTON = 'd2pd-panel-show-apps-button';
export const CSS_CLASS_PANEL_ICON = 'd2pd-panel-icon';
export const CSS_CLASS_PANEL_COLORED_DOT = 'd2pd-panel-icon-colored-dot';
export const CSS_CLASS_PANEL_FOCUSED_APP = 'd2pd-panel-focused-app';
export const CSS_CLASS_PANEL_COLORED_FOCUSED_APP =
  'd2pd-panel-colored-focused-app';
export const CSS_CLASS_PANEL_DEMANDS_ATTENTION =
  'd2pd-panel-demands-attention-app';
export const CSS_CLASS_PANEL_SEPARATOR = 'd2pd-panel-separator';
export const CSS_CLASS_TOPBAR_OVERVIEW_TRANSPARENT =
  'd2pd-topbar-overview-transparent';
export const CSS_CLASS_TOPBAR_LIGHT = 'd2pd-topbar-light';
export const CSS_CLASS_GNOME46 = 'd2pd-gnome46';
export const CSS_CLASS_HIGH_CONTRAST = 'd2pd-high-contrast';
export const CSS_CLASS_REDUCED_MOTION = 'd2pd-reduced-motion';

export const CSS_CLASSES = Object.freeze({
  DOCK: CSS_CLASS_DOCK,
  PANEL_DASH_BUTTON: CSS_CLASS_PANEL_DASH_BUTTON,
  PANEL_SHOW_APPS_BUTTON: CSS_CLASS_PANEL_SHOW_APPS_BUTTON,
  PANEL_ICON: CSS_CLASS_PANEL_ICON,
  PANEL_COLORED_DOT: CSS_CLASS_PANEL_COLORED_DOT,
  PANEL_FOCUSED_APP: CSS_CLASS_PANEL_FOCUSED_APP,
  PANEL_COLORED_FOCUSED_APP: CSS_CLASS_PANEL_COLORED_FOCUSED_APP,
  PANEL_DEMANDS_ATTENTION: CSS_CLASS_PANEL_DEMANDS_ATTENTION,
  PANEL_SEPARATOR: CSS_CLASS_PANEL_SEPARATOR,
  TOPBAR_OVERVIEW_TRANSPARENT: CSS_CLASS_TOPBAR_OVERVIEW_TRANSPARENT,
  TOPBAR_LIGHT: CSS_CLASS_TOPBAR_LIGHT,
  GNOME46: CSS_CLASS_GNOME46,
  HIGH_CONTRAST: CSS_CLASS_HIGH_CONTRAST,
  REDUCED_MOTION: CSS_CLASS_REDUCED_MOTION,
});
