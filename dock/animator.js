/*
 * Dash2Panel Dock — 1:1 Parabolic Magnification Animator & Actor Pool
 *
 * Original work Copyright (C) 2022-2026 icedman (dash2dock-lite)
 * Modified 2026 by vxxuz for dash2panel-dock (GNOME Shell 46-51 unification,
 * P0-01 Compat.isActorDestroying guards, P0-07 _bounceHandles tracking & cancel,
 * P1-03 didBounce OR-accumulation, single-scale slide-out, null guards,
 * P1-08 reduced-motion support, cyclic import elimination)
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

'use strict';

import { Vector } from '../vector.js';
import { Bounce, Linear } from './effects/easing.js';

let St = null;
let Compat = null;
let Dot = null;
let DockItemDotsOverlay = null;
let DockItemBadgeOverlay = null;
let live = () => {
  // No-op when optional probe module is unavailable
};

let DockPosition = {
  BOTTOM: 'bottom',
  LEFT: 'left',
  RIGHT: 'right',
  TOP: 'top',
};

try {
  St = (await import('gi://St')).default;
} catch {
  // St unavailable in standalone GJS unit-test environments
}
try {
  const constants = await import('../constants.js');
  if (constants?.DockPosition) {
    DockPosition = constants.DockPosition;
  }
} catch {
  // fallback DockPosition in isolated SA2 unit tests
}
try {
  Compat = await import('../compat.js');
} catch {
  // optional in isolated SA2 unit tests
}
try {
  const dotMod = await import('./widgets/dot.js');
  Dot = dotMod.Dot;
} catch {
  // optional in standalone GJS unit tests
}
try {
  const itemsMod = await import('./dockItems.js');
  DockItemDotsOverlay = itemsMod.DockItemDotsOverlay;
  DockItemBadgeOverlay = itemsMod.DockItemBadgeOverlay;
} catch {
  // optional in standalone GJS unit tests
}
try {
  const probeMod = await import('../probe.js');
  if (typeof probeMod.live === 'function') {
    live = probeMod.live;
  }
} catch {
  // optional in standalone GJS unit tests
}

const ANIM_SIZE_PER_SEC = 250 / 1000;
const ANIM_ICON_RAISE = 0.5;
const ANIM_ICON_SCALE = 1.5;
const DOT_CANVAS_SIZE = 96;

/**
 * Evaluate the 1D parabolic magnification curve (Cosine Bell / Linear / Smoothstep).
 *
 * @param {number} u Icon resting coordinate
 * @param {number} xm Pointer coordinate
 * @param {number} R Effect radius
 * @param {number} M Maximum scale at pointer
 * @param {number} [type=0] 0=Cosine Bell, 1=Linear Proximity, 2=Smoothstep
 * @returns {number}
 */
export function getScale(u, xm, R, M, type = 0) {
  const dist = Math.abs(u - xm);
  if (dist >= R || R <= 0) {
    return 1.0;
  }
  const t = 1.0 - dist / R;
  let factor = t;

  if (type === 1) {
    factor = t;
  } else if (type === 2) {
    factor = t * t * (3 - 2 * t);
  } else {
    factor = Math.cos((dist / R) * (Math.PI / 2));
  }

  return 1.0 + (M - 1.0) * factor;
}

/**
 * Boolean OR-accumulation helper for bounce loop state (fixes AN-2 overwrite bug).
 *
 * @param {boolean} current Accumulated didBounce flag
 * @param {boolean} iconBouncing Current icon's _bounce flag
 * @returns {boolean}
 */
export function accumulateBounceFlag(current, iconBouncing) {
  return Boolean(current || iconBouncing);
}

/**
 * Compute autohide slide-out translation offset without double scaleFactor
 * multiplication (fixes AN-3). Background dimensions and edgeDistance are
 * already in scaled pixels; only the 8 logical-px safety margin is scaled.
 *
 * @param {object} params Slide geometry parameters
 * @returns {{ targetX: number, targetY: number }}
 */
export function computeSlideOutTarget({
  vertical,
  position,
  bgWidth = 0,
  bgHeight = 0,
  edgeDistance = 0,
  scaleFactor = 1,
}) {
  const safeScale =
    typeof scaleFactor === 'number' && Number.isFinite(scaleFactor) && scaleFactor > 0
      ? scaleFactor
      : 1;
  const margin = 8 * safeScale;
  const absEdge = Math.abs(edgeDistance || 0);
  let targetX = 0;
  let targetY = 0;

  if (vertical) {
    const dist = bgWidth + absEdge + margin;
    targetX = position === DockPosition.LEFT ? -dist : dist;
  } else {
    const dist = bgHeight + absEdge + margin;
    targetY = position === DockPosition.BOTTOM ? dist : -dist;
  }

  return { targetX, targetY };
}

