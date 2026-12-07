/*
 * Dash2Panel Dock — Page 1: Dock Preferences (20 GSettings Keys)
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

import Adw from 'gi://Adw';

import {
    addGroupRows,
    bindSensitivity,
    createBannerGroup,
} from '../widgets.js';

function buildGesturesReferenceRow(translate) {
    const expander = new Adw.ExpanderRow({
        title: translate('Click & Scroll Gestures Reference'),
        subtitle: translate('Quick reference for Dock mouse and keyboard actions'),
        expanded: false,
        title_lines: 0,
        subtitle_lines: 0,
    });

    const gestures = [
        [translate('Left-click icon'), translate('Activate application or minimize if already focused')],
        [translate('Middle-click or Ctrl+Click'), translate('Open a new application window')],
        [translate('Scroll over Dock icon'), translate('Cycle through open windows of that application')],
    ];

    for (const [title, subtitle] of gestures) {
        expander.add_row(new Adw.ActionRow({ title, subtitle, title_lines: 0, subtitle_lines: 0 }));
    }
    return expander;
}

export function buildDockPage({
    settings,
    prefKeys,
    conflictBanner,
    disposables,
    translate = (s) => s,
}) {
    const ctx = { settings, prefKeys, disposables };
    const page = new Adw.PreferencesPage({
        name: 'dock',
        title: translate('Dock'),
        icon_name: 'view-grid-symbolic',
    });

    page.add(createBannerGroup(conflictBanner, 'dock', disposables));

    const surfaceGroup = new Adw.PreferencesGroup({ title: translate('Dock Surface') });
    addGroupRows(surfaceGroup, [
        {
            type: 'switch',
            key: 'dock-enabled',
            title: translate('_Enable Floating Dock'),
            subtitle: translate('Animated edge dock with magnification and live widgets'),
            useUnderline: true,
        },
    ], ctx);
    page.add(surfaceGroup);

    const positionGroup = new Adw.PreferencesGroup({ title: translate('Position & Monitors') });
    const posRows = addGroupRows(positionGroup, [
        {
            type: 'combo',
            key: 'dock-location',
            title: translate('Dock Position'),
            subtitle: translate('Screen edge placement; Top automatically offsets below Top Panel'),
            options: [translate('Bottom'), translate('Left'), translate('Right'), translate('Top')],
        },
        {
            type: 'combo',
            key: 'preferred-monitor',
            title: translate('Preferred Monitor'),
            subtitle: translate('Display hosting the Dock when using single-monitor mode'),
            options: [translate('Primary Monitor')],
            dynamic: true,
        },
        {
            type: 'combo',
            key: 'multi-monitor-preference',
            title: translate('Multi-Monitor Strategy'),
            subtitle: translate('Show Dock on one selected monitor or across all displays'),
            options: [translate('Primary / Selected only'), translate('All monitors')],
        },
        {
            type: 'combo',
            key: 'multi-monitor-filter',
            title: translate('Monitor Window Filter'),
            subtitle: translate('Scope window activation and cycling to the Dock’s monitor'),
            options: [translate('No filter'), translate('Always'), translate('Whenever applicable')],
        },
    ], ctx);
    page.add(positionGroup);

    const autohideGroup = new Adw.PreferencesGroup({ title: translate('Autohide & Reveal') });
    const autoRows = addGroupRows(autohideGroup, [
        { type: 'switch', key: 'autohide-dash', title: translate('_Autohide Dock'), subtitle: translate('Automatically slide the Dock out of view when space is needed'), useUnderline: true },
        { type: 'switch', key: 'autohide-dodge', title: translate('Dodge Windows Only'), subtitle: translate('Hide only when an active window overlaps the Dock region') },
        { type: 'scale', key: 'autohide-speed', title: translate('Autohide Speed'), subtitle: translate('Slide-in and slide-out transition speed'), min: 0.0, max: 1.0, step: 0.05, digits: 2 },
        { type: 'switch', key: 'pressure-sense', title: translate('Pressure Sense'), subtitle: translate('Require deliberate pointer pressure at screen edge to reveal') },
        { type: 'scale', key: 'pressure-sense-sensitivity', title: translate('Pressure Sensitivity'), subtitle: translate('Threshold for edge push reveal (higher reveals sooner)'), min: 0.0, max: 1.0, step: 0.05, digits: 2 },
    ], ctx);
    page.add(autohideGroup);

    const layoutGroup = new Adw.PreferencesGroup({ title: translate('Dock Layout & Sizing') });
    const layoutRows = addGroupRows(layoutGroup, [
        // Disambiguated copy per Design Decision R6 (distinct from Top Panel)
        { type: 'switch', key: 'panel-mode', title: translate('Full-Width Edge Mode (Panel Style)'), subtitle: translate('Stretch Dock edge-to-edge (forces square corners and zero edge gap)') },
        { type: 'scale', key: 'edge-distance', title: translate('Edge Distance'), subtitle: translate('Offset from screen edge; unavailable in Full-Width Edge Mode'), min: -1.0, max: 1.0, step: 0.05, digits: 2 },
        { type: 'scale', key: 'dock-padding', title: translate('Dock Padding'), subtitle: translate('Inner breathing room between Dock frame and icons'), min: 0.0, max: 1.0, step: 0.05, digits: 2 },
        { type: 'switch', key: 'shrink-icons', title: translate('Shrink Icons'), subtitle: translate('Scale Dock icons to 80% baseline for compact desktop ergonomics') },
        { type: 'scale', key: 'icon-size', title: translate('Dock Icon Scale'), subtitle: translate('Custom Dock icon size factor (0 = automatic; separate from Top Panel)'), min: 0.0, max: 1.0, step: 0.05, digits: 2, formatValue: (val) => (val <= 0.001 ? translate('Auto') : Number(val).toFixed(2)) },
        { type: 'scale', key: 'icon-spacing', title: translate('Icon Spacing'), subtitle: translate('Distance between adjacent icons inside the Dock'), min: 0.0, max: 1.0, step: 0.05, digits: 2 },
    ], ctx);
    page.add(layoutGroup);

    const itemsGroup = new Adw.PreferencesGroup({ title: translate('Dock App Items & Input') });
    const itemRows = addGroupRows(itemsGroup, [
        { type: 'switch', key: 'favorites-only', title: translate('Favorite Apps Only'), subtitle: translate('Show only pinned favorites in the Dock (independent of Top Panel)') },
        { type: 'switch', key: 'apps-icon', title: translate('Show App Grid Icon'), subtitle: translate('Include the Show Applications button inside the Dock') },
        { type: 'switch', key: 'apps-icon-front', title: translate('Place App Grid Icon at Front'), subtitle: translate('Move the Show Applications button to the leading edge') },
        { type: 'scale', key: 'scroll-sensitivity', title: translate('Window Scroll Sensitivity'), subtitle: translate('Mouse wheel sensitivity when cycling windows over a Dock icon'), min: 0.0, max: 1.0, step: 0.05, digits: 2 },
    ], ctx);
    itemsGroup.add(buildGesturesReferenceRow(translate));
    page.add(itemsGroup);

    bindSensitivity(
        settings,
        ['dock-enabled', 'multi-monitor-preference', 'autohide-dash', 'pressure-sense', 'panel-mode', 'apps-icon'],
        () => {
            const dockOn = settings.get_boolean('dock-enabled');
            const singleMonitor = settings.get_int('multi-monitor-preference') === 0;
            const autohideOn = settings.get_boolean('autohide-dash');
            const pressureOn = settings.get_boolean('pressure-sense');
            const fullWidthMode = settings.get_boolean('panel-mode');
            const appsIconOn = settings.get_boolean('apps-icon');

            positionGroup.sensitive = dockOn;
            autohideGroup.sensitive = dockOn;
            layoutGroup.sensitive = dockOn;
            itemsGroup.sensitive = dockOn;

            posRows['preferred-monitor'].sensitive = dockOn && singleMonitor;
            autoRows['autohide-dodge'].sensitive = dockOn && autohideOn;
            autoRows['autohide-speed'].sensitive = dockOn && autohideOn;
            autoRows['pressure-sense'].sensitive = dockOn && autohideOn;
            autoRows['pressure-sense-sensitivity'].sensitive = dockOn && autohideOn && pressureOn;
            layoutRows['edge-distance'].sensitive = dockOn && !fullWidthMode;
            itemRows['apps-icon-front'].sensitive = dockOn && appsIconOn;
        },
        disposables,
    );

    return { page, preferredMonitorRow: posRows['preferred-monitor'] };
}
