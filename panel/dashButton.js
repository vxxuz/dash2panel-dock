/*
 * Dash2Panel Dock — Top-Panel StatusArea Container (DashButton)
 *
 * Original work: Dash in panel - GNOME Shell extension - Copyright (C) 2026 @fthx
 * Modified 2026 by vxxuz for dash2panel-dock (zero 500ms blind delay,
 * .d2pd-panel-dash-button isolation class, and Mutter 51.1 teardown hardening)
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

import GLib from 'gi://GLib';
import GObject from 'gi://GObject';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import * as Compat from '../compat.js';
import { DashPanel } from './dashPanel.js';

export const DashButton = GObject.registerClass(
    class DashButton extends PanelMenu.Button {
        _init(settings, extension = null) {
            super._init(0.0, 'Dash2Panel Dock Panel', true);

            this._settings = settings;
            this._extension = extension;
            this._destroyed = false;
            this._dash = null;
            this._dashContainer = null;
            this._initIdleId = 0;
            this._highContrast = false;

            this.reactive = false;
            this.add_style_class_name('d2pd-panel-dash-button');

            // Eliminate upstream 500ms blind timeout (DIP-BUG-04):
            // mount immediately post-startup, or 1-tick idle while shell is starting up.
            if (Main.layoutManager?._startingUp) {
                this._initIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                    this._initIdleId = 0;
                    if (this._destroyed) {
                        return GLib.SOURCE_REMOVE;
                    }
                    this._mountDashPanel();
                    return GLib.SOURCE_REMOVE;
                });
            } else {
                this._mountDashPanel();
            }
        }

        _mountDashPanel() {
            if (this._destroyed || this._dash) {
                return;
            }

            this._dash = new DashPanel(this._settings, this._extension);
            this._dash.setHighContrast(this._highContrast);
            this._dashContainer = Compat.getDashContainer(this._dash);

            if (this._dashContainer) {
                this.add_child(this._dashContainer);
            }
        }

        get dashPanel() {
            return this._dash;
        }

        applyUpdate(scope = 'all') {
            if (!this._destroyed) {
                this._dash?.applyInPlaceUpdate(scope);
            }
        }

        refreshScale() {
            if (!this._destroyed) {
                this._dash?.applyInPlaceUpdate('scale');
            }
        }

        setHighContrast(enabled) {
            this._highContrast = Boolean(enabled);
            if (!this._destroyed) {
                this._dash?.setHighContrast(this._highContrast);
            }
        }

        setReducedMotion(enabled) {
            if (this._destroyed) {
                return;
            }
            if (enabled) {
                this.add_style_class_name('d2pd-reduced-motion');
            } else {
                this.remove_style_class_name('d2pd-reduced-motion');
            }
        }

        destroy() {
            this._destroyed = true;
            this._initIdleId = Compat.safeRemoveSource(this._initIdleId);

            // Mutter 51.1 defense-in-depth: pre-mark _showAppsIcon and detached
            // _dashContainer before DashPanel and PanelMenu.Button tear down children.
            if (this._dash) {
                const showAppsIcon = Compat.getDashShowAppsIcon(this._dash);
                if (showAppsIcon) {
                    Compat.markActorTreeDestroying(showAppsIcon);
                }
            }
            if (this._dashContainer) {
                Compat.markActorTreeDestroying(this._dashContainer);
            }

            this._dash?.destroy();
            this._dash = null;
            this._dashContainer = null;
            this._settings = null;
            this._extension = null;

            super.destroy();
        }
    },
);
