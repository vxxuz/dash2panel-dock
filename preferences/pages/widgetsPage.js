/*
 * Dash2Panel Dock — Page 4: Widgets & Integrations Preferences (17 GSettings Keys)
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
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {
    CALENDAR_STYLE_OPTIONS,
    CLOCK_STYLE_OPTIONS,
    MAX_RECENT_ITEMS_OPTIONS,
} from '../keys.js';
import {
    bindSensitivity,
    createColorRow,
    createComboRow,
    createFolderRow,
    createSwitchRow,
} from '../widgets.js';

function detectBlurMyShellInstalled() {
    const bmsUuid = ['blur-my-shell', 'aunetx'].join('@');
    const searchPaths = [
        GLib.build_filenamev([GLib.get_user_data_dir(), 'gnome-shell', 'extensions', bmsUuid]),
        `/usr/share/gnome-shell/extensions/${bmsUuid}`,
        `/usr/local/share/gnome-shell/extensions/${bmsUuid}`,
    ];
    return searchPaths.some((dir) => GLib.file_test(dir, GLib.FileTest.IS_DIR));
}

export function buildWidgetsPage({
    window,
    settings,
    prefKeys,
    cancellable,
    disposables,
    translate = (s) => s,
}) {
    const page = new Adw.PreferencesPage({
        name: 'widgets',
        title: translate('Widgets'),
        icon_name: 'application-x-addon-symbolic',
    });

    // Group 1: Dynamic Dock Icons (6 keys)
    const dynamicGroup = new Adw.PreferencesGroup({
        title: translate('Dynamic Dock Icons'),
    });
    dynamicGroup.add(
        createSwitchRow({
            settings,
            key: 'trash-icon',
            title: translate('Trash Icon'),
            subtitle: translate('Show live Trash state with Empty Trash confirmation dialog'),
            disposables,
        }),
    );
    dynamicGroup.add(
        createSwitchRow({
            settings,
            key: 'mounted-icon',
            title: translate('Mounted Devices'),
            subtitle: translate('Show removable drives and volumes with native GVFS unmount'),
            disposables,
        }),
    );
    dynamicGroup.add(
        createSwitchRow({
            settings,
            key: 'downloads-icon',
            title: translate('Downloads Folder Stack'),
            subtitle: translate('Show recent files fan-out stack for your Downloads folder'),
            disposables,
        }),
    );
    const rotateLabelsRow = createSwitchRow({
        settings,
        key: 'downloads-icon-rotate-labels',
        title: translate('Rotate Download Item Labels'),
        subtitle: translate('Angle item captions along the pullout fan arc'),
        disposables,
    });
    dynamicGroup.add(rotateLabelsRow);

    const downloadsFolder = createFolderRow({
        window,
        settings,
        key: 'downloads-path',
        title: translate('Monitored Downloads Path'),
        defaultLabel: translate('~/Downloads (Default)'),
        cancellable,
        disposables,
        translate,
    });
    dynamicGroup.add(downloadsFolder.row);

    const maxRecentRow = createComboRow({
        settings,
        key: 'max-recent-items',
        title: translate('Maximum Recent Items'),
        subtitle: translate('Number of recent files shown in the Downloads stack'),
        options: [...MAX_RECENT_ITEMS_OPTIONS],
        disposables,
    });
    dynamicGroup.add(maxRecentRow);
    page.add(dynamicGroup);

    // Group 2: Custom Drawn Widgets (10 keys: clock/calendar + 6 drawing-* colors)
    const drawnGroup = new Adw.PreferencesGroup({
        title: translate('Custom Drawn Widgets'),
    });
    drawnGroup.add(
        createSwitchRow({
            settings,
            key: 'clock-icon',
            title: translate('Analog Clock Icon'),
            subtitle: translate('Live Cairo analog clock (requires GNOME Clocks pinned to Dock)'),
            disposables,
        }),
    );
    const clockStyleRow = createComboRow({
        settings,
        key: 'clock-style',
        title: translate('Clock Style'),
        subtitle: translate('Dial appearance across 8 built-in clock styles'),
        options: CLOCK_STYLE_OPTIONS.map((opt) => translate(opt)),
        disposables,
    });
    drawnGroup.add(clockStyleRow);

    drawnGroup.add(
        createSwitchRow({
            settings,
            key: 'calendar-icon',
            title: translate('Dynamic Calendar Icon'),
            subtitle: translate('Live localized date icon (requires GNOME Calendar pinned)'),
            disposables,
        }),
    );
    const calendarStyleRow = createComboRow({
        settings,
        key: 'calendar-style',
        title: translate('Calendar Style'),
        subtitle: translate('Badge layout for the dynamic calendar icon'),
        options: CALENDAR_STYLE_OPTIONS.map((opt) => translate(opt)),
        disposables,
    });
    drawnGroup.add(calendarStyleRow);

    const paletteExpander = new Adw.ExpanderRow({
        title: translate('Widget Drawing Palette'),
        subtitle: translate('Customize the 6 Cairo drawing colors used by Clock and Calendar widgets'),
        expanded: false,
        title_lines: 0,
        subtitle_lines: 0,
    });

    const paletteSpecs = [
        ['drawing-accent-color', translate('Accent Color'), translate('Primary accent for clock hands and calendar header')],
        ['drawing-secondary-color', translate('Secondary Color'), translate('Secondary highlight for markers and framed strokes')],
        ['drawing-dark-color', translate('Dark Surface Color'), translate('Dial and calendar background for dark variants')],
        ['drawing-light-color', translate('Light Surface Color'), translate('Dial and calendar background for light variants')],
        ['drawing-dark-foreground', translate('Dark Theme Foreground'), translate('Numbers and ticks drawn on dark widget faces')],
        ['drawing-light-foreground', translate('Light Theme Foreground'), translate('Numbers and ticks drawn on light widget faces')],
    ];

    for (const [key, title, subtitle] of paletteSpecs) {
        paletteExpander.add_row(createColorRow({ prefKeys, key, title, subtitle }).row);
    }
    drawnGroup.add(paletteExpander);
    page.add(drawnGroup);

    // Group 3: Third-Party Extensions (1 key + read-only BMS pill)
    const integrationsGroup = new Adw.PreferencesGroup({
        title: translate('Third-Party Extensions'),
    });
    integrationsGroup.add(
        createSwitchRow({
            settings,
            key: 'lamp-app-animation',
            title: translate('Compiz Magic Lamp Minimize Effect'),
            subtitle: translate('Optional bridge to Compiz-alike Magic Lamp Effect when installed'),
            disposables,
        }),
    );

    const bmsInstalled = detectBlurMyShellInstalled();
    const bmsRow = new Adw.ActionRow({
        title: translate('Blur my Shell Integration Status'),
        subtitle: bmsInstalled
            ? translate('Compatible Dock container hooks are active when Background Blur is enabled')
            : translate('Optional companion extension not detected on this system'),
        title_lines: 0,
        subtitle_lines: 0,
    });
    const statusPill = new Gtk.Label({
        label: bmsInstalled ? translate('Detected') : translate('Not Installed'),
        valign: Gtk.Align.CENTER,
        css_classes: ['d2pd-status-pill', bmsInstalled ? 'detected' : 'absent'],
    });
    bmsRow.add_suffix(statusPill);
    integrationsGroup.add(bmsRow);
    page.add(integrationsGroup);

    // Dynamic sensitivity gating
    bindSensitivity(
        settings,
        ['dock-enabled', 'downloads-icon', 'clock-icon', 'calendar-icon'],
        () => {
            const dockOn = settings.get_boolean('dock-enabled');
            const downloadsOn = settings.get_boolean('downloads-icon');
            const clockOn = settings.get_boolean('clock-icon');
            const calendarOn = settings.get_boolean('calendar-icon');

            dynamicGroup.sensitive = dockOn;
            drawnGroup.sensitive = dockOn;

            rotateLabelsRow.sensitive = dockOn && downloadsOn;
            downloadsFolder.row.sensitive = dockOn && downloadsOn;
            maxRecentRow.sensitive = dockOn && downloadsOn;

            clockStyleRow.sensitive = dockOn && clockOn;
            calendarStyleRow.sensitive = dockOn && calendarOn;
            paletteExpander.sensitive = dockOn && (clockOn || calendarOn);
        },
        disposables,
    );

    return { page };
}
