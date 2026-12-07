/*
 * Dash2Panel Dock — Unified GNOME Shell Extension Orchestrator
 *
 * Derived from:
 *   - dash2dock-lite, Copyright (C) 2022-2026 icedman
 *   - dash-in-panel,  Copyright (C) 2026 @fthx
 * Unified and modified 2026 by vxxuz for dash2panel-dock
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

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Fav from 'resource:///org/gnome/shell/ui/appFavorites.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

import St from 'gi://St';
import Shell from 'gi://Shell';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {
  CONFIG_DIR_NAME,
  DOCK_LOCATIONS,
  DockPosition,
  LOG_PREFIX,
  OverviewDashMode,
} from './constants.js';
import * as Compat from './compat.js';
import { Timer } from './timer.js';
import { WindowTracker } from './windowTracker.js';
import { loadFile } from './utils.js';
import { probe, applySmokeSettings, live } from './probe.js';
import { runTests } from './diagnostics.js';
import { OverviewDashOwner } from './core/overviewDashOwner.js';
import { PanelOwner } from './core/panelOwner.js';
import { TopbarStyleManager } from './core/topbarStyleManager.js';
import { ACTION_ORDER, getReactionsForKey } from './core/reactions.js';
import { Dock } from './dock/dock.js';
import { Services } from './dock/services.js';
import { Integrations } from './dock/integrations.js';
import { Style } from './dock/style.js';
import { DashPanelController } from './panel/dashPanelController.js';
import { schemaId, SettingsKeys } from './preferences/keys.js';

const LOOP_TIMER_MS = 3500;
const HI_TIMER_BASE_MS = 15;
const HI_TIMER_STEP_MS = 15;
const LO_TIMER_MS = 100;
const SERVICES_UPDATE_INTERVAL = 2500;
const ANIM_ICON_QUALITY = 2.0;
const STARTUP_DEFER_MS = 250;

const COMPIZ_MAGIC_LAMP_UUID =
  'compiz-alike-magic-lamp-effect@hermes83.github.com';
const BMS_UUID_PREFIX = 'blur-my-shell@';

const PANEL_ACTIONS = new Set([
  'panel_height',
  'panel_slots',
  'panel_position',
  'panel_scroll',
  'panel_show_apps',
  'panel_visibility',
  'panel_dim_dot',
  'panel_label',
  'panel_behavior',
  'panel_style',
]);

export default class Dash2PanelDockExtension extends Extension {
  enable() {
    this._enabled = true;
    this._inOverview = Boolean(Main.overview?.visible);
    this._wasStartingUp = Boolean(Main.layoutManager?._startingUp);
    this._reducedMotion = false;
    this._highContrast = false;
    this._config = {};
    this.simulated_pointer = null;
    this._userStyleFile = null;
    this.icon_map = {};
    this.icon_map_cache = {};
    this.app_map = {};
    this.app_map_cache = {};

    this._reactionIdleId = 0;
    this._pendingReactions = new Set();
    this._startupSeq = null;
    this._startupRefreshSeq = null;
    this._multiMonitorSeq = null;
    this._debounceStyleSeq = null;
    this._iconSpacingDebounceSeq = null;
    this._servicesLoopSeq = null;
    this._lastServicesUpdate = 0;

    if (!this.uuid) {
      this.uuid = GLib.get_user_name();
    }

    // 1. Initialize tri-resolution cooperative timers (_loTimer = 100ms per P1-02)
    this._timer = new Timer('loop timer');
    this._timer.initialize(LOOP_TIMER_MS);

    this._hiTimer = new Timer('hi-res timer');
    this._hiTimer.initialize(HI_TIMER_BASE_MS);

    this._loTimer = new Timer('lo-res timer');
    this._loTimer.initialize(LO_TIMER_MS);

    // 2. Core infrastructure & single-owner Shell boundaries
    this.docks = [];
    this.dock = null;
    this.listeners = [];
    this.services = null;
    this.integrations = null;
    this._panelController = null;
    this._dockSurfaceActive = false;
    this._panelSurfaceActive = false;

    this.windowTracker = new WindowTracker(() => this.checkHide());
    this.scale = 1.0;
    this.icon_size = 0;
    this.icon_quality = ANIM_ICON_QUALITY;
    this.computed_border_radius = 20;
    this._style = new Style();
    this.icon_theme = St.IconTheme.new();

    this._overviewDashOwner = new OverviewDashOwner({
      getDash: () => Main.overview?.dash ?? null,
      getConfig: () => this._getOverviewDashConfig(),
    });

    this._panelOwner = new PanelOwner({
      getPanel: () => Main.panel ?? null,
      getSessionMode: () => Main.sessionMode ?? null,
      getWm: () => Main.wm ?? null,
      getLayoutManager: () => Main.layoutManager ?? null,
      getPrimaryMonitorIndex: () =>
        global.display?.get_primary_monitor?.() ??
        Main.layoutManager?.primaryIndex ??
        0,
      getMonitorScale: (idx) => Compat.getMonitorScale(idx),
      onHeightChanged: () => this._onPanelHeightChanged(),
    });

    this._topbarStyleManager = new TopbarStyleManager({
      getPanel: () => Main.panel ?? null,
      style: this._style,
      shellMajorVersion: Compat.getShellMajorVersion(),
    });

    // 3. Capture Shell snapshots BEFORE any mutation
    this._overviewDashOwner.captureSnapshot();
    this._panelOwner.captureSnapshot();

    // 4. Load settings, smoke overrides, accessibility observers & async user config
    this._enableSettings();
    applySmokeSettings(this._settings);
    this._clearPendingReactions();

    if (!this._settingsKeys.getValue('animate-icons')) {
      this._settingsKeys.setValue('animate-icons', true);
    }

    this._loadConfig().catch((err) => {
      console.error(`${LOG_PREFIX} loadConfig`, err);
    });

    // 5. Apply initial single-owner Shell policies & runtime stylesheet
    this._syncSystemA11yClasses();
    this._overviewDashOwner.sync(this._getOverviewDashConfig());
    this._updateAnimationFPS();
    this._updateShrink();
    this._updateIconResolution();
    this._updateStyle();
    this._topbarStyleManager.syncOverviewState(this._inOverview, this);

    // 6. Activate Dock background subsystems conditionally when dock-enabled=true
    if (this.dock_enabled) {
      this._ensureDockInfrastructure();
      this._updateBlurredBackground();
    }

    this._addEvents();
    this.queryDisplay();

    this._startupSeq = this._loTimer.runOnce(() => {
      this._startupSeq = null;
      this.startUp();
    }, STARTUP_DEFER_MS);
    if (this.debug_log || GLib.getenv('D2PD_PROBE') === '1') {
      console.log('dash2panel-dock enabled');
    }
  }

  startUp() {
    if (!this._enabled) return;

    if (this.dock_enabled) {
      this._activateDockSurface();
    }

    if (this.panel_enabled) {
      this._activatePanelSurface();
    } else {
      this._panelOwner?.restorePanelLayoutOnly();
    }

    this._overviewDashOwner?.sync(this._getOverviewDashConfig());
    probe(this, 'after-enable');
  }

  disable() {
    const probeTimers = {
      loop: this._timer,
      hi: this._hiTimer,
      lo: this._loTimer,
    };

    this._enabled = false;
    this._clearPendingReactions();
    this._cancelTrackedTimerHandles();

    this._timer?.shutdown();
    this._hiTimer?.shutdown();
    this._loTimer?.shutdown();
    this._diagnosticTimer?.shutdown();

    this._removeEvents();
    this._disableSettings();

    this._deactivatePanelSurface({ restoreLayout: false });

    this._updateShrink(true);
    this._updateAutohide(true);
    this.destroyDocks();
    this._dockSurfaceActive = false;

    this.windowTracker?.destroy();
    this.windowTracker = null;

    this.integrations?.releaseBms?.();
    this.integrations?.releaseCompiz?.();
    this.integrations?.disable?.();
    this.integrations = null;

    this.services?.disable?.();
    this.services = null;
    this._lastServicesUpdate = 0;

    this._topbarStyleManager?.destroy();
    this._topbarStyleManager = null;

    this._style?.unloadAll();
    this._style = null;

    this._unloadConfig();
    this.icon_theme = null;

    this._panelOwner?.restore();
    this._panelOwner = null;

    this._overviewDashOwner?.restore();
    this._overviewDashOwner = null;

    this._timer = null;
    this._hiTimer = null;
    this._loTimer = null;
    this._diagnosticTimer = null;

    probe(this, 'after-disable', probeTimers);
    if (this.debug_log || GLib.getenv('D2PD_PROBE') === '1') {
      console.log('dash2panel-dock disabled');
    }
  }

  _ensureDockInfrastructure() {
    if (!this.integrations) {
      this.integrations = new Integrations();
      this.integrations.extension = this;
      this.integrations.enable();
    }

    if (!this.services) {
      this.services = new Services();
      this.services.extension = this;
      this.services.setupFolderIcons();
      this.services.enable();
      this._lastServicesUpdate = 0;
      this._onCheckServices();
    }

    if (!this._servicesLoopSeq && this._timer) {
      this._servicesLoopSeq = this._timer.runLoop(
        () => {
          this._onCheckServices();
        },
        SERVICES_UPDATE_INTERVAL,
        'services'
      );
    }
  }

  _activateDockSurface() {
    if (!this._enabled) return;
    this._ensureDockInfrastructure();
    this._dockSurfaceActive = true;
    this._updateAnimationFPS();
    this._updateShrink();
    this._updateIconResolution();
    this._updateStyle();
    this.createTheDocks();

    if (this._startupRefreshSeq) {
      this._loTimer?.cancel(this._startupRefreshSeq);
      this._startupRefreshSeq = null;
    }

    if (this._loTimer) {
      this._startupRefreshSeq = this._loTimer.runOnce(() => {
        this._startupRefreshSeq = null;
        if (!this._enabled || !this.dock_enabled) return;
        this._updateWidgetStyle();
        this.animate({ refresh: true });
        this.docks.forEach((dock) => {
          dock._beginAnimation();
          dock._debounceEndAnimation();
        });
      }, 10);
    }

    this.integrations?.hookBms?.(true);
    this.integrations?.hookCompiz?.(true);
  }

  _deactivateDockSurface() {
    if (this._multiMonitorSeq) {
      this._loTimer?.cancel(this._multiMonitorSeq);
      this._multiMonitorSeq = null;
    }
    if (this._startupRefreshSeq) {
      this._loTimer?.cancel(this._startupRefreshSeq);
      this._startupRefreshSeq = null;
    }
    if (this._servicesLoopSeq) {
      this._timer?.cancel(this._servicesLoopSeq);
      this._servicesLoopSeq = null;
    }

    this.integrations?.releaseBms?.();
    this.integrations?.releaseCompiz?.();
    this.destroyDocks();
    this.windowTracker?.clear();

    this.services?.disable?.();
    this.services = null;
    this._lastServicesUpdate = 0;

    this.integrations?.disable?.();
    this.integrations = null;

    this._dockSurfaceActive = false;
    this._updateStyle();
  }

  _activatePanelSurface() {
    if (!this._enabled) return;
    const wasActive = this._panelSurfaceActive;
    if (!this._panelController) {
      this._panelController = new DashPanelController({
        extension: this,
        settings: this._settings,
        panelOwner: this._panelOwner,
        overviewDashOwner: this._overviewDashOwner,
      });
    }
    this._panelOwner?.applyBaseTopbarConfig(this);
    this._panelController.enable();
    this._panelController.setHighContrast?.(this._highContrast);
    this._panelController.setReducedMotion?.(this._reducedMotion);
    this._panelSurfaceActive = true;
    if (!wasActive) {
      live('panelDash', 1);
    }
  }

  _deactivatePanelSurface({ restoreLayout = true } = {}) {
    const wasActive = this._panelSurfaceActive;
    if (this._panelController) {
      try {
        this._panelController.disable();
      } catch (err) {
        console.error(`${LOG_PREFIX} DashPanelController disable`, err);
      }
      this._panelController = null;
    }

    this._panelSurfaceActive = false;
    if (wasActive) {
      live('panelDash', -1);
    }
    if (restoreLayout) {
      this._panelOwner?.restorePanelLayoutOnly();
    }
  }

  createDock() {
    const dock = new Dock({ extension: this });
    dock.extension = this;
    dock.opacity = 0;
    dock.dock();
    this.dock = dock;
    this.docks.push(dock);
    this.listeners = this.services ? [this.services, ...this.docks] : [...this.docks];
    this._monitorIndex = 0;
    return dock;
  }

  createTheDocks() {
    if (!this.dock_enabled) return;
    this.docks = this.docks ?? [];

    const monitors = Main.layoutManager?.monitors ?? [];
    if (this._config?.docks) {
      const count = this._config.docks.length;
      if (count !== this.docks.length) {
        this.destroyDocks();
      }
      this._config.docks.forEach((dc) => {
        let index = -1;
        const dcMonitor = dc.monitor ?? {};
        for (let i = 0; i < monitors.length; i++) {
          const monitor = monitors[i];
          if (monitor.x === dcMonitor.x && monitor.y === dcMonitor.y) {
            index = monitor.index;
            break;
          }
        }
        if (index !== -1) {
          const dock = this.createDock();
          dock._monitorIndex = index;
          dock._config = dc;
        }
      });
      return;
    }

    if (monitors.length === 1 || this.multi_monitor_preference === 0) {
      if (this.docks.length > 1) {
        this.destroyDocks();
      }
      if (this.docks.length === 0) {
        this.createDock();
      }
      return;
    }

    if (monitors.length > 0 && this.multi_monitor_preference === 1) {
      const count = monitors.length;
      if (this.docks.length === count) {
        return;
      }
      this.destroyDocks();

      for (let i = 0; i < count; i++) {
        const dock = this.createDock();
        dock._monitorIndex = i;
      }
    }
  }

  destroyDocks() {
    (this.docks ?? []).forEach((dock) => {
      try {
        dock.destroy();
      } catch (err) {
        console.error(`${LOG_PREFIX} destroyDocks`, err);
      }
    });
    this.dock = null;
    this.docks = [];
    this.listeners = [];
  }

  recreateAllDocks() {
    if (!this.dock_enabled) return;
    this.docks.forEach((dock) => {
      dock.recreateDash();
      dock._beginAnimation();
      dock._debounceEndAnimation();
    });
  }

  animate(settings = {}) {
    if (!this.dock_enabled || !this.docks?.length) return;
    this.docks.forEach((dock) => {
      if (settings.preview) {
        dock.preview();
      }
      if (settings.refresh) {
        dock._icons = null;
        dock._needsLayout = true;
        dock.relayout(true);
      }
      dock._beginAnimation();
    });
  }

  checkHide() {
    if (!this.dock_enabled || !this.docks?.length) return;
    this.docks.forEach((dock) => {
      dock.autohider?._debounceCheckHide?.();
    });
  }

  _autohiders() {
    return (this.docks ?? []).map((dock) => dock.autohider).filter(Boolean);
  }

  queryDisplay(currentMonitorIndex) {
    const monitors = Main.layoutManager?.monitors ?? [];
    if (monitors.length > 0 && this.multi_monitor_preference > 0) {
      return currentMonitorIndex;
    }

    const primaryIndex = Main.layoutManager?.primaryIndex ?? 0;
    let idx = this.preferred_monitor || 0;
    if (idx === 0) {
      idx = primaryIndex;
    } else if (idx === primaryIndex) {
      idx = 0;
    }

    if (!monitors[idx]) {
      idx = primaryIndex;
    }

    return idx;
  }

  _queryDisplay(currentMonitorIndex) {
    return this.queryDisplay(currentMonitorIndex);
  }

  getTopEdgeInset(monitorIndex, dockPosition) {
    const monitors = Main.layoutManager?.monitors ?? [];
    const monitor = monitors[monitorIndex] ?? Main.layoutManager?.primaryMonitor ?? null;
    if (!this._panelOwner) return 0;
    return this._panelOwner.computeTopEdgeInsetForMonitor(
      monitor,
      dockPosition
    );
  }

  getDockBorderStyle(dockPosition) {
    if (!this._topbarStyleManager) return '';
    return this._topbarStyleManager.computeDockBorderStyle(this, dockPosition);
  }

  getEffectiveTopbarBorderPx(scaleFactor = 1) {
    if (!this._topbarStyleManager) return 0;
    return this._topbarStyleManager.getEffectiveTopbarBorderPx(
      this,
      scaleFactor
    );
  }

  get _backgroundStyle() {
    const primaryPos =
      DOCK_LOCATIONS[this.dock_location ?? 0] ?? DockPosition.BOTTOM;
    return this.getDockBorderStyle(primaryPos);
  }

  get backgroundStyle() {
    return this._backgroundStyle;
  }

  get isPanelDashMounted() {
    return Boolean(
      this._panelController?.isMounted?.() ||
        this._panelOwner?.isStatusAreaMounted?.()
    );
  }

  get inOverview() {
    return Boolean(this._inOverview);
  }

  get reduced_motion() {
    return Boolean(this._reducedMotion);
  }

  get topbarStyleManager() {
    return this._topbarStyleManager;
  }

  async _loadConfig() {
    this._config = {};
    const configDir = GLib.build_filenamev([
      GLib.get_user_config_dir(),
      CONFIG_DIR_NAME,
    ]);

    const configFile = Gio.File.new_for_path(
      GLib.build_filenamev([configDir, 'config.json'])
    );
    if (configFile.query_exists(null)) {
      try {
        const contents = await loadFile(configFile);
        if (!this._enabled) return;
        this._config = JSON.parse(contents);
      } catch (err) {
        console.error(`${LOG_PREFIX} loadConfig config.json`, err);
      }

      if (!this._enabled) return;

      let iconSize = this._config['icon-size'] ?? 0;
      if (typeof iconSize === 'string') {
        iconSize = Number.parseInt(iconSize, 10);
      }
      this._config.icon_size = iconSize > 0 ? iconSize : null;

      let speedUp = this._config['speed-up'] ?? 1;
      if (typeof speedUp === 'string') {
        speedUp = Number.parseFloat(speedUp);
      }
      if (!Number.isFinite(speedUp) || speedUp < 0.5) {
        speedUp = 0.5;
      } else if (speedUp > 4) {
        speedUp = 4;
      }
      this._config.speed_up = speedUp;
    }

    const iconsFile = Gio.File.new_for_path(
      GLib.build_filenamev([configDir, 'icons.json'])
    );
    if (iconsFile.query_exists(null)) {
      try {
        const contents = await loadFile(iconsFile);
        if (!this._enabled) return;
        const json = JSON.parse(contents);
        this._loadSvgIconMap(configDir, json.icons, 'icon_map', 'icon_map_cache');
        this._loadSvgIconMap(configDir, json.apps, 'app_map', 'app_map_cache');
      } catch (err) {
        console.error(`${LOG_PREFIX} loadConfig icons.json`, err);
      }
    }

    if (!this._enabled) return;

    const styleFile = Gio.File.new_for_path(
      GLib.build_filenamev([configDir, 'style.css'])
    );
    if (styleFile.query_exists(null)) {
      try {
        const ctx = St.ThemeContext.get_for_stage(global.stage);
        const theme = ctx?.get_theme();
        if (theme) {
          theme.load_stylesheet(styleFile);
          this._userStyleFile = styleFile;
        }
      } catch (err) {
        console.error(`${LOG_PREFIX} loadConfig style.css`, err);
      }
    }
  }

  _loadSvgIconMap(configDir, sourceMap, mapProp, cacheProp) {
    if (!sourceMap || typeof sourceMap !== 'object') return;
    this[mapProp] = sourceMap;
    this[cacheProp] = {};
    for (const key of Object.keys(sourceMap)) {
      const relPath = sourceMap[key];
      if (typeof relPath === 'string' && relPath.toLowerCase().endsWith('.svg')) {
        const file = Gio.File.new_for_path(
          GLib.build_filenamev([configDir, relPath])
        );
        if (file.query_exists(null)) {
          this[cacheProp][key] = new Gio.FileIcon({ file });
        }
      }
    }
  }

  _unloadConfig() {
    this.icon_map = {};
    this.icon_map_cache = {};
    this.app_map = {};
    this.app_map_cache = {};

    if (this._userStyleFile) {
      try {
        const ctx = St.ThemeContext.get_for_stage(global.stage);
        const theme = ctx?.get_theme();
        theme?.unload_stylesheet(this._userStyleFile);
      } catch (err) {
        console.error(`${LOG_PREFIX} unloadConfig style.css`, err);
      }
      this._userStyleFile = null;
    }
  }

  _enableSettings() {
    this._reactionIdleId = 0;
    this._pendingReactions = new Set();

    try {
      this._interfaceSettings = new Gio.Settings({
        schema_id: 'org.gnome.desktop.interface',
      });
      this._reducedMotion = !this._interfaceSettings.get_boolean(
        'enable-animations'
      );
      this._interfaceSettings.connectObject(
        'changed::color-scheme',
        () => {
          this._updateStyle();
          if (this.dock_enabled) {
            this._updateWidgetStyle();
          }
        },
        'changed::enable-animations',
        () => {
          this._reducedMotion = !this._interfaceSettings.get_boolean(
            'enable-animations'
          );
          this._syncSystemA11yClasses();
          this._panelController?.setReducedMotion?.(this._reducedMotion);
          if (this.dock_enabled) {
            this.animate();
          }
        },
        this
      );
    } catch (err) {
      console.error(`${LOG_PREFIX} interface settings`, err);
      this._interfaceSettings = null;
    }

    try {
      this._a11ySettings = new Gio.Settings({
        schema_id: 'org.gnome.desktop.a11y.interface',
      });
      this._highContrast = this._a11ySettings.get_boolean('high-contrast');
      this._a11ySettings.connectObject(
        'changed::high-contrast',
        () => {
          this._highContrast = this._a11ySettings.get_boolean('high-contrast');
          this._syncSystemA11yClasses();
          if (this.panel_enabled) {
            this._panelController?.setHighContrast?.(this._highContrast);
            this._panelController?.applyReaction?.('panel_dim_dot');
          }
        },
        this
      );
    } catch (_err) {
      this._a11ySettings = null;
    }

    this._settings = this.getSettings(schemaId);
    this._settingsKeys = SettingsKeys();

    this._settingsKeys.connectSettings(this._settings, (name, value) => {
      const propName = name.replace(/-/g, '_');
      this[propName] = value;

      if (name === 'msg-to-ext') {
        this._handleCommandMessage(value);
        return;
      }

      const actions = getReactionsForKey(name);
      if (actions.length > 0) {
        this._queueReactions(actions);
      }
    });

    for (const keyName of Object.keys(this._settingsKeys._keys)) {
      const key = this._settingsKeys.getKey(keyName);
      const propName = keyName.replace(/-/g, '_');
      this[propName] = key.value;
      if (key.options) {
        this[`${propName}_options`] = key.options;
      }
    }
  }

  _handleCommandMessage(value) {
    if (typeof value !== 'string' || value.length === 0) return;

    const commands = {
      'run-diagnostics': () => this.runDiagnostics(),
      'dump-timers': () => this.dumpTimers(),
      'dump-owners': () => this.dumpOwners(),
    };
    const handler = commands[value];
    if (handler) {
      try {
        handler();
      } catch (err) {
        console.error(`${LOG_PREFIX} msg-to-ext ${value}`, err);
      }
    } else {
      console.warn(`${LOG_PREFIX} unknown command`, value);
    }

    try {
      this._settings?.set_string('msg-to-ext', '');
    } catch (err) {
      console.error(`${LOG_PREFIX} reset msg-to-ext`, err);
    }
  }

  _queueReactions(actions) {
    if (!this._enabled || !actions || actions.length === 0) return;
    if (!this._pendingReactions) {
      this._pendingReactions = new Set();
    }
    for (const action of actions) {
      this._pendingReactions.add(action);
    }
    if (!this._reactionIdleId) {
      this._reactionIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
        this._flushReactions();
        return GLib.SOURCE_REMOVE;
      });
    }
  }

  _clearPendingReactions() {
    this._reactionIdleId = Compat.safeRemoveSource(this._reactionIdleId);
    this._pendingReactions?.clear();
  }

  _dispatchPanelAction(action) {
    if (!this.panel_enabled) return;
    if (typeof this._panelController?.applyReaction === 'function') {
      this._panelController.applyReaction(action);
      return;
    }
    if (typeof this._panelController?.applyAction === 'function') {
      this._panelController.applyAction(action);
      return;
    }
    if (action === 'panel_height') {
      this._panelOwner?.setPanelHeight(true, this.panel_height);
    } else if (action === 'panel_slots') {
      this._panelOwner?.applyActivitiesVisibility(this.panel_show_activities);
      this._panelOwner?.applyDateMenuPosition(this.panel_move_date);
    } else if (action === 'panel_scroll') {
      this._panelOwner?.setScrollToWorkspace(this.panel_scroll_panel);
    }
  }

  _buildReactionHandlers() {
    return {
      // Phase A — Surface Activation & Overview Policy
      dock_toggle: () => {
        if (this.dock_enabled) {
          if (!this._dockSurfaceActive) {
            this._activateDockSurface();
          }
        } else if (this._dockSurfaceActive || this.docks.length > 0) {
          this._deactivateDockSurface();
        }
      },
      panel_toggle: () => {
        if (this.panel_enabled) {
          if (!this._panelSurfaceActive) {
            this._activatePanelSurface();
          }
        } else if (this._panelSurfaceActive || this._panelController) {
          this._deactivatePanelSurface({ restoreLayout: true });
        }
      },
      overview_dash: () => {
        this._overviewDashOwner?.sync(this._getOverviewDashConfig());
      },

      // Phase B — Top Panel In-Place Updates (ZERO _restart)
      panel_height: () => this._dispatchPanelAction('panel_height'),
      panel_slots: () => this._dispatchPanelAction('panel_slots'),
      panel_position: () => this._dispatchPanelAction('panel_position'),
      panel_scroll: () => this._dispatchPanelAction('panel_scroll'),
      panel_show_apps: () => this._dispatchPanelAction('panel_show_apps'),
      panel_visibility: () => this._dispatchPanelAction('panel_visibility'),
      panel_dim_dot: () => this._dispatchPanelAction('panel_dim_dot'),
      panel_label: () => this._dispatchPanelAction('panel_label'),
      panel_behavior: () => this._dispatchPanelAction('panel_behavior'),
      panel_style: () => this._dispatchPanelAction('panel_style'),

      // Phase C — Dock Integrations & Background Services
      compiz: () => {
        if (this.dock_enabled) this.integrations?.hookCompiz();
      },
      bms: () => {
        if (this.dock_enabled) this.integrations?.hookBms();
      },
      blurred_bg: () => {
        if (this.dock_enabled) this._updateBlurredBackground();
      },
      downloads_setup: () => {
        if (this.dock_enabled) this.services?.setupDownloads();
      },
      mounts: () => {
        if (this.dock_enabled) {
          this.services?.checkMounts();
          this.services?._commitMounts();
        }
      },
      recents_debounce: () => {
        if (this.dock_enabled) {
          this.services?._debounceCheckDownloads();
          this.services?._debounceCheckRecents();
        }
      },

      // Phase D — Dock Engine Lifecycle & Geometry
      animation_fps: () => {
        if (this.dock_enabled) this._updateAnimationFPS();
      },
      autohide: () => {
        if (this.dock_enabled) this._updateAutohide();
      },
      multi_monitor: () => {
        if (this.dock_enabled) this._updateMultiMonitorPreference();
      },
      recreate_docks: () => {
        if (this.dock_enabled) this.recreateAllDocks();
      },
      shrink: () => {
        if (this.dock_enabled) this._updateShrink();
      },
      icon_resolution: () => {
        if (this.dock_enabled) this._updateIconResolution();
      },
      icon_spacing: () => {
        if (this.dock_enabled) this._updateIconSpacing();
      },

      // Phase E — Stylesheet, Topbar Overview & Icon Effects
      widget_style: () => {
        if (this.dock_enabled) this._updateWidgetStyle();
      },
      debounced_style: () => this._debouncedUpdateStyle(),
      style: () => this._updateStyle(),
      topbar_overview: () => {
        this._topbarStyleManager?.syncOverviewState(this._inOverview, this);
      },
      icon_effect: () => {
        if (!this.dock_enabled) return;
        this.docks.forEach((dock) => dock._updateIconEffect());
      },
      icon_effect_color: () => {
        if (!this.dock_enabled) return;
        this.docks.forEach((dock) =>
          dock._updateIconEffectColor(this.icon_effect_color)
        );
      },

      // Phase F — Layout & Animation Pass
      layout: () => {
        if (this.dock_enabled) this._updateLayout();
      },
      animate_refresh: () => {
        if (this.dock_enabled) this.animate({ refresh: true });
      },
      animate_preview: () => {
        if (this.dock_enabled && this.animate_icons) {
          this.animate({ preview: true });
        }
      },
      animate: () => {
        if (this.dock_enabled) this.animate();
      },
    };
  }

  _flushReactions() {
    this._reactionIdleId = 0;
    if (
      !this._enabled ||
      !this._pendingReactions ||
      this._pendingReactions.size === 0 ||
      !this._settings
    ) {
      return;
    }

    const pending = this._pendingReactions;
    this._pendingReactions = new Set();
    const handlers = this._buildReactionHandlers();

    for (const action of ACTION_ORDER) {
      if (pending.has(action)) {
        try {
          if (PANEL_ACTIONS.has(action) && !this.panel_enabled) {
            continue;
          }
          handlers[action]?.();
        } catch (err) {
          console.error(`${LOG_PREFIX} reaction ${action}`, err);
        }
      }
    }
  }

  _disableSettings() {
    this._clearPendingReactions();
    this._pendingReactions = null;

    this._settingsKeys?.disconnectSettings();
    this._settingsKeys = null;
    this._settings = null;

    if (this._interfaceSettings) {
      this._interfaceSettings.disconnectObject(this);
      this._interfaceSettings = null;
    }

    if (this._a11ySettings) {
      this._a11ySettings.disconnectObject(this);
      this._a11ySettings = null;
    }
  }

  _cancelTrackedTimerHandles() {
    this._loTimer?.cancel(this._startupSeq);
    this._loTimer?.cancel(this._startupRefreshSeq);
    this._loTimer?.cancel(this._multiMonitorSeq);
    this._loTimer?.cancel(this._debounceStyleSeq);
    this._loTimer?.cancel(this._iconSpacingDebounceSeq);
    this._timer?.cancel(this._servicesLoopSeq);

    this._startupSeq = null;
    this._startupRefreshSeq = null;
    this._multiMonitorSeq = null;
    this._debounceStyleSeq = null;
    this._iconSpacingDebounceSeq = null;
    this._servicesLoopSeq = null;
  }

  _addEvents() {
    this._appSystem = Shell.AppSystem.get_default();
    this._appSystem.connectObject(
      'installed-changed',
      () => this._onAppsChanged(),
      'app-state-changed',
      () => this._onAppsChanged(),
      this
    );

    this._appFavorites = Fav.getAppFavorites();
    this._appFavorites.connectObject(
      'changed',
      () => this._onAppsChanged(),
      this
    );

    Main.sessionMode.connectObject(
      'updated',
      () => this._onSessionUpdated(),
      this
    );

    Main.extensionManager.connectObject(
      'extensions-loaded',
      () => {
        if (!this.dock_enabled) return;
        this.integrations?.hookCompiz?.(true);
        this.integrations?.hookBms?.(true);
      },
      'extension-state-changed',
      (_manager, extension) => {
        if (!this.dock_enabled || !extension?.uuid) return;
        const active = extension.state === 1;
        if (extension.uuid === COMPIZ_MAGIC_LAMP_UUID) {
          this.integrations?.hookCompiz?.(active);
        } else if (extension.uuid.startsWith(BMS_UUID_PREFIX)) {
          this.integrations?.hookBms?.(active);
          if (active) {
            this.animate();
          }
        }
      },
      this
    );

    Main.layoutManager.connectObject(
      'startup-complete',
      () => {
        this._overviewDashOwner?.onStartupComplete();
        if (
          this.panel_enabled &&
          !this.panel_show_overview &&
          this._wasStartingUp
        ) {
          this._wasStartingUp = false;
          Main.overview?.hide?.();
        }
        if (this.dock_enabled) {
          this.integrations?.hookBms?.(true);
          this._updateBlurredBackground();
        }
      },
      'monitors-changed',
      () => {
        this._panelOwner?.refreshScaleAndHeight();
        this._panelController?.refreshScale?.();
        if (this.dock_enabled) {
          this._onMonitorsChanged();
          this._updateMultiMonitorPreference();
        }
      },
      this
    );

    Main.messageTray.connectObject(
      'queue-changed',
      () => {
        if (!this.dock_enabled) return;
        this.services?.checkNotifications();
        this.animate();
      },
      this
    );

    global.display.connectObject(
      'notify::focus-window',
      () => this._onFocusWindow(),
      'in-fullscreen-changed',
      () => this._onFullScreen(),
      'restacked',
      () => this._onRestacked(),
      this
    );

    Main.overview.connectObject(
      'showing',
      () => this._onOverviewShowing(),
      'hidden',
      () => this._onOverviewHidden(),
      this
    );

    St.TextureCache.get_default().connectObject(
      'icon-theme-changed',
      () => this._onIconThemeChanged(),
      this
    );

    St.ThemeContext.get_for_stage(global.stage).connectObject(
      'notify::scale-factor',
      () => {
        this._panelOwner?.refreshScaleAndHeight();
        this._panelController?.refreshScale?.();
        if (this.dock_enabled) {
          this.recreateAllDocks();
        }
      },
      this
    );
  }

  _removeEvents() {
    this._appSystem?.disconnectObject(this);
    this._appSystem = null;
    this._appFavorites?.disconnectObject(this);
    this._appFavorites = null;

    Main.extensionManager?.disconnectObject(this);
    Main.messageTray?.disconnectObject(this);
    Main.overview?.disconnectObject(this);
    Main.layoutManager?.disconnectObject(this);
    Main.sessionMode?.disconnectObject(this);
    global.display?.disconnectObject(this);
    St.TextureCache.get_default()?.disconnectObject(this);
    St.ThemeContext.get_for_stage(global.stage)?.disconnectObject(this);
  }

  _onIconThemeChanged() {
    if (this.dock_enabled && this.animate_icons && this.services) {
      this.services.disable();
      this.services.enable();
      this._lastServicesUpdate = 0;
    }
    this.icon_theme = St.IconTheme.new();
    this._updateStyle();
    if (this.dock_enabled) {
      this.recreateAllDocks();
    }
  }

  _notifyListeners(hookName) {
    const snapshot = this.listeners.slice();
    for (const listener of snapshot) {
      listener?.[hookName]?.();
    }
  }

  _onFocusWindow() {
    this._notifyListeners('_onFocusWindow');
  }

  _onFullScreen() {
    this._notifyListeners('_onFullScreen');
  }

  _onRestacked() {
    this._notifyListeners('_onRestacked');
  }

  _onAppsChanged() {
    this._notifyListeners('_onAppsChanged');
  }

  _onMonitorsChanged() {
    this._notifyListeners('_onMonitorsChanged');
  }

  _onPanelHeightChanged() {
    if (!this._enabled || !this.dock_enabled) return;
    const hasTopDock = (this.docks ?? []).some(
      (dock) => dock._position === DockPosition.TOP
    );
    if (hasTopDock) {
      this._updateLayout();
    }
  }

  _onOverviewShowing() {
    this._inOverview = true;
    this._overviewDashOwner?.enforceCurrentPolicy();
    this._topbarStyleManager?.syncOverviewState(true, this);

    if (this.dock_enabled) {
      this._autohiders().forEach((autohider) => {
        autohider._debounceCheckHide();
      });
      this.animate();
      this.docks.forEach((dock) => {
        dock._updateTransparenies();
      });
    }
  }

  _onOverviewHidden() {
    this._inOverview = false;
    this._topbarStyleManager?.syncOverviewState(false, this);

    if (this.dock_enabled) {
      this._autohiders().forEach((autohider) => {
        autohider._debounceCheckHide();
      });
      this.docks.forEach((dock) => {
        dock._updateTransparenies();
      });
    }
  }

  _onSessionUpdated() {
    this._panelOwner?.onSessionModeUpdated();
    this._overviewDashOwner?.enforceCurrentPolicy();
    if (this.dock_enabled) {
      this.animate();
    }
  }

  _onCheckServices() {
    if (!this._enabled || !this.services || !this.dock_enabled) return;
    const now = GLib.get_monotonic_time();
    let elapsed = SERVICES_UPDATE_INTERVAL;
    if (this._lastServicesUpdate) {
      elapsed = Math.max(
        0,
        Math.round((now - this._lastServicesUpdate) / 1000)
      );
    }
    this._lastServicesUpdate = now;
    this.services.update(elapsed);
  }

  _getOverviewDashConfig() {
    return {
      overviewDashVisibility:
        this.overview_dash_visibility ?? OverviewDashMode.AUTO,
      dockEnabled: Boolean(this.dock_enabled),
      panelEnabled: Boolean(this.panel_enabled),
      panelShowDash: Boolean(this.panel_show_dash),
    };
  }

  _syncSystemA11yClasses() {
    this._topbarStyleManager?.syncA11yAndCompatClasses({
      highContrast: this._highContrast,
      reducedMotion: this._reducedMotion,
    });
  }

  _updateWidgetStyle() {
    if (!this.dock_enabled) return;
    this._widgetStyle = {
      dark_color: this.drawing_dark_color,
      light_color: this.drawing_light_color,
      accent_color: this.drawing_accent_color,
      dark_foreground: this.drawing_dark_foreground,
      light_foreground: this.drawing_light_foreground,
      secondary_color: this.drawing_secondary_color,
      clock_style: this.clock_style,
      calendar_style: this.calendar_style,
    };
    this.docks.forEach((dock) => {
      for (const widget of [dock._clock, dock._calendar]) {
        if (widget) {
          widget.settings = this._widgetStyle;
          widget.redraw();
        }
      }
    });
    this.animate();
  }

  _updateBlurredBackground() {
    if (!this.dock_enabled) return;
    this.docks.forEach((dock) => {
      dock._updateTransparenies?.();
    });
  }

  _updateAnimationFPS() {
    this.docks.forEach((dock) => {
      dock.cancelAnimations();
    });
    this.animationInterval =
      HI_TIMER_BASE_MS + (this.animation_fps || 0) * HI_TIMER_STEP_MS;
    if (this._hiTimer) {
      this._hiTimer.shutdown();
      this._hiTimer.initialize(this.animationInterval);
    }
  }

  _updateShrink(disable = false) {
    this.scale = this.shrink_icons && !disable ? 0.8 : 1.0;
  }

  _updateMultiMonitorPreference() {
    if (!this.dock_enabled) return;
    this.destroyDocks();
    if (this._multiMonitorSeq) {
      this._loTimer?.cancel(this._multiMonitorSeq);
      this._multiMonitorSeq = null;
    }
    if (this._loTimer) {
      this._multiMonitorSeq = this._loTimer.runOnce(() => {
        this._multiMonitorSeq = null;
        if (!this._enabled || !this.dock_enabled) return;
        this._activateDockSurface();
      }, 500);
    }
  }

  _updateIconResolution() {
    this.icon_quality = 1 + ([2, 0, 1, 2, 3][this.icon_resolution || 0] ?? 2);
  }

  _debouncedUpdateStyle(disable = false) {
    if (disable || !this._loTimer) return;
    // P1-02 / TM-3: schedule 500ms style debounce on _loTimer (100ms), not _hiTimer
    if (!this._debounceStyleSeq) {
      this._debounceStyleSeq = this._loTimer.runDebounced(
        () => {
          this._updateStyle();
        },
        500,
        'debounceStyle'
      );
    } else {
      this._debounceStyleSeq = this._loTimer.runDebounced(
        this._debounceStyleSeq
      );
    }
  }

  _updateStyle() {
    if (!this._topbarStyleManager) return;
    const result = this._topbarStyleManager.applyStyles(this);
    this.computed_border_radius = result.computedBorderRadius;
  }

  _updateLayout(disable = false) {
    if (disable || !this.dock_enabled) return;
    this.docks.forEach((dock) => {
      dock._needsLayout = true;
      dock.relayout(true);
    });
  }

  _updateIconSpacing() {
    if (!this.dock_enabled || !this._loTimer) return;
    if (!this._iconSpacingDebounceSeq) {
      this._iconSpacingDebounceSeq = this._loTimer.runDebounced(() => {
        this.animate({ refresh: true });
      }, 750);
    } else {
      this._iconSpacingDebounceSeq = this._loTimer.runDebounced(
        this._iconSpacingDebounceSeq
      );
    }
  }

  _updateAutohide(disable = false) {
    if (this.autohide_dash && !disable && this.dock_enabled) {
      this._autohiders().forEach((autohider) => {
        autohider.enable();
      });
    } else {
      this._autohiders().forEach((autohider) => {
        autohider.disable({ restoreShow: !disable });
      });
      this.windowTracker?.clear();
    }

    if (!disable && this.dock_enabled) {
      this.docks.forEach((dock) => {
        dock.removeFromChrome();
        dock.addToChrome();
      });
      if (this.animate_icons) {
        this.animate();
      }
    }
  }

  runDiagnostics() {
    if (!this._diagnosticTimer) {
      this._diagnosticTimer = new Timer('diagnostics');
      this._diagnosticTimer.initialize(50);
    }
    runTests(this, this._settingsKeys);
  }

  dumpTimers() {
    this._timer?.dumpSubscribers();
    this._hiTimer?.dumpSubscribers();
    this._loTimer?.dumpSubscribers();
    this._diagnosticTimer?.dumpSubscribers();
  }

  dumpOwners() {
    const state = {
      dockEnabled: Boolean(this.dock_enabled),
      panelEnabled: Boolean(this.panel_enabled),
      docks: this.docks?.length ?? 0,
      overviewDash: this._overviewDashOwner?.getDebugState() ?? null,
      panelOwner: this._panelOwner?.getDebugState() ?? null,
      topbarStyle: this._topbarStyleManager?.getDebugState() ?? null,
    };
    console.warn(`${LOG_PREFIX} owners`, JSON.stringify(state));
    return state;
  }

  lookup_icon_from_names(names) {
    if (!this.icon_theme || !Array.isArray(names)) return null;
    for (const name of names) {
      if (this.icon_theme.lookup_icon(name, 16, 1)) {
        return name;
      }
    }
    return null;
  }

  file_explorer() {
    let explorer = 'nautilus --select';
    if (this._config?.['file-explorer']) {
      explorer = this._config['file-explorer'];
    }
    return explorer;
  }
}
