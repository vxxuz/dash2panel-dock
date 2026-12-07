/*
 * Dash2Panel Dock — Single-Owner Main.overview.dash Lifecycle Controller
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

import { LOG_PREFIX, OverviewDashMode } from '../constants.js';
import * as Compat from '../compat.js';

export const OverviewDashState = Object.freeze({
  UNINITIALIZED: 'UNINITIALIZED',
  CAPTURED_VISIBLE: 'CAPTURED_VISIBLE',
  CAPTURED_HIDDEN: 'CAPTURED_HIDDEN',
  RESTORED: 'RESTORED',
});

/**
 * Evaluate the canonical 8-row truth table for stock Main.overview.dash visibility.
 *
 * @param {object} [params]
 * @param {number} [params.overviewDashVisibility=0] 0=Auto, 1=Always Hide, 2=Always Show
 * @param {boolean} [params.dockEnabled=true]
 * @param {boolean} [params.panelEnabled=true]
 * @param {boolean} [params.panelShowDash=false]
 * @returns {{ showOverviewDash: boolean, suppressAllocation: boolean, reason: string }}
 */
export function computeOverviewDashPolicy({
  overviewDashVisibility = OverviewDashMode.AUTO,
  dockEnabled = true,
  panelEnabled = true,
  panelShowDash = false,
} = {}) {
  if (overviewDashVisibility === OverviewDashMode.ALWAYS_HIDE) {
    return {
      showOverviewDash: false,
      suppressAllocation: true,
      reason: 'always-hide',
    };
  }

  if (overviewDashVisibility === OverviewDashMode.ALWAYS_SHOW) {
    return {
      showOverviewDash: true,
      suppressAllocation: false,
      reason: 'always-show',
    };
  }

  // AUTO (0): safety auto-restore in Standby Mode when both surfaces are off
  if (!dockEnabled && !panelEnabled) {
    return {
      showOverviewDash: true,
      suppressAllocation: false,
      reason: 'standby-auto-restore',
    };
  }

  // AUTO (0): honor explicit panel-show-dash=true when Top Panel is enabled
  if (panelEnabled && panelShowDash) {
    return {
      showOverviewDash: true,
      suppressAllocation: false,
      reason: 'panel-show-dash',
    };
  }

  return {
    showOverviewDash: false,
    suppressAllocation: true,
    reason: 'auto-hide',
  };
}

/**
 * Convenience boolean helper for the 8-row OverviewDashOwner truth table.
 *
 * @param {number} overviewDashVisibility
 * @param {boolean} dockEnabled
 * @param {boolean} panelEnabled
 * @param {boolean} panelShowDash
 * @returns {boolean}
 */
export function computeShouldShowOverviewDash(
  overviewDashVisibility,
  dockEnabled,
  panelEnabled,
  panelShowDash
) {
  return computeOverviewDashPolicy({
    overviewDashVisibility,
    dockEnabled,
    panelEnabled,
    panelShowDash,
  }).showOverviewDash;
}

function normalizeConfig(config) {
  if (!config || typeof config !== 'object') {
    return {
      overviewDashVisibility: OverviewDashMode.AUTO,
      dockEnabled: true,
      panelEnabled: true,
      panelShowDash: false,
    };
  }
  return {
    overviewDashVisibility:
      config.overviewDashVisibility ??
      config.overview_dash_visibility ??
      OverviewDashMode.AUTO,
    dockEnabled: Boolean(config.dockEnabled ?? config.dock_enabled ?? true),
    panelEnabled: Boolean(config.panelEnabled ?? config.panel_enabled ?? true),
    panelShowDash: Boolean(
      config.panelShowDash ?? config.panel_show_dash ?? false
    ),
  };
}

/**
 * Single owner of Main.overview.dash across Dock and Top Panel surfaces.
 * Uses a 4-state lifecycle: UNINITIALIZED -> CAPTURED_VISIBLE / CAPTURED_HIDDEN -> RESTORED.
 */
export class OverviewDashOwner {
  constructor({ getDash = null, getConfig = null } = {}) {
    this._getDash = typeof getDash === 'function' ? getDash : () => null;
    this._getConfig = typeof getConfig === 'function' ? getConfig : null;
    this._state = OverviewDashState.UNINITIALIZED;
    this._snapshot = null;
    this._currentPolicy = null;
    this._lastConfig = null;
    this._compatState = { hiddenChild: null };
  }

  get state() {
    return this._state;
  }

  get snapshot() {
    return this._snapshot ? { ...this._snapshot } : null;
  }

  get currentPolicy() {
    return this._currentPolicy ? { ...this._currentPolicy } : null;
  }

