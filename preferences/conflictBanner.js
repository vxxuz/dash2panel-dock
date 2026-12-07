/*
 * Dash2Panel Dock — Interactive 5-State Conflict Banner Controller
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

export const CONFLICT_PRIORITY = Object.freeze(['S3', 'S1', 'S2', 'S4', 'S5']);

export const OBSERVED_CONFLICT_KEYS = Object.freeze([
    'dock-enabled',
    'panel-enabled',
    'dock-location',
    'panel-mode',
    'overview-dash-visibility',
    'panel-show-dash',
    'migration-state',
]);

const BANNER_DESCRIPTORS = Object.freeze({
    S3: {
        id: 'S3',
        pages: ['dock', 'top-panel'],
        title: 'Both Dock and Top Panel Dash are disabled. GNOME’s default Overview Dash is restored.',
        buttonLabel: 'Enable Default Profile',
        action: 'enable-default-profile',
        toast: 'Default Dual-Surface profile enabled',
    },
    S1: {
        id: 'S1',
        pages: ['dock', 'top-panel'],
        title: 'Full-width Top Dock overlaps the Top Panel region. Dock is automatically offset below the Top Panel.',
        buttonLabel: 'Move Dock to Bottom',
        action: 'move-dock-bottom',
        toast: 'Dock moved to Bottom',
    },
    S2: {
        id: 'S2',
        pages: ['dock', 'top-panel'],
        title: 'Dock is positioned at Top while Top Panel Dash is active; Dock automatically offsets below Top Panel.',
        buttonLabel: 'Move Dock to Bottom',
        action: 'move-dock-bottom',
        toast: 'Dock moved to Bottom',
    },
    S4: {
        id: 'S4',
        pages: ['top-panel'],
        title: 'Stock Overview Dash visibility is overridden in Advanced → Overview Dash Policy.',
        buttonLabel: 'Reset to Auto',
        action: 'reset-overview-auto',
        toast: 'Overview dash policy reset to Auto',
    },
    S5: {
        id: 'S5',
        pages: ['dock', 'advanced'],
        title: 'Previous settings from Dash2Dock Lite / Dash in Panel were detected.',
        buttonLabel: 'Open Migration',
        action: 'open-migration',
        toast: null,
    },
});

/**
 * Pure deterministic conflict evaluator enforcing priority S3 > S1 > S2 > S4 > S5.
 * Returns at most one active banner descriptor for a given pageId, or null.
 */
export function evaluateConflictState(snapshot, pageId) {
    const dockEnabled = Boolean(snapshot.dockEnabled);
    const panelEnabled = Boolean(snapshot.panelEnabled);
    const dockLocation = Number(snapshot.dockLocation ?? 0);
    const panelMode = Boolean(snapshot.panelMode);
    const overviewPolicy = Number(snapshot.overviewDashVisibility ?? 0);
    const migrationState = String(snapshot.migrationState ?? '');
    const legacyDetected = Boolean(snapshot.legacyDetected);

    const active = {
        S3: !dockEnabled && !panelEnabled,
        S1: panelEnabled && dockEnabled && dockLocation === 3 && panelMode,
        S2: panelEnabled && dockEnabled && dockLocation === 3 && !panelMode,
        S4: overviewPolicy !== 0 && panelEnabled,
        S5: migrationState === '' && legacyDetected,
    };

    for (const id of CONFLICT_PRIORITY) {
        const descriptor = BANNER_DESCRIPTORS[id];
        if (active[id] && descriptor.pages.includes(pageId)) {
            return descriptor;
        }
    }

    return null;
}

export class ConflictBannerController {
    constructor({ settings, window = null, toastFactory = null, translate = (s) => s, announcePriority = 1 }) {
        this._settings = settings;
        this._window = window;
        this._toastFactory = toastFactory;
        this._translate = translate;
        this._announcePriority = announcePriority;

        this._legacyDetected = false;
        this._banners = new Map();
        this._settingsIds = [];
        this._lastStateByPage = new Map();

        for (const key of OBSERVED_CONFLICT_KEYS) {
            const id = this._settings.connect(`changed::${key}`, () => this.refresh());
            this._settingsIds.push(id);
        }
    }

    registerBanner(pageId, banner) {
        const handlerId = banner.connect('button-clicked', () => {
            const descriptor = this._lastStateByPage.get(pageId);
            if (descriptor) {
                this.executeAction(descriptor);
            }
        });
        this._banners.set(pageId, { banner, handlerId });
        this._syncPage(pageId, this._readSnapshot(), false);
    }

    setLegacyDetected(detected) {
        this._legacyDetected = Boolean(detected);
        this.refresh();
    }

    _readSnapshot() {
        return {
            dockEnabled: this._settings.get_boolean('dock-enabled'),
            panelEnabled: this._settings.get_boolean('panel-enabled'),
            dockLocation: this._settings.get_int('dock-location'),
            panelMode: this._settings.get_boolean('panel-mode'),
            overviewDashVisibility: this._settings.get_int('overview-dash-visibility'),
            panelShowDash: this._settings.get_boolean('panel-show-dash'),
            migrationState: this._settings.get_string('migration-state'),
            legacyDetected: this._legacyDetected,
        };
    }

    _syncPage(pageId, snapshot, shouldAnnounce) {
        const entry = this._banners.get(pageId);
        if (!entry) {
            return;
        }

        const prev = this._lastStateByPage.get(pageId);
        const next = evaluateConflictState(snapshot, pageId);
        this._lastStateByPage.set(pageId, next);

        const { banner } = entry;
        if (!next) {
            banner.set_revealed(false);
            return;
        }

        const translatedTitle = this._translate(next.title);
        const translatedBtn = this._translate(next.buttonLabel);
        banner.set_title(translatedTitle);
        banner.set_button_label(translatedBtn);
        banner.set_revealed(true);

        if (shouldAnnounce && prev?.id !== next.id && typeof this._window?.announce === 'function') {
            this._window.announce(translatedTitle, this._announcePriority);
        }
    }

    refresh() {
        const snapshot = this._readSnapshot();
        for (const pageId of this._banners.keys()) {
            this._syncPage(pageId, snapshot, true);
        }
    }

    executeAction(descriptor) {
        switch (descriptor.action) {
            case 'enable-default-profile':
                this._settings.set_boolean('dock-enabled', true);
                this._settings.set_boolean('panel-enabled', true);
                break;

            case 'move-dock-bottom':
                this._settings.set_int('dock-location', 0);
                break;

            case 'reset-overview-auto':
                this._settings.set_int('overview-dash-visibility', 0);
                break;

            case 'open-migration':
                this._window?.set_visible_page_name?.('advanced');
                break;

            default:
                break;
        }

        if (descriptor.toast && this._window && typeof this._window.add_toast === 'function') {
            const title = this._translate(descriptor.toast);
            const toast = this._toastFactory ? this._toastFactory(title) : { title };
            this._window.add_toast(toast);
        }
    }

    destroy() {
        if (this._settings) {
            for (const id of this._settingsIds) {
                try {
                    this._settings.disconnect(id);
                } catch (err) {
                    console.error('dash2panel-dock: conflictBanner disconnect settings', err);
                }
            }
        }
        this._settingsIds = [];

        for (const { banner, handlerId } of this._banners.values()) {
            try {
                if (handlerId > 0) {
                    banner.disconnect(handlerId);
                }
            } catch (err) {
                console.error('dash2panel-dock: conflictBanner disconnect banner', err);
            }
        }
        this._banners.clear();
        this._lastStateByPage.clear();
        this._settings = null;
        this._window = null;
    }
}