export const Animator = class {
  constructor() {
    this._renderers = [];
    this._dots = [];
    this._badges = [];
    this._bounceHandles = new Set();
    this._dwellIcon = null;
    this._dwellTick = 0;
    this._bms = null;
    this._blur_effects = null;
    this._target = null;
    this._computed = null;
    this._destroyed = false;
    live('animator', 1);
  }

  enable() {
    if (!this._renderers) {
      this._renderers = [];
      this._dots = [];
      this._badges = [];
    }
    if (!this._bounceHandles) {
      this._bounceHandles = new Set();
    }
    this._computed = null;
  }

  cancelBounces() {
    if (!this._bounceHandles) {
      return;
    }
    const hiTimer = this.dock?.extension?._hiTimer ?? this.extension?._hiTimer;
    for (const handle of this._bounceHandles) {
      try {
        hiTimer?.cancel?.(handle);
      } catch (err) {
        console.error('d2pd: animator cancelBounces', err);
      }
    }
    this._bounceHandles.clear();
  }

  disable() {
    this.cancelBounces();
    this._destroyPool();
    // Only non-pool children remain (services' clock/calendar); unparent until
    // dock._cleanupIcon destroys them with their owning item.
    this._target?.remove_all_children?.();
    this._target = null;
    this._computed = null;
    this._dwellIcon = null;
    this._dwellTick = 0;
    this._bms = null;
    this._blur_effects = null;
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    live('animator', -1);
    this.disable();
    this.dock = null;
    this.extension = null;
  }

  _destroyPool() {
    [this._renderers, this._dots, this._badges].forEach((pool) => {
      (pool || []).forEach((actor) => actor?.destroy?.());
    });
    this._renderers = [];
    this._dots = [];
    this._badges = [];
  }

  _isReducedMotion(dock) {
    const ext = dock?.extension ?? this.extension;
    if (!ext) return false;
    if (ext.reduced_motion === true) return true;
    try {
      if (ext._interfaceSettings?.get_boolean?.('enable-animations') === false) {
        return true;
      }
    } catch {
      // ignore missing interface setting
    }
    return false;
  }

  _precreateResources(dock) {
    if (!dock._icons || !St || !Dot || !DockItemDotsOverlay || !DockItemBadgeOverlay) {
      return false;
    }

    const count = dock._icons.length;
    if (dock.renderArea.get_children().length === 0) {
      this._destroyPool();
    }
    this._target = dock.renderArea;

    while (this._renderers.length < count) {
      const target = dock.renderArea;
      const renderer = new St.Icon({
        icon_name: 'file',
        name: 'd2pdIcon',
        reactive: true,
        icon_size: 24,
      });
      renderer.visible = false;
      target.add_child(renderer);
      this._renderers.push(renderer);

      const dots = new DockItemDotsOverlay(new Dot(DOT_CANVAS_SIZE), {
        name: 'd2pdDotsOverlay',
      });
      dots.visible = false;
      target.add_child(dots);
      this._dots.push(dots);

      const badge = new DockItemBadgeOverlay(new Dot(DOT_CANVAS_SIZE), {
        name: 'd2pdBadgeOverlay',
      });
      badge.visible = false;
      target.add_child(badge);
      this._badges.push(badge);
    }

    for (let i = dock._icons.length; i < this._renderers.length; i++) {
      this._renderers[i].visible = false;
      this._dots[i].visible = false;
      this._badges[i].visible = false;
    }

    return true;
  }

  animate(dt) {
    try {
      this._animate(dt);
    } catch (err) {
      console.error('d2pd: animator animate', err);
    }
  }

  _animate(dt) {
    const dock = this.dock;
    if (!dock || this._destroyed) return;

    if (dock._hoveredIcon) {
      dock._lastHoveredIcon = dock._hoveredIcon;
    }

    if (dock._needsLayout) {
      if (!dock.relayout()) {
        return;
      }
    }

    dock._snapToContainerEdge(dock, dock.dash, true);

    if (!dock._icons || !dock._icons.length) {
      return;
    }

    if (!dock.renderArea?.has_allocation()) {
      return;
    }

    if (!this._precreateResources(dock)) {
      return;
    }

    const reducedMotion = this._isReducedMotion(dock);

    // Startup fade-in opacity (0ms instant cut under reduced-motion)
    let didFadeIn = false;
    if (dock.opacity < 255) {
      if (reducedMotion) {
        dock.opacity = 255;
        dock.renderArea.opacity = 255;
      } else {
        let opacityPerSecond = 255 / 500;
        didFadeIn = true;
        const dst = 255 - dock.opacity;
        const mag = Math.abs(dst);
        const dir = Math.sign(dst);
        if (dt > 0 && opacityPerSecond > mag / dt) {
          opacityPerSecond = mag / dt;
        }
        dock.opacity += Math.floor(opacityPerSecond * dt * dir);
        if (dock.renderArea.opacity < 255 && dock.opacity > 50) {
          dock.renderArea.opacity = dock.opacity;
        }
      }
    }

    const m = dock.getMonitor();
    if (!m) {
      return;
    }

    let pointer = global.get_pointer();
    if (dock.extension.simulated_pointer) {
      pointer = [...dock.extension.simulated_pointer];
    }
    if (dock.simulated_pointer) {
      pointer = [...dock.simulated_pointer];
    }

    // Disable scale distortion while hovering the active DockItemList trigger
    if (
      dock._list &&
      dock._list.visible &&
      dock._list._box &&
      dock._lastHoveredIcon === dock._list._target
    ) {
      pointer[1] -= dock._iconSize * dock._scaleFactor;
    }

    const [px, py] = pointer;
    const vertical = dock.isVertical();
    let isWithin = dock._isWithinDash([px, py]);
    if (m.inFullscreen) {
      isWithin = false;
    }

    let animated = isWithin;
    dock.animated = animated;

    const rawIcons = dock._icons;
    const iconSize = dock._iconSizeScaledDown;
    const scaleFactor = dock._scaleFactor || 1;

    const animateIcons = [];
    let idx = 0;
    let prevIcon = null;

    rawIcons.forEach((icon) => {
      if (
        !icon ||
        !icon._icon ||
        Compat?.isActorDestroying?.(icon) ||
        Compat?.isActorDestroying?.(icon._icon)
      ) {
        return;
      }
      const pos = icon.get_transformed_position();
      if (!pos || Number.isNaN(pos[0]) || Number.isNaN(pos[1])) return;

      if (icon._found && !icon._handled) {
        icon._handled = true;
        dock._maybeBounce(icon, true);
      }

      icon._pos = [...pos];
      icon._fixedPosition = [...pos];
      icon._target = pos;
      icon._targetScale = 1;
      icon._idx = idx++;

      icon._prev = prevIcon;
      icon._next = null;
      if (prevIcon) {
        prevIcon._next = icon;
      }
      prevIcon = icon;
      animateIcons.push(icon);
    });

    // AN-4 guard: bail cleanly before Step 2 if no positioned icons exist
    if (animateIcons.length === 0) {
      return;
    }
    const firstIconObj = animateIcons[0];
    const lastIconObj = animateIcons[animateIcons.length - 1];
    if (!firstIconObj?._fixedPosition || !lastIconObj?._fixedPosition) {
      return;
    }

    let noAnimation = !dock.extension.animate_icons_unmute || reducedMotion;
    if (dock._dragging) {
      noAnimation = true;
      isWithin = true;
    }

    let didBounce = false;

    // Animation parameters
    let edgeDistance = dock._edge_distance;
    const rise = reducedMotion
      ? 0
      : (dock.extension.animation_rise || 0) * ANIM_ICON_RAISE;
    const magnify = reducedMotion
      ? 0
      : (dock.extension.animation_magnify || 0) * ANIM_ICON_SCALE;

    const threshold = (iconSize + 10) * 2.5 * scaleFactor;
    if (animated && edgeDistance < 0) {
      edgeDistance = 0;
    }

    const scaleAtMax = 1.0 + magnify;

    const NUM_ICONS = animateIcons.length;
    const NUM_IMAGINARY = 4;
    const TOTAL_CALC_ICONS = NUM_IMAGINARY + NUM_ICONS + NUM_IMAGINARY;

    const firstIconPos = vertical
      ? firstIconObj._fixedPosition[1]
      : firstIconObj._fixedPosition[0];
    const staticDockStart = firstIconPos;

    const restingCenters = [];
    for (let i = 0; i < NUM_ICONS; i++) {
      const icon = animateIcons[i];
      const posI = vertical ? icon._fixedPosition[1] : icon._fixedPosition[0];
      const sizeI = vertical ? icon.height : icon.width;
      restingCenters.push(posI + sizeI / 2 - staticDockStart);
    }

    const lastIconPos = vertical
      ? lastIconObj._fixedPosition[1]
      : lastIconObj._fixedPosition[0];
    const lastIconSize = vertical ? lastIconObj.height : lastIconObj.width;
    const restingL = lastIconPos + lastIconSize - firstIconPos;

    const ICON_SIZE = iconSize * scaleFactor;
    const spacingMargin = 8.0 * (dock.extension.icon_spacing || 0.0);
    const basePadding = 2.0 * spacingMargin + 2.0;
    const activePadding = basePadding;
    const activeContainerWidth = ICON_SIZE + activePadding;

    // Hit-test strictly within the visual bounds of the dock
    const primaryMouseVal = vertical ? py : px;
    const secondaryMouseVal = vertical ? px : py;
    const firstIconSecondary = vertical
      ? firstIconObj._fixedPosition[0]
      : firstIconObj._fixedPosition[1];

    const dockPad =
      iconSize * 0.1 * (dock.extension.dock_padding || 0) * scaleFactor;
    const tx1 = firstIconObj._icon
      ? vertical
        ? firstIconObj._icon.translationY
        : firstIconObj._icon.translationX
      : 0;
    const tx2 = lastIconObj._icon
      ? vertical
        ? lastIconObj._icon.translationY
        : lastIconObj._icon.translationX
      : 0;

    const dockVisualStart =
      staticDockStart + (animated ? Math.min(0, tx1) : 0) - dockPad;
    const dockVisualEnd =
      staticDockStart + restingL + (animated ? Math.max(0, tx2) : 0) + dockPad;
    const isWithinPrimary =
      primaryMouseVal >= dockVisualStart && primaryMouseVal <= dockVisualEnd;

    const iconCenterSec = firstIconSecondary + ICON_SIZE / 2;
    const secondaryDist = Math.abs(secondaryMouseVal - iconCenterSec);
    const maxSecReach = animated
      ? (scaleAtMax * ICON_SIZE) / 2 + rise * scaleFactor + dockPad + 4
      : ICON_SIZE / 2 + dockPad + 4;
    const isWithinSecondary = secondaryDist <= maxSecReach;

    isWithin = isWithinPrimary && isWithinSecondary && !m.inFullscreen;
    animated = isWithin;
    dock.animated = animated;

    const staticCenters = [];
    for (let i = 0; i < TOTAL_CALC_ICONS; i++) {
      staticCenters.push(i * activeContainerWidth + activeContainerWidth / 2);
    }

    const primaryMouse = vertical ? py : px;
    const activeUnpackedL = NUM_ICONS * activeContainerWidth;
    const unwarpedActiveStartX =
      staticDockStart - (activeUnpackedL - restingL) / 2;
    const xmLocalActive = primaryMouse - unwarpedActiveStartX;

    const firstRealStaticLeft = staticCenters[NUM_IMAGINARY] - ICON_SIZE / 2;
    const xmLocalCalculated = xmLocalActive + firstRealStaticLeft;
    const totalCalcStaticL = TOTAL_CALC_ICONS * activeContainerWidth;
    const xmClamped = Math.max(0, Math.min(totalCalcStaticL, xmLocalCalculated));

    const curveType = dock.extension.animation_rise_curve ?? 0;
    const iconScales = [];
    const iconWidths = [];
    const hoverActive = isWithin;

    for (let i = 0; i < TOTAL_CALC_ICONS; i++) {
      if (!hoverActive || noAnimation) {
        iconScales.push(1.0);
        iconWidths.push(ICON_SIZE);
      } else {
        const xi = staticCenters[i];
        const scale = getScale(xi, xmClamped, threshold, scaleAtMax, curveType);
        iconScales.push(scale);
        iconWidths.push(ICON_SIZE * scale);
      }
    }

    const packedCenters = [];
    let currentPos = 0;
    for (let i = 0; i < TOTAL_CALC_ICONS; i++) {
      const halfW = iconWidths[i] / 2;
      if (i === 0) {
        currentPos = halfW;
      } else {
        currentPos += iconWidths[i - 1] / 2 + halfW + activePadding;
      }
      packedCenters.push(currentPos);
    }
    const activeL =
      packedCenters[TOTAL_CALC_ICONS - 1] +
      iconWidths[TOTAL_CALC_ICONS - 1] / 2;

    const centerMouse = totalCalcStaticL / 2;
    const centerWidths = [];
    const activeHoverFactor = hoverActive && !noAnimation ? 1.0 : 0.0;
    for (let i = 0; i < TOTAL_CALC_ICONS; i++) {
      const xi = staticCenters[i];
      const targetScale = getScale(
        xi,
        centerMouse,
        threshold,
        scaleAtMax,
        curveType
      );
      const scale = 1.0 + (targetScale - 1.0) * activeHoverFactor;
      centerWidths.push(ICON_SIZE * scale);
    }

    let currentCenterPos = 0;
    for (let i = 0; i < TOTAL_CALC_ICONS; i++) {
      const halfW = centerWidths[i] / 2;
      if (i === 0) {
        currentCenterPos = halfW;
      } else {
        currentCenterPos += centerWidths[i - 1] / 2 + halfW + activePadding;
      }
    }
    const centerPackedL =
      currentCenterPos + centerWidths[TOTAL_CALC_ICONS - 1] / 2;

    const variance = centerPackedL - activeL;
    const adjustedIconWidths = [];
    for (let i = 0; i < TOTAL_CALC_ICONS; i++) {
      adjustedIconWidths.push(iconWidths[i] + variance / TOTAL_CALC_ICONS);
    }

    let realLeftEdgeUnshifted = 0;
    for (let i = 0; i < NUM_IMAGINARY; i++) {
      realLeftEdgeUnshifted += adjustedIconWidths[i];
    }
    realLeftEdgeUnshifted += NUM_IMAGINARY * activePadding;

    const adjustedPackedCenters = [];
    let adjCurrentPos = 0;
    for (let i = 0; i < TOTAL_CALC_ICONS; i++) {
      const halfW = adjustedIconWidths[i] / 2;
      if (i === 0) {
        adjCurrentPos = halfW;
      } else {
        adjCurrentPos += adjustedIconWidths[i - 1] / 2 + halfW + activePadding;
      }
      adjustedPackedCenters.push(adjCurrentPos);
    }

    const realLeftEdge =
      adjustedPackedCenters[NUM_IMAGINARY] -
      adjustedIconWidths[NUM_IMAGINARY] / 2;
    const realRightEdge =
      adjustedPackedCenters[NUM_IMAGINARY + NUM_ICONS - 1] +
      adjustedIconWidths[NUM_IMAGINARY + NUM_ICONS - 1] / 2;
    const realActiveL = realRightEdge - realLeftEdge;

    const centeringShift = (restingL - realActiveL) / 2;

    let nearestIcon = null;
    let minDistance = Infinity;

    if (hoverActive && (!noAnimation || reducedMotion)) {
      animateIcons.forEach((icon, i) => {
        if (!icon._icon) return;
        const calcIndex = i + NUM_IMAGINARY;
        const pc = adjustedPackedCenters[calcIndex];
        const activeCenter = pc - realLeftEdgeUnshifted;
        const visualCenter = staticDockStart + activeCenter + centeringShift;
        const dist = Math.abs(visualCenter - primaryMouse);

        if (dist < minDistance) {
          minDistance = dist;
          nearestIcon = icon;
        }
      });

      if (nearestIcon) {
        const nearestIndex = animateIcons.indexOf(nearestIcon) + NUM_IMAGINARY;
        const nearestScale = iconScales[nearestIndex] ?? 1.0;
        const halfWidth = (ICON_SIZE * nearestScale) / 2 + activePadding;
        if (minDistance > halfWidth) {
          nearestIcon = null;
        }
      }
    }

    let didScale = nearestIcon !== null && !reducedMotion;
    const hoveredIcon = nearestIcon;
    dock._nearestIcon = nearestIcon;
    dock._hoveredIcon = nearestIcon;

    animateIcons.forEach((icon, i) => {
      if (!icon._icon) return;

      const calcIndex = i + NUM_IMAGINARY;
      const pc = adjustedPackedCenters[calcIndex];
      const activeCenter = pc - realLeftEdgeUnshifted;
      const visualCenter = staticDockStart + activeCenter + centeringShift;
      icon._visualCenter = visualCenter;

      icon._translate = noAnimation
        ? 0
        : activeCenter + centeringShift - restingCenters[i];

      const originalScale = noAnimation ? 1.0 : iconScales[calcIndex];
      icon._scale = originalScale;
      icon._targetScale = originalScale;

      const sz = iconSize * (originalScale - 1) * scaleFactor;
      icon._translateRise = noAnimation ? 0 : sz * rise;

      if (
        icon._icon.gicon &&
        icon._icon.gicon.file != null &&
        !icon._icon.gicon.file?.get_path()?.toLowerCase().endsWith('svg')
      ) {
        // skip scaling non-SVG file icons for performance
      } else {
        icon._icon.set_scale(originalScale, originalScale);
      }
    });

    // Interpolation / Animation
    const renderOffset = dock.renderArea.get_transformed_position();
    if (
      !renderOffset ||
      Number.isNaN(renderOffset[0]) ||
      Number.isNaN(renderOffset[1])
    ) {
      return;
    }

    const first = animateIcons[0];
    const last = animateIcons[animateIcons.length - 1];

    let slowDown = dock.extension._config?.speed_up || 1;
    if (!didScale) {
      slowDown = 0.5;
    }

    animateIcons.forEach((icon) => {
      if (!icon._icon) return;

      icon._scale = icon._targetScale;

      const isTopOrLeft =
        dock._position === DockPosition.TOP ||
        dock._position === DockPosition.LEFT;
      const riseDirection = isTopOrLeft ? 1 : -1;

      let translationX;
      let translationY;
      if (vertical) {
        translationX = icon._translateRise * riseDirection;
        translationY = icon._translate;
      } else {
        translationX = icon._translate;
        translationY = icon._translateRise * riseDirection;
      }

      if (reducedMotion) {
        icon._icon.translationX = translationX;
        icon._icon.translationY = translationY;
      } else {
        const baseLerpFactor = 0.42 * slowDown;
        let factor = 1.0 - Math.pow(1.0 - baseLerpFactor, dt / 16.6);
        if (Number.isNaN(factor) || factor > 1.0) factor = 1.0;
        if (factor < 0.0) factor = 0.0;

        translationX =
          icon._icon.translationX +
          (translationX - icon._icon.translationX) * factor;
        translationY =
          icon._icon.translationY +
          (translationY - icon._icon.translationY) * factor;

        if (dock.extension.animation_fps > 0) {
          icon._icon.translationX = translationX;
          icon._icon.translationY = translationY;
        } else {
          icon._icon.translationX =
            (icon._icon.translationX + translationX * 3) / 4;
          icon._icon.translationY =
            (icon._icon.translationY + translationY * 3) / 4;
        }
      }

      if (icon._appwell) {
        icon._appwell.translationX = 0;
        icon._appwell.translationY = 0;
        // AN-2 fix: OR-accumulate instead of overwriting per icon
        didBounce = accumulateBounceFlag(didBounce, icon._appwell._bounce);
        icon._appwell._bounce = false;
      }
    });

    // Proxy Renderer Pool & Icon Resolution
    animateIcons.forEach((icon) => {
      if (!icon._icon) return;
      {
        let iconName = icon._icon.icon_name;
        const appName =
          icon._appwell?.app?.app_info?.get_id?.()?.replace('.desktop', '') ??
          null;
        let gicon = null;

        if (dock.extension.icon_map || dock.extension.app_map) {
          if (dock.extension.icon_map_cache?.[iconName]) {
            gicon = dock.extension.icon_map_cache[iconName];
          }
          if (!gicon && dock.extension.icon_map?.[iconName]) {
            iconName = dock.extension.icon_map[iconName];
          }
          if (appName && dock.extension.app_map_cache?.[appName]) {
            gicon = dock.extension.app_map_cache[appName];
          }
          if (!gicon && appName && dock.extension.app_map?.[appName]) {
            iconName = dock.extension.app_map[appName];
          }
        }

        icon._renderer = this._renderers[icon._idx];
        icon._renderer._icon = icon._icon;
        icon._renderer.set_style_class_name('');

        if (!icon._appwell?._bounce) {
          icon._renderer.translationX = 0;
          icon._renderer.translationY = 0;
        }

        const renderer = icon._renderer;
        if (gicon) {
          renderer.gicon = gicon;
          if (icon._icon.gicon && icon._icon.gicon.file) {
            icon._icon.gicon = gicon;
          }
        } else if (iconName) {
          renderer.icon_name = iconName;
        } else if (icon._icon.gicon) {
          renderer.gicon = icon._icon.gicon;
        }

        // Scale interpolation at renderer
        const unscaledIconSize = dock._iconSizeScaledDown * scaleFactor;
        let targetSize = unscaledIconSize * icon._targetScale;
        const currentSize = renderer.icon_size * renderer.scaleX;

        if (reducedMotion) {
          icon._deltaSize = 0;
          icon._targetSize = targetSize;
        } else {
          const dst = targetSize - currentSize;
          const mag = Math.abs(dst);
          const dir = Math.sign(dst);
          const pixelOverTime = ANIM_SIZE_PER_SEC * slowDown;
          let appliedSize = pixelOverTime * dir * dt;
          if (Math.abs(appliedSize) > mag) {
            appliedSize = dst * 0.5;
          }
          targetSize = currentSize + appliedSize;
          icon._deltaSize = appliedSize;
          icon._targetSize = targetSize;
        }
        icon._scale = unscaledIconSize > 0 ? targetSize / unscaledIconSize : 1;

        const baseSize = 32 * (dock.extension.icon_quality || 1);
        if (renderer.icon_size !== baseSize) {
          renderer.set_size(baseSize, baseSize);
          renderer.set_icon_size(baseSize);
        }
        const scaleToTarget = targetSize / baseSize;
        renderer.set_scale(scaleToTarget, scaleToTarget);

        const p = icon.get_transformed_position();
        let adjustX = icon.width / 2 - targetSize / 2;
        let adjustY = icon.height / 2 - targetSize / 2;

        if (targetSize > icon.height) {
          const lift = (targetSize - icon.height) * 0.5;
          if (vertical) {
            adjustX += lift * (dock._position === DockPosition.LEFT ? 1 : -1);
          } else {
            adjustY += lift * (dock._position === DockPosition.BOTTOM ? -1 : 1);
          }
        }

        if (!Number.isNaN(p[0]) && !Number.isNaN(p[1])) {
          const iconContainer = icon._icon.get_parent();
          if (iconContainer) {
            if (vertical) {
              iconContainer.translationX = adjustX / 2;
            } else {
              iconContainer.translationY = adjustY / 2;
            }

            const ry = p[1] + adjustY + icon._icon.translationY - renderOffset[1];
            renderer.set_position(
              p[0] + adjustX + icon._icon.translationX - renderOffset[0],
              ry
            );
            renderer.visible = true;
          }
          icon._px = p[0] - renderOffset[0];
          icon._py = p[1] - renderOffset[1];
        }

        // Hover label dwell (450ms)
        let hideLabel = true;
        if (
          !dock.extension.hide_labels &&
          icon === hoveredIcon &&
          icon._label &&
          icon._label.text &&
          icon._label.text.length
        ) {
          if (this._dwellIcon === icon) {
            this._dwellTick += dt;
            if (
              this._dwellTick > 450 &&
              (icon._targetScale > 1 || magnify === 0 || reducedMotion)
            ) {
              try {
                hideLabel = false;
                if (reducedMotion || icon._label.opacity >= 230) {
                  icon._label.opacity = 255;
                } else {
                  icon._label.opacity += 25;
                }
              } catch {
                // label not ready
              }
            }
          } else {
            this._dwellTick = 0;
          }
          this._dwellIcon = icon;
          this.alignLabel(icon);
        }

        if (hideLabel && icon._label) {
          icon._label.opacity = 0;
        }

        renderer.opacity =
          icon._icon === dock._dragged && dock._dragging ? 75 : 255;
      }

      // Notification badges (AN-5 null-safe lookup)
      const badge = this._badges[icon._idx];
      icon._badge = badge;
      badge?.hide();
      if (icon !== dock._dragged && badge) {
        const appId = icon._appwell
          ? (Compat?.getAppId?.(icon._appwell) ??
            icon._appwell.app?.get_id?.() ??
            '')
          : '';
        const appNotices = appId
          ? dock.extension.services?._appNotices?.[appId]
          : null;
        const noticesCount = appNotices?.count ?? 0;

        if (noticesCount > 0) {
          badge.update(icon, {
            noticesCount,
            position: dock._position,
            vertical,
            extension: dock.extension,
            dock,
          });
          badge.width = icon._renderer.width * icon._renderer.scaleX;
          badge.height = badge.width;
          badge.x = icon._renderer.x;
          badge.y = icon._renderer.y;
          badge.translationX = icon._renderer.translationX;
          badge.translationY = icon._renderer.translationY;
          badge.set_scale(icon._scale, icon._scale);
          badge.show();
        } else {
          badge.translationX = 0;
          badge.translationY = 0;
        }
      } else if (badge) {
        badge.translationX = 0;
        badge.translationY = 0;
      }

      // Running indicator dots
      const dots = this._dots[icon._idx];
      icon._dots = dots;
      dots?.hide();
      if (
        icon !== dock._dragged &&
        icon._appwell &&
        icon._appwell.app &&
        icon._appwell.app.get_n_windows
      ) {
        const appCount = dock.getAppWindowsFiltered(icon._appwell.app).length;
        if (dots && appCount > 0) {
          dots.update(icon, {
            appCount,
            position: dock._position,
            vertical,
            extension: dock.extension,
            dock,
          });
          dots.width = icon._renderer.width * icon._renderer.scaleX;
          dots.height = dots.width;
          dots.x = icon._renderer.x;
          dots.y = icon._renderer.y;
          dots.set_scale(icon._scale, icon._scale);
          dots.show();
        }
      }

      // Custom widgets / live icons
      if (dock.extension.services) {
        dock.extension.services.updateIcon(icon, {
          scaleFactor,
          iconSize,
          dock,
        });
      }
    });

    // Separators
    (dock._separators ?? []).forEach((actor) => {
      const prev = actor._prev;
      const next = actor._next;
      if (prev && next && prev._icon && next._icon) {
        actor.translationX =
          (prev._icon.translationX + next._icon.translationX) / 2;
        actor.translationY =
          (prev._icon.translationY + next._icon.translationY) / 2;
        const thickness = dock.extension.separator_thickness || 0;
        if (vertical) {
          actor.width = iconSize * 0.5 * scaleFactor;
          actor.height = thickness + 0.5;
        } else {
          actor.width = thickness + 0.5;
          actor.height = iconSize * 0.75 * scaleFactor;
        }
        actor.visible = thickness > 0;
      }

      const any = next ?? prev;
      if (!vertical && any) {
        actor.translationY = any.height / 2 - actor.height / 2;
      }
    });

    // Slide in / slide out (AN-3 single scaleFactor fix + reduced-motion instant snap)
    let targetX = 0;
    let targetY = 0;
    if (dock._hidden && dock.extension.autohide_dash && isWithin) {
      dock.slideIn();
    }

    const edgeDirectionMultiplier =
      dock._position === DockPosition.BOTTOM ||
      dock._position === DockPosition.RIGHT
        ? 1
        : -1;

    if (dock._hidden) {
      const slide = computeSlideOutTarget({
        vertical,
        position: dock._position,
        bgWidth: dock._background?.width ?? 0,
        bgHeight: dock._background?.height ?? 0,
        edgeDistance,
        scaleFactor,
      });
      targetX = slide.targetX;
      targetY = slide.targetY;
    }

    if (vertical) {
      targetX += edgeDistance * -edgeDirectionMultiplier;
    } else {
      targetY += edgeDistance * -edgeDirectionMultiplier;
    }

    if (reducedMotion) {
      dock.dash.translationX = targetX;
      dock.dash.translationY = targetY;
    } else {
      let translationX = targetX;
      let translationY = targetY;
      const speed =
        (150 + 300 * (dock.extension.autohide_speed ?? 0.5) * scaleFactor) /
        1000;

      const v1 = new Vector([targetX, targetY, 0]);
      const v2 = new Vector([dock.dash.translationX, dock.dash.translationY, 0]);
      const dst = v1.subtract(v2);
      const mag = dst.magnitude();
      if (mag > 0) {
        const v3 = v2.add(dst.multiplyScalar(Math.min(1, speed)));
        translationX = v3.x;
        translationY = v3.y;
      }

      dock.dash.translationX = translationX;
      dock.dash.translationY = translationY;
    }

    // Background & Struts (ST-4 per-dock border style)
    {
      dock._background.style =
        dock._getBackgroundStyle?.() ?? dock.extension._backgroundStyle ?? '';
      dock._background.update({
        first,
        last,
        iconSize: dock._iconSizeScaledDown,
        scaleFactor,
        position: dock._position,
        vertical,
        panel_mode: dock.extension.panel_mode,
        dock,
      });

      if (vertical) {
        dock.struts.width =
          dock._background.width +
          iconSize * 0.2 * scaleFactor +
          edgeDistance -
          dock._background._padding * scaleFactor;
        dock.struts.height = dock.height;

        if (dock.extension.autohide_dash) {
          dock.struts.y = dock._background.y + dock._monitor.y;
          dock.struts.height = dock._background.height;
        }

        if (dock._position === DockPosition.RIGHT) {
          dock.struts.x = dock.x + dock.width - dock.struts.width;
        } else {
          dock.struts.x = dock.x;
        }
      } else {
        dock.struts.width = dock.width;
        dock.struts.height =
          dock._background.height +
          iconSize * 0.2 * scaleFactor +
          edgeDistance -
          dock._background._padding * scaleFactor;

        if (dock.extension.autohide_dash) {
          dock.struts.x = dock._background.x + dock._monitor.x;
          dock.struts.width = dock._background.width;
        }

        if (dock._position === DockPosition.BOTTOM) {
          dock.struts.y = dock.y + dock.height - dock.struts.height;
        } else {
          dock.struts.y = dock.y;
        }
      }

      dock._updateTransparenies();
    }

    dock.struts.visible = !dock._hidden;
    dock.dash.opacity = 255;

    // Fan-out Downloads list animation
    if (dock._list && dock._list.visible && dock._list._target) {
      dock._list.animate(dt);
      didScale = true;
    }

    if (didFadeIn || didScale || dock._dragging || didBounce) {
      dock.autohider._debounceCheckHide();
      dock._debounceEndAnimation();
    }

    dock.extension.integrations?.bms_update_size?.(this);
  }

  alignLabel(icon) {
    if (!icon || !icon._label || Compat?.isActorDestroying?.(icon)) return;
    const renderer =
      icon._renderer ||
      (icon._idx !== undefined ? this._renderers?.[icon._idx] : null);

    const dock = this.dock;
    if (!dock) return;

    let tPos;
    let tSize;
    if (renderer) {
      tSize = renderer.get_transformed_size();
      tPos = renderer.get_transformed_position();
    } else {
      const iconActor = icon._icon || icon;
      tSize = iconActor.get_transformed_size();
      tPos = iconActor.get_transformed_position();
    }

    if (Number.isNaN(tPos[0]) || Number.isNaN(tPos[1])) {
      tPos = [0, 0];
    }
    const sw = !Number.isNaN(tSize[0]) ? tSize[0] : 0;
    let sh = !Number.isNaN(tSize[1]) ? tSize[1] : 0;

    const lsz = icon._label.get_transformed_size();
    let lw = !Number.isNaN(lsz[0]) && lsz[0] > 0 ? lsz[0] : 0;
    let lh = !Number.isNaN(lsz[1]) && lsz[1] > 0 ? lsz[1] : 0;
    if (!lw || !lh) {
      try {
        const [, natW] = icon._label.get_preferred_width(-1);
        const [, natH] = icon._label.get_preferred_height(natW);
        lw = lw || natW || icon._label.width || 0;
        lh = lh || natH || icon._label.height || 0;
      } catch {
        lw = lw || icon._label.width || 0;
        lh = lh || icon._label.height || 0;
      }
    }

    let lx = tPos[0] + sw / 2 - lw / 2;
    let ly = tPos[1] + sh / 2 - lh / 2;

    const vertical = dock.isVertical();
    const m = dock._monitor;
    const scale = m?.geometry_scale || 1;

    if (vertical) {
      if (dock._position === DockPosition.LEFT) {
        lx += sh / 1.5 + lw / 2;
      } else {
        lx -= sh / 1.5 + lw / 2;
      }
      ly += 2 * scale;
    } else {
      const magnify = dock.extension.animation_magnify;
      if (magnify === 0 || dock._iconSize <= 4) {
        sh *= 1.5;
      }
      if (dock._position === DockPosition.BOTTOM) {
        ly -= sh / 1.25;
      } else {
        ly += sh / 1.25;
      }
      lx += 2 * scale;
    }

    // Clamp horizontally inside monitor bounds so long i18n labels never clip
    if (m && Number.isFinite(m.x) && Number.isFinite(m.width) && lw > 0) {
      lx = Math.max(m.x + 4, Math.min(m.x + m.width - lw - 4, lx));
    }

    icon._label.x = Math.round(lx);
    icon._label.y = Math.round(ly);
  }

  bounceIcon(appwell) {
    const dock = this.dock;
    if (!dock || !appwell || this._destroyed) {
      return null;
    }
    // P1-08 reduced-motion: skip launch bounce (0 cycles)
    if (this._isReducedMotion(dock)) {
      return null;
    }

    const appId =
      Compat?.getAppId?.(appwell) ??
      appwell.getId?.() ??
      appwell.app?.get_id?.() ??
      appwell._id ??
      '';
    const iconSize = dock._iconSizeScaledDown || dock._iconSize || 48;
    const travel =
      (iconSize / 3) *
      ((0.25 + (dock.extension.animation_bounce_height ?? 0.75)) * 1.5);
    appwell.translation_x = 0;
    appwell.translation_y = 0;

    const getTarget = (id) => {
      if (!this._target || this._destroyed || dock._dragging) {
        return [null, null];
      }
      const icons = dock._findIcons();
      const icon = icons.find((ic) => {
        if (!ic._appwell || Compat?.isActorDestroying?.(ic)) return false;
        const icId =
          Compat?.getAppId?.(ic._appwell) ??
          ic._appwell.getId?.() ??
          ic._appwell.app?.get_id?.() ??
          ic._appwell._id ??
          '';
        return icId === id;
      });
      if (!icon || !icon._appwell) {
        return [null, null];
      }
      return [icon, icon._appwell];
    };

    const translateDecor = (container, aw) => {
      try {
        if (!container._icon || Compat?.isActorDestroying?.(container)) return;
        const badge =
          container._badge ||
          (container._idx !== undefined ? this._badges?.[container._idx] : null);
        if (dock.isVertical()) {
          if (container._renderer) {
            container._renderer.translationX = aw.translationX;
            container._renderer.translationY = 0;
          }
          if (container._image) {
            container._image.translationX = aw.translationX;
            container._image.translationY = 0;
          }
          if (badge) {
            badge.translationX = aw.translationX;
            badge.translationY = 0;
          }
        } else {
          if (container._renderer) {
            container._renderer.translationX = 0;
            container._renderer.translationY = aw.translationY;
          }
          if (container._image) {
            container._image.translationX = 0;
            container._image.translationY = aw.translationY;
          }
          if (badge) {
            badge.translationX = 0;
            badge.translationY = aw.translationY;
          }
        }
        if (container._label) {
          container._label.opacity = 0;
        }
      } catch (err) {
        console.error('d2pd: bounceIcon translateDecor', err);
      }
    };

    const makeBounceFrame = (duration, easeFn, from, delta, phase) => ({
      _duration: duration,
      _func: (f) => {
        const res = easeFn(f._time, from, delta, f._duration);
        const [container, aw] = getTarget(appId);
        if (!aw) return;
        try {
          aw._bounce = true;
          if (dock.isVertical()) {
            aw.translation_x =
              dock._position === DockPosition.LEFT ? res : -res;
          } else {
            aw.translation_y =
              dock._position === DockPosition.BOTTOM ? -res : res;
          }
        } catch (err) {
          console.error(`d2pd: bounceIcon ${phase} frame`, err);
        }
        translateDecor(container, aw);
      },
    });

    // Canonical MI-06 cycle: 200ms Linear ascent + 500ms Bounce.easeOut drop
    const baseFrames = [
      makeBounceFrame(200, Linear.easeNone, 0, travel, 'ascent'),
      makeBounceFrame(500, Bounce.easeOut, travel, -travel, 'drop'),
    ];

    const cycles = [3, 1, 2, 3][dock.extension.animation_bounce_frequency || 0] ?? 3;
    const frames = [];
    for (let i = 0; i < cycles; i++) {
      baseFrames.forEach((b) => {
        frames.push({ ...b });
      });
    }

    let handle = null;
    handle = dock.extension._hiTimer?.runAnimation([
      ...frames,
      {
        _duration: 10,
        _func: () => {
          const [container, aw] = getTarget(appId);
          if (!aw) return;
          try {
            aw._bounce = true;
            aw.translation_x = 0;
            aw.translation_y = 0;
            if (container._renderer) {
              container._renderer.translationX = 0;
              container._renderer.translationY = 0;
            }
            const badge =
              container._badge ||
              (container._idx !== undefined
                ? this._badges?.[container._idx]
                : null);
            if (badge) {
              badge.translationX = 0;
              badge.translationY = 0;
            }
          } catch (err) {
            console.error('d2pd: bounceIcon reset frame', err);
          }
          translateDecor(container, aw);
        },
      },
      {
        _duration: 10,
        _func: () => {
          if (handle) {
            this._bounceHandles.delete(handle);
          }
          const [, aw] = getTarget(appId);
          if (!aw) return;
          try {
            aw._bounce = false;
          } catch (err) {
            console.error('d2pd: bounceIcon end frame', err);
          }
        },
      },
    ]);

    if (handle) {
      this._bounceHandles.add(handle);
    }
    return handle;
  }
};
