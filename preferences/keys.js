/*
 * Dash2Panel Dock — Unified 117-Key GSettings Registry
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

import { PrefKeys } from './prefKeys.js';

export const schemaId = 'org.gnome.shell.extensions.dash2panel-dock';

export const RUNNING_INDICATOR_OPTIONS = Object.freeze([
    'None', 'Dots', 'Dot', 'Dashes', 'Dash', 'Squares', 'Square',
    'Segmented', 'Solid', 'Triangles', 'Triangle', 'Diamonds', 'Diamond', 'Binary',
]);

export const NOTIFICATION_BADGE_OPTIONS = Object.freeze([
    'None', 'Dot', 'Dash', 'Square', 'Triangle', 'Diamond',
]);

export const CLOCK_STYLE_OPTIONS = Object.freeze([
    'Round 1', 'Round 2', 'Round 3', 'Round 4',
    'Framed 1', 'Framed 2', 'Framed 3', 'Framed 4',
]);

export const CALENDAR_STYLE_OPTIONS = Object.freeze([
    'Overlay 1', 'Overlay 2', 'Framed 1', 'Framed 2',
]);

export const MAX_RECENT_ITEMS_OPTIONS = Object.freeze([
    '5', '8', '10', '12', '15', '20', '25',
]);

const WHITE = Object.freeze([1.0, 1.0, 1.0, 1.0]);
const DARK_GLASS = Object.freeze([0.0, 0.0, 0.0, 0.25]);

function boolKey(defaultValue, page, themed = false) {
    return themed
        ? { default_value: defaultValue, gvariant_type: 'b', widget_type: 'switch', themed: true, page }
        : { default_value: defaultValue, gvariant_type: 'b', widget_type: 'switch', page };
}

function intKey(defaultValue, page, range = null, extra = {}) {
    const def = { default_value: defaultValue, gvariant_type: 'i', widget_type: 'dropdown', page, ...extra };
    if (range) def.range = range;
    return def;
}

function spinKey(defaultValue, page, range = null) {
    const def = { default_value: defaultValue, gvariant_type: 'i', widget_type: 'spin', page };
    if (range) def.range = range;
    return def;
}

function doubleKey(defaultValue, page, range = [0.0, 1.0], themed = false) {
    const def = { default_value: defaultValue, gvariant_type: 'd', widget_type: 'scale', range, page };
    if (themed) def.themed = true;
    return def;
}

function colorKey(defaultValue, page, themed = false) {
    const def = { default_value: [...defaultValue], gvariant_type: '(dddd)', widget_type: 'color', page };
    if (themed) def.themed = true;
    return def;
}

function strKey(defaultValue, page) {
    return { default_value: defaultValue, gvariant_type: 's', widget_type: 'string', page };
}

export const KEY_DEFINITIONS = Object.freeze({
    // Group A — Master Surface & Migration Control (4 keys)
    'dock-enabled': boolKey(true, 'dock'),
    'panel-enabled': boolKey(true, 'top-panel'),
    'overview-dash-visibility': intKey(0, 'advanced', [0, 2], {
        options: ['Auto (Recommended)', 'Always Hide', 'Always Show'],
    }),
    'migration-state': strKey('', 'internal'),

    // Group B — Top Panel Subsystem: 1:1 dash-in-panel Parity (16 keys)
    'panel-show-overview': boolKey(false, 'top-panel'),
    'panel-show-dash': boolKey(false, 'top-panel'),
    'panel-show-activities': boolKey(false, 'top-panel'),
    'panel-move-date': boolKey(true, 'top-panel'),
    'panel-center-dash': boolKey(false, 'top-panel'),
    'panel-show-label': boolKey(true, 'top-panel'),
    'panel-show-running': boolKey(true, 'top-panel'),
    'panel-dim-dot': boolKey(false, 'top-panel'),
    'panel-show-apps': boolKey(true, 'top-panel'),
    'panel-scroll-panel': boolKey(true, 'top-panel'),
    'panel-click-changed': boolKey(true, 'top-panel'),
    'panel-cycle-windows': boolKey(true, 'top-panel'),
    'panel-colored-dot': boolKey(true, 'top-panel'),
    'panel-button-margin': spinKey(2, 'top-panel', [0, 20]),
    'panel-height': spinKey(32, 'top-panel', [16, 64]),
    'panel-icon-size': spinKey(20, 'top-panel', [12, 56]),

    // Group C — Dock & Topbar Styling: 1:1 dash2dock-lite Parity (97 keys)
    'debug': boolKey(false, 'internal'),
    'experimental-features': boolKey(false, 'advanced'),
    'debug-log': boolKey(false, 'advanced'),
    'debug-visual': boolKey(false, 'advanced'),
    'shrink-icons': boolKey(true, 'dock'),
    'animate-icons': boolKey(true, 'internal'),
    'animate-icons-unmute': boolKey(true, 'appearance'),
    'open-app-animation': boolKey(false, 'appearance'),
    'lamp-app-animation': boolKey(false, 'widgets'),
    'autohide-dash': boolKey(true, 'dock'),
    'autohide-dodge': boolKey(true, 'dock'),
    'pressure-sense': boolKey(false, 'dock'),
    'autohide-speed': doubleKey(0.5, 'dock'),
    'background-color': colorKey(DARK_GLASS, 'appearance', true),
    'customize-topbar': boolKey(false, 'top-panel', true),
    'topbar-background-color': colorKey(DARK_GLASS, 'top-panel', true),
    'topbar-foreground-color': colorKey(WHITE, 'top-panel', true),
    'topbar-border-color': colorKey(WHITE, 'top-panel', true),
    'topbar-border-thickness': intKey(0, 'top-panel', [0, 3], { themed: true }),
    'topbar-blur-background': boolKey(false, 'internal'),
    'customize-label': boolKey(false, 'appearance', true),
    'hide-labels': boolKey(false, 'appearance', true),
    'label-background-color': colorKey(DARK_GLASS, 'appearance', true),
    'label-foreground-color': colorKey(WHITE, 'appearance', true),
    'label-border-color': colorKey(WHITE, 'appearance', true),
    'label-border-radius': doubleKey(0.0, 'appearance', [0.0, 6.0], true),
    'label-border-thickness': intKey(0, 'appearance', [0, 3], { themed: true }),
    'border-radius': doubleKey(3.0, 'appearance', [0.0, 8.0], true),
    'border-color': colorKey(WHITE, 'appearance', true),
    'border-thickness': intKey(0, 'appearance', [0, 3], { themed: true }),
    'separator-color': colorKey(WHITE, 'appearance', true),
    'icon-border-radius': doubleKey(3.0, 'internal', [0.0, 8.0], true),
    'icon-border-color': colorKey(WHITE, 'internal', true),
    'icon-border-thickness': intKey(0, 'internal', [0, 3], { themed: true }),
    'icon-background-color': colorKey([1.0, 1.0, 1.0, 0.0], 'internal', true),
    'separator-thickness': intKey(0, 'appearance', [0, 3], { themed: true }),
    'dock-padding': doubleKey(0.5, 'dock'),
    'icon-spacing': doubleKey(0.5, 'dock'),
    'trash-icon': boolKey(false, 'widgets'),
    'downloads-icon': boolKey(false, 'widgets'),
    'downloads-icon-rotate-labels': boolKey(false, 'widgets'),
    'documents-icon': boolKey(false, 'internal'),
    'documents-path': strKey('', 'internal'),
    'downloads-path': strKey('', 'widgets'),
    'max-recent-items': intKey(0, 'widgets', [0, 6], { options: MAX_RECENT_ITEMS_OPTIONS }),
    'mounted-icon': boolKey(false, 'widgets'),
    'clock-icon': boolKey(false, 'widgets'),
    'clock-style': intKey(0, 'widgets', [0, 7], { options: CLOCK_STYLE_OPTIONS }),
    'calendar-icon': boolKey(false, 'widgets'),
    'calendar-style': intKey(0, 'widgets', [0, 3], { options: CALENDAR_STYLE_OPTIONS }),
    'peek-hidden-icons': boolKey(false, 'internal'),
    'animation-fps': intKey(0, 'advanced', [0, 2]),
    'animation-magnify': doubleKey(0.30, 'appearance'),
    'animation-type': intKey(0, 'internal', [0, 2]),
    'animation-spread': doubleKey(0.75, 'appearance'),
    'animation-rise': doubleKey(0.25, 'appearance'),
    'animation-rise-curve': intKey(0, 'appearance', [0, 2], { themed: true }),
    'animation-bounce-height': doubleKey(0.75, 'appearance'),
    'animation-bounce-frequency': intKey(0, 'appearance', [0, 3]),
    'items-pullout-angle': doubleKey(0.5, 'appearance'),
    'edge-distance': doubleKey(0.0, 'dock', [-1.0, 1.0]),
    'panel-mode': boolKey(false, 'dock'),
    'favorites-only': boolKey(false, 'dock'),
    'apps-icon': boolKey(true, 'dock'),
    'icon-shadow': boolKey(true, 'appearance'),
    'apps-icon-front': boolKey(false, 'dock'),
    'preferred-monitor': intKey(0, 'dock'),
    'multi-monitor-preference': intKey(0, 'dock', [0, 1]),
    'dock-location': intKey(0, 'dock', [0, 3]),
    'running-indicator-style': intKey(0, 'appearance', [0, 13], { options: RUNNING_INDICATOR_OPTIONS }),
    'running-indicator-size': intKey(0, 'appearance', [0, 2]),
    'running-indicator-color': colorKey(WHITE, 'appearance'),
    'notification-badge-style': intKey(0, 'appearance', [0, 5], { options: NOTIFICATION_BADGE_OPTIONS }),
    'notification-badge-size': intKey(0, 'appearance', [0, 2]),
    'notification-badge-color': colorKey(WHITE, 'appearance'),
    'icon-size': doubleKey(0.0, 'dock'),
    'icon-resolution': intKey(0, 'advanced', [0, 4]),
    'blur-resolution': intKey(0, 'appearance', [0, 3]),
    'disable-blur-at-overview': boolKey(true, 'appearance', true),
    'icon-effect': intKey(0, 'appearance', [0, 2], { themed: true }),
    'icon-effect-color': colorKey(WHITE, 'appearance', true),
    'monitor-count': spinKey(1, 'internal'),
    'scroll-sensitivity': doubleKey(0.4, 'dock'),
    'pressure-sense-sensitivity': doubleKey(0.4, 'dock'),
    'msg-to-pref': strKey('', 'internal'),
    'msg-to-ext': strKey('', 'advanced'),
    'drawing-accent-color': colorKey([1.0, 0.0, 0.0, 1.0], 'widgets'),
    'drawing-secondary-color': colorKey([1.0, 0.6, 0.0, 1.0], 'widgets'),
    'drawing-dark-color': colorKey([0.2, 0.2, 0.2, 1.0], 'widgets'),
    'drawing-light-color': colorKey(WHITE, 'widgets'),
    'drawing-dark-foreground': colorKey([0.8, 0.8, 0.8, 1.0], 'widgets'),
    'drawing-light-foreground': colorKey([0.3, 0.3, 0.3, 1.0], 'widgets'),
    'theme': intKey(0, 'internal'),
    'blur-background': boolKey(false, 'appearance', true),
    'multi-monitor-filter': intKey(0, 'dock', [0, 2]),
    'overview-transparent-background': boolKey(false, 'appearance', true),
    'overview-transparent-topbar-background': boolKey(false, 'top-panel', true),
});

export const ALL_KEY_NAMES = Object.freeze(Object.keys(KEY_DEFINITIONS));

export const THEMED_KEYS = Object.freeze(
    ALL_KEY_NAMES.filter((name) => Boolean(KEY_DEFINITIONS[name].themed)),
);

export const SettingsKeys = (patch = null) => {
    const settingsKeys = new PrefKeys(patch);
    settingsKeys.setKeys(KEY_DEFINITIONS);
    return settingsKeys;
};
