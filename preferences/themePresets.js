/*
 * Dash2Panel Dock — JSON Theme Presets Loader, Applier & Exporter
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

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { KEY_DEFINITIONS, THEMED_KEYS } from './keys.js';

export const USER_THEMES_SUBDIR = ['dash2panel-dock', 'themes'];

export function getUserThemesDir() {
    return GLib.build_filenamev([GLib.get_user_config_dir(), ...USER_THEMES_SUBDIR]);
}

export function getBuiltInThemesDir(extensionPath) {
    return GLib.build_filenamev([extensionPath, 'themes']);
}

export function extractPresetTitle(json, fallbackName = 'Custom Theme') {
    if (json?.meta?.title && typeof json.meta.title === 'string') {
        return json.meta.title;
    }
    if (json?.name && typeof json.name === 'string') {
        return json.name;
    }
    return fallbackName;
}

export function parseThemePresetJson(jsonText, fallbackName = 'Custom Theme') {
    const parsed = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Theme preset JSON must be an object');
    }

    const values = {};
    for (const key of THEMED_KEYS) {
        if (!(key in parsed)) {
            continue;
        }
        const def = KEY_DEFINITIONS[key];
        const raw = parsed[key];

        if (def.gvariant_type === '(dddd)') {
            if (Array.isArray(raw) && raw.length === 4 && raw.every((n) => Number.isFinite(Number(n)))) {
                values[key] = raw.map((n) => Math.min(1.0, Math.max(0.0, Number(n))));
            }
        } else if (def.gvariant_type === 'b' && typeof raw === 'boolean') {
            values[key] = raw;
        } else if (def.gvariant_type === 'i' && Number.isFinite(Number(raw))) {
            values[key] = Math.round(Number(raw));
        } else if (def.gvariant_type === 'd' && Number.isFinite(Number(raw))) {
            values[key] = Number(raw);
        }
    }

    return {
        title: extractPresetTitle(parsed, fallbackName),
        values,
        keyCount: Object.keys(values).length,
    };
}

function loadPresetFile(filePath, builtIn = false) {
    const file = Gio.File.new_for_path(filePath);
    if (!file.query_exists(null)) {
        return null;
    }

    const [ok, contents] = file.load_contents(null);
    if (!ok) {
        throw new Error(`Unable to read ${filePath}`);
    }

    const text = new TextDecoder().decode(contents);
    const basename = file.get_basename().replace(/\.json$/i, '');
    const preset = parseThemePresetJson(text, basename);
    return {
        ...preset,
        path: filePath,
        builtIn,
    };
}

function collectPresetFile(dirPath, name, builtIn, presets, errors) {
    if (!name.endsWith('.json')) {
        return;
    }
    const fullPath = GLib.build_filenamev([dirPath, name]);
    try {
        const loaded = loadPresetFile(fullPath, builtIn);
        if (loaded && loaded.keyCount > 0) {
            presets.push(loaded);
        }
    } catch (err) {
        console.error(`dash2panel-dock: invalid theme preset ${fullPath}`, err);
        errors.push({ path: fullPath, message: err.message });
    }
}

export function loadPresetsFromDirectory(dirPath, { builtIn = false } = {}) {
    const presets = [];
    const errors = [];

    const dir = Gio.File.new_for_path(dirPath);
    if (!dir.query_exists(null)) {
        return { presets, errors };
    }

    let enumerator = null;
    try {
        enumerator = dir.enumerate_children(
            'standard::name,standard::type',
            Gio.FileQueryInfoFlags.NONE,
            null,
        );
        let info = enumerator.next_file(null);
        while (info) {
            collectPresetFile(dirPath, info.get_name(), builtIn, presets, errors);
            info = enumerator.next_file(null);
        }
    } catch (err) {
        console.error(`dash2panel-dock: failed reading theme directory ${dirPath}`, err);
        errors.push({ path: dirPath, message: err.message });
    } finally {
        enumerator?.close(null);
    }

    presets.sort((a, b) => a.title.localeCompare(b.title));
    return { presets, errors };
}

export function loadAllThemePresets(extensionPath) {
    const builtInDir = getBuiltInThemesDir(extensionPath);
    const userDir = getUserThemesDir();

    const builtInResult = loadPresetsFromDirectory(builtInDir, { builtIn: true });
    const userResult = loadPresetsFromDirectory(userDir, { builtIn: false });

    // Order built-in presets Dark -> Light -> Liquid Glass first, followed by custom user presets
    const BUILTIN_ORDER = ['Dark', 'Light', 'Liquid Glass'];
    const builtInSorted = [...builtInResult.presets].sort((a, b) => {
        const idxA = BUILTIN_ORDER.indexOf(a.title);
        const idxB = BUILTIN_ORDER.indexOf(b.title);
        if (idxA !== -1 || idxB !== -1) {
            return (idxA === -1 ? 999 : idxA) - (idxB === -1 ? 999 : idxB);
        }
        return a.title.localeCompare(b.title);
    });

    return {
        presets: [...builtInSorted, ...userResult.presets],
        errors: [...builtInResult.errors, ...userResult.errors],
    };
}

export function applyPresetToSettings(settings, prefKeys, preset) {
    let applied = 0;

    const applyAll = () => {
        for (const key of THEMED_KEYS) {
            if (!(key in preset.values)) {
                continue;
            }
            const def = KEY_DEFINITIONS[key];
            const val = preset.values[key];
            switch (def.gvariant_type) {
                case 'b':
                    settings.set_boolean(key, Boolean(val));
                    applied++;
                    break;
                case 'i':
                    settings.set_int(key, Math.round(Number(val)));
                    applied++;
                    break;
                case 'd':
                    settings.set_double(key, Number(val));
                    applied++;
                    break;
                case '(dddd)':
                    settings.set_value(key, new GLib.Variant('(dddd)', val));
                    applied++;
                    break;
                default:
                    break;
            }
        }
    };

    if (prefKeys && typeof prefKeys.withoutWriteback === 'function') {
        prefKeys.withoutWriteback(applyAll);
    } else {
        applyAll();
    }

    return applied;
}

export function serializeCurrentTheme(settings, title = 'Custom Theme') {
    const payload = {
        name: title,
        meta: { title },
    };

    for (const key of THEMED_KEYS) {
        const def = KEY_DEFINITIONS[key];
        switch (def.gvariant_type) {
            case 'b':
                payload[key] = settings.get_boolean(key);
                break;
            case 'i':
                payload[key] = settings.get_int(key);
                break;
            case 'd':
                payload[key] = settings.get_double(key);
                break;
            case '(dddd)':
                payload[key] = settings.get_value(key).deepUnpack();
                break;
            default:
                break;
        }
    }

    return JSON.stringify(payload, null, 2);
}

export function saveThemeToFile(filePath, jsonContent) {
    const file = Gio.File.new_for_path(filePath);
    const parent = file.get_parent();
    if (parent && !parent.query_exists(null)) {
        GLib.mkdir_with_parents(parent.get_path(), 0o700);
    }
    file.replace_contents(
        new TextEncoder().encode(jsonContent),
        null,
        false,
        Gio.FileCreateFlags.REPLACE_DESTINATION,
        null,
    );
}
