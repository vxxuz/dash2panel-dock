/*
 * Dash2Panel Dock — SA3 GJS ESM Unit & Regression Suite (T13–T19)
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
import System from 'system';

import {
    ALL_KEY_NAMES,
    KEY_DEFINITIONS,
    RUNNING_INDICATOR_OPTIONS,
    schemaId,
    SettingsKeys,
    THEMED_KEYS,
} from '../preferences/keys.js';
import {
    CONFLICT_PRIORITY,
    ConflictBannerController,
    evaluateConflictState,
} from '../preferences/conflictBanner.js';
import {
    applyMigrationPlan,
    buildMigrationStateJson,
    mapDash2DockLiteEntries,
    mapDashInPanelEntries,
    parseDconfDump,
} from '../preferences/migration.js';
import {
    applyPresetToSettings,
    loadPresetsFromDirectory,
    parseThemePresetJson,
    serializeCurrentTheme,
} from '../preferences/themePresets.js';

let passedTests = 0;
let failedTests = 0;

function assert(condition, message) {
    if (!condition) {
        throw new Error(`Assertion failed: ${message}`);
    }
}

function assertEqual(actual, expected, message) {
    if (actual !== expected) {
        throw new Error(`Assertion failed (${message}): expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
}

async function runTest(id, title, fn) {
    try {
        await fn();
        passedTests++;
        print(`[PASS] ${id}: ${title}`);
    } catch (err) {
        failedTests++;
        printerr(`[FAIL] ${id}: ${title} — ${err.message}`);
        if (err.stack) {
            printerr(err.stack);
        }
    }
}

// Lightweight GSettings-compatible in-memory store for deterministic unit testing
class MockSettings {
    constructor(overrides = {}) {
        this._values = {};
        for (const name of ALL_KEY_NAMES) {
            const def = KEY_DEFINITIONS[name].default_value;
            this._values[name] = Array.isArray(def) ? [...def] : def;
        }
        Object.assign(this._values, overrides);
        this._listeners = new Map();
        this._nextId = 1;
        this.writeLog = [];
    }

    _emit(key) {
        const sig = `changed::${key}`;
        for (const [id, entry] of this._listeners.entries()) {
            if (entry.sig === sig && id > 0) {
                entry.cb(this, key);
            }
        }
    }

    connect(sig, cb) {
        const id = this._nextId++;
        this._listeners.set(id, { sig, cb });
        return id;
    }

    disconnect(id) {
        this._listeners.delete(id);
    }

    get listenerCount() {
        return this._listeners.size;
    }

    get_boolean(key) {
        return Boolean(this._values[key]);
    }

    set_boolean(key, val) {
        this._values[key] = Boolean(val);
        this.writeLog.push({ key, val: Boolean(val) });
        this._emit(key);
    }

    get_int(key) {
        return Number(this._values[key]);
    }

    set_int(key, val) {
        this._values[key] = Math.round(Number(val));
        this.writeLog.push({ key, val: this._values[key] });
        this._emit(key);
    }

    get_double(key) {
        return Number(this._values[key]);
    }

    set_double(key, val) {
        this._values[key] = Number(val);
        this.writeLog.push({ key, val: this._values[key] });
        this._emit(key);
    }

    get_string(key) {
        return String(this._values[key] ?? '');
    }

    set_string(key, val) {
        this._values[key] = String(val ?? '');
        this.writeLog.push({ key, val: this._values[key] });
        this._emit(key);
    }

    get_value(key) {
        const tuple = this._values[key];
        return new GLib.Variant('(dddd)', tuple);
    }

    set_value(key, variant) {
        const tuple = variant.deepUnpack();
        this._values[key] = tuple;
        this.writeLog.push({ key, val: tuple });
        this._emit(key);
    }
}

// Prepare an isolated ESM harness that loads the REAL production panel/*.js files
// with mocked GNOME Shell resource:/// & ../compat.js imports inside GJS.
function createPanelTestHarness() {
    const baseDir = GLib.dir_make_tmp('d2pd-sa3-panel-test-XXXXXX');
    const panelDir = GLib.build_filenamev([baseDir, 'panel']);
    GLib.mkdir_with_parents(panelDir, 0o700);

    const writeFile = (relPath, content) => {
        const full = GLib.build_filenamev([baseDir, relPath]);
        const file = Gio.File.new_for_path(full);
        file.replace_contents(
            new TextEncoder().encode(content),
            null,
            false,
            Gio.FileCreateFlags.REPLACE_DESTINATION,
            null,
        );
        return full;
    };

    const readText = (absPath) => {
        const file = Gio.File.new_for_path(absPath);
        const [, bytes] = file.load_contents(null);
        return new TextDecoder().decode(bytes);
    };

    // Mock runtime hub shared across rewritten panel/*.js imports
    writeFile('mockRuntime.js', `
export class SignalEmitter {
    constructor() {
        this._objConns = [];
        this._plainConns = [];
    }
    connect(sig, cb) {
        this._plainConns.push({ sig, cb });
        return this._plainConns.length;
    }
    emit(sig, ...args) {
        for (const c of [...this._plainConns]) {
            if (c.sig === sig) c.cb(this, ...args);
        }
        for (const c of [...this._objConns]) {
            if (c.sig === sig) c.cb(this, ...args);
        }
    }
    connectObject(...args) {
        const owner = args[args.length - 1];
        for (let i = 0; i < args.length - 1; i += 2) {
            this._objConns.push({ sig: args[i], cb: args[i + 1], owner });
        }
    }
    disconnectObject(owner) {
        this._objConns = this._objConns.filter((c) => c.owner !== owner);
    }
    connectionCount() {
        return this._objConns.length;
    }
    connectionOwners() {
        return this._objConns.map((c) => c.owner);
    }
}

export class MockActor extends SignalEmitter {
    constructor() {
        super();
        this._children = [];
        this._parent = null;
        this._classes = new Set();
        this.style = '';
        this.visible = true;
        this.opacity = 255;
        this.width = 20;
        this.height = 4;
        this.x = 0;
        this.y = 0;
        this.destroyed = false;
    }
    add_child(child) {
        this._children.push(child);
        child._parent = this;
    }
    remove_child(child) {
        this._children = this._children.filter((c) => c !== child);
        if (child._parent === this) child._parent = null;
    }
    get_parent() { return this._parent; }
    get_children() { return [...this._children]; }
    get_first_child() { return this._children[0] ?? null; }
    set_child_at_index(child, idx) {
        this._children = this._children.filter((c) => c !== child);
        this._children.splice(idx, 0, child);
    }
    set_style_class_name(cls) { this._classes = new Set([cls]); }
    add_style_class_name(cls) { this._classes.add(cls); }
    remove_style_class_name(cls) { this._classes.delete(cls); }
    has_style_class_name(cls) { return this._classes.has(cls); }
    set_style(s) { this.style = s; }
    set_opacity(o) { this.opacity = o; }
    show() { this.visible = true; }
    hide() { this.visible = false; }
    get_transformed_position() { return [this.x, this.y]; }
    get_transformed_size() { return [this.width, this.height]; }
    get_theme_node() { return { get_length: () => 4 }; }
    destroy() {
        this.destroyed = true;
        this.emit('destroy');
    }
}

export const Clutter = {
    BUTTON_MIDDLE: 2,
    ModifierType: { CONTROL_MASK: 4 },
    _currentEventState: 0,
    get_current_event() {
        return { get_state: () => Clutter._currentEventState };
    },
};

export const Shell = {
    AppState: { STOPPED: 0, STARTING: 1, RUNNING: 2 },
    _focusApp: null,
    WindowTracker: {
        get_default() {
            return { focus_app: Shell._focusApp };
        },
    },
};

export const GObject = {
    registerClass(cls) {
        return cls;
    },
};

export const Main = {
    overview: Object.assign(new SignalEmitter(), {
        visible: false,
        hideCount: 0,
        showAppsCount: 0,
        toggleCount: 0,
        hide() { this.visible = false; this.hideCount++; },
        showApps() { this.visible = true; this.showAppsCount++; },
        toggle() { this.visible = !this.visible; this.toggleCount++; },
    }),
    layoutManager: {
        _startingUp: false,
        primaryIndex: 0,
        primaryMonitor: { x: 0, y: 0, width: 1920, height: 1080 },
    },
    panel: { height: 32 },
    queueDeferredWork() {},
};

export const Dash = {
    Dash: class MockDash extends MockActor {
        constructor(...args) {
            super();
            this._init(...args);
        }
        _init() {
            this._dashContainer = new MockActor();
            this._box = new MockActor();
            this._separator = new MockActor();
            this._showAppsIcon = new MockActor();
            this._showAppsIcon.icon = {
                size: 0,
                _iconBin: new MockActor(),
                setIconSize(s) { this.size = s; },
                _createIconTextureCalls: 0,
                _createIconTexture() {
                    this._createIconTextureCalls++;
                    const icon = new MockActor();
                    this._iconBin.add_child(icon);
                    return icon;
                },
            };
            this.showAppsButton = new MockActor();
            this._showAppsIcon.add_child(this.showAppsButton);
            this._dashContainer.add_child(this._box);
            this._dashContainer.add_child(this._showAppsIcon);
            this.add_child(this._dashContainer);
            this._workId = 'mock-work-id';
        }
    },
};

export const PanelMenu = {
    Button: class MockPanelButton extends MockActor {
        constructor(...args) {
            super();
            this._init(...args);
        }
        _init() {}
    },
};

export const Constants = {
    STATUS_AREA_ROLE: 'dash2panel-dock-panel',
};

export const Compat = {
    scaleFactor: 1,
    removedSources: [],
    isActorDestroying(actor) {
        return Boolean(!actor || actor._d2pdDestroying);
    },
    markActorTreeDestroying(actor) {
        if (!actor) return;
        actor._d2pdDestroying = true;
        const appwell = actor.child ?? null;
        const baseIcon = appwell?.icon ?? actor.icon ?? null;
        const iconBin = baseIcon?._iconBin ?? null;
        if (appwell) appwell._d2pdDestroying = true;
        if (baseIcon) baseIcon._d2pdDestroying = true;
        if (iconBin) iconBin._d2pdDestroying = true;
    },
    guardDashItemDestroy(item) {
        if (!item || item._d2pdDestroyGuarded) return;
        item._d2pdDestroyGuarded = true;
        if (item._d2pdDestroying !== true) item._d2pdDestroying = false;
        const appwell = item.child ?? null;
        const baseIcon = appwell?.icon ?? item.icon ?? null;
        const iconBin = baseIcon?._iconBin ?? null;
        const mark = () => Compat.markActorTreeDestroying(item);
        item.connect?.('destroy', mark);
        appwell?.connect?.('destroy', mark);
        baseIcon?.connect?.('destroy', mark);
        iconBin?.connect?.('destroy', mark);
        if (baseIcon && typeof baseIcon._createIconTexture === 'function' && !baseIcon._d2pdCreateIconGuarded) {
            baseIcon._d2pdCreateIconGuarded = true;
            const orig = baseIcon._createIconTexture;
            baseIcon._createIconTexture = function (size) {
                if (this._d2pdDestroying || item._d2pdDestroying || this._iconBin?._d2pdDestroying) {
                    return null;
                }
                return orig.call(this, size);
            };
        }
    },
    getDashBox(dash) { return dash?._box ?? null; },
    getDashContainer(dash) { return dash?._dashContainer ?? null; },
    getDashShowAppsIcon(dash) { return dash?._showAppsIcon ?? null; },
    showOverviewApps(ov) {
        if (ov.visible) ov.toggle();
        else ov.showApps();
    },
    getMonitorScale() { return Compat.scaleFactor; },
    getSafeAppName(app) {
        if (!app) return '';
        if (typeof app.is_window_backed === 'function' && app.is_window_backed()) {
            if (typeof app.get_n_windows === 'function' && app.get_n_windows() <= 0) return '';
            if (typeof app.get_windows === 'function' && (app.get_windows()?.length ?? 0) <= 0) return '';
            if (typeof app.state === 'number' && app.state !== 2) return '';
        }
        return app.get_name?.() ?? '';
    },
    safeRemoveSource(id) {
        if (typeof id === 'number' && id > 0) {
            Compat.removedSources.push(id);
            try { GLib.Source.remove(id); } catch (_e) { /* already removed */ }
        }
        return 0;
    },
};

