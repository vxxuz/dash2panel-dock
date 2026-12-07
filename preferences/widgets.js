/*
 * Dash2Panel Dock — Modern GTK 4.14+ / Libadwaita 1.5+ Preferences Widget Factories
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
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

export function formatRgbaSummary(tuple) {
    if (!Array.isArray(tuple) || tuple.length < 4) {
        return 'rgba(255, 255, 255, 1.00)';
    }
    const r = Math.round(Number(tuple[0] ?? 0) * 255);
    const g = Math.round(Number(tuple[1] ?? 0) * 255);
    const b = Math.round(Number(tuple[2] ?? 0) * 255);
    const a = Number(tuple[3] ?? 1).toFixed(2);
    return `rgba(${r}, ${g}, ${b}, ${a})`;
}

export function rgbaTupleToGdk(tuple) {
    return new Gdk.RGBA({
        red: Number(tuple?.[0] ?? 0),
        green: Number(tuple?.[1] ?? 0),
        blue: Number(tuple?.[2] ?? 0),
        alpha: Number(tuple?.[3] ?? 1),
    });
}

export function applyScaleRowA11y(row, scale, title, description) {
    row.set_activatable_widget(scale);
    scale.accessible_role = Gtk.AccessibleRole.SLIDER;
    scale.update_property(
        [Gtk.AccessibleProperty.LABEL, Gtk.AccessibleProperty.DESCRIPTION],
        [title, description || `${title} slider`],
    );
}

export function applyColorRowA11y(row, colorBtn, title, rgbaSummary) {
    row.set_activatable_widget(colorBtn);
    colorBtn.update_property(
        [Gtk.AccessibleProperty.LABEL, Gtk.AccessibleProperty.DESCRIPTION],
        [
            `${title} color`,
            `Current value: ${rgbaSummary}. Press Space or Enter to open color picker.`,
        ],
    );
}

export function updatePanelIconSizeHint(spinRow, iconSize, panelHeight, translate = (s) => s) {
    const maxSafe = Math.max(12, Math.min(56, panelHeight - 4));
    if (iconSize > maxSafe) {
        const msg = translate('Icon size will clamp to %d px at runtime to fit panel height')
            .replace('%d', String(maxSafe));
        spinRow.set_subtitle(msg);
        spinRow.add_css_class('d2pd-soft-warning');
        spinRow.update_property([Gtk.AccessibleProperty.DESCRIPTION], [msg]);
    } else {
        spinRow.set_subtitle(translate('App icon size in logical pixels (12–56 px)'));
        spinRow.remove_css_class('d2pd-soft-warning');
        spinRow.update_property([Gtk.AccessibleProperty.DESCRIPTION], ['']);
    }
}

export function updatePanelHeightA11yHint(spinRow, panelHeight, translate = (s) => s) {
    if (panelHeight < 24) {
        const msg = translate('Heights below 24 px may reduce click and touch target accuracy');
        spinRow.set_subtitle(msg);
        spinRow.add_css_class('d2pd-soft-warning');
        spinRow.update_property([Gtk.AccessibleProperty.DESCRIPTION], [msg]);
    } else {
        spinRow.set_subtitle(translate('Panel thickness in logical pixels (16–64 px, auto HiDPI scaled)'));
        spinRow.remove_css_class('d2pd-soft-warning');
        spinRow.update_property([Gtk.AccessibleProperty.DESCRIPTION], ['']);
    }
}

export function createBannerGroup(conflictBanner, pageId, disposables) {
    const group = new Adw.PreferencesGroup();
    const banner = new Adw.Banner({ revealed: false });
    group.add(banner);

    const syncVisibility = () => {
        group.visible = banner.get_revealed();
    };
    const revealedId = banner.connect('notify::revealed', syncVisibility);
    disposables.push(() => banner.disconnect(revealedId));

    conflictBanner.registerBanner(pageId, banner);
    syncVisibility();
    return group;
}

export function bindSensitivity(settings, watchedKeys, evaluator, disposables) {
    const update = () => evaluator();
    update();
    for (const key of watchedKeys) {
        const id = settings.connect(`changed::${key}`, update);
        disposables.push(() => settings.disconnect(id));
    }
}

export function createSwitchRow({
    settings,
    key,
    title,
    subtitle = '',
    useUnderline = false,
    disposables = [],
}) {
    const row = new Adw.SwitchRow({ title, subtitle, use_underline: useUnderline, title_lines: 0, subtitle_lines: 0 });
    settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
    disposables.push(() => Gio.Settings.unbind(row, 'active'));
    return row;
}

export function createSpinRow({
    settings, key, title, subtitle = '', min, max, step = 1, page = 4, digits = 0, disposables = [],
}) {
    // Exclusive Gtk.Adjustment instance per SpinRow prevents shared-adjustment bug (B-12)
    const adjustment = new Gtk.Adjustment({
        lower: min, upper: max, step_increment: step, page_increment: page, value: settings.get_int(key),
    });
    const row = new Adw.SpinRow({ title, subtitle, adjustment, digits, title_lines: 0, subtitle_lines: 0 });
    settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
    disposables.push(() => Gio.Settings.unbind(row, 'value'));
    return row;
}

export function createComboRow({
    settings, prefKeys = null, key, title, subtitle = '', options = [], dynamic = false, disposables = [],
}) {
    const row = new Adw.ComboRow({
        title, subtitle, model: Gtk.StringList.new(options), title_lines: 0, subtitle_lines: 0,
    });
    if (dynamic && prefKeys) {
        prefKeys.connectWidget(key, row);
    } else {
        settings.bind(key, row, 'selected', Gio.SettingsBindFlags.DEFAULT);
        disposables.push(() => Gio.Settings.unbind(row, 'selected'));
    }
    return row;
}

export function createScaleRow({
    prefKeys, key, title, subtitle = '', min = 0.0, max = 1.0, step = 0.05, pageStep = 0.15, digits = 2, formatValue = null,
}) {
    const row = new Adw.ActionRow({ title, subtitle, title_lines: 0, subtitle_lines: 0 });
    const adjustment = new Gtk.Adjustment({
        lower: min, upper: max, step_increment: step, page_increment: pageStep, value: Number(prefKeys.getValue(key) ?? min),
    });
    const scale = new Gtk.Scale({
        orientation: Gtk.Orientation.HORIZONTAL, adjustment, digits, draw_value: false, hexpand: true, valign: Gtk.Align.CENTER,
    });
    const formatter = formatValue ?? ((val) => Number(val).toFixed(digits));
    const valueLabel = new Gtk.Label({
        label: formatter(adjustment.value), xalign: 1, width_chars: 5, valign: Gtk.Align.CENTER,
        css_classes: ['d2pd-scale-value', 'numeric'],
    });
    const box = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8, valign: Gtk.Align.CENTER, css_classes: ['d2pd-scale-box'] });
    box.append(scale);
    box.append(valueLabel);
    row.add_suffix(box);
    applyScaleRowA11y(row, scale, title, subtitle);

    const syncLabel = (val) => {
        const formatted = formatter(val);
        valueLabel.set_label(formatted);
        scale.update_property([Gtk.AccessibleProperty.VALUE_NOW, Gtk.AccessibleProperty.VALUE_TEXT], [Number(val), formatted]);
    };
    prefKeys.connectWidget(key, scale, { onSync: syncLabel });
    return { row, scale, valueLabel };
}

export function createColorRow({ prefKeys, key, title, subtitle = '', withAlpha = true }) {
    const row = new Adw.ActionRow({ title, subtitle, title_lines: 0, subtitle_lines: 0 });
    const colorBtn = new Gtk.ColorDialogButton({
        dialog: new Gtk.ColorDialog({ title, with_alpha: withAlpha }),
        valign: Gtk.Align.CENTER,
        css_classes: ['d2pd-color-swatch-button'],
    });
    row.add_suffix(colorBtn);

    const syncA11y = (tuple) => applyColorRowA11y(row, colorBtn, title, formatRgbaSummary(tuple));
    syncA11y(prefKeys.getValue(key));
    prefKeys.connectWidget(key, colorBtn, { onSync: syncA11y });
    return { row, colorBtn };
}

export function createFolderRow({
    window,
    settings,
    key,
    title,
    defaultLabel = '~/Downloads (Default)',
    cancellable = null,
    disposables = [],
    translate = (s) => s,
}) {
    const row = new Adw.ActionRow({
        title,
        title_lines: 0,
        subtitle_lines: 0,
    });

    const updateSubtitle = () => {
        const current = settings.get_string(key);
        row.set_subtitle(current || defaultLabel);
    };
    updateSubtitle();

    const changedId = settings.connect(`changed::${key}`, updateSubtitle);
    disposables.push(() => settings.disconnect(changedId));

    const chooseBtn = new Gtk.Button({
        label: translate('_Choose…'),
        use_underline: true,
        valign: Gtk.Align.CENTER,
    });

    const chooseId = chooseBtn.connect('clicked', () => {
        const dialog = new Gtk.FileDialog({
            title,
            modal: true,
        });
        dialog.select_folder(window, cancellable, (dlg, result) => {
            try {
                const folder = dlg.select_folder_finish(result);
                const selectedPath = folder?.get_path?.();
                if (selectedPath) {
                    settings.set_string(key, selectedPath);
                }
            } catch (err) {
                if (!err.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)
                    && !err.matches?.(Gtk.DialogError, Gtk.DialogError.DISMISSED)) {
                    console.error(`dash2panel-dock: select folder ${key}`, err);
                }
            }
        });
    });
    disposables.push(() => chooseBtn.disconnect(chooseId));

    const resetBtn = new Gtk.Button({
        icon_name: 'reset-symbolic',
        tooltip_text: translate('Reset to default folder'),
        valign: Gtk.Align.CENTER,
        css_classes: ['flat'],
    });
    resetBtn.update_property(
        [Gtk.AccessibleProperty.LABEL],
        [translate('Reset monitored folder to default')],
    );

    const resetId = resetBtn.connect('clicked', () => {
        settings.set_string(key, '');
    });
    disposables.push(() => resetBtn.disconnect(resetId));

    const suffixBox = new Gtk.Box({
        orientation: Gtk.Orientation.HORIZONTAL,
        spacing: 6,
        valign: Gtk.Align.CENTER,
    });
    suffixBox.append(chooseBtn);
    suffixBox.append(resetBtn);
    row.add_suffix(suffixBox);
    row.set_activatable_widget(chooseBtn);

    return { row, chooseBtn, resetBtn };
}

export function createLinkRow({
    window,
    title,
    subtitle = '',
    uri,
    disposables = [],
}) {
    const row = new Adw.ActionRow({
        title,
        subtitle,
        activatable: true,
        title_lines: 0,
        subtitle_lines: 0,
    });

    const icon = new Gtk.Image({
        icon_name: 'external-link-symbolic',
        valign: Gtk.Align.CENTER,
    });
    row.add_suffix(icon);

    const id = row.connect('activated', () => {
        const launcher = new Gtk.UriLauncher({ uri });
        launcher.launch(window, null, (src, res) => {
            try {
                src.launch_finish(res);
            } catch (err) {
                console.error(`dash2panel-dock: open uri ${uri}`, err);
            }
        });
    });
    disposables.push(() => row.disconnect(id));

    return row;
}

export function addGroupRows(group, specs, { settings, prefKeys, disposables }) {
    const rows = {};
    for (const spec of specs) {
        let widget = null;
        if (spec.type === 'switch') {
            widget = createSwitchRow({ settings, disposables, ...spec });
        } else if (spec.type === 'spin') {
            widget = createSpinRow({ settings, disposables, ...spec });
        } else if (spec.type === 'combo') {
            widget = createComboRow({ settings, prefKeys, disposables, ...spec });
        } else if (spec.type === 'scale') {
            widget = createScaleRow({ prefKeys, ...spec }).row;
        } else if (spec.type === 'color') {
            widget = createColorRow({ prefKeys, ...spec }).row;
        }
        if (widget) {
            rows[spec.key] = widget;
            group.add(widget);
        }
    }
    return rows;
}
