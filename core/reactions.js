/*
 * Dash2Panel Dock — Unified Coalesced Reactions & 36-Action Deterministic Order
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

/**
 * Deterministic 36-action execution pipeline across 6 phases (A-F).
 * Replaces full-extension teardown/re-enable reloads with coalesced in-place updates.
 */
export const ACTION_ORDER = Object.freeze([
  // Phase A — Surface Activation & Overview Policy (3)
  'dock_toggle',
  'panel_toggle',
  'overview_dash',

  // Phase B — Top Panel Owner & Panel Strip In-Place Updates (10)
  'panel_height',
  'panel_slots',
  'panel_position',
  'panel_scroll',
  'panel_show_apps',
  'panel_visibility',
  'panel_dim_dot',
  'panel_label',
  'panel_behavior',
  'panel_style',

  // Phase C — Dock Integrations & Background Services (6)
  'compiz',
  'bms',
  'blurred_bg',
  'downloads_setup',
  'mounts',
  'recents_debounce',

  // Phase D — Dock Engine Lifecycle & Geometry (7)
  'animation_fps',
  'autohide',
  'multi_monitor',
  'recreate_docks',
  'shrink',
  'icon_resolution',
  'icon_spacing',

  // Phase E — Runtime Stylesheet, Topbar Overview & Icon Effects (6)
  'widget_style',
  'debounced_style',
  'style',
  'topbar_overview',
  'icon_effect',
  'icon_effect_color',

  // Phase F — Layout & Animation Pass (4)
  'layout',
  'animate_refresh',
  'animate_preview',
  'animate',
]);

const EMPTY_ACTIONS = Object.freeze([]);
const freezeActions = (list) => Object.freeze(list);

/**
 * Complete reaction table covering all 117 unified GSettings keys:
 *   - 4 surface & migration control keys
 *   - 16 Top Panel (`panel-*`) keys
 *   - 97 Dock & Topbar (`dash2dock-lite` parity, incl. 6 `drawing-*` keys)
 */
