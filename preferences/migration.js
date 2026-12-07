/*
 * Dash2Panel Dock — Non-Destructive Upstream dconf Migration Assistant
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

import { KEY_DEFINITIONS } from './keys.js';

export const UPSTREAM_SOURCES = Object.freeze({
    dash2dockLite: {
        id: 'dash2dock-lite',
        schemaId: 'org.gnome.shell.extensions.dash2dock-lite',
        dconfPath: '/org/gnome/shell/extensions/dash2dock-lite/',
        extensionUuid: 'dash2dock-lite@icedman.github.com',
    },
    dashInPanel: {
        id: 'dash-in-panel',
        schemaId: 'org.gnome.shell.extensions.dash-in-panel',
        dconfPath: '/org/gnome/shell/extensions/dash-in-panel/',
        extensionUuid: 'dash-in-panel@fthx',
    },
});

export const TRANSIENT_SKIP_KEYS = new Set([
    'msg-to-ext',
    'msg-to-pref',
    'monitor-count',
]);

export const DASH_IN_PANEL_BOOLEAN_KEYS = Object.freeze([
    'show-overview',
    'show-dash',
    'show-activities',
    'move-date',
    'center-dash',
    'show-label',
    'show-running',
    'dim-dot',
    'show-apps',
    'scroll-panel',
    'click-changed',
    'cycle-windows',
    'colored-dot',
]);

function clampInt(value, min, max) {
    const parsed = Math.round(Number(value));
    if (!Number.isFinite(parsed)) {
        return min;
    }
    return Math.min(max, Math.max(min, parsed));
}

function clampDouble(value, min, max) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) {
        return min;
    }
    return Math.min(max, Math.max(min, parsed));
}

function parseVariantText(rawValue, expectedType = null) {
    const trimmed = String(rawValue ?? '').trim();
    if (!trimmed) {
        return null;
    }
    try {
        const variantType = expectedType ? new GLib.VariantType(expectedType) : null;
        return GLib.Variant.parse(variantType, trimmed, null, null);
    } catch (_err) {
        try {
            return GLib.Variant.parse(null, trimmed, null, null);
        } catch (fallbackErr) {
            console.error(`dash2panel-dock: migration parse GVariant "${trimmed}"`, fallbackErr);
            return null;
        }
    }
}

/**
 * Parse `dconf dump /org/gnome/shell/extensions/<name>/` output using GLib.KeyFile.
 * Returns a plain map of `{ keyName: rawGVariantString }` from the root `[/]` group.
 */
export function parseDconfDump(dumpText) {
    const result = {};
    const trimmed = String(dumpText ?? '').trim();
    if (!trimmed) {
        return result;
    }

    const keyFile = new GLib.KeyFile();
    try {
        const bytes = new GLib.Bytes(new TextEncoder().encode(trimmed));
        keyFile.load_from_bytes(bytes, GLib.KeyFileFlags.NONE);
    } catch (err) {
        console.error('dash2panel-dock: migration parseDconfDump failed', err);
        return result;
    }

    if (!keyFile.has_group('/')) {
        return result;
    }

    const [keys] = keyFile.get_keys('/');
    for (const key of keys) {
        try {
            result[key] = keyFile.get_value('/', key);
        } catch (err) {
            console.error(`dash2panel-dock: migration get_value ${key}`, err);
        }
    }

    return result;
}

function unpackEntryValue(rawOrVariant, expectedType) {
    if (rawOrVariant instanceof GLib.Variant) {
        if (expectedType && rawOrVariant.get_type_string() !== expectedType) {
            return null;
        }
        return rawOrVariant.deepUnpack();
    }

    if (typeof rawOrVariant === 'string') {
        const parsed = parseVariantText(rawOrVariant, expectedType);
        if (!parsed) {
            return null;
        }
        if (expectedType && parsed.get_type_string() !== expectedType) {
            return null;
        }
        return parsed.deepUnpack();
    }

    return rawOrVariant;
}

/**
 * Map upstream `dash-in-panel` key-value entries to unified `panel-*` keys.
 * Resolves `icon-size (i)` -> `panel-icon-size (i)` with strict bounds clamping.
 */
export function mapDashInPanelEntries(entries) {
    const mapped = {};

    for (const [key, rawValue] of Object.entries(entries ?? {})) {
        if (key === 'icon-size') {
            const val = unpackEntryValue(rawValue, 'i');
            if (typeof val === 'number') {
                mapped['panel-icon-size'] = clampInt(val, 12, 56);
            }
            continue;
        }

        if (key === 'panel-height') {
            const val = unpackEntryValue(rawValue, 'i');
            if (typeof val === 'number') {
                mapped['panel-height'] = clampInt(val, 16, 64);
            }
            continue;
        }

        if (key === 'button-margin') {
            const val = unpackEntryValue(rawValue, 'i');
            if (typeof val === 'number') {
                mapped['panel-button-margin'] = clampInt(val, 0, 20);
            }
            continue;
        }

        if (DASH_IN_PANEL_BOOLEAN_KEYS.includes(key)) {
            const val = unpackEntryValue(rawValue, 'b');
            if (typeof val === 'boolean') {
                mapped[`panel-${key}`] = val;
            }
        }
    }

    if (Object.keys(mapped).length > 0) {
        mapped['panel-enabled'] = true;
        if (mapped['panel-show-dash'] === true) {
            mapped['overview-dash-visibility'] = 0;
        }
    }

    return mapped;
}

/**
 * Map upstream `dash2dock-lite` user-set entries 1:1 into unified keys,
 * preserving `icon-size (d)` and skipping transient runtime/IPC keys.
 */
