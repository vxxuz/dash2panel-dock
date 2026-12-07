/*
 * Dash2Panel Dock — Single-Owner Main.panel & SessionMode Slot Manager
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

import {
  DOCK_LOCATIONS,
  DockPosition,
  LOG_PREFIX,
  PANEL_HEIGHT_RANGE,
  STATUS_AREA_ROLE,
} from '../constants.js';
import * as Compat from '../compat.js';

/**
 * Clamp logical panel height defensively to the canonical schema bounds [16, 64].
 *
 * @param {number} logicalPx
 * @returns {number}
 */
export function clampPanelHeight(logicalPx) {
  const num = Number(logicalPx);
  if (!Number.isFinite(num)) {
    return PANEL_HEIGHT_RANGE.DEFAULT;
  }
  return Math.min(
    PANEL_HEIGHT_RANGE.MAX,
    Math.max(PANEL_HEIGHT_RANGE.MIN, Math.round(num))
  );
}

/**
 * Pure TopEdgeGeometryGuard calculator: returns the vertical inset (physical px)
 * reserved for Main.panel when a Dock sits on the TOP edge of the primary monitor.
 *
 * @param {object|null} monitor Monitor geometry { x, y, width, height, index }
 * @param {object} [options]
 * @param {string|number} [options.dockLocation] DockPosition or location index (3 = TOP)
 * @param {boolean} [options.isPrimary=false]
 * @param {number} [options.panelHeight=-1] Current Main.panel.height in physical px
 * @param {number} [options.scaleFactor=1] Monitor geometry scale
 * @param {boolean} [options.panelVisible=true] Whether Main.panel is visible
 * @returns {number} Top inset in physical px (0 on non-TOP, non-primary, or hidden panel)
 */
export function computeTopEdgeInset(
  monitor,
  {
    dockLocation = DockPosition.BOTTOM,
    isPrimary = false,
    panelHeight = -1,
    scaleFactor = 1,
    panelVisible = true,
  } = {}
) {
  const normalizedLocation =
    typeof dockLocation === 'number'
      ? (DOCK_LOCATIONS[dockLocation] ?? DockPosition.BOTTOM)
      : dockLocation;

  if (normalizedLocation !== DockPosition.TOP) {
    return 0;
  }

  const primary =
    typeof isPrimary === 'boolean'
      ? isPrimary
      : Boolean(monitor?.isPrimary);
  if (!primary) {
    return 0;
  }

  if (panelVisible === false) {
    return 0;
  }

  const safeScale =
    typeof scaleFactor === 'number' &&
    Number.isFinite(scaleFactor) &&
    scaleFactor > 0
      ? scaleFactor
      : 1;

  let inset = 0;
  if (typeof panelHeight === 'number' && Number.isFinite(panelHeight)) {
    if (panelHeight === 0) {
      return 0;
    }
    if (panelHeight > 0) {
      inset = Math.round(panelHeight);
    } else {
      inset = Math.round(PANEL_HEIGHT_RANGE.DEFAULT * safeScale);
    }
  } else {
    inset = Math.round(PANEL_HEIGHT_RANGE.DEFAULT * safeScale);
  }

  if (
    monitor &&
    typeof monitor.height === 'number' &&
    Number.isFinite(monitor.height) &&
    monitor.height > 0
  ) {
    return Math.min(inset, Math.floor(monitor.height / 2));
  }

  return Math.max(0, inset);
}

/**
 * Stateful wrapper around computeTopEdgeInset notifying registered listeners on height changes.
 */
export class TopEdgeGeometryGuard {
  constructor({ onHeightChanged = null } = {}) {
    this._lastHeight = -1;
    this._onHeightChanged =
      typeof onHeightChanged === 'function' ? onHeightChanged : null;
  }

  compute(monitor, options) {
    return computeTopEdgeInset(monitor, options);
  }

  notifyPanelHeightChanged(effectiveHeight) {
    if (effectiveHeight !== this._lastHeight) {
      this._lastHeight = effectiveHeight;
      this._onHeightChanged?.(effectiveHeight);
    }
  }
}

