/*
 * Dash2Panel Dock — Independent Top Panel Strip Controller (Layer 3)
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

import * as Constants from '../constants.js';
import { DashButton } from './dashButton.js';
import { clampPanelHeight, DEFAULT_PANEL_HEIGHT } from './dashPanel.js';

const DEFAULT_STATUS_AREA_ROLE = Constants.STATUS_AREA_ROLE ?? 'dash2panel-dock-panel';

const REACTION_TO_PANEL_SCOPE = Object.freeze({
    panel_show_apps: 'show-apps',
    panel_visibility: 'visibility',
    panel_dim_dot: 'dim-dot',
    panel_label: 'label',
    panel_behavior: 'click',
    panel_style: 'style',
});

export class DashPanelController {
    constructor(extensionOrDeps, deps = {}) {
        const isDepsOnly = extensionOrDeps
            && typeof extensionOrDeps === 'object'
            && ('panelOwner' in extensionOrDeps || 'settings' in extensionOrDeps)
            && !('getSettings' in extensionOrDeps);

        const resolved = isDepsOnly ? extensionOrDeps : { extension: extensionOrDeps, ...deps };

        this._extension = resolved.extension ?? null;
        this._settings = resolved.settings ?? this._extension?._settings ?? null;
        this._panelOwner = resolved.panelOwner ?? this._extension?._panelOwner ?? null;
        this._overviewDashOwner = resolved.overviewDashOwner ?? this._extension?._overviewDashOwner ?? null;
        this._buttonFactory = resolved.buttonFactory
            ?? ((settings, ext) => new DashButton(settings, ext));

        this._enabled = false;
        this._dashButton = null;
        this._currentAlignment = null;
        this._highContrast = false;
        this._reducedMotion = false;
    }

    get role() {
        return DEFAULT_STATUS_AREA_ROLE;
    }

    get actor() {
        return this._dashButton;
    }

    get dashPanel() {
        return this._dashButton?.dashPanel ?? null;
    }

    get isEnabled() {
        return this._enabled;
    }

    isMounted() {
        return Boolean(this._enabled && this._dashButton);
    }

    _getBool(key, extProp, fallback) {
        if (this._settings && typeof this._settings.get_boolean === 'function') {
            return this._settings.get_boolean(key);
        }
        if (this._extension && extProp in this._extension) {
            return Boolean(this._extension[extProp]);
        }
        return fallback;
    }

    _getInt(key, extProp, fallback) {
        if (this._settings && typeof this._settings.get_int === 'function') {
            return this._settings.get_int(key);
        }
        if (this._extension && extProp in this._extension) {
            return Number(this._extension[extProp]);
        }
        return fallback;
    }

    _resolveAlignment(centerOverride = undefined) {
        const centered = centerOverride !== undefined
            ? Boolean(centerOverride)
            : this._getBool('panel-center-dash', 'panel_center_dash', false);
        return centered ? 'center' : 'left';
    }

    _buildDashButton() {
        const button = this._buttonFactory(this._settings, this._extension);
        button.setHighContrast?.(this._highContrast);
        button.setReducedMotion?.(this._reducedMotion);
        return button;
    }

    _mountDashButton(alignment) {
        if (!this._panelOwner) {
            return null;
        }

        const button = this._buildDashButton();
        this._dashButton = button;
        this._currentAlignment = alignment;

        if (typeof this._panelOwner.mountPanelDash === 'function') {
            this._panelOwner.mountPanelDash(button, alignment, this.role);
        }

        return button;
    }

    _unmountDashButton() {
        const previous = this._dashButton;
        this._dashButton = null;
        this._currentAlignment = null;

        if (this._panelOwner && typeof this._panelOwner.unmountPanelDash === 'function') {
            this._panelOwner.unmountPanelDash(this.role);
        }

        if (previous && !previous._destroyed && typeof previous.destroy === 'function') {
            previous.destroy();
        }
    }

    syncPanelHeight() {
        if (!this._enabled || !this._panelOwner) {
            return;
        }
        const height = clampPanelHeight(
            this._getInt('panel-height', 'panel_height', DEFAULT_PANEL_HEIGHT),
        );
        this._panelOwner.applyHeight?.(true, height);
    }

    syncPanelSlots() {
        if (!this._enabled || !this._panelOwner) {
            return;
        }
        const showActivities = this._getBool('panel-show-activities', 'panel_show_activities', false);
        const moveDate = this._getBool('panel-move-date', 'panel_move_date', true);
        this._panelOwner.applyActivitiesVisibility?.(showActivities);
        this._panelOwner.applyDateMenuPosition?.(moveDate);
    }

    syncScrollHandler() {
        if (!this._enabled || !this._panelOwner) {
            return;
        }
        const scrollEnabled = this._getBool('panel-scroll-panel', 'panel_scroll_panel', true);
        this._panelOwner.applyScrollHandler?.(scrollEnabled);
    }

    enable() {
        if (this._enabled) {
            return;
        }

        if (!this._getBool('panel-enabled', 'panel_enabled', true)) {
            return;
        }

        this._enabled = true;

        this.syncPanelHeight();
        this.syncScrollHandler();
        this.syncPanelSlots();
        this._mountDashButton(this._resolveAlignment());

        this._overviewDashOwner?.requestSync?.('panel-enabled');
    }

    disable() {
        if (!this._enabled && !this._dashButton) {
            return;
        }

        this._enabled = false;
        this._unmountDashButton();

        if (this._panelOwner) {
            if (typeof this._panelOwner.restorePanelStripState === 'function') {
                this._panelOwner.restorePanelStripState();
            } else if (typeof this._panelOwner.restorePanelLayoutOnly === 'function') {
                this._panelOwner.restorePanelLayoutOnly();
            } else {
                this._panelOwner.applyScrollHandler?.(false);
                this._panelOwner.restoreSlots?.();
                this._panelOwner.applyHeight?.(false, -1);
            }
        }

        this._overviewDashOwner?.requestSync?.('panel-disabled');
    }

    relocate(centerDash = undefined) {
        if (!this._enabled) {
            return;
        }

        const targetAlignment = this._resolveAlignment(centerDash);
        if (this._dashButton && this._currentAlignment === targetAlignment) {
            return;
        }

        this._unmountDashButton();
        this._mountDashButton(targetAlignment);
    }

    applyInPlaceUpdate(scope = 'all') {
        if (!this._enabled) {
            return;
        }
        this._dashButton?.applyUpdate(scope);
    }

    applyReaction(actionName) {
        if (!this._enabled && actionName !== 'panel_toggle') {
            return;
        }

        switch (actionName) {
            case 'panel_toggle':
                if (this._getBool('panel-enabled', 'panel_enabled', true)) {
                    this.enable();
                } else {
                    this.disable();
                }
                break;

            case 'panel_height':
                this.syncPanelHeight();
                this._dashButton?.applyUpdate('scale');
                break;

            case 'panel_slots':
                this.syncPanelSlots();
                break;

            case 'panel_position':
                this.relocate();
                break;

            case 'panel_scroll':
                this.syncScrollHandler();
                break;

            default: {
                const scope = REACTION_TO_PANEL_SCOPE[actionName];
                if (scope) {
                    this._dashButton?.applyUpdate(scope);
                }
                break;
            }
        }
    }

    applyAction(actionName) {
        return this.applyReaction(actionName);
    }

    updateStyle() {
        this.applyInPlaceUpdate('style');
    }

    updateBehavior() {
        this.applyInPlaceUpdate('click');
    }

    refreshScale() {
        if (!this._enabled) {
            return;
        }
        this.syncPanelHeight();
        this._dashButton?.refreshScale();
    }

    setHighContrast(enabled) {
        this._highContrast = Boolean(enabled);
        this._dashButton?.setHighContrast(this._highContrast);
    }

    setReducedMotion(enabled) {
        this._reducedMotion = Boolean(enabled);
        this._dashButton?.setReducedMotion(this._reducedMotion);
    }

    destroy() {
        this.disable();
        this._settings = null;
        this._panelOwner = null;
        this._overviewDashOwner = null;
        this._extension = null;
    }
}