export function mapDash2DockLiteEntries(entries, definitions = KEY_DEFINITIONS) {
    const mapped = {};

    for (const [key, rawValue] of Object.entries(entries ?? {})) {
        if (TRANSIENT_SKIP_KEYS.has(key)) {
            continue;
        }

        const def = definitions[key];
        if (!def) {
            continue;
        }

        const val = unpackEntryValue(rawValue, def.gvariant_type);
        if (val === null || val === undefined) {
            continue;
        }

        if (def.gvariant_type === 'i' && Array.isArray(def.range)) {
            mapped[key] = clampInt(val, def.range[0], def.range[1]);
        } else if (def.gvariant_type === 'd' && Array.isArray(def.range)) {
            mapped[key] = clampDouble(val, def.range[0], def.range[1]);
        } else if (def.gvariant_type === '(dddd)') {
            if (Array.isArray(val) && val.length === 4) {
                mapped[key] = val.map((channel) => clampDouble(channel, 0.0, 1.0));
            }
        } else {
            mapped[key] = val;
        }
    }

    return mapped;
}

export function buildMigrationStateJson(sources, timestamp = new Date().toISOString()) {
    return JSON.stringify({
        version: 1,
        sources: [...new Set(sources)],
        migratedAt: timestamp,
    });
}

function tryReadViaSchema(source) {
    const schemaDirs = [
        GLib.build_filenamev([
            GLib.get_user_data_dir(),
            'gnome-shell',
            'extensions',
            source.extensionUuid,
            'schemas',
        ]),
    ];

    let schema = Gio.SettingsSchemaSource.get_default()?.lookup(source.schemaId, true) ?? null;

    if (!schema) {
        for (const dir of schemaDirs) {
            if (!GLib.file_test(dir, GLib.FileTest.IS_DIR)) {
                continue;
            }
            try {
                const localSource = Gio.SettingsSchemaSource.new_from_directory(
                    dir,
                    Gio.SettingsSchemaSource.get_default(),
                    false,
                );
                schema = localSource.lookup(source.schemaId, false);
                if (schema) {
                    break;
                }
            } catch (_err) {
                // Schema directory unreadable or not compiled; fall back to dconf dump
            }
        }
    }

    if (!schema) {
        return null;
    }

    const upstreamSettings = new Gio.Settings({ settings_schema: schema });
    const entries = {};
    for (const key of schema.list_keys()) {
        const userVal = upstreamSettings.get_user_value(key);
        if (userVal !== null) {
            entries[key] = userVal;
        }
    }
    return entries;
}

function readViaDconfDumpAsync(dconfPath, cancellable) {
    return new Promise((resolve) => {
        try {
            const proc = Gio.Subprocess.new(
                ['dconf', 'dump', dconfPath],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
            );
            proc.communicate_utf8_async(null, cancellable, (source, result) => {
                try {
                    const [ok, stdout] = source.communicate_utf8_finish(result);
                    if (!ok || !stdout) {
                        resolve({});
                        return;
                    }
                    resolve(parseDconfDump(stdout));
                } catch (err) {
                    if (!err.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)) {
                        console.error(`dash2panel-dock: dconf dump ${dconfPath}`, err);
                    }
                    resolve({});
                }
            });
        } catch (_err) {
            resolve({});
        }
    });
}

async function detectSingleSource(source, cancellable) {
    const schemaEntries = tryReadViaSchema(source);
    const rawEntries = schemaEntries !== null
        ? schemaEntries
        : await readViaDconfDumpAsync(source.dconfPath, cancellable);

    const mapped = source.id === 'dash-in-panel'
        ? mapDashInPanelEntries(rawEntries)
        : mapDash2DockLiteEntries(rawEntries);

    return {
        id: source.id,
        detected: Object.keys(mapped).length > 0,
        keyCount: Object.keys(mapped).length,
        mapped,
    };
}

export async function detectUpstreamSourcesAsync(cancellable = null) {
    const [dockSource, panelSource] = await Promise.all([
        detectSingleSource(UPSTREAM_SOURCES.dash2dockLite, cancellable),
        detectSingleSource(UPSTREAM_SOURCES.dashInPanel, cancellable),
    ]);

    return {
        dash2dockLite: dockSource,
        dashInPanel: panelSource,
        anyDetected: dockSource.detected || panelSource.detected,
        bothDetected: dockSource.detected && panelSource.detected,
    };
}

/**
 * Write mapped upstream values non-destructively into unified GSettings and stamp `migration-state`.
 */
export function applyMigrationPlan(settings, mappedValues, options = {}) {
    const {
        sources = [],
        keepDockEnabled = null,
        definitions = KEY_DEFINITIONS,
        timestamp = new Date().toISOString(),
    } = options;

    let appliedCount = 0;

    for (const [key, value] of Object.entries(mappedValues ?? {})) {
        const def = definitions[key];
        if (!def) {
            continue;
        }

        switch (def.gvariant_type) {
            case 'b':
                settings.set_boolean(key, Boolean(value));
                appliedCount++;
                break;
            case 'i':
                settings.set_int(key, Math.round(Number(value)));
                appliedCount++;
                break;
            case 'd':
                settings.set_double(key, Number(value));
                appliedCount++;
                break;
            case 's':
                settings.set_string(key, String(value));
                appliedCount++;
                break;
            case '(dddd)':
                settings.set_value(key, new GLib.Variant('(dddd)', value));
                appliedCount++;
                break;
            default:
                break;
        }
    }

    if (typeof keepDockEnabled === 'boolean') {
        settings.set_boolean('dock-enabled', keepDockEnabled);
    }

    const stamp = buildMigrationStateJson(sources, timestamp);
    settings.set_string('migration-state', stamp);

    return { appliedCount, stamp };
}
