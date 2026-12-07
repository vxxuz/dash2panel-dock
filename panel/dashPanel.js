/*
 * Dash2Panel Dock — Top-Panel Native Dash Strip (DashPanel)
 *
 * Original work: Dash in panel - GNOME Shell extension - Copyright (C) 2026 @fthx
 * Modified 2026 by vxxuz for dash2panel-dock (in-place updates, signal cleanup,
 * unified Mutter 51.1 BaseIcon destroy guard integration, and DIP-BUG-01..09 fixes)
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

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';

import * as Dash from 'resource:///org/gnome/shell/ui/dash.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import * as Compat from '../compat.js';

export const INACTIVE_WORKSPACE_DOT_OPACITY = 168;
export const HC_INACTIVE_WORKSPACE_DOT_OPACITY = 217;
export const DEFAULT_PANEL_HEIGHT = 32;
export const DEFAULT_PANEL_ICON_SIZE = 20;
export const DEFAULT_BUTTON_MARGIN = 2;

export function clampPanelHeight(height) {
    const parsed = Number.isFinite(height) ? Math.round(height) : DEFAULT_PANEL_HEIGHT;
    return Math.min(64, Math.max(16, parsed));
}

export function clampPanelIconSize(iconSize, panelHeight = DEFAULT_PANEL_HEIGHT) {
    const maxAllowed = Math.min(56, Math.max(12, clampPanelHeight(panelHeight) - 4));
    const parsed = Number.isFinite(iconSize) ? Math.round(iconSize) : DEFAULT_PANEL_ICON_SIZE;
    return Math.min(maxAllowed, Math.max(12, parsed));
}

export function clampButtonMargin(margin) {
    const parsed = Number.isFinite(margin) ? Math.round(margin) : DEFAULT_BUTTON_MARGIN;
    return Math.min(20, Math.max(0, parsed));
}

export function computePanelLabelPosition({
    btnY = 0, btnH = DEFAULT_PANEL_HEIGHT, yOffset = 0, topbarBorderPx = 0,
    scaleFactor = 1, monitorX = 0, monitorWidth = 1920, labelWidth = 0, labelX = 0,
}) {
    const safeScale = Number.isFinite(scaleFactor) && scaleFactor > 0 ? scaleFactor : 1;
    const y = Math.round(btnY + btnH + yOffset + topbarBorderPx + 4 * safeScale);
    const minX = monitorX + 4;
    const maxX = Math.max(minX, monitorX + monitorWidth - labelWidth - 4);
    return { x: Math.round(Math.min(Math.max(labelX, minX), maxX)), y };
}

export const DashPanel = GObject.registerClass(
    class DashPanel extends Dash.Dash {
        _init(settings, extension = null) {
            super._init();

            this._settings = settings;
            this._extension = extension;
            this._destroyed = false;
            this._timeoutSeparator = 0;
            this._timeoutLabel = 0;
            this._dimDotOwner = {};
            this._dimDotConnected = false;
            this._showAppsConnected = false;
            this._syncingShowAppsChecked = false;
            this._highContrast = false;

            const container = Compat.getDashContainer(this);
            if (container && container.get_parent?.() === this) this.remove_child(container);

            const showAppsIcon = Compat.getDashShowAppsIcon(this);
            if (showAppsIcon) Compat.guardDashItemDestroy(showAppsIcon);

            this.iconSize = this._getEffectiveIconSize();
            this._setShowAppsButton();

            Compat.getDashBox(this)?.connectObject('child-added', (_actor, item) => this._setStyle(item), this);
            for (const item of this._getBoxChildren()) this._setStyle(item);

            global.display.connectObject(
                'notify::focus-window', () => this._onFocusWindowChanged(),
                'notify::urgent', () => this._onWindowDemandsAttention(),
                'window-demands-attention', () => this._onWindowDemandsAttention(),
                this,
            );
            Main.overview.connectObject(
                'showing', () => this._syncShowAppsChecked(true),
                'hidden', () => this._syncShowAppsChecked(false),
                this,
            );

            this._onFocusWindowChanged();
            this._onWindowDemandsAttention();
            this._syncDimDotConnection();
        }

        _getBool(key, extProp, fallback) {
            if (this._settings?.get_boolean) return this._settings.get_boolean(key);
            if (this._extension && extProp in this._extension) return Boolean(this._extension[extProp]);
            return fallback;
        }

        _getInt(key, extProp, fallback) {
            if (this._settings?.get_int) return this._settings.get_int(key);
            if (this._extension && extProp in this._extension) return Number(this._extension[extProp]);
            return fallback;
        }

        _getBoxChildren() {
            return Compat.getDashBox(this)?.get_children?.() ?? [];
        }

        _getEffectiveScaleFactor() {
            const idx = global.display?.get_primary_monitor?.() ?? Main.layoutManager?.primaryIndex ?? 0;
            return Compat.getMonitorScale(idx) || 1;
        }

        _getEffectiveIconSize() {
            return clampPanelIconSize(
                this._getInt('panel-icon-size', 'panel_icon_size', DEFAULT_PANEL_ICON_SIZE),
                this._getInt('panel-height', 'panel_height', DEFAULT_PANEL_HEIGHT),
            );
        }

        _getTopbarBorderPx(scaleFactor) {
            if (!this._getBool('customize-topbar', 'customize_topbar', false)) return 0;
            const thickness = this._getInt('topbar-border-thickness', 'topbar_border_thickness', 0);
            return thickness > 0 ? thickness * scaleFactor : 0;
        }

        _setStyle(item) {
            if (this._destroyed || !item || Compat.isActorDestroying(item) || !item.child?._dot) return;

            Compat.guardDashItemDestroy(item);

            if (item.child._d2pdOrigDotHeight === undefined) {
                item.child._d2pdOrigDotHeight = item.child._dot.height ?? 0;
            }
            if (item.child._d2pdOrigActivate === undefined && typeof item.child.activate === 'function') {
                item.child._d2pdOrigActivate = item.child.activate.bind(item.child);
            }
            if (item._d2pdOrigShowLabel === undefined && typeof item.showLabel === 'function') {
                item._d2pdOrigShowLabel = item.showLabel.bind(item);
            }

            item.child.set_style_class_name('d2pd-panel-icon');

            this._applyItemStyle(item);
            this._applyItemLabelHook(item);
            this._applyItemClickHook(item);
            this._applyItemVisibility(item);
            this._applyItemStateSignal(item);
            this._applyItemAccessibility(item);
            this._scheduleSeparatorSync();
        }

        _applyItemStyle(item) {
            if (this._destroyed || !item || Compat.isActorDestroying(item) || !item.child?._dot) return;
            const margin = clampButtonMargin(this._getInt('panel-button-margin', 'panel_button_margin', DEFAULT_BUTTON_MARGIN));
            item.child.set_style(`margin-left: ${margin}px; margin-right: ${margin}px;`);
            item.child.icon?.setIconSize?.(this.iconSize);
            const scaleFactor = this._getEffectiveScaleFactor();
            const origDotHeight = item.child._d2pdOrigDotHeight ?? item.child._dot.height ?? 0;
            item.child._dot.width = Math.round(this.iconSize * scaleFactor);
            item.child._dot.height = origDotHeight + scaleFactor;
            if (this._getBool('panel-colored-dot', 'panel_colored_dot', true)) {
                item.child._dot.add_style_class_name('d2pd-panel-icon-colored-dot');
            } else {
                item.child._dot.remove_style_class_name('d2pd-panel-icon-colored-dot');
            }
        }

        _scheduleSeparatorSync() {
            this._timeoutSeparator = Compat.safeRemoveSource(this._timeoutSeparator);
            this._timeoutSeparator = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                this._timeoutSeparator = 0;
                if (!this._destroyed) this._syncSeparator();
                return GLib.SOURCE_REMOVE;
            });
        }

        _syncSeparator() {
            if (!this._separator || Compat.isActorDestroying(this._separator)) return;
            this._separator.add_style_class_name('d2pd-panel-separator');
            if (this._getBool('panel-show-running', 'panel_show_running', true)) this._separator.hide();
            else this._separator.show();
        }

        _applyItemLabelHook(item) {
            if (this._destroyed || !item || Compat.isActorDestroying(item)) return;
            item.label?.disconnectObject?.(item);
            if (!this._getBool('panel-show-label', 'panel_show_label', true)) {
                item.showLabel = () => {};
                item.label?.hide?.();
                return;
            }
            if (item._d2pdOrigShowLabel) item.showLabel = item._d2pdOrigShowLabel;
            item.label?.add_style_class_name?.('d2pd-panel-label');
            item.label?.connectObject?.('notify::visible', () => {
                if (!this._destroyed && !Compat.isActorDestroying(item) && item.label?.visible) {
                    this._scheduleLabelReposition(item);
                }
            }, item);
        }

        _scheduleLabelReposition(item) {
            this._timeoutLabel = Compat.safeRemoveSource(this._timeoutLabel);
            this._timeoutLabel = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                this._timeoutLabel = 0;
                if (this._destroyed || Compat.isActorDestroying(item) || !item?.label) return GLib.SOURCE_REMOVE;
                const scaleFactor = this._getEffectiveScaleFactor();
                const [, btnY] = item.get_transformed_position?.() ?? [0, 0];
                const [, btnH] = item.get_transformed_size?.() ?? [0, Main.panel?.height ?? DEFAULT_PANEL_HEIGHT];
                const yOffset = item.label.get_theme_node?.()?.get_length?.('-y-offset') ?? 0;
                const monitor = Main.layoutManager?.primaryMonitor ?? { x: 0, width: 1920 };
                const pos = computePanelLabelPosition({
                    btnY, btnH: btnH > 0 ? btnH : (Main.panel?.height ?? DEFAULT_PANEL_HEIGHT * scaleFactor),
                    yOffset, topbarBorderPx: this._getTopbarBorderPx(scaleFactor), scaleFactor,
                    monitorX: monitor.x ?? 0, monitorWidth: monitor.width ?? 1920,
                    labelWidth: item.label.width ?? 0, labelX: item.label.x ?? 0,
                });
                item.label.x = pos.x;
                item.label.y = pos.y;
                return GLib.SOURCE_REMOVE;
            });
        }

        _applyItemClickHook(item) {
            if (this._destroyed || !item || Compat.isActorDestroying(item) || !item.child) return;

            if (this._getBool('panel-click-changed', 'panel_click_changed', true)) {
                item.child.activate = (button) => this._onClicked(button, item);
            } else if (item.child._d2pdOrigActivate) {
                item.child.activate = item.child._d2pdOrigActivate;
            }
        }

        _applyItemStateSignal(item) {
            if (this._destroyed || !item || Compat.isActorDestroying(item)) return;

            item.child?.app?.disconnectObject?.(item);
            item.child?.app?.connectObject?.('notify::state', () => {
                if (this._destroyed || Compat.isActorDestroying(item)) return;
                this._applyItemVisibility(item);
                this._applyItemAccessibility(item);
            }, item);
        }

        _applyItemVisibility(item) {
            if (this._destroyed || !item || Compat.isActorDestroying(item) || !item.child) return;

            const isRunning = item.child.app?.state === Shell.AppState.RUNNING;
            const showRunningOnly = this._getBool('panel-show-running', 'panel_show_running', true);

            item.visible = showRunningOnly ? isRunning : true;
            if (item.child._dot) {
                item.child._dot.visible = showRunningOnly ? false : isRunning;
            }
        }

        _applyItemAccessibility(item, state = {}) {
            if (!item?.child || Compat.isActorDestroying(item)) return;

            const app = item.child.app;
            const appName = Compat.getSafeAppName(app);
            if (appName) item.child.accessible_name = appName;

            const parts = [];
            if (app?.state === Shell.AppState.RUNNING) parts.push('running');
            if (state.focused) parts.push('active window');
            if (state.urgent) parts.push('urgent attention requested');
            item.child.accessible_description = parts.join(', ');
        }

        _setShowAppsButton() {
            if (this._destroyed || !this.showAppsButton) return;

            const showAppsIcon = Compat.getDashShowAppsIcon(this);
            if (showAppsIcon) Compat.guardDashItemDestroy(showAppsIcon);

            this.showAppsButton.accessible_name = 'Show Applications';
            const parent = this.showAppsButton.get_parent?.();

            if (!this._getBool('panel-show-apps', 'panel_show_apps', true)) {
                this.showAppsButton.hide();
                parent?.hide?.();
                return;
            }

            parent?.show?.();
            this.showAppsButton.show();
            showAppsIcon?.icon?.setIconSize?.(this.iconSize);
            this.showAppsButton.add_style_class_name('d2pd-panel-show-apps-button');
            this.showAppsButton.track_hover = true;

            const container = Compat.getDashContainer(this);
            if (container && parent && container.get_first_child?.() !== parent) {
                container.set_child_at_index?.(parent, 0);
            }

            if (!this._showAppsConnected) {
                this.showAppsButton.connectObject('notify::checked', () => this._onShowAppsClick(), this);
                this._showAppsConnected = true;
            }
        }

        _syncShowAppsChecked(isOverviewVisible) {
            if (this._destroyed || !this.showAppsButton) return;
            if (Boolean(this.showAppsButton.checked) === Boolean(isOverviewVisible)) return;
            this._syncingShowAppsChecked = true;
            try {
                this.showAppsButton.checked = Boolean(isOverviewVisible);
            } finally {
                this._syncingShowAppsChecked = false;
            }
        }

        _syncDimDotConnection() {
            if (this._destroyed) return;
            const dimEnabled = this._getBool('panel-dim-dot', 'panel_dim_dot', false);
            if (dimEnabled && !this._dimDotConnected) {
                global.workspace_manager.connectObject(
                    'active-workspace-changed', () => this._setDotsOpacity(), this._dimDotOwner,
                );
                this._dimDotConnected = true;
            } else if (!dimEnabled && this._dimDotConnected) {
                global.workspace_manager.disconnectObject(this._dimDotOwner);
                this._dimDotConnected = false;
            }
            this._setDotsOpacity();
        }

        _setDotsOpacity() {
            if (this._destroyed) return;

            const dimEnabled = this._getBool('panel-dim-dot', 'panel_dim_dot', false);
            const fullDotWidth = Math.round(this.iconSize * this._getEffectiveScaleFactor());
            const activeWorkspace = global.workspace_manager?.get_active_workspace?.();

            for (const item of this._getBoxChildren()) {
                if (Compat.isActorDestroying(item) || !item.child?._dot) continue;
                const onActive = !dimEnabled || Boolean(item.child.app?.is_on_workspace?.(activeWorkspace));
                if (onActive) {
                    item.child._dot.set_opacity(255);
                    item.child._dot.width = fullDotWidth;
                } else if (this._highContrast) {
                    item.child._dot.set_opacity(HC_INACTIVE_WORKSPACE_DOT_OPACITY);
                    item.child._dot.width = Math.max(4, Math.round(fullDotWidth * 0.5));
                } else {
                    item.child._dot.set_opacity(INACTIVE_WORKSPACE_DOT_OPACITY);
                    item.child._dot.width = fullDotWidth;
                }
            }
        }

        _onFocusWindowChanged() {
            if (this._destroyed) return;

            const coloredDot = this._getBool('panel-colored-dot', 'panel_colored_dot', true);
            const activeWorkspace = global.workspace_manager?.get_active_workspace?.();

            for (const item of this._getBoxChildren()) {
                if (Compat.isActorDestroying(item) || !item.child) continue;

                const windows = item.child.app?.get_windows?.() ?? [];
                const appHasFocus = windows.some(
                    (win) => win.appears_focused && win.located_on_workspace?.(activeWorkspace),
                );
                const stillUrgent = !appHasFocus && windows.some((win) => win.demands_attention);

                item.child.remove_style_class_name('d2pd-panel-colored-focused-app');
                item.child.remove_style_class_name('d2pd-panel-focused-app');

                if (appHasFocus) {
                    item.child.add_style_class_name(
                        coloredDot ? 'd2pd-panel-colored-focused-app' : 'd2pd-panel-focused-app',
                    );
                    item.child._dot?.set_opacity?.(255);
                    item.child.remove_style_class_name('d2pd-panel-demands-attention-app');
                } else if (!stillUrgent) {
                    item.child.remove_style_class_name('d2pd-panel-demands-attention-app');
                }

                this._applyItemAccessibility(item, { focused: appHasFocus, urgent: stillUrgent });
            }
        }

        _onWindowDemandsAttention() {
            if (this._destroyed) return;

            for (const item of this._getBoxChildren()) {
                if (Compat.isActorDestroying(item) || !item.child) continue;

                const urgent = (item.child.app?.get_windows?.() ?? []).some((win) => win.demands_attention);
                if (urgent) item.child.add_style_class_name('d2pd-panel-demands-attention-app');
                else item.child.remove_style_class_name('d2pd-panel-demands-attention-app');

                const focused = item.child.has_style_class_name?.('d2pd-panel-colored-focused-app')
                    || item.child.has_style_class_name?.('d2pd-panel-focused-app');
                this._applyItemAccessibility(item, { focused, urgent });
            }
        }

        _onClicked(button, item) {
            if (this._destroyed || Compat.isActorDestroying(item)) return;
            const app = item?.child?.app;
            if (!app) return;
            if (
                typeof app.is_window_backed === 'function'
                && app.is_window_backed()
                && typeof app.get_n_windows === 'function'
                && app.get_n_windows() <= 0
            ) {
                return;
            }

            item.child.remove_style_class_name('d2pd-panel-demands-attention-app');

            const modifiers = Clutter.get_current_event?.()?.get_state() ?? 0;
            const isMiddleButton = Boolean(button) && button === Clutter.BUTTON_MIDDLE;
            const isCtrlPressed = (modifiers & Clutter.ModifierType.CONTROL_MASK) !== 0;
            const openNewWindow = Boolean(app.can_open_new_window?.())
                && app.state === Shell.AppState.RUNNING
                && (isCtrlPressed || isMiddleButton);

            if (app.state === Shell.AppState.STOPPED || openNewWindow) item.child.animateLaunch?.();

            if (openNewWindow) {
                app.open_new_window(-1);
            } else if (this._getBool('panel-cycle-windows', 'panel_cycle_windows', true)) {
                this._cycleOrActivateAppWindows(item);
            } else if (Shell.WindowTracker.get_default().focus_app === app) {
                global.display.focus_window?.minimize?.();
            } else {
                app.activate();
            }

            Main.overview.hide();
        }

        _cycleOrActivateAppWindows(item) {
            const app = item.child.app;
            const activeWorkspace = global.workspace_manager.get_active_workspace();
            const appWindows = app
                .get_windows()
                .filter((w) => !w.is_override_redirect() && !w.is_attached_dialog() && w.located_on_workspace(activeWorkspace))
                .sort((w1, w2) => w1.get_id() - w2.get_id());

            if (appWindows.length === 0) {
                if (!(typeof app.is_window_backed === 'function' && app.is_window_backed())) {
                    app.activate();
                }
            } else if (appWindows.length === 1) {
                if (appWindows[0].has_focus() && appWindows[0].can_minimize()) appWindows[0].minimize();
                else if (!appWindows[0].has_focus()) appWindows[0].activate(global.get_current_time());
            } else if (Main.overview.visible) {
                // Fix DIP-BUG-01 (upstream L269): use item.child.app, never this.app
                item.child.app?.activate();
            } else {
                const focusedIdx = appWindows.findIndex((win) => win.has_focus());
                if (focusedIdx >= 0) {
                    app.activate_window(appWindows[(focusedIdx + 1) % appWindows.length], global.get_current_time());
                } else {
                    app.activate();
                }
            }
        }

        _onShowAppsClick() {
            if (!this._destroyed && !this._syncingShowAppsChecked) Compat.showOverviewApps(Main.overview);
        }

        _queueRedisplay() {
            if (!this._destroyed && this._workId) Main.queueDeferredWork(this._workId);
        }

        setHighContrast(enabled) {
            this._highContrast = Boolean(enabled);
            if (!this._destroyed) this._setDotsOpacity();
        }

        applyInPlaceUpdate(scope = 'all') {
            if (this._destroyed) return;
            const items = this._getBoxChildren();
            const isStyleScope = scope === 'style' || scope === 'icon-size' || scope === 'scale';
            const isAll = scope === 'all' || (!isStyleScope && !['visibility', 'dim-dot', 'show-apps', 'label', 'click', 'behavior', 'a11y'].includes(scope));

            if (isStyleScope || isAll || scope === 'show-apps') {
                this.iconSize = this._getEffectiveIconSize();
                this._setShowAppsButton();
            }
            if (isStyleScope || isAll) {
                for (const item of items) this._applyItemStyle(item);
            }
            if (scope === 'label' || isAll) {
                for (const item of items) this._applyItemLabelHook(item);
            }
            if (scope === 'click' || scope === 'behavior' || isAll) {
                for (const item of items) this._applyItemClickHook(item);
            }
            if (scope === 'visibility' || isAll) {
                for (const item of items) this._applyItemVisibility(item);
                this._syncSeparator();
            }
            if (scope === 'dim-dot' || isAll) {
                this._syncDimDotConnection();
            }
            if (isStyleScope || scope === 'a11y' || isAll) {
                this._setDotsOpacity();
                this._onFocusWindowChanged();
            }
            if (scope === 'a11y' || isAll) {
                this._onWindowDemandsAttention();
            }
        }

        destroy() {
            this._destroyed = true;
            this._timeoutSeparator = Compat.safeRemoveSource(this._timeoutSeparator);
            this._timeoutLabel = Compat.safeRemoveSource(this._timeoutLabel);

            const boxItems = this._getBoxChildren();
            const showAppsIcon = Compat.getDashShowAppsIcon(this);
            for (const item of showAppsIcon ? [...boxItems, showAppsIcon] : boxItems) {
                Compat.guardDashItemDestroy(item);
                Compat.markActorTreeDestroying(item);
                item.child?.app?.disconnectObject?.(item);
                item.label?.disconnectObject?.(item);
            }

            const container = Compat.getDashContainer(this);
            if (container) Compat.markActorTreeDestroying(container);

            global.display?.disconnectObject?.(this);
            global.workspace_manager?.disconnectObject?.(this);
            global.workspace_manager?.disconnectObject?.(this._dimDotOwner);
            Main.overview?.disconnectObject?.(this);
            Compat.getDashBox(this)?.disconnectObject?.(this);
            this.showAppsButton?.disconnectObject?.(this);

            this._dimDotConnected = false;
            this._showAppsConnected = false;
            this._workId = null;
            this._settings = null;
            this._extension = null;
            super.destroy();
        }
    },
);
