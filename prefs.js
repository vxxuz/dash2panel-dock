/*
 * Dash2Panel Dock — GTK4 / Libadwaita 1.5+ Preferences Entrypoint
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

import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {
    ExtensionPreferences,
    gettext as _,
} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import { MonitorsConfig } from './monitors.js';
import { ConflictBannerController } from './preferences/conflictBanner.js';
import { schemaId, SettingsKeys } from './preferences/keys.js';
import { detectUpstreamSourcesAsync } from './preferences/migration.js';
import { buildAdvancedPage } from './preferences/pages/advancedPage.js';
import { buildAppearancePage } from './preferences/pages/appearancePage.js';
import { buildDockPage } from './preferences/pages/dockPage.js';
import { buildTopPanelPage } from './preferences/pages/topPanelPage.js';
import { buildWidgetsPage } from './preferences/pages/widgetsPage.js';

export const GETTEXT_DOMAIN = 'dash2panel-dock';

export default class Dash2PanelDockPreferences extends ExtensionPreferences {
    _registerIconPaths(display) {
        if (!display) {
            return;
        }
        const iconTheme = Gtk.IconTheme.get_for_display(display);
        const searchDirs = [
            GLib.build_filenamev([this.path, 'icons']),
            GLib.build_filenamev([this.path, 'icons', 'hicolor', 'scalable', 'actions']),
            GLib.build_filenamev([this.path, 'icons', 'hicolor', 'scalable', 'apps']),
        ];

        for (const dir of searchDirs) {
            if (GLib.file_test(dir, GLib.FileTest.IS_DIR)) {
                iconTheme.add_search_path(dir);
            }
        }
    }

    _loadPrefsCss(display, disposables) {
        if (!display) {
            return;
        }
        const cssPath = GLib.build_filenamev([this.path, 'preferences', 'prefs.css']);
        if (!GLib.file_test(cssPath, GLib.FileTest.IS_REGULAR)) {
            return;
        }

        const provider = new Gtk.CssProvider();
        try {
            provider.load_from_path(cssPath);
            Gtk.StyleContext.add_provider_for_display(
                display,
                provider,
                Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION,
            );
            disposables.push(() => {
                Gtk.StyleContext.remove_provider_for_display(display, provider);
            });
        } catch (err) {
            console.error(`dash2panel-dock: failed loading ${cssPath}`, err);
        }
    }

    _syncMonitorList(monitorsConfig, preferredMonitorRow, prefKeys) {
        const list = new Gtk.StringList();
        list.append(_('Primary Monitor'));

        for (const monitor of monitorsConfig.monitors ?? []) {
            if (!monitor.active) {
                continue;
            }
            list.append(monitor.displayName || monitor.connector || _('Display'));
        }

        // Replacing model resets selection; prevent writeback to GSettings (B-32)
        prefKeys.withoutWriteback(() => {
            preferredMonitorRow.set_model(list);
        });
        prefKeys.updateWidget('preferred-monitor');
    }

    fillPreferencesWindow(window) {
        const disposables = [];
        const cancellable = new Gio.Cancellable();
        let closed = false;

        const display = window.get_display?.() ?? Gdk.Display.get_default();
        this._registerIconPaths(display);
        this._loadPrefsCss(display, disposables);

        window.set_default_size(760, 720);
        window.set_search_enabled(true);
        window.set_title(_('Dash2Panel Dock'));

        const settings = this.getSettings(schemaId);
        settings.set_string('msg-to-ext', '');

        const prefKeys = SettingsKeys({
            _toRGBA(rgba) {
                return new Gdk.RGBA(rgba);
            },
        });
        prefKeys.connectSettings(settings);

        const conflictBanner = new ConflictBannerController({
            settings,
            window,
            toastFactory: (title) => new Adw.Toast({ title }),
            translate: _,
            announcePriority: Gtk.AccessibleAnnouncementPriority?.MEDIUM ?? 1,
        });

        const dockPageHandle = buildDockPage({
            settings,
            prefKeys,
            conflictBanner,
            disposables,
            translate: _,
        });
        const topPanelPageHandle = buildTopPanelPage({
            settings,
            prefKeys,
            conflictBanner,
            disposables,
            translate: _,
        });
        const appearancePageHandle = buildAppearancePage({
            window,
            settings,
            prefKeys,
            extensionPath: this.path,
            cancellable,
            disposables,
            translate: _,
        });
        const widgetsPageHandle = buildWidgetsPage({
            window,
            settings,
            prefKeys,
            cancellable,
            disposables,
            translate: _,
        });
        const advancedPageHandle = buildAdvancedPage({
            window,
            settings,
            metadata: this.metadata,
            conflictBanner,
            disposables,
            translate: _,
        });

        window.add(dockPageHandle.page);
        window.add(topPanelPageHandle.page);
        window.add(appearancePageHandle.page);
        window.add(widgetsPageHandle.page);
        window.add(advancedPageHandle.page);

        // Dynamic monitor model with P0-03 cleanup on close-request
        const monitorsConfig = new MonitorsConfig();
        const monitorsSignalId = monitorsConfig.connect('updated', () => {
            if (!closed) {
                this._syncMonitorList(monitorsConfig, dockPageHandle.preferredMonitorRow, prefKeys);
            }
        });
        this._syncMonitorList(monitorsConfig, dockPageHandle.preferredMonitorRow, prefKeys);

        // Surface extension diagnostic responses via Adw.Toast
        const msgPrefId = settings.connect('changed::msg-to-pref', () => {
            const msg = settings.get_string('msg-to-pref');
            if (msg) {
                window.add_toast(new Adw.Toast({ title: msg }));
            }
        });
        disposables.push(() => settings.disconnect(msgPrefId));

        // Async non-blocking upstream dconf detection (cancelled on close-request)
        detectUpstreamSourcesAsync(cancellable)
            .then((result) => {
                if (closed) {
                    return;
                }
                conflictBanner.setLegacyDetected(result.anyDetected);
                advancedPageHandle.updateMigrationDetection(result);
            })
            .catch((err) => {
                if (!closed) {
                    console.error('dash2panel-dock: detectUpstreamSourcesAsync failed', err);
                }
            });

        window.connect('close-request', () => {
            closed = true;
            cancellable.cancel();

            try {
                monitorsConfig.disconnect(monitorsSignalId);
            } catch (err) {
                console.error('dash2panel-dock: disconnect MonitorsConfig', err);
            }
            monitorsConfig.destroy?.();

            conflictBanner.destroy();
            prefKeys.disconnectAll();

            for (const dispose of disposables.splice(0)) {
                try {
                    dispose();
                } catch (err) {
                    console.error('dash2panel-dock: prefs dispose error', err);
                }
            }

            return false;
        });
    }
}
