/*
 * Dash2Panel Dock — Third-Party Extension Integrations (Blur my Shell v70+ & Compiz)
 *
 * Original work Copyright (C) 2022-2026 icedman (dash2dock-lite)
 * Modified 2026 by vxxuz for dash2panel-dock (GNOME Shell 46-51 unification,
 * P0-08 Compat.getDashBox/getAppFromDashElement, hookCompiz runtime toggle fix,
 * cached animator._bms, clean releaseBms/releaseCompiz on dock-enabled=false)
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

let Main = null;
let Compat = null;

try {
  Main = await import('resource:///org/gnome/shell/ui/main.js');
} catch {
  // Main unavailable in standalone GJS unit-test environments
}
try {
  Compat = await import('../compat.js');
} catch {
  // Compat injected via constructor options in isolated SA2 unit tests
}

const COMPIZ_UUID = 'compiz-alike-magic-lamp-effect@hermes83.github.com';
const BMS_UUID = 'blur-my-shell@aunetx';

export const Integrations = class {
  constructor(options = null) {
    this._extensionManager = options?.extensionManager ?? null;
    this._layoutManager = options?.layoutManager ?? null;
    this._compat = options?.compat ?? null;
    this._compiz = null;
    this._bms = null;
    this._boundCompizGetIcon = this.compiz_getIcon.bind(this);
  }

  _getExtensionManager() {
    return this._extensionManager ?? Main?.extensionManager ?? null;
  }

  _getLayoutManager() {
    return this._layoutManager ?? Main?.layoutManager ?? null;
  }

  _getCompat() {
    return this._compat ?? Compat ?? null;
  }

  _isDockEnabled() {
    return this.extension?.dock_enabled !== false;
  }

  enable() {
    if (!this._isDockEnabled()) {
      this.releaseCompiz();
      this.releaseBms();
      return;
    }
    this.hookCompiz(true);
    this.hookBms(true);
  }

  disable() {
    this.releaseCompiz();
    this.releaseBms();
  }

  hookCompiz(hook = true) {
    const extManager = this._getExtensionManager();
    const compiz = extManager?.lookup?.(COMPIZ_UUID);
    const stateObj = compiz?.stateObj ?? this._compiz;
    if (!stateObj) {
      return;
    }

    try {
      const shouldInstall = Boolean(
        hook && this._isDockEnabled() && this.extension?.lamp_app_animation
      );

      if (!stateObj._d2pdOrigGetIcon && typeof stateObj.getIcon === 'function') {
        stateObj._d2pdOrigGetIcon = stateObj.getIcon;
      }

      if (shouldInstall) {
        this._compiz = stateObj;
        stateObj.getIcon = this._boundCompizGetIcon;
      } else {
        if (stateObj._d2pdOrigGetIcon) {
          stateObj.getIcon = stateObj._d2pdOrigGetIcon;
        }
        if (!hook) {
          delete stateObj._d2pdOrigGetIcon;
        }
      }
    } catch (e) {
      console.error('d2pd: integrations hookCompiz', e);
    }
  }

  releaseCompiz() {
    this.hookCompiz(false);
    this._compiz = null;
  }

  compiz_getIcon(actor) {
    const layoutManager = this._getLayoutManager();
    const compat = this._getCompat();
    const primaryFallback = layoutManager?.primaryMonitor ?? {
      index: 0,
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    };

    const metaWin = actor?.meta_window ?? actor?.get_meta_window?.() ?? null;
    if (!metaWin) {
      return { x: primaryFallback.x, y: primaryFallback.y, width: 0, height: 0 };
    }

    try {
      const [success, icon] = metaWin.get_icon_geometry();
      if (success) {
        return icon;
      }
    } catch (e) {
      console.error('d2pd: integrations compiz get_icon_geometry', e);
    }

    const monitors = layoutManager?.monitors ?? [];
    const monitorIndex = metaWin.get_monitor?.() ?? primaryFallback.index;
    const monitor = monitors[monitorIndex] ?? primaryFallback;
    const docks = this.extension?.docks ?? [];
    const dock = docks.find((d) => d._monitorIndex === monitor.index) ?? null;

    const pid = metaWin.get_pid?.() ?? null;

    // Optional geometry provider fallback (e.g. Panel Strip when Dock is off)
    if (!dock) {
      const panelRect =
        pid && this.extension?.iconGeometryProvider?.findIconRectForPid
          ? this.extension.iconGeometryProvider.findIconRectForPid(pid, monitor)
          : null;
      if (panelRect) {
        return panelRect;
      }
      return { x: monitor.x, y: monitor.y, width: 0, height: 0 };
    }

    let dashIcon = null;
    const sz = dock._iconSizeScaledDown || dock._preferredIconSize?.() || 0;
    let ofs = 0;
    if (sz) {
      const scale = dock.getMonitor?.()?.geometry_scale || 1;
      ofs = (sz / 2) * scale;
    }

    if (pid && dock.dash) {
      const dashBox = compat?.getDashBox?.(dock.dash) ?? null;
      const children = dashBox?.get_children?.() ?? [];
      for (const dashElement of children) {
        if (!dashElement || compat?.isActorDestroying?.(dashElement)) {
          continue;
        }
        const app =
          compat?.getAppFromDashElement?.(dashElement) ??
          dashElement.child?.app ??
          dashElement.child?._delegate?.app ??
          null;
        if (!app || typeof app.get_pids !== 'function') {
          continue;
        }
        const pids = app.get_pids();
        if (pids && pids.includes(pid)) {
          const targetActor = dashElement._renderer || dashElement;
          const pos = targetActor.get_transformed_position?.();
          if (pos && Number.isFinite(pos[0]) && Number.isFinite(pos[1])) {
            dashIcon = {
              x: pos[0],
              y: pos[1],
              width: 0,
              height: 0,
            };
            break;
          }
        }
      }
    }

    if (!dashIcon) {
      return { x: monitor.x, y: monitor.y, width: 0, height: 0 };
    }

    let x = dashIcon.x;
    let y = dashIcon.y;
    const dockMonitor = dock._monitor ?? monitor;

    switch (dock._position) {
      case 'left':
        x = dockMonitor.x;
        y += ofs;
        break;
      case 'right':
        x = dockMonitor.x + dockMonitor.width;
        y += ofs;
        break;
      case 'top':
        y = dockMonitor.y + (dock.getTopEdgeInset?.() ?? 0);
        x += ofs;
        break;
      case 'bottom':
      default:
        y = dockMonitor.y + dockMonitor.height;
        x += ofs;
        break;
    }

    return {
      x,
      y,
      width: 0,
      height: 0,
    };
  }

  _isNativeBmsDockSurface(blurCtrl) {
    if (!blurCtrl) {
      return false;
    }
    return (
      typeof blurCtrl.queue_discovery === 'function' ||
      (typeof blurCtrl.try_blur === 'function' && Array.isArray(blurCtrl.dashes))
    );
  }

  _findDockBmsGroup(dock) {
    const findIn = (actor) =>
      actor
        ?.get_children?.()
        ?.find((child) => child?.get_name?.() === 'bms-dash-backgroundgroup') ??
      null;
    return findIn(dock?._dashBox) ?? findIn(dock);
  }

  _detachNativeBmsDocks(blurCtrl, docks) {
    if (!blurCtrl || !Array.isArray(blurCtrl.dashes)) {
      return;
    }
    const dashActors = new Set(
      (docks ?? []).map((dock) => dock?.fake_dash).filter(Boolean)
    );
    if (dashActors.size === 0) {
      return;
    }
    // Iterate over a shallow copy because remove_dash_blur() splices blurCtrl.dashes
    for (const surface of blurCtrl.dashes.slice()) {
      if (dashActors.has(surface?.dash)) {
        surface.remove_dash_blur?.();
      }
    }
  }

  hookBms(hook = true) {
    const docks = this.extension?.docks ?? [];
    const wantBlur = Boolean(
      hook && this._isDockEnabled() && this.extension?.blur_background
    );

    docks.forEach((dock) => {
      dock?.syncBmsTarget?.(wantBlur);
      if (!hook && dock?.animator) {
        dock.animator._bms = null;
        dock.animator._blur_effects = null;
      }
    });

    const extManager = this._getExtensionManager();
    const bms = extManager?.lookup?.(BMS_UUID) ?? this._bms;
    this._bms = bms ?? null;

    if (!bms || !bms.stateObj) {
      return;
    }

    try {
      const version = Number(bms.metadata?.version ?? 0);
      if (version < 70) {
        return;
      }
      const blurCtrl = bms.stateObj._dash_to_dock_blur;
      if (!blurCtrl) {
        return;
      }

      // Blur my Shell v75+/v78+ native DockSurface + DynamicPipeline (incl. Liquid Glass):
      // Never clobber blurCtrl.update_size; let BMS track our real Clutter _slider/_dashBox/_background.
      if (this._isNativeBmsDockSurface(blurCtrl)) {
        if (wantBlur) {
          blurCtrl.queue_discovery?.();
          blurCtrl.update_size?.();
        } else {
          this._detachNativeBmsDocks(blurCtrl, docks);
          docks.forEach((dock) => {
            if (dock?.animator) {
              dock.animator._bms = null;
            }
          });
        }
        return;
      }

      if (
        !blurCtrl._d2pdOrigUpdateSize &&
        typeof blurCtrl.update_size === 'function'
      ) {
        blurCtrl._d2pdOrigUpdateSize = blurCtrl.update_size;
      }

      if (wantBlur) {
        blurCtrl.update_size = () => {};
      } else {
        if (blurCtrl._d2pdOrigUpdateSize) {
          blurCtrl.update_size = blurCtrl._d2pdOrigUpdateSize;
        }
        if (!hook) {
          delete blurCtrl._d2pdOrigUpdateSize;
        }
      }
    } catch (e) {
      console.error('d2pd: integrations hookBms', e);
    }
  }

  releaseBms() {
    this.hookBms(false);
    this._bms = null;
  }

  bms_update_size(animator) {
    const dock = animator?.dock;
    if (!dock) {
      return;
    }

    // Cache BMS actor on animator to avoid 66 Hz get_children().find() scans
    let bms = animator._bms;
    const bmsParent = bms?.get_parent?.();
    if (!bms || (bmsParent !== dock && bmsParent !== dock._dashBox)) {
      bms = this._findDockBmsGroup(dock);
      animator._bms = bms;
    }

    if (!bms) {
      return;
    }

    const bmsExt = this._bms ?? dock.extension?.integrations?._bms ?? null;
    const blurCtrl = bmsExt?.stateObj?._dash_to_dock_blur ?? null;

    // Native BMS v75+/v78+ DockSurface handles dynamic/static sizing, clipping,
    // and rounded pill corners automatically via signals on dock._background.
    if (this._isNativeBmsDockSurface(blurCtrl)) {
      const inOverview = Boolean(
        dock.extension?.inOverview || dock.extension?._inOverview
      );
      const overviewHidden = Boolean(
        inOverview && dock.extension?.overview_transparent_background
      );
      const hasBg =
        Boolean(dock._background) &&
        dock._background.width > 0 &&
        dock._background.height > 0 &&
        (dock._background.opacity ?? 255) > 0;
      const wantVisible = Boolean(
        dock.extension?.blur_background && !overviewHidden && hasBg
      );
      if (bms.visible !== wantVisible) {
        bms.visible = wantVisible;
      }
      return;
    }

    bms.visible = Boolean(dock.extension?.blur_background);
    if (!bms.visible) {
      return;
    }

    try {
      const version = Number(bmsExt?.metadata?.version ?? 0);
      if (!bmsExt || version < 70) {
        bms.visible = false;
        return;
      }

      const bmsInner = bms.first_child;
      const metaBackground = bmsInner?.first_child ?? null;
      if (!bmsInner || !metaBackground) {
        return;
      }

      const bgOffsetX = dock._background.x;
      const bgOffsetY = dock._background.y;
      const bgWidth = dock._background.width;
      const bgHeight = dock._background.height;
      const rw = dock.renderArea.width;
      const rh = dock.renderArea.height;

      switch (dock._position) {
        case 'left':
        case 'top':
          bms.x = 0;
          bms.y = 0;
          bmsInner.x = 0;
          bmsInner.y = 0;
          bmsInner.set_clip(bgOffsetX, bgOffsetY, bgWidth, bgHeight);
          break;
        case 'right':
          bms.x = 0;
          bms.y = 0;
          bmsInner.x = -metaBackground.width + rw;
          bmsInner.y = 0;
          bmsInner.set_clip(
            -bmsInner.x + bgOffsetX,
            bgOffsetY,
            bgWidth,
            bgHeight
          );
          break;
        case 'bottom':
        default:
          bms.x = 0;
          bms.y = 0;
          bmsInner.x = 0;
          bmsInner.y = -metaBackground.height + rh;
          bmsInner.set_clip(
            bgOffsetX,
            -bmsInner.y + bgOffsetY,
            bgWidth,
            bgHeight
          );
          break;
      }

      const alpha = dock.extension?.background_color?.[3] ?? 0.5;
      metaBackground.opacity = alpha * 54 + 200;

      animator._blur_effects = bmsInner.get_effects?.() ?? null;
      if (animator._blur_effects) {
        animator._blur_effects.forEach((e) => {
          if (e?.constructor?.name === 'CornerEffect') {
            e.radius = dock.extension.computed_border_radius;
          }
        });
      }
    } catch (e) {
      console.error('d2pd: integrations bms_update_size', e);
      bms.visible = false;
    }
  }
};
