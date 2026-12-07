/*
 * Dash2Panel Dock — Page 3: Appearance & Effects Preferences (35 GSettings Keys)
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
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import { NOTIFICATION_BADGE_OPTIONS, RUNNING_INDICATOR_OPTIONS } from '../keys.js';
import {
    applyPresetToSettings,
    getUserThemesDir,
    loadAllThemePresets,
    saveThemeToFile,
    serializeCurrentTheme,
} from '../themePresets.js';
import { addGroupRows, bindSensitivity } from '../widgets.js';

function buildThemePresetsGroup({
    window, settings, prefKeys, extensionPath, cancellable, disposables, translate,
}) {
    const group = new Adw.PreferencesGroup({ title: translate('Theme Presets') });
    const row = new Adw.ActionRow({
        title: translate('Apply Theme Preset'),
        subtitle: translate('Apply Dark, Light, or custom JSON presets from ~/.config/dash2panel-dock/themes/'),
        title_lines: 0,
        subtitle_lines: 0,
    });

    const actionGroup = new Gio.SimpleActionGroup();
    window.insert_action_group('d2pd-themes', actionGroup);
    disposables.push(() => window.insert_action_group('d2pd-themes', null));

    const menuButton = new Gtk.MenuButton({ label: translate('Select Preset'), valign: Gtk.Align.CENTER });
    let menuCleanup = [];
    const clearMenuActions = () => {
        for (const fn of menuCleanup.splice(0)) fn();
    };
    disposables.push(clearMenuActions);

    const populateMenu = () => {
        clearMenuActions();
        const { presets, errors } = loadAllThemePresets(extensionPath);
        const menu = new Gio.Menu();

        if (presets.length === 0) {
            menu.append(translate('No theme presets found'), 'd2pd-themes.noop');
        } else {
            presets.forEach((preset, idx) => {
                const actionName = `apply-${idx}`;
                const action = new Gio.SimpleAction({ name: actionName });
                const id = action.connect('activate', () => {
                    const count = applyPresetToSettings(settings, prefKeys, preset);
                    window.add_toast(new Adw.Toast({
                        title: translate('Applied “%s” preset (%d keys)')
                            .replace('%s', preset.title)
                            .replace('%d', String(count)),
                    }));
                });
                actionGroup.add_action(action);
                menuCleanup.push(() => {
                    action.disconnect(id);
                    actionGroup.remove_action(actionName);
                });
                menu.append(preset.title, `d2pd-themes.${actionName}`);
            });
        }

        menuButton.set_menu_model(menu);
        if (errors.length > 0) {
            window.add_toast(new Adw.Toast({
                title: translate('Skipped %d invalid user theme JSON file(s)').replace('%d', String(errors.length)),
            }));
        }
    };

    populateMenu();

    const exportBtn = new Gtk.Button({
        label: translate('_Export…'),
        use_underline: true,
        valign: Gtk.Align.CENTER,
    });

    const exportId = exportBtn.connect('clicked', () => {
        const themesDir = getUserThemesDir();
        GLib.mkdir_with_parents(themesDir, 0o700);
        const dialog = new Gtk.FileDialog({
            title: translate('Export Theme Preset'),
            modal: true,
            initial_folder: Gio.File.new_for_path(themesDir),
            initial_name: 'custom-theme.json',
        });

        dialog.save(window, cancellable, (dlg, result) => {
            try {
                const targetFile = dlg.save_finish(result);
                const targetPath = targetFile?.get_path?.();
                if (!targetPath) return;
                const title = targetFile.get_basename().replace(/\.json$/i, '') || 'Custom Theme';
                saveThemeToFile(targetPath, serializeCurrentTheme(settings, title));
                populateMenu();
                window.add_toast(new Adw.Toast({
                    title: translate('Theme exported to %s').replace('%s', targetFile.get_basename()),
                }));
            } catch (err) {
                if (!err.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)
                    && !err.matches?.(Gtk.DialogError, Gtk.DialogError.DISMISSED)) {
                    console.error('dash2panel-dock: export theme preset', err);
                    window.add_toast(new Adw.Toast({ title: translate('Failed to export theme preset') }));
                }
            }
        });
    });
    disposables.push(() => exportBtn.disconnect(exportId));

    const suffixBox = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 6, valign: Gtk.Align.CENTER });
    suffixBox.append(menuButton);
    suffixBox.append(exportBtn);
    row.add_suffix(suffixBox);
    row.set_activatable_widget(menuButton);
    group.add(row);
    return group;
}

export function buildAppearancePage({
    window, settings, prefKeys, extensionPath, cancellable, disposables, translate = (s) => s,
}) {
    const ctx = { settings, prefKeys, disposables };
    const page = new Adw.PreferencesPage({
        name: 'appearance',
        title: translate('Appearance'),
        icon_name: 'applications-graphics-symbolic',
    });

    const thicknessOpts = [translate('None'), translate('1 px'), translate('2 px'), translate('3 px')];
    const sizeOpts = [translate('Normal'), translate('Small'), translate('Big')];

    page.add(buildThemePresetsGroup({ window, settings, prefKeys, extensionPath, cancellable, disposables, translate }));

    const surfaceGroup = new Adw.PreferencesGroup({ title: translate('Dock Surface & Blur') });
    const surfaceRows = addGroupRows(surfaceGroup, [
        { type: 'color', key: 'background-color', title: translate('Background Color'), subtitle: translate('Dock surface fill color and opacity') },
        { type: 'scale', key: 'border-radius', title: translate('Border Radius'), subtitle: translate('Corner roundness index (0–8; locked to 0 in Full-Width Edge Mode)'), min: 0, max: 8, step: 1, pageStep: 2, digits: 0 },
        { type: 'combo', key: 'border-thickness', title: translate('Border Thickness'), subtitle: translate('Outline width around the Dock surface'), options: thicknessOpts },
        { type: 'color', key: 'border-color', title: translate('Border Color'), subtitle: translate('Dock outline color') },
        { type: 'combo', key: 'separator-thickness', title: translate('Separator Thickness'), subtitle: translate('Divider line width between Dock icon groups'), options: thicknessOpts },
        { type: 'color', key: 'separator-color', title: translate('Separator Color'), subtitle: translate('Color of Dock group dividers') },
        { type: 'switch', key: 'overview-transparent-background', title: translate('Transparent Dock in Overview'), subtitle: translate('Hide Dock background fill while GNOME Overview is open') },
        { type: 'switch', key: 'blur-background', title: translate('Blur-my-Shell Background Blur'), subtitle: translate('Synchronize Dock glass blur with Blur my Shell v70+') },
        { type: 'combo', key: 'blur-resolution', title: translate('Blur Quality'), subtitle: translate('Blur render resolution factor'), options: [translate('Default'), '25%', '50%', '100%'] },
        { type: 'switch', key: 'disable-blur-at-overview', title: translate('Disable Blur in Overview'), subtitle: translate('Suspend Dock blur effect while Overview is active') },
    ], ctx);
    page.add(surfaceGroup);

    const animGroup = new Adw.PreferencesGroup({ title: translate('Animations & Physics') });
    const animRows = addGroupRows(animGroup, [
        { type: 'switch', key: 'animate-icons-unmute', title: translate('Animate Icons on Hover'), subtitle: translate('Enable parabolic zoom and lift animation under pointer') },
        { type: 'scale', key: 'animation-magnify', title: translate('Magnification'), subtitle: translate('Hover icon enlargement strength'), min: 0.0, max: 1.0, step: 0.05, digits: 2 },
        { type: 'scale', key: 'animation-spread', title: translate('Spread Radius'), subtitle: translate('How far hover magnification extends to neighboring icons'), min: 0.0, max: 1.0, step: 0.05, digits: 2 },
        { type: 'scale', key: 'animation-rise', title: translate('Rise Height'), subtitle: translate('Upward or inward lift distance on hovered icons'), min: 0.0, max: 1.0, step: 0.05, digits: 2 },
        { type: 'combo', key: 'animation-rise-curve', title: translate('Rise Curve'), subtitle: translate('Mathematical falloff profile for neighbor icon lift'), options: [translate('Cosine Bell'), translate('Linear Proximity'), translate('Smoothstep')] },
        { type: 'switch', key: 'open-app-animation', title: translate('App Launch Bounce'), subtitle: translate('Bounce Dock icon when launching an application') },
        { type: 'scale', key: 'animation-bounce-height', title: translate('Bounce Height'), subtitle: translate('Peak amplitude of the launch bounce animation'), min: 0.0, max: 1.0, step: 0.05, digits: 2 },
        { type: 'combo', key: 'animation-bounce-frequency', title: translate('Bounce Frequency'), subtitle: translate('Number of bounce oscillations on app launch'), options: [translate('Default'), 'x1', 'x2', 'x3'] },
        { type: 'scale', key: 'items-pullout-angle', title: translate('Folder Items Pullout Angle'), subtitle: translate('Fan-out arc angle for Downloads stack popup'), min: 0.0, max: 1.0, step: 0.05, digits: 2 },
    ], ctx);
    page.add(animGroup);

    const effectsGroup = new Adw.PreferencesGroup({ title: translate('Icon Effects & Dock Indicators') });
    const effectRows = addGroupRows(effectsGroup, [
        { type: 'switch', key: 'icon-shadow', title: translate('Icon Shadow'), subtitle: translate('Render soft drop shadow beneath Dock icons') },
        { type: 'combo', key: 'icon-effect', title: translate('Icon Shader Effect'), subtitle: translate('Real-time GLSL color filter applied to Dock icons'), options: [translate('None'), translate('Tint'), translate('Monochrome')] },
        { type: 'color', key: 'icon-effect-color', title: translate('Effect Color'), subtitle: translate('Tint or monochrome blend color for GLSL icon shader') },
        { type: 'combo', key: 'running-indicator-style', title: translate('Running Indicator Style'), subtitle: translate('Shape drawn below active Dock app icons'), options: RUNNING_INDICATOR_OPTIONS.map((o) => translate(o)) },
        { type: 'combo', key: 'running-indicator-size', title: translate('Running Indicator Size'), subtitle: translate('Scale preset for Dock running indicators'), options: sizeOpts },
        { type: 'color', key: 'running-indicator-color', title: translate('Running Indicator Color'), subtitle: translate('Fill color for Dock running indicators') },
        { type: 'combo', key: 'notification-badge-style', title: translate('Notification Badge Style'), subtitle: translate('Badge shape shown on top-right corner of icons with alerts'), options: NOTIFICATION_BADGE_OPTIONS.map((o) => translate(o)) },
        { type: 'combo', key: 'notification-badge-size', title: translate('Notification Badge Size'), subtitle: translate('Scale preset for Dock notification badges'), options: sizeOpts },
        { type: 'color', key: 'notification-badge-color', title: translate('Notification Badge Color'), subtitle: translate('Fill color for Dock notification badges') },
    ], ctx);
    page.add(effectsGroup);

    const labelsGroup = new Adw.PreferencesGroup({ title: translate('Hover Labels') });
    const labelRows = addGroupRows(labelsGroup, [
        { type: 'switch', key: 'hide-labels', title: translate('Hide Dock Hover Labels'), subtitle: translate('Applies to Dock only (Top Panel tooltips are controlled by Show App Label on Hover)') },
        { type: 'switch', key: 'customize-label', title: translate('Customize Label Style'), subtitle: translate('Override hover tooltip pill background, text, border, and radius') },
        { type: 'scale', key: 'label-border-radius', title: translate('Label Border Radius'), subtitle: translate('Corner roundness index for hover tooltip pills (0–6)'), min: 0, max: 6, step: 1, pageStep: 2, digits: 0 },
        { type: 'combo', key: 'label-border-thickness', title: translate('Label Border Thickness'), subtitle: translate('Outline width of hover tooltip pills'), options: thicknessOpts },
        { type: 'color', key: 'label-border-color', title: translate('Label Border Color'), subtitle: translate('Outline color of hover tooltip pills') },
        { type: 'color', key: 'label-background-color', title: translate('Label Background Color'), subtitle: translate('Surface fill color of hover tooltip pills') },
        { type: 'color', key: 'label-foreground-color', title: translate('Label Foreground Color'), subtitle: translate('Text color of hover tooltip pills') },
    ], ctx);
    page.add(labelsGroup);

    bindSensitivity(
        settings,
        [
            'panel-mode', 'border-thickness', 'separator-thickness', 'blur-background',
            'animate-icons-unmute', 'open-app-animation', 'icon-effect',
            'running-indicator-style', 'notification-badge-style', 'customize-label', 'label-border-thickness',
        ],
        () => {
            const fullWidth = settings.get_boolean('panel-mode');
            const blurOn = settings.get_boolean('blur-background');
            const animOn = settings.get_boolean('animate-icons-unmute');
            const bounceOn = settings.get_boolean('open-app-animation');
            const runningActive = settings.get_int('running-indicator-style') > 0;
            const badgeActive = settings.get_int('notification-badge-style') > 0;
            const customLabel = settings.get_boolean('customize-label');

            surfaceRows['border-radius'].sensitive = !fullWidth;
            surfaceRows['border-color'].sensitive = settings.get_int('border-thickness') > 0;
            surfaceRows['separator-color'].sensitive = settings.get_int('separator-thickness') > 0;
            surfaceRows['blur-resolution'].sensitive = blurOn;
            surfaceRows['disable-blur-at-overview'].sensitive = blurOn;

            animRows['animation-magnify'].sensitive = animOn;
            animRows['animation-spread'].sensitive = animOn;
            animRows['animation-rise'].sensitive = animOn;
            animRows['animation-rise-curve'].sensitive = animOn;
            animRows['animation-bounce-height'].sensitive = bounceOn;
            animRows['animation-bounce-frequency'].sensitive = bounceOn;

            effectRows['icon-effect-color'].sensitive = settings.get_int('icon-effect') > 0;
            effectRows['running-indicator-size'].sensitive = runningActive;
            effectRows['running-indicator-color'].sensitive = runningActive;
            effectRows['notification-badge-size'].sensitive = badgeActive;
            effectRows['notification-badge-color'].sensitive = badgeActive;

            labelRows['label-border-radius'].sensitive = customLabel;
            labelRows['label-border-thickness'].sensitive = customLabel;
            labelRows['label-border-color'].sensitive = customLabel && settings.get_int('label-border-thickness') > 0;
            labelRows['label-background-color'].sensitive = customLabel;
            labelRows['label-foreground-color'].sensitive = customLabel;
        },
        disposables,
    );

    return { page };
}