export function createMockDashItem(app, { x = 40, y = 0, width = 30, height = 32 } = {}) {
    const item = new MockActor();
    item.x = x;
    item.y = y;
    item.width = width;
    item.height = height;
    item.showLabelCalls = 0;
    item.showLabel = () => { item.showLabelCalls++; item.label.visible = true; };

    const label = new MockActor();
    label.visible = false;
    label.width = 120;
    label.x = x;
    item.label = label;

    const dot = new MockActor();
    dot.height = 4;
    dot.width = 20;

    const iconBin = new MockActor();
    const baseIcon = new MockActor();
    baseIcon._iconBin = iconBin;
    baseIcon.size = 20;
    baseIcon.setIconSize = function (s) { this.size = s; };
    baseIcon._createIconTextureCalls = 0;
    baseIcon._createIconTexture = function () {
        this._createIconTextureCalls++;
        const tex = new MockActor();
        this._iconBin.add_child(tex);
        return tex;
    };

    const child = new MockActor();
    child.app = app;
    child._dot = dot;
    child.icon = baseIcon;
    child.origActivateCalls = 0;
    child.activate = () => { child.origActivateCalls++; };
    child.launchAnimCount = 0;
    child.animateLaunch = () => { child.launchAnimCount++; };
    item.child = child;

    return item;
}