  captureSnapshot() {
    if (this._snapshot?.captured) {
      return this.snapshot;
    }

    const dash = this._getDash();
    if (!dash) return null;

    const bg = Compat.getDashBackground(dash);
    const container = Compat.getDashContainer(dash);

    this._snapshot = {
      captured: true,
      visible: dash.visible !== undefined ? Boolean(dash.visible) : true,
      opacity: typeof dash.opacity === 'number' ? dash.opacity : 255,
      height: typeof dash.height === 'number' ? dash.height : -1,
      maxWidth: -1,
      maxHeight: -1,
      backgroundStyle: typeof bg?.style === 'string' ? bg.style : '',
      containerVisible:
        container?.visible !== undefined ? Boolean(container.visible) : true,
    };

    this._state = this._snapshot.visible
      ? OverviewDashState.CAPTURED_VISIBLE
      : OverviewDashState.CAPTURED_HIDDEN;

    return this.snapshot;
  }

  applyPolicy(policy) {
    if (!policy) return false;
    const dash = this._getDash();
    if (!dash) return false;

    if (!this._snapshot?.captured) {
      this.captureSnapshot();
    }

    this._currentPolicy = { ...policy };

    try {
      const container = Compat.getDashContainer(dash);
      const bg = Compat.getDashBackground(dash);

      if (!policy.showOverviewDash) {
        Compat.setOverviewDashVisibility(dash, false, this._compatState);
        if (container && container.visible !== false) {
          container.visible = false;
          this._compatState.hiddenChild = container;
        }
        if (policy.suppressAllocation !== false) {
          dash.height = 0;
          if (typeof dash.hide === 'function') {
            dash.hide();
          } else {
            dash.visible = false;
          }
        }
        this._state = OverviewDashState.CAPTURED_HIDDEN;
      } else {
        const snap = this._snapshot;
        dash.height = snap ? snap.height : -1;
        if (typeof dash.setMaxSize === 'function') {
          dash.setMaxSize(
            snap ? snap.maxWidth : -1,
            snap ? snap.maxHeight : -1
          );
        }
        if (typeof dash.show === 'function') {
          dash.show();
        } else {
          dash.visible = true;
        }
        Compat.setOverviewDashVisibility(dash, true, this._compatState);
        if (bg) {
          bg.style = snap ? snap.backgroundStyle : '';
        }
        if (container) {
          container.visible = snap ? snap.containerVisible : true;
        }
        this._state = OverviewDashState.CAPTURED_VISIBLE;
      }
      return true;
    } catch (err) {
      console.error(`${LOG_PREFIX} OverviewDashOwner applyPolicy`, err);
      return false;
    }
  }

  sync(config = null) {
    const resolved =
      config && typeof config === 'object'
        ? normalizeConfig(config)
        : this._getConfig
          ? normalizeConfig(this._getConfig())
          : normalizeConfig(this._lastConfig);
    this._lastConfig = resolved;
    const policy = computeOverviewDashPolicy(resolved);
    this.applyPolicy(policy);
    return policy;
  }

  requestSync(configOrReason = null) {
    if (configOrReason && typeof configOrReason === 'object') {
      return this.sync(configOrReason);
    }
    return this.sync(null);
  }

  onStartupComplete() {
    if (this._currentPolicy) {
      this.applyPolicy(this._currentPolicy);
    }
  }

  enforceCurrentPolicy() {
    if (this._currentPolicy) {
      this.applyPolicy(this._currentPolicy);
    }
  }

  restore() {
    const dash = this._getDash();
    const snap = this._snapshot;

    if (dash && snap?.captured) {
      try {
        dash.height = snap.height;
        if (typeof dash.setMaxSize === 'function') {
          dash.setMaxSize(snap.maxWidth, snap.maxHeight);
        }

        Compat.setOverviewDashVisibility(dash, true, this._compatState);
        dash.opacity = snap.opacity;

        const bg = Compat.getDashBackground(dash);
        if (bg) {
          bg.style = snap.backgroundStyle;
        }

        const container = Compat.getDashContainer(dash);
        if (container) {
          container.visible = snap.containerVisible;
        }

        if (snap.visible) {
          if (typeof dash.show === 'function') {
            dash.show();
          }
          dash.visible = true;
        } else {
          if (typeof dash.hide === 'function') {
            dash.hide();
          }
          dash.visible = false;
        }
      } catch (err) {
        console.error(`${LOG_PREFIX} OverviewDashOwner restore`, err);
      }
    }

    this._compatState.hiddenChild = null;
    if (this._snapshot) {
      this._snapshot.captured = false;
    }
    this._currentPolicy = null;
    this._state = OverviewDashState.RESTORED;
  }

  getState() {
    return this.getDebugState();
  }

  getDebugState() {
    return {
      state: this._state,
      captured: Boolean(this._snapshot?.captured),
      currentPolicy: this.currentPolicy,
    };
  }
}