export const REACTIONS = Object.freeze({
  // Group A — Surface & Migration Control (4 keys)
  'dock-enabled': freezeActions(['dock_toggle', 'overview_dash']),
  'panel-enabled': freezeActions(['panel_toggle', 'layout', 'overview_dash']),
  'overview-dash-visibility': freezeActions(['overview_dash']),
  'migration-state': EMPTY_ACTIONS,

  // Group B — Top Panel Subsystem (16 keys)
  'panel-show-overview': EMPTY_ACTIONS,
  'panel-show-dash': freezeActions(['overview_dash']),
  'panel-show-activities': freezeActions(['panel_slots']),
  'panel-move-date': freezeActions(['panel_slots']),
  'panel-center-dash': freezeActions(['panel_position']),
  'panel-show-label': freezeActions(['panel_label']),
  'panel-show-running': freezeActions(['panel_visibility']),
  'panel-dim-dot': freezeActions(['panel_dim_dot']),
  'panel-show-apps': freezeActions(['panel_show_apps']),
  'panel-scroll-panel': freezeActions(['panel_scroll']),
  'panel-click-changed': freezeActions(['panel_behavior']),
  'panel-cycle-windows': freezeActions(['panel_behavior']),
  'panel-colored-dot': freezeActions(['panel_style']),
  'panel-button-margin': freezeActions(['panel_style']),
  'panel-height': freezeActions(['panel_height', 'layout']),
  'panel-icon-size': freezeActions(['panel_style']),

  // Group C — Dock, Appearance, Widgets & Advanced (97 keys)
  debug: EMPTY_ACTIONS,
  'experimental-features': EMPTY_ACTIONS,
  'debug-log': EMPTY_ACTIONS,
  'debug-visual': freezeActions(['animate']),
  'shrink-icons': freezeActions(['shrink', 'layout', 'animate']),
  'animate-icons': EMPTY_ACTIONS,
  'animate-icons-unmute': freezeActions(['animate']),
  'open-app-animation': EMPTY_ACTIONS,
  'lamp-app-animation': freezeActions(['compiz']),
  'autohide-dash': freezeActions(['autohide']),
  'autohide-dodge': freezeActions(['autohide']),
  'pressure-sense': EMPTY_ACTIONS,
  'autohide-speed': EMPTY_ACTIONS,
  'background-color': freezeActions([
    'bms',
    'blurred_bg',
    'style',
    'layout',
    'animate',
  ]),
  'customize-topbar': freezeActions([
    'style',
    'topbar_overview',
    'layout',
    'animate',
  ]),
  'topbar-background-color': freezeActions(['style', 'layout', 'animate']),
  'topbar-foreground-color': freezeActions(['style', 'layout', 'animate']),
  'topbar-border-color': freezeActions(['style', 'layout', 'animate']),
  'topbar-border-thickness': freezeActions([
    'panel_label',
    'style',
    'layout',
    'animate',
  ]),
  'topbar-blur-background': EMPTY_ACTIONS,
  'customize-label': freezeActions(['style', 'layout', 'animate']),
  'hide-labels': freezeActions(['animate']),
  'label-background-color': freezeActions(['style', 'layout', 'animate']),
  'label-foreground-color': freezeActions(['style', 'layout', 'animate']),
  'label-border-color': freezeActions(['style', 'layout', 'animate']),
  'label-border-radius': freezeActions(['style', 'layout', 'animate']),
  'label-border-thickness': freezeActions(['style', 'layout', 'animate']),
  'border-radius': freezeActions(['debounced_style', 'animate']),
  'border-color': freezeActions(['style', 'layout', 'animate']),
  'border-thickness': freezeActions(['style', 'layout', 'animate']),
  'separator-color': freezeActions(['style', 'layout', 'animate']),
  'icon-border-radius': freezeActions(['style', 'layout', 'animate']),
  'icon-border-color': freezeActions(['style', 'layout', 'animate']),
  'icon-border-thickness': freezeActions(['style', 'layout', 'animate']),
  'icon-background-color': freezeActions(['style', 'layout', 'animate']),
  'separator-thickness': freezeActions([
    'style',
    'recreate_docks',
    'animate_preview',
  ]),
  'dock-padding': freezeActions(['layout', 'animate']),
  'icon-spacing': freezeActions(['icon_spacing', 'layout']),
  'trash-icon': freezeActions(['layout', 'animate_refresh']),
  'downloads-icon': freezeActions(['layout', 'animate_refresh']),
  'downloads-icon-rotate-labels': EMPTY_ACTIONS,
  'documents-icon': freezeActions(['layout', 'animate_refresh']),
  'documents-path': EMPTY_ACTIONS,
  'downloads-path': freezeActions(['downloads_setup']),
  'max-recent-items': freezeActions(['recents_debounce']),
  'mounted-icon': freezeActions(['mounts', 'animate_refresh']),
  'clock-icon': freezeActions(['layout', 'animate_refresh']),
  'clock-style': freezeActions(['widget_style']),
  'calendar-icon': freezeActions(['layout', 'animate_refresh']),
  'calendar-style': freezeActions(['widget_style']),
  'peek-hidden-icons': freezeActions(['animate']),
  'animation-fps': freezeActions(['animation_fps']),
  'animation-magnify': freezeActions(['layout', 'animate_preview']),
  'animation-type': EMPTY_ACTIONS,
  'animation-spread': freezeActions(['layout', 'animate_preview']),
  'animation-rise': freezeActions(['animate_preview']),
  'animation-rise-curve': freezeActions(['animate_preview']),
  'animation-bounce-height': freezeActions(['animate_preview']),
  'animation-bounce-frequency': EMPTY_ACTIONS,
  'items-pullout-angle': EMPTY_ACTIONS,
  'edge-distance': freezeActions(['layout', 'animate']),
  'panel-mode': freezeActions(['style', 'layout', 'animate']),
  'favorites-only': freezeActions(['layout', 'animate_refresh']),
  'apps-icon': freezeActions(['layout', 'animate_refresh']),
  'icon-shadow': freezeActions(['style', 'layout', 'animate']),
  'apps-icon-front': freezeActions(['layout', 'animate_refresh']),
  'preferred-monitor': freezeActions(['layout', 'animate_refresh']),
  'multi-monitor-preference': freezeActions(['multi_monitor']),
  'dock-location': freezeActions(['layout', 'recreate_docks', 'animate_preview']),
  'running-indicator-style': freezeActions(['animate']),
  'running-indicator-size': freezeActions(['animate']),
  'running-indicator-color': freezeActions(['animate']),
  'notification-badge-style': freezeActions(['animate']),
  'notification-badge-size': freezeActions(['animate']),
  'notification-badge-color': freezeActions(['animate']),
  'icon-size': freezeActions(['shrink', 'layout', 'animate_refresh']),
  'icon-resolution': freezeActions([
    'icon_resolution',
    'style',
    'layout',
    'icon_spacing',
    'animate',
  ]),
  'blur-resolution': freezeActions([
    'bms',
    'blurred_bg',
    'style',
    'layout',
    'animate',
  ]),
  'disable-blur-at-overview': freezeActions(['animate']),
  'icon-effect': freezeActions(['icon_effect']),
  'icon-effect-color': freezeActions(['icon_effect_color', 'animate']),
  'monitor-count': EMPTY_ACTIONS,
  'scroll-sensitivity': EMPTY_ACTIONS,
  'pressure-sense-sensitivity': EMPTY_ACTIONS,
  'msg-to-pref': EMPTY_ACTIONS,
  'msg-to-ext': EMPTY_ACTIONS,
  'drawing-accent-color': freezeActions(['widget_style']),
  'drawing-secondary-color': freezeActions(['widget_style']),
  'drawing-dark-color': freezeActions(['widget_style']),
  'drawing-light-color': freezeActions(['widget_style']),
  'drawing-dark-foreground': freezeActions(['widget_style']),
  'drawing-light-foreground': freezeActions(['widget_style']),
  theme: EMPTY_ACTIONS,
  'blur-background': freezeActions([
    'bms',
    'blurred_bg',
    'style',
    'layout',
    'animate',
  ]),
  'multi-monitor-filter': EMPTY_ACTIONS,
  'overview-transparent-background': freezeActions(['animate']),
  'overview-transparent-topbar-background': freezeActions(['topbar_overview']),
});

