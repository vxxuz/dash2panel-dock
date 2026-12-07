/*
 * Dash2Panel Dock — Page 5: Advanced, Migration & About Preferences (7 GSettings Keys)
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
import Gtk from 'gi://Gtk';

import { ALL_KEY_NAMES } from '../keys.js';
import { applyMigrationPlan } from '../migration.js';
import {
    addGroupRows,
    bindSensitivity,
    createBannerGroup,
    createLinkRow,
} from '../widgets.js';

const REPO_URL = 'https://github.com/vxxuz/dash2panel-dock';
const ISSUES_URL = 'https://github.com/vxxuz/dash2panel-dock/issues';
const LICENSE_URL = 'https://github.com/vxxuz/dash2panel-dock/blob/main/LICENSE';

function presentMigrationDialog({
    window, settings, heading, mappedValues, sources, panelOnlyChoice, translate,
}) {
    const count = Object.keys(mappedValues).length;
    const dialog = new Adw.AlertDialog({
        heading,
        body: translate(
            'Found %d user-modified settings to import non-destructively. Your original upstream dconf values will remain untouched.',
        ).replace('%d', String(count)),
    });

    dialog.add_response('cancel', translate('_Cancel'));
    dialog.add_response('import', translate('_Import Settings'));
    dialog.set_response_appearance('import', Adw.ResponseAppearance.SUGGESTED);
    dialog.set_close_response('cancel');
    dialog.set_default_response('import');

    let panelOnlyRadio = null;
    if (panelOnlyChoice) {
        const box = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 6,
            css_classes: ['d2pd-migration-preview'],
        });
        const dualRadio = new Gtk.CheckButton({
            label: translate('Keep Dual-Surface Mode (Top Panel + Floating Dock)'),
            active: true,
        });
        panelOnlyRadio = new Gtk.CheckButton({
            label: translate('Switch to Panel-Only Mode (disable Floating Dock)'),
            group: dualRadio,
        });
        box.append(dualRadio);
        box.append(panelOnlyRadio);
        dialog.set_extra_child(box);
    }

    dialog.choose(window, null, (dlg, result) => {
        try {
            if (dlg.choose_finish(result) !== 'import') return;
            const keepDockEnabled = panelOnlyRadio ? !panelOnlyRadio.get_active() : null;
            const { appliedCount } = applyMigrationPlan(settings, mappedValues, { sources, keepDockEnabled });
            window.add_toast(new Adw.Toast({
                title: translate('Imported %d settings successfully').replace('%d', String(appliedCount)),
            }));
        } catch (err) {
            console.error('dash2panel-dock: migration dialog failed', err);
        }
    });
}

function presentResetDialog({ window, settings, translate }) {
    const dialog = new Adw.AlertDialog({
        heading: translate('Reset All Settings?'),
        body: translate('All 117 Dash2Panel Dock preferences will be restored to their default Dual-Surface profile values.'),
    });

    dialog.add_response('cancel', translate('_Cancel'));
    dialog.add_response('reset', translate('_Reset Settings'));
    dialog.set_response_appearance('reset', Adw.ResponseAppearance.DESTRUCTIVE);
    dialog.set_default_response('cancel');
    dialog.set_close_response('cancel');

    dialog.choose(window, null, (dlg, result) => {
        try {
            if (dlg.choose_finish(result) !== 'reset') return;
            for (const key of ALL_KEY_NAMES) settings.reset(key);
            window.add_toast(new Adw.Toast({ title: translate('All settings reset to defaults') }));
        } catch (err) {
            console.error('dash2panel-dock: reset dialog failed', err);
        }
    });
}

function presentAboutDialog({ window, metadata, translate }) {
    const about = new Adw.AboutDialog({
        application_name: translate('Dash2Panel Dock'),
        application_icon: 'dash2panel-dock-symbolic',
        version: metadata?.['version-name'] ?? String(metadata?.version ?? '1.0.0'),
        website: REPO_URL,
        issue_url: ISSUES_URL,
        license_type: Gtk.License.GPL_3_0,
        copyright: '© 2026 vxxuz; derived from dash2dock-lite (© icedman) & dash-in-panel (© @fthx)',
        developers: ['vxxuz', 'icedman (dash2dock-lite upstream)', '@fthx (dash-in-panel upstream)'],
        comments: translate('Unified GNOME Shell extension combining an animated floating/edge Dock and native Top Panel Dash strip.'),
    });
    about.present(window);
}

function createActionButtonRow({ title, subtitle, buttonLabel, useUnderline = false, cssClasses = [], disposables, onClick }) {
    const row = new Adw.ActionRow({ title, subtitle, title_lines: 0, subtitle_lines: 0 });
    const button = new Gtk.Button({
        label: buttonLabel,
        use_underline: useUnderline,
        valign: Gtk.Align.CENTER,
        css_classes: cssClasses,
    });
    const id = button.connect('clicked', onClick);
    disposables.push(() => button.disconnect(id));
    row.add_suffix(button);
    row.set_activatable_widget(button);
    return { row, button };
}

function createMigrationStatusRow({ title, subtitle, buttonLabel, useUnderline = false, suggested = false, disposables, translate, onClick }) {
    const row = new Adw.ActionRow({ title, subtitle, title_lines: 0, subtitle_lines: 0 });
    const pill = new Gtk.Label({
        label: translate('Checking…'),
        valign: Gtk.Align.CENTER,
        css_classes: ['d2pd-status-pill', 'absent'],
    });
    const button = new Gtk.Button({
        label: buttonLabel,
        use_underline: useUnderline,
        sensitive: false,
        valign: Gtk.Align.CENTER,
        css_classes: suggested ? ['suggested-action'] : [],
    });
    const id = button.connect('clicked', onClick);
    disposables.push(() => button.disconnect(id));

    const box = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8, valign: Gtk.Align.CENTER });
    box.append(pill);
    box.append(button);
    row.add_suffix(box);
    row.set_activatable_widget(button);
    return { row, pill, button };
}

export function buildAdvancedPage({
    window, settings, metadata, conflictBanner, disposables, translate = (s) => s,
}) {
    const ctx = { settings, prefKeys: null, disposables };
    const page = new Adw.PreferencesPage({
        name: 'advanced',
        title: translate('Advanced'),
        icon_name: 'preferences-system-symbolic',
    });

    page.add(createBannerGroup(conflictBanner, 'advanced', disposables));

    const ownershipGroup = new Adw.PreferencesGroup({ title: translate('Overview Dash Ownership') });
    addGroupRows(ownershipGroup, [
        {
            type: 'combo',
            key: 'overview-dash-visibility',
            title: translate('Stock Overview Dash Policy'),
            subtitle: translate('Auto hides stock dash while Dock or Top Panel is active and restores it in Standby'),
            options: [translate('Auto (Recommended)'), translate('Always Hide'), translate('Always Show')],
        },
    ], ctx);
    page.add(ownershipGroup);

    const perfGroup = new Adw.PreferencesGroup({ title: translate('Performance & Rendering') });
    addGroupRows(perfGroup, [
        {
            type: 'combo',
            key: 'icon-resolution',
            title: translate('Icon Texture Quality'),
            subtitle: translate('Supersampling multiplier for Dock app icon textures'),
            options: [translate('Default'), 'x1', 'x2', 'x3', 'x4'],
        },
        {
            type: 'combo',
            key: 'animation-fps',
            title: translate('Animation Framerate'),
            subtitle: translate('Target refresh rate for Dock hover and bounce animations'),
            options: [translate('High (60 fps)'), translate('Medium (40 fps)'), translate('Low (20 fps)')],
        },
    ], ctx);
    page.add(perfGroup);

    const migrationGroup = new Adw.PreferencesGroup({
        title: translate('dconf Migration Assistant'),
        description: translate('Non-destructively import previous Dash2Dock Lite or Dash in Panel settings.'),
    });

    let detectionState = null;
    const dockMig = createMigrationStatusRow({
        title: translate('Import from Dash2Dock Lite'),
        subtitle: translate('Copies user-modified Dock and styling settings 1:1'),
        buttonLabel: translate('Import…'),
        disposables,
        translate,
        onClick: () => {
            if (!detectionState?.dash2dockLite?.detected) return;
            presentMigrationDialog({
                window, settings,
                heading: translate('Import Dash2Dock Lite Settings?'),
                mappedValues: detectionState.dash2dockLite.mapped,
                sources: ['dash2dock-lite'],
                panelOnlyChoice: false,
                translate,
            });
        },
    });
    const panelMig = createMigrationStatusRow({
        title: translate('Import from Dash in Panel'),
        subtitle: translate('Maps all 16 Top Panel keys (including icon-size → panel-icon-size)'),
        buttonLabel: translate('Import…'),
        disposables,
        translate,
        onClick: () => {
            if (!detectionState?.dashInPanel?.detected) return;
            presentMigrationDialog({
                window, settings,
                heading: translate('Import Dash in Panel Settings?'),
                mappedValues: detectionState.dashInPanel.mapped,
                sources: ['dash-in-panel'],
                panelOnlyChoice: !detectionState.dash2dockLite.detected,
                translate,
            });
        },
    });
    const mergeMig = createMigrationStatusRow({
        title: translate('Merge Both Upstream Configs'),
        subtitle: translate('Combines Dash2Dock Lite and Dash in Panel into one unified profile'),
        buttonLabel: translate('_Merge Both…'),
        useUnderline: true,
        suggested: true,
        disposables,
        translate,
        onClick: () => {
            if (!detectionState?.bothDetected) return;
            presentMigrationDialog({
                window, settings,
                heading: translate('Merge Both Upstream Configurations?'),
                mappedValues: { ...detectionState.dash2dockLite.mapped, ...detectionState.dashInPanel.mapped },
                sources: ['dash2dock-lite', 'dash-in-panel'],
                panelOnlyChoice: false,
                translate,
            });
        },
    });

    migrationGroup.add(dockMig.row);
    migrationGroup.add(panelMig.row);
    migrationGroup.add(mergeMig.row);
    page.add(migrationGroup);

    const updateMigrationDetection = (result) => {
        detectionState = result;
        const syncRow = (target, detected, count) => {
            target.pill.remove_css_class('detected');
            target.pill.remove_css_class('absent');
            target.pill.add_css_class(detected ? 'detected' : 'absent');
            target.pill.set_label(detected ? translate('%d keys').replace('%d', String(count)) : translate('Not Found'));
            target.button.sensitive = detected;
        };
        syncRow(dockMig, result.dash2dockLite.detected, result.dash2dockLite.keyCount);
        syncRow(panelMig, result.dashInPanel.detected, result.dashInPanel.keyCount);
        syncRow(mergeMig, result.bothDetected, result.dash2dockLite.keyCount + result.dashInPanel.keyCount);
    };

    const diagGroup = new Adw.PreferencesGroup({ title: translate('Diagnostics & Maintenance') });
    addGroupRows(diagGroup, [
        { type: 'switch', key: 'experimental-features', title: translate('Experimental Features'), subtitle: translate('Reveal self-test diagnostics and experimental controls') },
        { type: 'switch', key: 'debug-visual', title: translate('Animation Debug Overlay'), subtitle: translate('Draw Dock hitboxes and animator diagnostics on screen') },
        { type: 'switch', key: 'debug-log', title: translate('Verbose Debug Logging'), subtitle: translate('Emit structured diagnostic journal logs') },
    ], ctx);

    const selfTest = createActionButtonRow({
        title: translate('Run Self-Test Diagnostics'),
        subtitle: translate('Verify timers, signal counts, and Mutter 51.1 destroy guards'),
        buttonLabel: translate('Run'),
        disposables,
        onClick: () => {
            settings.set_string('msg-to-ext', 'run-diagnostics');
            window.add_toast(new Adw.Toast({ title: translate('Self-test diagnostic request dispatched') }));
        },
    });
    diagGroup.add(selfTest.row);
    bindSensitivity(settings, ['experimental-features'], () => {
        selfTest.row.visible = settings.get_boolean('experimental-features');
    }, disposables);

    diagGroup.add(createActionButtonRow({
        title: translate('Reset All Settings'),
        subtitle: translate('Restore all 117 preferences to clean Dual-Surface defaults'),
        buttonLabel: translate('_Reset…'),
        useUnderline: true,
        cssClasses: ['destructive-action'],
        disposables,
        onClick: () => presentResetDialog({ window, settings, translate }),
    }).row);
    page.add(diagGroup);

    const aboutGroup = new Adw.PreferencesGroup({ title: translate('About Dash2Panel Dock') });
    const links = [
        [translate('Project Repository'), REPO_URL, REPO_URL],
        [translate('Report an Issue'), ISSUES_URL, ISSUES_URL],
        [translate('License & Upstream Attribution'), translate('GPL-3.0-or-later — unified derivative of dash2dock-lite (@icedman) & dash-in-panel (@fthx)'), LICENSE_URL],
    ];
    for (const [title, subtitle, uri] of links) {
        aboutGroup.add(createLinkRow({ window, title, subtitle, uri, disposables }));
    }

    const aboutDialogRow = new Adw.ActionRow({
        title: translate('About Dash2Panel Dock'),
        subtitle: translate('Version, credits, and GNU GPLv3 license details'),
        activatable: true,
        title_lines: 0,
        subtitle_lines: 0,
    });
    aboutDialogRow.add_suffix(new Gtk.Image({ icon_name: 'go-next-symbolic', valign: Gtk.Align.CENTER }));
    const aboutId = aboutDialogRow.connect('activated', () => presentAboutDialog({ window, metadata, translate }));
    disposables.push(() => aboutDialogRow.disconnect(aboutId));
    aboutGroup.add(aboutDialogRow);
    page.add(aboutGroup);

    return { page, updateMigrationDetection };
}
