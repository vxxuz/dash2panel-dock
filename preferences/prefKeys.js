/*
 * Dash2Panel Dock — Bidirectional GSettings Key Manager (PrefKeys)
 *
 * Original work Copyright (C) 2022-2026 icedman (dash2dock-lite)
 * Modified 2026 by vxxuz for dash2panel-dock (GTK 4.14+ ColorDialogButton
 * notify::rgba, Adw.SpinRow support, string write support, and zero-leak cleanup)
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

function cloneDefaultValue(val) {
    return Array.isArray(val) ? [...val] : val;
}

function readGSettingValue(settings, name, widgetType, fallback) {
    switch (widgetType) {
        case 'json_array': {
            try {
                const parsed = JSON.parse(settings.get_string(name));
                return Array.isArray(parsed) ? parsed : [];
            } catch (err) {
                console.error(`dash2panel-dock: prefKeys parse json_array ${name}`, err);
                return [];
            }
        }
        case 'switch':
            return settings.get_boolean(name);
        case 'spin':
        case 'dropdown':
            return settings.get_int(name);
        case 'scale':
            return settings.get_double(name);
        case 'string':
            return settings.get_string(name);
        case 'color': {
            const unpacked = settings.get_value(name)?.deepUnpack?.();
            if (Array.isArray(unpacked) && unpacked.length === 4) {
                return unpacked;
            }
            return Array.isArray(fallback) && fallback.length === 4
                ? [...fallback]
                : [1.0, 1.0, 1.0, 1.0];
        }
        default:
            return cloneDefaultValue(fallback);
    }
}

function writeGSettingValue(settings, name, widgetType, value) {
    switch (widgetType) {
        case 'switch':
            settings.set_boolean(name, Boolean(value));
            break;
        case 'spin':
        case 'dropdown':
            settings.set_int(name, Math.round(Number(value)));
            break;
        case 'scale':
            settings.set_double(name, Number(value));
            break;
        case 'string':
            settings.set_string(name, String(value ?? ''));
            break;
        case 'json_array':
            settings.set_string(name, JSON.stringify(Array.isArray(value) ? value : []));
            break;
        case 'color':
            settings.set_value(
                name,
                new GLib.Variant('(dddd)', [
                    Number(value[0] ?? 0),
                    Number(value[1] ?? 0),
                    Number(value[2] ?? 0),
                    Number(value[3] ?? 1),
                ]),
            );
            break;
        default:
            break;
    }
}

export class PrefKeys {
    constructor(patch = null) {
        this._keys = {};
        // Counter > 0 while widgets are synced from settings or theme presets;
        // widget change handlers must not write back to GSettings (fixes B-32).
        this._syncing = 0;
        this._settings = null;
        this._settingsListeners = [];
        this._widgetListeners = [];

        if (patch && typeof patch === 'object') {
            for (const key of Object.keys(patch)) {
                this[key] = patch[key];
            }
        }
    }

    get isSyncing() {
        return this._syncing > 0;
    }

    setKeys(keys) {
        for (const name of Object.keys(keys)) {
            const def = keys[name];
            this.setKey(
                name,
                def.default_value,
                def.widget_type,
                def.key_maps,
                def.test,
                def.callback,
                def.options,
                def.themed,
                def.gvariant_type,
                def.range,
                def.page,
            );
        }
    }

    setKey(
        name,
        defaultValue,
        widgetType,
        maps = undefined,
        test = undefined,
        callback = undefined,
        options = undefined,
        themed = false,
        gvariantType = undefined,
        range = undefined,
        page = undefined,
    ) {
        this._keys[name] = {
            name,
            default_value: cloneDefaultValue(defaultValue),
            widget_type: widgetType,
            gvariant_type: gvariantType,
            range: range ? [...range] : null,
            page: page ?? null,
            value: cloneDefaultValue(defaultValue),
            maps,
            test,
            callback,
            options: options ? [...options] : undefined,
            object: null,
            onWidgetSync: null,
            themed: Boolean(themed),
        };
    }

    setValue(name, value) {
        const key = this._keys[name];
        if (!key) {
            return;
        }

        key.value = cloneDefaultValue(value);

        if (this._settings) {
            writeGSettingValue(this._settings, name, key.widget_type, value);
        }

        if (typeof key.callback === 'function') {
            key.callback(key.value);
        }
    }

    getKey(name) {
        return this._keys[name] ?? null;
    }

    getValue(name) {
        const key = this._keys[name];
        return key ? key.value : undefined;
    }

    reset(name) {
        const key = this._keys[name];
        if (!key) {
            return;
        }
        this.setValue(name, cloneDefaultValue(key.default_value));
    }

    resetAll() {
        for (const name of Object.keys(this._keys)) {
            this.reset(name);
        }
    }

    keys() {
        return this._keys;
    }

    _toRGBA(rgba) {
        return rgba;
    }

    withoutWriteback(fn) {
        this._syncing++;
        try {
            return fn();
        } finally {
            this._syncing--;
        }
    }

    updateWidget(name) {
        const key = this._keys[name];
        if (!key) {
            return;
        }
        if (!key.object && typeof key.onWidgetSync !== 'function') {
            return;
        }

        this.withoutWriteback(() => {
            try {
                if (key.object) {
                    switch (key.widget_type) {
                        case 'switch':
                            key.object.set_active?.(Boolean(key.value));
                            break;
                        case 'dropdown':
                            key.object.set_selected?.(Number(key.value));
                            break;
                        case 'spin':
                        case 'scale':
                            key.object.set_value?.(Number(key.value));
                            break;
                        case 'color': {
                            const rgba = this._toRGBA({
                                red: Number(key.value[0] ?? 0),
                                green: Number(key.value[1] ?? 0),
                                blue: Number(key.value[2] ?? 0),
                                alpha: Number(key.value[3] ?? 1),
                            });
                            if (typeof key.object.set_rgba === 'function') {
                                key.object.set_rgba(rgba);
                            } else {
                                key.object.rgba = rgba;
                            }
                            break;
                        }
                        default:
                            break;
                    }
                }
                if (typeof key.onWidgetSync === 'function') {
                    key.onWidgetSync(key.value);
                }
            } catch (err) {
                console.error(`dash2panel-dock: prefKeys updateWidget ${name}`, err);
            }
        });
    }

    connectWidget(name, widget, options = {}) {
        const key = this._keys[name];
        if (!key || !widget) {
            return;
        }

        key.object = widget;
        key.onWidgetSync = typeof options.onSync === 'function' ? options.onSync : null;

        this.updateWidget(name);

        let signalId = 0;
        switch (key.widget_type) {
            case 'switch':
                signalId = widget.connect('notify::active', (w) => {
                    if (this._syncing > 0) {
                        return;
                    }
                    const val = Boolean(w.get_active ? w.get_active() : w.active);
                    this.setValue(name, val);
                    options.onUserChange?.(val);
                });
                break;

            case 'dropdown':
                signalId = widget.connect('notify::selected', (w) => {
                    if (this._syncing > 0) {
                        return;
                    }
                    const index = w.get_selected ? w.get_selected() : w.selected;
                    if (typeof index !== 'number' || index < 0 || index === 4294967295) {
                        return;
                    }
                    const val = key.maps && index in key.maps ? key.maps[index] : index;
                    this.setValue(name, val);
                    options.onUserChange?.(val);
                });
                break;

            case 'spin':
                signalId = widget.connect('notify::value', (w) => {
                    if (this._syncing > 0) {
                        return;
                    }
                    const val = Math.round(w.get_value ? w.get_value() : w.value);
                    this.setValue(name, val);
                    options.onUserChange?.(val);
                });
                break;

            case 'scale':
                signalId = widget.connect('value-changed', (w) => {
                    const val = Number(w.get_value ? w.get_value() : w.value);
                    key.onWidgetSync?.(val);
                    if (this._syncing > 0) {
                        return;
                    }
                    this.setValue(name, val);
                    options.onUserChange?.(val);
                });
                break;

            case 'color':
                // Modern GTK 4.10+ Gtk.ColorDialogButton uses notify::rgba
                signalId = widget.connect('notify::rgba', (w) => {
                    const rgba = w.get_rgba ? w.get_rgba() : w.rgba;
                    if (!rgba) {
                        return;
                    }
                    const tuple = [rgba.red, rgba.green, rgba.blue, rgba.alpha];
                    key.onWidgetSync?.(tuple);
                    if (this._syncing > 0) {
                        return;
                    }
                    this.setValue(name, tuple);
                    options.onUserChange?.(tuple);
                });
                break;

            default:
                break;
        }

        if (signalId > 0) {
            this._widgetListeners.push({ source: widget, signalId });
        }
    }

    connectSettings(settings, callback = null) {
        this.disconnectSettings();
        this._settings = settings;
        this._settingsListeners = [];

        for (const name of Object.keys(this._keys)) {
            const key = this._keys[name];
            key.value = readGSettingValue(settings, name, key.widget_type, key.default_value);
            this.updateWidget(name);

            const id = settings.connect(`changed::${name}`, () => {
                key.value = readGSettingValue(settings, name, key.widget_type, key.default_value);
                this.updateWidget(name);
                if (typeof callback === 'function') {
                    callback(name, key.value);
                }
            });
            this._settingsListeners.push(id);
        }
    }

    disconnectSettings() {
        if (this._settings && this._settingsListeners.length > 0) {
            for (const id of this._settingsListeners) {
                try {
                    this._settings.disconnect(id);
                } catch (err) {
                    console.error('dash2panel-dock: prefKeys disconnectSettings', err);
                }
            }
        }
        this._settingsListeners = [];
    }

    disconnectWidgets() {
        for (const entry of this._widgetListeners) {
            try {
                if (entry.signalId > 0) {
                    entry.source.disconnect(entry.signalId);
                }
            } catch (err) {
                console.error('dash2panel-dock: prefKeys disconnectWidgets', err);
            }
        }
        this._widgetListeners = [];
        for (const name of Object.keys(this._keys)) {
            this._keys[name].object = null;
            this._keys[name].onWidgetSync = null;
        }
    }

    disconnectAll() {
        this.disconnectWidgets();
        this.disconnectSettings();
        this._settings = null;
    }
}