function arraysEqual(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Idempotent snapshot/restore state machine for Main.sessionMode.panel (dateMenu)
 * and Main.panel.statusArea.activities.visible.
 */
export class PanelSlotStateMachine {
  constructor({ getPanel = null, getSessionMode = null } = {}) {
    this._getPanel = typeof getPanel === 'function' ? getPanel : () => null;
    this._getSessionMode =
      typeof getSessionMode === 'function' ? getSessionMode : () => null;
    this._snapshot = null;
    this._dateMoved = false;
    this._activitiesMutated = false;
  }

  get snapshot() {
    if (!this._snapshot) return null;
    return {
      captured: this._snapshot.captured,
      center: [...this._snapshot.center],
      right: [...this._snapshot.right],
      left: [...this._snapshot.left],
      activitiesVisible: this._snapshot.activitiesVisible,
      dateMenuOriginalBox: this._snapshot.dateMenuOriginalBox,
      dateMenuOriginalIndex: this._snapshot.dateMenuOriginalIndex,
    };
  }

  captureSnapshot() {
    if (this._snapshot?.captured) {
      return this.snapshot;
    }

    const panel = this._getPanel();
    const sessionMode = this._getSessionMode();
    const sessionPanel = sessionMode?.panel;

    const left = Array.isArray(sessionPanel?.left) ? [...sessionPanel.left] : [];
    const center = Array.isArray(sessionPanel?.center)
      ? [...sessionPanel.center]
      : [];
    const right = Array.isArray(sessionPanel?.right)
      ? [...sessionPanel.right]
      : [];

    let dateMenuOriginalBox = null;
    let dateMenuOriginalIndex = -1;
    const boxes = [
      ['center', center],
      ['right', right],
      ['left', left],
    ];
    for (const [boxName, items] of boxes) {
      const idx = items.indexOf('dateMenu');
      if (idx >= 0) {
        dateMenuOriginalBox = boxName;
        dateMenuOriginalIndex = idx;
        break;
      }
    }

    const activities = panel?.statusArea?.activities;
    const activitiesVisible =
      activities?.visible !== undefined ? Boolean(activities.visible) : true;

    this._snapshot = {
      captured: true,
      left,
      center,
      right,
      activitiesVisible,
      dateMenuOriginalBox,
      dateMenuOriginalIndex,
    };
    this._dateMoved = false;
    this._activitiesMutated = false;

    return this.snapshot;
  }

  setActivitiesVisible(show) {
    if (!this._snapshot?.captured) {
      this.captureSnapshot();
    }
    const panel = this._getPanel();
    const activities = panel?.statusArea?.activities;
    if (!activities) return false;
    const target = Boolean(show);
    const changed = activities.visible !== target;
    activities.visible = target;
    this._activitiesMutated = true;
    return changed;
  }

  setMoveDate(moveToRight) {
    if (!this._snapshot?.captured) {
      this.captureSnapshot();
    }

    const panel = this._getPanel();
    const sessionMode = this._getSessionMode();
    const sessionPanel = sessionMode?.panel;
    if (
      !sessionPanel ||
      !Array.isArray(sessionPanel.center) ||
      !Array.isArray(sessionPanel.right)
    ) {
      return false;
    }

    if (sessionMode.currentMode === 'unlock-dialog') {
      return false;
    }

    const prevCenter = [...sessionPanel.center];
    const prevRight = [...sessionPanel.right];

    const nextCenter = sessionPanel.center.filter((id) => id !== 'dateMenu');
    const nextRight = sessionPanel.right.filter((id) => id !== 'dateMenu');

    if (moveToRight) {
      nextRight.unshift('dateMenu');
      this._dateMoved = true;
    } else {
      const origBox = this._snapshot?.dateMenuOriginalBox;
      const origIdx = this._snapshot?.dateMenuOriginalIndex ?? 0;
      if (origBox === 'right') {
        const clampedIdx = Math.min(Math.max(0, origIdx), nextRight.length);
        nextRight.splice(clampedIdx, 0, 'dateMenu');
      } else if (origBox === 'center' || origBox === null) {
        const clampedIdx = Math.min(Math.max(0, origIdx), nextCenter.length);
        nextCenter.splice(clampedIdx, 0, 'dateMenu');
      }
      this._dateMoved = false;
    }

    const changed =
      !arraysEqual(prevCenter, nextCenter) ||
      !arraysEqual(prevRight, nextRight);

    if (changed) {
      sessionPanel.center = nextCenter;
      sessionPanel.right = nextRight;
      try {
        panel?._updatePanel?.();
      } catch (err) {
        console.error(`${LOG_PREFIX} PanelSlotStateMachine _updatePanel`, err);
      }
    }

    return changed;
  }

  restore() {
    if (!this._snapshot?.captured) {
      return;
    }

    const panel = this._getPanel();
    const sessionMode = this._getSessionMode();
    const sessionPanel = sessionMode?.panel;

    if (
      this._dateMoved &&
      sessionPanel &&
      Array.isArray(sessionPanel.center) &&
      Array.isArray(sessionPanel.right) &&
      sessionMode.currentMode !== 'unlock-dialog'
    ) {
      const prevCenter = [...sessionPanel.center];
      const prevRight = [...sessionPanel.right];

      const nextCenter = sessionPanel.center.filter((id) => id !== 'dateMenu');
      const nextRight = sessionPanel.right.filter((id) => id !== 'dateMenu');

      const origBox = this._snapshot.dateMenuOriginalBox;
      const origIdx = Math.max(0, this._snapshot.dateMenuOriginalIndex);

      if (origBox === 'right') {
        nextRight.splice(Math.min(origIdx, nextRight.length), 0, 'dateMenu');
      } else if (origBox === 'center') {
        nextCenter.splice(Math.min(origIdx, nextCenter.length), 0, 'dateMenu');
      }

      if (
        !arraysEqual(prevCenter, nextCenter) ||
        !arraysEqual(prevRight, nextRight)
      ) {
        sessionPanel.center = nextCenter;
        sessionPanel.right = nextRight;
        try {
          panel?._updatePanel?.();
        } catch (err) {
          console.error(
            `${LOG_PREFIX} PanelSlotStateMachine restore _updatePanel`,
            err
          );
        }
      }
    }

    if (this._activitiesMutated && panel?.statusArea?.activities) {
      panel.statusArea.activities.visible = this._snapshot.activitiesVisible;
    }

    this._dateMoved = false;
    this._activitiesMutated = false;
    this._snapshot = null;
  }
}

/**
 * Single owner of Main.panel statusArea registration, height, scroll-to-workspace,
 * PanelSlotStateMachine, and TopEdgeGeometryGuard.
 */
export class PanelOwner {
  constructor({
    getPanel = null,
    getSessionMode = null,
    getWm = null,
    getLayoutManager = null,
    getPrimaryMonitorIndex = null,
    getMonitorScale = null,
    onHeightChanged = null,
  } = {}) {
    this._getPanel = typeof getPanel === 'function' ? getPanel : () => null;
    this._getSessionMode =
      typeof getSessionMode === 'function' ? getSessionMode : () => null;
    this._getWm = typeof getWm === 'function' ? getWm : () => null;
    this._getLayoutManager =
      typeof getLayoutManager === 'function' ? getLayoutManager : () => null;
    this._getPrimaryMonitorIndex =
      typeof getPrimaryMonitorIndex === 'function'
        ? getPrimaryMonitorIndex
        : () => {
            const lm = this._getLayoutManager();
            return typeof lm?.primaryIndex === 'number' ? lm.primaryIndex : 0;
          };
    this._getMonitorScale =
      typeof getMonitorScale === 'function'
        ? getMonitorScale
        : (idx) => Compat.getMonitorScale(idx);

    this._slotStateMachine = new PanelSlotStateMachine({
      getPanel: this._getPanel,
      getSessionMode: this._getSessionMode,
    });
    this._topEdgeGuard = new TopEdgeGeometryGuard({ onHeightChanged });

    this._heightSnapshot = null;
    this._mountedButton = null;
    this._mountedAlignment = null;
    this._scrollOwner = {};
    this._scrollConnected = false;
    this._panelActive = false;

    this._desiredState = {
      heightEnabled: false,
      logicalHeightPx: PANEL_HEIGHT_RANGE.DEFAULT,
      scrollEnabled: false,
      showActivities: true,
      moveDateToRight: false,
    };
  }

  get slotStateMachine() {
    return this._slotStateMachine;
  }

  get topEdgeGuard() {
    return this._topEdgeGuard;
  }

  get mountedAlignment() {
    return this._mountedAlignment;
  }

  captureSnapshot() {
    if (!this._heightSnapshot?.captured) {
      const panel = this._getPanel();
      this._heightSnapshot = {
        captured: true,
        panelHeight: typeof panel?.height === 'number' ? panel.height : -1,
      };
    }
    this._slotStateMachine.captureSnapshot();
    return {
      panelHeight: this._heightSnapshot.panelHeight,
      ...this._slotStateMachine.snapshot,
    };
  }

  setPanelHeight(enabled, logicalHeightPx = PANEL_HEIGHT_RANGE.DEFAULT) {
    if (!this._heightSnapshot?.captured) {
      this.captureSnapshot();
    }

    const panel = this._getPanel();
    this._desiredState.heightEnabled = Boolean(enabled);
    this._desiredState.logicalHeightPx = clampPanelHeight(logicalHeightPx);

    if (!panel) return -1;

    if (this._desiredState.heightEnabled) {
      const primaryIdx = this._getPrimaryMonitorIndex();
      const scale = this._getMonitorScale(primaryIdx);
      const safeScale =
        typeof scale === 'number' && Number.isFinite(scale) && scale > 0
          ? scale
          : 1;
      panel.height = Math.round(
        this._desiredState.logicalHeightPx * safeScale
      );
      this._panelActive = true;
    } else {
      panel.height = this._heightSnapshot?.panelHeight ?? -1;
    }

    this._topEdgeGuard.notifyPanelHeightChanged(panel.height);
    return panel.height;
  }

  applyHeight(enabled, logicalHeightPx = PANEL_HEIGHT_RANGE.DEFAULT) {
    return this.setPanelHeight(enabled, logicalHeightPx);
  }

  refreshScaleAndHeight() {
    if (!this._desiredState.heightEnabled) return -1;
    return this.setPanelHeight(true, this._desiredState.logicalHeightPx);
  }

  setScrollToWorkspace(enabled) {
    const panel = this._getPanel();
    const target = Boolean(enabled);
    this._desiredState.scrollEnabled = target;

    if (!panel) {
      this._scrollConnected = false;
      return false;
    }

    if (this._scrollConnected && typeof panel.disconnectObject === 'function') {
      try {
        panel.disconnectObject(this._scrollOwner);
      } catch (err) {
        console.error(`${LOG_PREFIX} PanelOwner disconnect scroll`, err);
      }
      this._scrollConnected = false;
    }

    if (target && typeof panel.connectObject === 'function') {
      try {
        panel.connectObject(
          'scroll-event',
          (_actor, event) => this._getWm()?.handleWorkspaceScroll?.(event),
          this._scrollOwner
        );
        this._scrollConnected = true;
      } catch (err) {
        console.error(`${LOG_PREFIX} PanelOwner connect scroll`, err);
      }
    }

    return this._scrollConnected;
  }

  applyScrollHandler(enabled) {
    return this.setScrollToWorkspace(enabled);
  }

  applyActivitiesVisibility(show) {
    this._desiredState.showActivities = Boolean(show);
    this._panelActive = true;
    return this._slotStateMachine.setActivitiesVisible(
      this._desiredState.showActivities
    );
  }

  applyDateMenuPosition(moveToRight) {
    this._desiredState.moveDateToRight = Boolean(moveToRight);
    this._panelActive = true;
    return this._slotStateMachine.setMoveDate(
      this._desiredState.moveDateToRight
    );
  }

  applyBaseTopbarConfig(config = {}) {
    if (!this._heightSnapshot?.captured) {
      this.captureSnapshot();
    }
    const panelEnabled = Boolean(
      config.panelEnabled ?? config.panel_enabled ?? false
    );
    if (!panelEnabled) {
      this.restorePanelLayoutOnly();
      return;
    }

    this._panelActive = true;
    this.setPanelHeight(
      true,
      config.panelHeightPx ?? config.panel_height ?? PANEL_HEIGHT_RANGE.DEFAULT
    );
    this.setScrollToWorkspace(
      Boolean(config.scrollWorkspace ?? config.panel_scroll_panel ?? true)
    );
    this.applyActivitiesVisibility(
      Boolean(config.showActivities ?? config.panel_show_activities ?? false)
    );
    this.applyDateMenuPosition(
      Boolean(config.moveDateToRight ?? config.panel_move_date ?? true)
    );
  }

  _normalizeBox(centerDash) {
    if (centerDash === 'center' || centerDash === true) {
      return 'center';
    }
    return 'left';
  }

  mountStatusArea(dashButton, centerDash = false) {
    const panel = this._getPanel();
    if (!panel || !dashButton) return false;

    const targetBox = this._normalizeBox(centerDash);

    // Defensive orphan cleanup for STATUS_AREA_ROLE
    const existing = panel.statusArea?.[STATUS_AREA_ROLE];
    if (existing && existing !== dashButton) {
      try {
        Compat.markActorTreeDestroying(existing);
        existing.destroy?.();
      } catch (err) {
        console.error(`${LOG_PREFIX} PanelOwner cleanup orphan`, err);
      }
      if (panel.statusArea && STATUS_AREA_ROLE in panel.statusArea) {
        delete panel.statusArea[STATUS_AREA_ROLE];
      }
    }

    if (
      this._mountedButton === dashButton &&
      this._mountedAlignment === targetBox &&
      panel.statusArea?.[STATUS_AREA_ROLE] === dashButton
    ) {
      return true;
    }

    const position = targetBox === 'center' ? 0 : -1;
    try {
      panel.addToStatusArea(STATUS_AREA_ROLE, dashButton, position, targetBox);
      this._mountedButton = dashButton;
      this._mountedAlignment = targetBox;
      this._panelActive = true;
      return true;
    } catch (err) {
      console.error(`${LOG_PREFIX} PanelOwner mountStatusArea`, err);
      return false;
    }
  }

  mountPanelDash(dashButton, centerDash = false) {
    return this.mountStatusArea(dashButton, centerDash);
  }

  relocateStatusArea(centerDash, createButtonFn = null) {
    const panel = this._getPanel();
    if (!panel) return false;

    const targetBox = this._normalizeBox(centerDash);
    if (
      this._mountedButton &&
      this._mountedAlignment === targetBox &&
      panel.statusArea?.[STATUS_AREA_ROLE] === this._mountedButton
    ) {
      return false;
    }

    if (typeof createButtonFn === 'function') {
      this.unmountStatusArea();
      const nextButton = createButtonFn();
      if (!nextButton) return false;
      return this.mountStatusArea(nextButton, targetBox);
    }

    const button = this._mountedButton ?? panel.statusArea?.[STATUS_AREA_ROLE];
    if (!button) return false;

    try {
      const container = button.container ?? button;
      const parent =
        typeof container.get_parent === 'function'
          ? container.get_parent()
          : container.parent ?? null;
      if (parent && typeof parent.remove_child === 'function') {
        parent.remove_child(container);
      }
      if (panel.statusArea && STATUS_AREA_ROLE in panel.statusArea) {
        delete panel.statusArea[STATUS_AREA_ROLE];
      }
      const position = targetBox === 'center' ? 0 : -1;
      panel.addToStatusArea(STATUS_AREA_ROLE, button, position, targetBox);
      this._mountedButton = button;
      this._mountedAlignment = targetBox;
      return true;
    } catch (err) {
      console.error(`${LOG_PREFIX} PanelOwner relocateStatusArea`, err);
      return false;
    }
  }

  relocatePanelDash(centerDash, createButtonFn = null) {
    return this.relocateStatusArea(centerDash, createButtonFn);
  }

  unmountStatusArea() {
    const panel = this._getPanel();
    const button =
      this._mountedButton ?? panel?.statusArea?.[STATUS_AREA_ROLE] ?? null;

    this._mountedButton = null;
    this._mountedAlignment = null;

    if (button) {
      try {
        Compat.markActorTreeDestroying(button);
        button.destroy?.();
      } catch (err) {
        console.error(`${LOG_PREFIX} PanelOwner unmountStatusArea`, err);
      }
    }

    if (panel?.statusArea && STATUS_AREA_ROLE in panel.statusArea) {
      delete panel.statusArea[STATUS_AREA_ROLE];
    }
  }

  unmountPanelDash() {
    return this.unmountStatusArea();
  }

  isStatusAreaMounted() {
    const panel = this._getPanel();
    return Boolean(
      this._mountedButton || panel?.statusArea?.[STATUS_AREA_ROLE]
    );
  }

  isMounted() {
    return this.isStatusAreaMounted();
  }

  onSessionModeUpdated() {
    if (!this._panelActive) return;
    const sessionMode = this._getSessionMode();
    if (sessionMode?.currentMode === 'unlock-dialog') {
      return;
    }

    this._slotStateMachine.setActivitiesVisible(
      this._desiredState.showActivities
    );
    this._slotStateMachine.setMoveDate(this._desiredState.moveDateToRight);
    if (this._desiredState.heightEnabled) {
      this.refreshScaleAndHeight();
    }
  }

  computeTopEdgeInsetForMonitor(monitor, dockLocation) {
    const panel = this._getPanel();
    const primaryIdx = this._getPrimaryMonitorIndex();
    const isPrimary =
      typeof monitor?.index === 'number'
        ? monitor.index === primaryIdx
        : Boolean(monitor?.isPrimary);
    const scaleFactor =
      typeof monitor?.geometry_scale === 'number' && monitor.geometry_scale > 0
        ? monitor.geometry_scale
        : this._getMonitorScale(primaryIdx);
    const panelVisible = panel ? panel.visible !== false : false;
    const panelHeight = typeof panel?.height === 'number' ? panel.height : -1;

    return this._topEdgeGuard.compute(monitor, {
      dockLocation,
      isPrimary,
      panelHeight,
      scaleFactor,
      panelVisible,
    });
  }

  restorePanelLayoutOnly() {
    this.setScrollToWorkspace(false);
    this._slotStateMachine.restore();

    const panel = this._getPanel();
    if (panel && this._heightSnapshot?.captured) {
      panel.height = this._heightSnapshot.panelHeight;
      this._topEdgeGuard.notifyPanelHeightChanged(panel.height);
    }

    this._desiredState.heightEnabled = false;
    this._panelActive = false;
  }

  restorePanelStripState() {
    this.restorePanelLayoutOnly();
  }

  restore() {
    this.unmountStatusArea();
    this.restorePanelLayoutOnly();
    this._heightSnapshot = null;
  }

  getDebugState() {
    return {
      panelActive: this._panelActive,
      mounted: this.isStatusAreaMounted(),
      mountedAlignment: this._mountedAlignment,
      scrollConnected: this._scrollConnected,
      heightSnapshot: this._heightSnapshot ? { ...this._heightSnapshot } : null,
      slotSnapshot: this._slotStateMachine.snapshot,
    };
  }
}