export function createMockApp(name, windows = [], { running = true, onActiveWorkspace = true } = {}) {
    const app = new SignalEmitter();
    app.state = running ? Shell.AppState.RUNNING : Shell.AppState.STOPPED;
    app.activateCalls = 0;
    app.openNewWindowCalls = 0;
    app.activatedWindows = [];
    app.get_name = () => name;
    app.get_windows = () => windows;
    app.is_on_workspace = () => onActiveWorkspace;
    app.can_open_new_window = () => true;
    app.activate = () => { app.activateCalls++; };
    app.open_new_window = () => { app.openNewWindowCalls++; };
    app.activate_window = (win) => { app.activatedWindows.push(win.get_id()); };
    return app;
}

export function createMockWindow(id, { focused = false, urgent = false, onWorkspace = true } = {}) {
    return {
        appears_focused: focused,
        demands_attention: urgent,
        minimizeCalls: 0,
        activateCalls: 0,
        get_id: () => id,
        is_override_redirect: () => false,
        is_attached_dialog: () => false,
        located_on_workspace: () => onWorkspace,
        has_focus: () => focused,
        can_minimize: () => true,
        minimize() { this.minimizeCalls++; },
        activate() { this.activateCalls++; },
    };
}
`);

    writeFile('compat.js', `export * from './mockRuntime.js';\nimport { Compat } from './mockRuntime.js';\nexport const { isActorDestroying, markActorTreeDestroying, guardDashItemDestroy, getDashBox, getDashContainer, getDashShowAppsIcon, showOverviewApps, getMonitorScale, getSafeAppName, safeRemoveSource } = Compat;\n`);
    writeFile('constants.js', `import { Constants } from './mockRuntime.js';\nexport const STATUS_AREA_ROLE = Constants.STATUS_AREA_ROLE;\n`);

    const subagentDir = GLib.path_get_dirname(GLib.path_get_dirname(
        Gio.File.new_for_uri(import.meta.url).get_path(),
    ));

    const rewritePanelModule = (filename) => {
        const srcPath = GLib.build_filenamev([subagentDir, 'panel', filename]);
        let src = readText(srcPath);
        src = src
            .replace("import Clutter from 'gi://Clutter';", "import { Clutter } from '../mockRuntime.js';")
            .replace("import GObject from 'gi://GObject';", "import { GObject } from '../mockRuntime.js';")
            .replace("import Shell from 'gi://Shell';", "import { Shell } from '../mockRuntime.js';")
            .replace("import * as Dash from 'resource:///org/gnome/shell/ui/dash.js';", "import { Dash } from '../mockRuntime.js';")
            .replace("import * as Main from 'resource:///org/gnome/shell/ui/main.js';", "import { Main } from '../mockRuntime.js';")
            .replace("import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';", "import { PanelMenu } from '../mockRuntime.js';");
        return writeFile(`panel/${filename}`, src);
    };

    rewritePanelModule('dashPanel.js');
    rewritePanelModule('dashButton.js');
    rewritePanelModule('dashPanelController.js');

    return {
        baseDir,
        cleanup() {
            const rmRecursive = (dirPath) => {
                const dir = Gio.File.new_for_path(dirPath);
                if (!dir.query_exists(null)) return;
                const en = dir.enumerate_children('standard::name,standard::type', Gio.FileQueryInfoFlags.NONE, null);
                let info = en.next_file(null);
                while (info) {
                    const childPath = GLib.build_filenamev([dirPath, info.get_name()]);
                    if (info.get_file_type() === Gio.FileType.DIRECTORY) {
                        rmRecursive(childPath);
                    } else {
                        Gio.File.new_for_path(childPath).delete(null);
                    }
                    info = en.next_file(null);
                }
                en.close(null);
                dir.delete(null);
            };
            rmRecursive(baseDir);
        },
    };
}

function installGlobalShellMock(SignalEmitter) {
    const activeWorkspace = { id: 1 };
    globalThis.global = {
        display: Object.assign(new SignalEmitter(), {
            focus_window: null,
            get_primary_monitor: () => 0,
        }),
        workspace_manager: Object.assign(new SignalEmitter(), {
            get_active_workspace: () => activeWorkspace,
        }),
        get_current_time: () => 12345,
    };
}

function flushIdleQueue() {
    const ctx = GLib.MainContext.default();
    let guard = 0;
    while (ctx.pending() && guard < 100) {
        ctx.iteration(false);
        guard++;
    }
}

async function main() {
    print('Running SA3 GJS ESM Unit Tests (T13–T19: 7 tests)...');
    const harness = createPanelTestHarness();

    try {
        const runtime = await import(Gio.File.new_for_path(GLib.build_filenamev([harness.baseDir, 'mockRuntime.js'])).get_uri());
        const dashPanelMod = await import(Gio.File.new_for_path(GLib.build_filenamev([harness.baseDir, 'panel/dashPanel.js'])).get_uri());
        const dashButtonMod = await import(Gio.File.new_for_path(GLib.build_filenamev([harness.baseDir, 'panel/dashButton.js'])).get_uri());
        const controllerMod = await import(Gio.File.new_for_path(GLib.build_filenamev([harness.baseDir, 'panel/dashPanelController.js'])).get_uri());

        installGlobalShellMock(runtime.SignalEmitter);

        // T13: Fix DIP-BUG-01 (upstream L269 this.app.activate() TypeError)
        await runTest('T13', 'DashPanel._onClicked() fix (DIP-BUG-01 multi-window overview & window cycling)', async () => {
            const settings = new MockSettings({ 'panel-cycle-windows': true, 'panel-click-changed': true });
            const panel = new dashPanelMod.DashPanel(settings);

            const w1 = runtime.createMockWindow(10, { focused: true });
            const w2 = runtime.createMockWindow(20, { focused: false });
            const app = runtime.createMockApp('Firefox', [w1, w2]);
            const item = runtime.createMockDashItem(app);
            panel._box.add_child(item);
            panel._box.emit('child-added', item);

            // Multi-window click while Overview is visible must call item.child.app.activate()
            runtime.Main.overview.visible = true;
            item.child.activate(1);
            assertEqual(app.activateCalls, 1, 'multi-window overview click calls app.activate()');
            assertEqual(runtime.Main.overview.visible, false, 'overview hides after click');

            // Multi-window click outside overview cycles to next window (id=20)
            item.child.activate(1);
            assertEqual(app.activatedWindows.length, 1, 'cycles to next window');
            assertEqual(app.activatedWindows[0], 20, 'activates window id 20');

            // Middle-click opens a new window
            item.child.activate(runtime.Clutter.BUTTON_MIDDLE);
            assertEqual(app.openNewWindowCalls, 1, 'middle-click calls open_new_window');

            panel.destroy();
        });

        // T14: Anti-signal-leak, zero _restart(), zero 500ms delay
        await runTest('T14', 'Anti-signal-leak (connectObject(..., item)), zero _restart(), & zero 500ms DashButton delay', async () => {
            assert(!('_restart' in dashPanelMod.DashPanel.prototype), 'DashPanel has no _restart()');
            assert(!('_restart' in dashButtonMod.DashButton.prototype), 'DashButton has no _restart()');
            assert(!('_restart' in controllerMod.DashPanelController.prototype), 'DashPanelController has no _restart()');

            const settings = new MockSettings({ 'panel-show-label': true, 'panel-dim-dot': true });

            // Normal post-startup: immediate DashPanel mount (0ms delay)
            runtime.Main.layoutManager._startingUp = false;
            const btnImmediate = new dashButtonMod.DashButton(settings);
            assert(btnImmediate.has_style_class_name('d2pd-panel-dash-button'), 'has .d2pd-panel-dash-button class');
            assert(btnImmediate.dashPanel !== null, 'mounts DashPanel immediately without 500ms delay');

            const app = runtime.createMockApp('Files', [runtime.createMockWindow(1)]);
            const item = runtime.createMockDashItem(app);
            btnImmediate.dashPanel._box.add_child(item);
            btnImmediate.dashPanel._box.emit('child-added', item);

            assert(app.connectionOwners().includes(item), 'app::notify::state uses item as owner');
            assert(item.label.connectionOwners().includes(item), 'label::notify::visible uses item as owner');

            btnImmediate.destroy();
            assertEqual(app.connectionCount(), 0, '0 app connections after destroy');
            assertEqual(item.label.connectionCount(), 0, '0 label connections after destroy');
            assertEqual(global.display.connectionCount(), 0, '0 global.display connections after destroy');
            assertEqual(global.workspace_manager.connectionCount(), 0, '0 workspace_manager connections after destroy');

            // Early destroy during _startingUp cancels 1-tick idle cleanly without orphan DashPanel
            runtime.Main.layoutManager._startingUp = true;
            const btnStartup = new dashButtonMod.DashButton(settings);
            assert(btnStartup.dashPanel === null, 'defers 1-tick idle while _startingUp');
            btnStartup.destroy();
            flushIdleQueue();
            assert(btnStartup.dashPanel === null, 'early destroy prevents orphan DashPanel');
            runtime.Main.layoutManager._startingUp = false;
        });

        // T15: Mutter 51.1 Clutter destroy guard across _box, _showAppsIcon, and _dashContainer
        await runTest('T15', 'Mutter 51.1 destroy guard covers _box items, _showAppsIcon, and _dashContainer', async () => {
            const settings = new MockSettings();
            const btn = new dashButtonMod.DashButton(settings);
            const panel = btn.dashPanel;
            const app = runtime.createMockApp('Terminal', [runtime.createMockWindow(7)]);
            const item = runtime.createMockDashItem(app);
            panel._box.add_child(item);
            panel._box.emit('child-added', item);

            assertEqual(item._d2pdDestroyGuarded, true, 'box item guarded');
            assertEqual(panel._showAppsIcon._d2pdDestroyGuarded, true, '_showAppsIcon guarded');

            // Live texture creation works before destroy
            item.child.icon._createIconTexture(20);
            assertEqual(item.child.icon._createIconTextureCalls, 1, 'live _createIconTexture runs');

            // Destroy marks entire tree + _showAppsIcon + _dashContainer and blocks re-entrant texture creation
            const container = panel._dashContainer;
            const showAppsIcon = panel._showAppsIcon;
            btn.destroy();

            assertEqual(item._d2pdDestroying, true, 'item marked destroying');
            assertEqual(showAppsIcon._d2pdDestroying, true, '_showAppsIcon marked destroying');
            assertEqual(container._d2pdDestroying, true, '_dashContainer marked destroying');

            item.child.icon._createIconTexture(20);
            showAppsIcon.icon._createIconTexture(20);
            assertEqual(item.child.icon._createIconTextureCalls, 1, 're-entrant item _createIconTexture blocked');
            assertEqual(showAppsIcon.icon._createIconTextureCalls, 0, 're-entrant showApps _createIconTexture blocked');
        });

        // T16: Visual/Behavior Parity & DashPanelController reactions
        await runTest('T16', 'Panel visual/behavior parity (auto-clear urgent, non-accum dot, label clamp, HC dim, controller)', async () => {
            const settings = new MockSettings({
                'panel-height': 24,
                'panel-icon-size': 48, // exceeds 24 - 4 = 20 -> must clamp to 20
                'panel-show-label': false,
                'panel-dim-dot': true,
                'panel-show-running': false,
                'customize-topbar': true,
                'topbar-border-thickness': 2,
            });
            const panel = new dashPanelMod.DashPanel(settings);
            assertEqual(panel.iconSize, 20, 'panel-icon-size defensively clamped to panelHeight - 4');

            const win = runtime.createMockWindow(3, { focused: false, urgent: true });
            const app = runtime.createMockApp('Chat', [win], { running: true, onActiveWorkspace: false });
            const item = runtime.createMockDashItem(app, { x: 1900, y: 0, width: 30, height: 24 });
            panel._box.add_child(item);
            panel._box.emit('child-added', item);

            // Urgent class added, then auto-cleared when window gains focus (DIP-BUG-03)
            panel._onWindowDemandsAttention();
            assert(item.child.has_style_class_name('d2pd-panel-demands-attention-app'), 'urgent class applied');
            win.appears_focused = true;
            win.demands_attention = false;
            panel._onFocusWindowChanged();
            assert(!item.child.has_style_class_name('d2pd-panel-demands-attention-app'), 'urgent auto-cleared on focus');

            // Non-accumulative dot height across repeated in-place style updates (DIP-BUG-07)
            const dotH1 = item.child._dot.height;
            panel.applyInPlaceUpdate('style');
            panel.applyInPlaceUpdate('style');
            assertEqual(item.child._dot.height, dotH1, 'dot height does not accumulate on repeated updates');

            // High-Contrast dim-dot uses opacity 217 + 50% width non-color cue (A11Y-04)
            panel.setHighContrast(true);
            assertEqual(item.child._dot.opacity, dashPanelMod.HC_INACTIVE_WORKSPACE_DOT_OPACITY, 'HC dim opacity = 217');
            assertEqual(item.child._dot.width, 10, 'HC inactive dot width = 50%');

            // Label suppressed when panel-show-label=false (DIP-BUG-08), then absolute + clamped when enabled
            item.showLabel();
            assertEqual(item.showLabelCalls, 0, 'showLabel suppressed when panel-show-label=false');
            settings.set_boolean('panel-show-label', true);
            panel.applyInPlaceUpdate('label');
            item.showLabel();
            assertEqual(item.showLabelCalls, 1, 'showLabel restored when panel-show-label=true');
            const clamped = dashPanelMod.computePanelLabelPosition({
                btnY: 0,
                btnH: 32,
                yOffset: 4,
                topbarBorderPx: 2,
                scaleFactor: 1,
                monitorX: 0,
                monitorWidth: 1920,
                labelWidth: 120,
                labelX: 1900,
            });
            assertEqual(clamped.y, 42, 'absolute label Y = btnY + btnH + yOffset + border + 4*scale');
            assertEqual(clamped.x, 1796, 'label X horizontally clamped within monitor right edge');
            panel.destroy();

            // DashPanelController delegates exclusively to injected PanelOwner & OverviewDashOwner
            const ownerCalls = [];
            const mockPanelOwner = {
                applyHeight: (en, h) => ownerCalls.push(['height', en, h]),
                applyScrollHandler: (en) => ownerCalls.push(['scroll', en]),
                applyActivitiesVisibility: (v) => ownerCalls.push(['activities', v]),
                applyDateMenuPosition: (v) => ownerCalls.push(['date', v]),
                mountPanelDash: (_btn, align, role) => ownerCalls.push(['mount', align, role]),
                unmountPanelDash: (role) => ownerCalls.push(['unmount', role]),
                restorePanelStripState: () => ownerCalls.push(['restore']),
            };
            const overviewCalls = [];
            const mockOverviewOwner = {
                requestSync: (reason) => overviewCalls.push(reason),
            };
            const ctrl = new controllerMod.DashPanelController({
                settings: new MockSettings({ 'panel-center-dash': false }),
                panelOwner: mockPanelOwner,
                overviewDashOwner: mockOverviewOwner,
            });
            ctrl.enable();
            assertEqual(ctrl.isEnabled, true, 'controller enabled');
            assert(ownerCalls.some((c) => c[0] === 'mount' && c[1] === 'left' && c[2] === 'dash2panel-dock-panel'), 'mounts via PanelOwner with canonical role');
            ctrl.relocate(true);
            assert(ownerCalls.some((c) => c[0] === 'mount' && c[1] === 'center'), 'relocates cleanly to center');
            ctrl.destroy();
            assertEqual(ctrl.isEnabled, false, 'controller disabled on destroy');
            assert(overviewCalls.includes('panel-disabled'), 'notifies OverviewDashOwner on disable');
        });

        // T17: preferences/keys.js & preferences/prefKeys.js
        await runTest('T17', 'preferences/keys.js (117 keys, 29 themed) & PrefKeys.withoutWriteback() anti-loop', async () => {
            assertEqual(schemaId, 'org.gnome.shell.extensions.dash2panel-dock', 'canonical schemaId');
            assertEqual(ALL_KEY_NAMES.length, 117, '117 keys in KEY_DEFINITIONS');
            assertEqual(THEMED_KEYS.length, 29, '29 themed keys');
            assertEqual(RUNNING_INDICATOR_OPTIONS[0], 'None', 'running-indicator-style index 0 is None');

            const settings = new MockSettings({ 'preferred-monitor': 1 });
            const pk = SettingsKeys({ _toRGBA: (rgba) => rgba });
            pk.connectSettings(settings);

            // Mock ComboRow for preferred-monitor that fires notify::selected when model replaced
            let selected = 1;
            const comboListeners = new Map();
            const mockCombo = {
                get_selected: () => selected,
                set_selected: (v) => {
                    selected = v;
                    for (const cb of comboListeners.values()) cb(mockCombo);
                },
                connect: (_sig, cb) => {
                    comboListeners.set(1, cb);
                    return 1;
                },
                disconnect: (id) => comboListeners.delete(id),
            };

            pk.connectWidget('preferred-monitor', mockCombo);
            settings.writeLog.length = 0;

            // Model reset inside withoutWriteback() must NOT write 0 back to GSettings (B-32)
            pk.withoutWriteback(() => mockCombo.set_selected(0));
            assertEqual(settings.writeLog.length, 0, 'withoutWriteback suppresses GSettings writeback');

            // User selection outside withoutWriteback DOES write to GSettings
            mockCombo.set_selected(2);
            assertEqual(settings.get_int('preferred-monitor'), 2, 'user selection writes to GSettings');

            // SpinRow and ColorDialogButton (notify::rgba) support
            pk.setValue('panel-height', 36);
            assertEqual(settings.get_int('panel-height'), 36, 'spin key writes integer');
            pk.setValue('background-color', [0.1, 0.2, 0.3, 0.8]);
            assertEqual(settings.get_value('background-color').deepUnpack()[3], 0.8, 'color key writes (dddd)');

            pk.disconnectAll();
            assertEqual(settings.listenerCount, 0, '0 settings listeners after disconnectAll');
            assertEqual(comboListeners.size, 0, '0 widget listeners after disconnectAll');
        });

        // T18: ConflictBannerController 5 states & priority S3 > S1 > S2 > S4 > S5
        await runTest('T18', 'ConflictBannerController 5 states, S3 > S1 > S2 > S4 > S5 priority, & 1-click actions', async () => {
            assertEqual(CONFLICT_PRIORITY.join('>'), 'S3>S1>S2>S4>S5', 'priority order');

            // S3 beats S5 even when legacyDetected is true
            const s3 = evaluateConflictState({
                dockEnabled: false,
                panelEnabled: false,
                dockLocation: 3,
                panelMode: true,
                overviewDashVisibility: 1,
                migrationState: '',
                legacyDetected: true,
            }, 'dock');
            assertEqual(s3?.id, 'S3', 'S3 takes top priority on dock');

            // S1 beats S4 on top-panel
            const s1 = evaluateConflictState({
                dockEnabled: true,
                panelEnabled: true,
                dockLocation: 3,
                panelMode: true,
                overviewDashVisibility: 2,
                migrationState: '',
                legacyDetected: true,
            }, 'top-panel');
            assertEqual(s1?.id, 'S1', 'S1 takes priority over S4');

            // S2 when TOP and !panel-mode
            const s2 = evaluateConflictState({
                dockEnabled: true,
                panelEnabled: true,
                dockLocation: 3,
                panelMode: false,
                overviewDashVisibility: 0,
                migrationState: '',
                legacyDetected: false,
            }, 'dock');
            assertEqual(s2?.id, 'S2', 'S2 active for floating Top dock');

            // S4 active on top-panel only
            const s4Top = evaluateConflictState({
                dockEnabled: true,
                panelEnabled: true,
                dockLocation: 0,
                panelMode: false,
                overviewDashVisibility: 1,
                migrationState: '',
                legacyDetected: false,
            }, 'top-panel');
            assertEqual(s4Top?.id, 'S4', 'S4 active on top-panel');

            // S5 active on dock & advanced when migration-state is empty
            const s5 = evaluateConflictState({
                dockEnabled: true,
                panelEnabled: true,
                dockLocation: 0,
                panelMode: false,
                overviewDashVisibility: 0,
                migrationState: '',
                legacyDetected: true,
            }, 'advanced');
            assertEqual(s5?.id, 'S5', 'S5 active on advanced');

            // Live controller + 1-click action + toast + announce + destroy cleanup
            const settings = new MockSettings({ 'dock-location': 3, 'panel-mode': true });
            const toasts = [];
            const announcements = [];
            const mockWindow = {
                add_toast: (t) => toasts.push(t),
                announce: (msg) => announcements.push(msg),
                set_visible_page_name: () => {},
            };
            const bannerHandlers = new Map();
            const mockBanner = {
                revealed: false,
                title: '',
                buttonLabel: '',
                set_revealed(v) { this.revealed = v; },
                set_title(t) { this.title = t; },
                set_button_label(l) { this.buttonLabel = l; },
                connect: (_sig, cb) => { bannerHandlers.set(1, cb); return 1; },
                disconnect: (id) => bannerHandlers.delete(id),
                click() { for (const cb of bannerHandlers.values()) cb(); },
            };

            const ctrl = new ConflictBannerController({ settings, window: mockWindow });
            ctrl.registerBanner('dock', mockBanner);
            assertEqual(mockBanner.revealed, true, 'S1 banner revealed');
            mockBanner.click();
            assertEqual(settings.get_int('dock-location'), 0, '1-click CTA moves Dock to Bottom');
            assertEqual(mockBanner.revealed, false, 'banner hides after resolution');
            assertEqual(toasts.length, 1, 'toast displayed');

            ctrl.destroy();
            assertEqual(settings.listenerCount, 0, '0 settings listeners after banner destroy');
            assertEqual(bannerHandlers.size, 0, '0 banner handlers after destroy');
        });

        // T19: preferences/migration.js & preferences/themePresets.js
        await runTest('T19', 'migration.js dconf parser/mapper & themePresets.js 29-key loader + corrupt JSON guard', async () => {
            const dipDump = `[/]\nicon-size=99\npanel-height=10\nbutton-margin=25\nshow-running=false\nshow-dash=true\nmove-date=false\n`;
            const parsedDip = parseDconfDump(dipDump);
            const mappedDip = mapDashInPanelEntries(parsedDip);
            assertEqual(mappedDip['panel-icon-size'], 56, 'dash-in-panel icon-size clamped to 56');
            assertEqual(mappedDip['panel-height'], 16, 'dash-in-panel panel-height clamped to 16');
            assertEqual(mappedDip['panel-button-margin'], 20, 'dash-in-panel button-margin clamped to 20');
            assertEqual(mappedDip['panel-show-running'], false, 'boolean panel-show-running mapped');
            assertEqual(mappedDip['panel-enabled'], true, 'panel-enabled set true');
            assertEqual(mappedDip['overview-dash-visibility'], 0, 'overview-dash-visibility synced to Auto when show-dash=true');

            const d2dlDump = `[/]\nicon-size=0.45\nautohide-dash=false\nmsg-to-ext='ignored'\nmonitor-count=3\n`;
            const mappedD2dl = mapDash2DockLiteEntries(parseDconfDump(d2dlDump));
            assertEqual(mappedD2dl['icon-size'], 0.45, 'dash2dock-lite double icon-size preserved');
            assertEqual(mappedD2dl['autohide-dash'], false, 'dash2dock-lite autohide-dash preserved');
            assert(!('msg-to-ext' in mappedD2dl), 'transient msg-to-ext skipped');
            assert(!('monitor-count' in mappedD2dl), 'transient monitor-count skipped');

            const settings = new MockSettings();
            const res = applyMigrationPlan(settings, { ...mappedD2dl, ...mappedDip }, {
                sources: ['dash2dock-lite', 'dash-in-panel'],
                timestamp: '2026-12-06T17:00:00.000Z',
            });
            assert(res.appliedCount >= 8, 'applied mapped keys to unified settings');
            assertEqual(
                settings.get_string('migration-state'),
                buildMigrationStateJson(['dash2dock-lite', 'dash-in-panel'], '2026-12-06T17:00:00.000Z'),
                'migration-state JSON stamp matches',
            );

            // themePresets.js validates shipped themes/{dark,light,liquid-glass}.json directly + handles corrupt JSON
            const repoRoot = GLib.path_get_dirname(GLib.path_get_dirname(
                Gio.File.new_for_uri(import.meta.url).get_path(),
            ));
            const darkPath = GLib.build_filenamev([repoRoot, 'themes', 'dark.json']);
            const lightPath = GLib.build_filenamev([repoRoot, 'themes', 'light.json']);
            const liquidGlassPath = GLib.build_filenamev([repoRoot, 'themes', 'liquid-glass.json']);
            const [, darkBytes] = Gio.File.new_for_path(darkPath).load_contents(null);
            const [, lightBytes] = Gio.File.new_for_path(lightPath).load_contents(null);
            const [, liquidGlassBytes] = Gio.File.new_for_path(liquidGlassPath).load_contents(null);
            const darkJsonText = new TextDecoder().decode(darkBytes);
            const lightJsonText = new TextDecoder().decode(lightBytes);
            const liquidGlassJsonText = new TextDecoder().decode(liquidGlassBytes);

            const darkParsed = parseThemePresetJson(darkJsonText, 'Dark');
            const lightParsed = parseThemePresetJson(lightJsonText, 'Light');
            const liquidGlassParsed = parseThemePresetJson(liquidGlassJsonText, 'Liquid Glass');
            assertEqual(darkParsed.keyCount, 29, 'Dark preset parses 29/29 themed keys');
            assertEqual(lightParsed.keyCount, 29, 'Light preset parses 29/29 themed keys');
            assertEqual(liquidGlassParsed.keyCount, 29, 'Liquid Glass preset parses 29/29 themed keys');
            assertEqual(liquidGlassParsed.values['customize-topbar'], false, 'Liquid Glass preset is dock-only (customize-topbar=false)');
            assertEqual(liquidGlassParsed.values['blur-background'], true, 'Liquid Glass preset enables blur-background');

            const pk = SettingsKeys({ _toRGBA: (rgba) => rgba });
            const applied = applyPresetToSettings(settings, pk, darkParsed);
            assertEqual(applied, 29, 'applyPresetToSettings writes 29 themed keys');

            const exported = JSON.parse(serializeCurrentTheme(settings, 'Exported'));
            assertEqual(exported.meta.title, 'Exported', 'serializeCurrentTheme sets meta.title');

            // Corrupt JSON resilience test in temp themes dir
            const tmpThemes = GLib.build_filenamev([harness.baseDir, 'bad-themes']);
            GLib.mkdir_with_parents(tmpThemes, 0o700);
            Gio.File.new_for_path(GLib.build_filenamev([tmpThemes, 'dark.json'])).replace_contents(
                new TextEncoder().encode(darkJsonText),
                null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null,
            );
            Gio.File.new_for_path(GLib.build_filenamev([tmpThemes, 'corrupt.json'])).replace_contents(
                new TextEncoder().encode('{ not valid json'),
                null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null,
            );
            const dirRes = loadPresetsFromDirectory(tmpThemes);
            assertEqual(dirRes.presets.length, 1, 'valid Dark preset still loads despite corrupt file');
            assertEqual(dirRes.errors.length, 1, 'corrupt preset reported cleanly in errors[]');
        });
    } finally {
        harness.cleanup();
    }

    const total = passedTests + failedTests;
    print(`SA3 GJS Unit Tests Summary: ${passedTests}/${total} tests PASSED (${failedTests} failed)`);
    System.exit(failedTests ? 1 : 0);
}

await main();