/**
 * Retrieve the frozen list of actions mapped to a GSettings key.
 *
 * @param {string} key
 * @returns {readonly string[]}
 */
export function getReactionsForKey(key) {
  if (typeof key !== 'string') return EMPTY_ACTIONS;
  return Object.prototype.hasOwnProperty.call(REACTIONS, key)
    ? REACTIONS[key]
    : EMPTY_ACTIONS;
}

/**
 * Coalesce a set/list of changed GSettings keys into a deduplicated,
 * deterministically ordered array of actions according to ACTION_ORDER.
 *
 * @param {string|Iterable<string>} changedKeys
 * @returns {string[]}
 */
export function planReactionActions(changedKeys) {
  if (!changedKeys) return [];
  const keys = typeof changedKeys === 'string' ? [changedKeys] : changedKeys;
  const pending = new Set();

  for (const key of keys) {
    const actions = getReactionsForKey(key);
    for (const action of actions) {
      pending.add(action);
    }
  }

  if (pending.size === 0) return [];
  return ACTION_ORDER.filter((action) => pending.has(action));
}

/**
 * Self-validate integrity of ACTION_ORDER (36 unique actions) and REACTIONS (117 keys).
 *
 * @returns {{ valid: boolean, actionCount: number, keyCount: number, unknownActions: string[], duplicateActions: string[] }}
 */
export function validateReactionsTable() {
  const seen = new Set();
  const duplicateActions = [];
  for (const action of ACTION_ORDER) {
    if (seen.has(action)) {
      duplicateActions.push(action);
    }
    seen.add(action);
  }

  const unknownActions = [];
  const keys = Object.keys(REACTIONS);
  for (const key of keys) {
    const actions = REACTIONS[key];
    if (!Array.isArray(actions)) {
      unknownActions.push(`${key}:<non-array>`);
      continue;
    }
    for (const action of actions) {
      if (!seen.has(action)) {
        unknownActions.push(`${key}:${action}`);
      }
    }
  }

  return {
    valid:
      ACTION_ORDER.length === 36 &&
      keys.length === 117 &&
      duplicateActions.length === 0 &&
      unknownActions.length === 0 &&
      !seen.has('_restart') &&
      !seen.has('restart'),
    actionCount: ACTION_ORDER.length,
    keyCount: keys.length,
    unknownActions,
    duplicateActions,
  };
}
