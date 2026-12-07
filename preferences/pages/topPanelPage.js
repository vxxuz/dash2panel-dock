/*
 * Dash2Panel Dock — Page 2: Top Panel Preferences (23 GSettings Keys)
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
    updatePanelHeightA11yHint,
    updatePanelIconSizeHint,
} from '../widgets.js';

export function buildTopPanelPage({
    settings,
    prefKeys,
    conflictBanner,
    disposables,
    translate = (s) => s,
}) {
    const ctx = { settings, prefKeys, disposables };
    const page = new Adw.PreferencesPage({
        name: 'top-panel',
        title: translate('Top Panel'),
        icon_name: 'top-panel-symbolic',
    });

    page.add(createBannerGroup(conflictBanner, 'top-panel', disposables));

    const masterGroup = new Adw.PreferencesGroup({ title: translate('Top Panel Dash') });
    addGroupRows(masterGroup, [
        {
            type: 'switch',
            key: 'panel-enabled',
            title: translate('_Enable Top Panel Dash'),
            subtitle: translate('Show running and favorite apps directly in the GNOME Top Panel'),
            useUnderline: true,
        },
    ], ctx);
    page.add(masterGroup);

    const layoutGroup = new Adw.PreferencesGroup({ title: translate('Panel Layout & Geometry') });
    const layoutRows = addGroupRows(layoutGroup, [
        { type: 'spin', key: 'panel-height', title: translate('Top Panel Height'), subtitle: translate('Panel thickness in logical pixels (16–64 px, auto HiDPI scaled)'), min: 16, max: 64, step: 1, page: 4 },
        { type: 'spin', key: 'panel-icon-size', title: translate('Panel Icon Size'), subtitle: translate('App icon size in logical pixels (12–56 px)'), min: 12, max: 56, step: 1, page: 4 },
        { type: 'spin', key: 'panel-button-margin', title: translate('Button Horizontal Margin'), subtitle: translate('Left and right spacing around each panel app button (0–20 px)'), min: 0, max: 20, step: 1, page: 2 },
        { type: 'switch', key: 'panel-center-dash', title: translate('Center Dash in Panel'), subtitle: translate('Place the app strip in the center box (sits safely left of clock if unmoved)') },
        { type: 'switch', key: 'panel-move-date', title: translate('Move Clock & Date to Right'), subtitle: translate('Relocate the panel clock to the right box for more app space') },
        { type: 'switch', key: 'panel-show-activities', title: translate('Show Activities Indicator'), subtitle: translate('Display GNOME’s default Activities pill on the far left') },
        { type: 'switch', key: 'panel-show-apps', title: translate('Show App Grid Button'), subtitle: translate('Include the Show Applications button at the start of the panel strip') },
    ], ctx);
    page.add(layoutGroup);

    const indicatorsGroup = new Adw.PreferencesGroup({ title: translate('Running Apps & Indicators') });
    addGroupRows(indicatorsGroup, [
        { type: 'switch', key: 'panel-show-running', title: translate('Show Only Running Apps'), subtitle: translate('Display active apps only and hide pinned favorites & separator') },
        { type: 'switch', key: 'panel-colored-dot', title: translate('Colored Running Indicator (Accent)'), subtitle: translate('Tint focused highlight and running dot with GNOME accent color') },
        { type: 'switch', key: 'panel-dim-dot', title: translate('Dim Indicator on Inactive Workspaces'), subtitle: translate('Fade running dots for apps on other workspaces (visible when dots show)') },
        { type: 'switch', key: 'panel-show-label', title: translate('Show App Label on Hover'), subtitle: translate('Display app name tooltip below the Top Panel (isolated from Dock)') },
    ], ctx);
    page.add(indicatorsGroup);

    const behaviorGroup = new Adw.PreferencesGroup({ title: translate('Panel Behavior & Startup') });
    const behaviorRows = addGroupRows(behaviorGroup, [
        { type: 'switch', key: 'panel-click-changed', title: translate('Modified Click Behavior'), subtitle: translate('Minimize focused app on click; Ctrl or middle-click opens a new window') },
        { type: 'switch', key: 'panel-cycle-windows', title: translate('Cycle Windows on Active Workspace'), subtitle: translate('Click repeatedly to cycle windows of an app on the current workspace') },
        { type: 'switch', key: 'panel-scroll-panel', title: translate('Scroll on Panel to Switch Workspace'), subtitle: translate('Use the mouse wheel over the Top Panel to switch workspaces') },
        { type: 'switch', key: 'panel-show-overview', title: translate('Show Overview at Startup'), subtitle: translate('Keep GNOME Overview open immediately after login') },
        { type: 'switch', key: 'panel-show-dash', title: translate('Show Stock Dash in Overview'), subtitle: translate('Keep GNOME’s stock Overview dash visible (requires Auto policy in Advanced)') },
    ], ctx);
    page.add(behaviorGroup);

    // Topbar Appearance remains independent of panel-enabled
    const topbarGroup = new Adw.PreferencesGroup({
        title: translate('Topbar Appearance'),
        description: translate('Applies to the GNOME Topbar independently of whether the Top Panel app strip is enabled.'),
    });
    const topbarRows = addGroupRows(topbarGroup, [
        {
            type: 'switch',
            key: 'customize-topbar',
            title: translate('_Customize Topbar Style'),
            subtitle: translate('Override Top Panel background, system text color, and bottom border'),
            useUnderline: true,
        },
        {
            type: 'color',
            key: 'topbar-background-color',
            title: translate('Topbar Background Color'),
            subtitle: translate('Background fill applied to the Top Panel'),
        },
        {
            type: 'color',
            key: 'topbar-foreground-color',
            title: translate('Topbar Foreground Color'),
            subtitle: translate('Set alpha to 0 for WCAG auto contrast; app icons stay full color'),
        },
        {
            type: 'combo',
            key: 'topbar-border-thickness',
            title: translate('Topbar Bottom Border Thickness'),
            subtitle: translate('Bottom divider thickness (automatically offsets panel hover labels)'),
            options: [translate('None'), translate('1 px'), translate('2 px'), translate('3 px')],
        },
        {
            type: 'color',
            key: 'topbar-border-color',
            title: translate('Topbar Border Color'),
            subtitle: translate('Color of the Topbar bottom border'),
        },
        {
            type: 'switch',
            key: 'overview-transparent-topbar-background',
            title: translate('Transparent Topbar in Overview'),
            subtitle: translate('Clear Topbar fill and border when GNOME Overview is open'),
        },
    ], ctx);
    page.add(topbarGroup);

    bindSensitivity(
        settings,
        ['panel-height', 'panel-icon-size'],
        () => {
            const height = settings.get_int('panel-height');
            const iconSize = settings.get_int('panel-icon-size');
            updatePanelHeightA11yHint(layoutRows['panel-height'], height, translate);
            updatePanelIconSizeHint(layoutRows['panel-icon-size'], iconSize, height, translate);
        },
        disposables,
    );

    bindSensitivity(
        settings,
        ['panel-enabled', 'panel-click-changed', 'overview-dash-visibility', 'customize-topbar', 'topbar-border-thickness'],
        () => {
            const panelOn = settings.get_boolean('panel-enabled');
            const clickChanged = settings.get_boolean('panel-click-changed');
            const overviewAuto = settings.get_int('overview-dash-visibility') === 0;
            const customTopbar = settings.get_boolean('customize-topbar');
            const hasBorder = settings.get_int('topbar-border-thickness') > 0;

            layoutGroup.sensitive = panelOn;
            indicatorsGroup.sensitive = panelOn;
            behaviorGroup.sensitive = panelOn;

            // DIP-BUG-10 fix: panel-cycle-windows gated by panel-enabled && panel-click-changed
            behaviorRows['panel-cycle-windows'].sensitive = panelOn && clickChanged;
            behaviorRows['panel-show-dash'].sensitive = panelOn && overviewAuto;

            topbarRows['topbar-background-color'].sensitive = customTopbar;
            topbarRows['topbar-foreground-color'].sensitive = customTopbar;
            topbarRows['topbar-border-thickness'].sensitive = customTopbar;
            topbarRows['topbar-border-color'].sensitive = customTopbar && hasBorder;
        },
        disposables,
    );

    return { page };
}
