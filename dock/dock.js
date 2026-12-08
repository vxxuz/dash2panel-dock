/*
 * Dash2Panel Dock — 1:1 Edge/Floating Animated Dock Surface Engine
 *
 * Original work Copyright (C) 2022-2026 icedman (dash2dock-lite)
 * Modified 2026 by vxxuz for dash2panel-dock (GNOME Shell 46-51 unification,
 * P0-01 Mutter 51.1 guardDashItemDestroy & markActorTreeDestroying,
 * P0-07 _pendingOnceHandles cleanup, P0-08 BMS dashtodockContainer + fake_dash
 * contract, P0-09 zero direct Main.panel inline style mutation, P1-07 TopEdgeGeometryGuard
 * topInset & ST-4 per-dock border style, cyclic import elimination)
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

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Fav from 'resource:///org/gnome/shell/ui/appFavorites.js';
import * as Compat from '../compat.js';

import Shell from 'gi://Shell';
import GObject from 'gi://GObject';
import Clutter from 'gi://Clutter';
import Graphene from 'gi://Graphene';
import St from 'gi://St';

import { Dash } from 'resource:///org/gnome/shell/ui/dash.js';

import { DockPosition } from '../constants.js';
import { live } from '../probe.js';
import { isInRect, getDownloadsDir } from '../utils.js';

import { TintEffect } from './effects/tintEffect.js';
import { MonochromeEffect } from './effects/monochromeEffect.js';
import { DockItemContainer, DockBackground } from './dockItems.js';
import { DockItemList } from './dockItemMenu.js';
import { AutoHide } from './autohide.js';
import { Animator } from './animator.js';
import { computeDockBorderStyle } from './style.js';

const Point = Graphene.Point;

export { DockPosition };

export const DockAlignment = Object.freeze({
  CENTER: 'center',
  START: 'start',
  END: 'end',
});

const PREVIEW_FRAMES = 64;
const ANIM_DEBOUNCE_END_DELAY = 750;
const MIN_SCROLL_RESOLUTION = 4;
const MAX_SCROLL_RESOLUTION = 10;

export const Dock = GObject.registerClass(
  {},
  class DashToDock extends St.Widget {
    _init(params) {
      super._init({
        // MANDATORY Blur my Shell v70+ detection contract: keep name='dashtodockContainer'
        // and scope all Dash2Panel Dock CSS exclusively via style_class 'd2pd-dock'.
        name: 'dashtodockContainer',
        style_class: 'd2pd-dock bottom',
        reactive: false,
        track_hover: false,
        width: 0,
        height: 0,
        clip_to_allocation: true,
        x_align: Clutter.ActorAlign.CENTER,
        y_align: Clutter.ActorAlign.CENTER,
        // AUTOMATIC_FOR_OPACITY avoids offscreen backdrop caching so Blur my Shell
        // v75+/v78+ DynamicPipeline (e.g. Liquid Glass refraction) samples live
        // windows & wallpaper behind the dock without stale frames.
        offscreen_redirect: Clutter.OffscreenRedirect.AUTOMATIC_FOR_OPACITY,
      });

      this.extension = params.extension;
      this._destroyed = false;
      this._pendingOnceHandles = new Set();
      live('dock', 1);
      this.connect('destroy', () => live('dock', -1));

      this._alignment = DockAlignment.CENTER;
      this._position = DockPosition.BOTTOM;
      this._monitorIndex = Main.layoutManager.primaryIndex;
      this._needsLayout = true;

      // Real Clutter actor hierarchy for Blur my Shell v70-v78+ (including
      // v78 DynamicPipeline / Liquid Glass refraction via resolve_dash_to_dock):
      //   Dock ('dashtodockContainer')
      //     -> _slider (St.Bin, instanceof Clutter.Actor)
      //       -> _dashBox (St.Widget, content_parent where BMS inserts blur)
      //         -> fake_dash (St.Widget, name 'dash' when blur_background=true)
      //           -> _background (DockBackground, .dash-background, #d2pdBackground)
      this._background = new DockBackground({
        name: 'd2pdBackground',
        style_class: 'dash-background',
      });

      this._dashBox = new St.Widget({
        name: 'd2pdDashBox',
        reactive: false,
        track_hover: false,
        x_expand: true,
        y_expand: true,
      });

      this.fake_dash = new St.Widget({
        name: this.extension?.blur_background ? 'dash' : 'd2pdDash',
        reactive: false,
        track_hover: false,
        x_expand: true,
        y_expand: true,
      });
      this.fake_dash.add_child(this._background);
      this.fake_dash._background = this._background;
      this.fake_dash_background = this._background;
      this._dashBox.add_child(this.fake_dash);

      this._slider = new St.Bin({
        name: 'd2pdSlider',
        reactive: false,
        track_hover: false,
        x_align: Clutter.ActorAlign.FILL,
        y_align: Clutter.ActorAlign.FILL,
        x_expand: true,
        y_expand: true,
        child: this._dashBox,
      });
      this.add_child(this._slider);

      this.renderArea = new St.Widget({
        name: 'DockRenderArea',
        offscreen_redirect: Clutter.OffscreenRedirect.ALWAYS,
        reactive: false,
        track_hover: false,
        x_expand: true,
        y_expand: true,
      });
      this.renderArea.opacity = 0;
      this.add_child(this.renderArea);

      this._scrollCounter = 0;

      this.animator = new Animator();
      this.animator.dock = this;
      this.animator.extension = this.extension;
      this.animator.enable();

      this.autohider = new AutoHide();
      this.autohider.dock = this;
      this.autohider.extension = this.extension;
      if (this.extension.autohide_dash) {
        this.autohider.enable();
      }

      this.struts = new St.Widget({
        name: 'DockStruts',
        offscreen_redirect: Clutter.OffscreenRedirect.ALWAYS,
      });
      this.dwell = new St.Widget({
        name: 'DockDwell',
        reactive: true,
        track_hover: true,
        offscreen_redirect: Clutter.OffscreenRedirect.ALWAYS,
      });
      this.dwell.connectObject(
        'motion-event',
        this.autohider._onMotionEvent.bind(this.autohider),
        'enter-event',
        this.autohider._onEnterEvent.bind(this.autohider),
        'leave-event',
        this.autohider._onLeaveEvent.bind(this.autohider),
        this
      );

      this.add_child(this.createDash());
    }

    _scheduleOnce(fn, delay, name) {
      const hiTimer = this.extension?._hiTimer;
      if (!hiTimer || this._destroyed) {
        return null;
      }
      let handle = null;
      handle = hiTimer.runOnce(
        () => {
          if (handle) {
            this._pendingOnceHandles.delete(handle);
          }
          if (this._destroyed) return;
          try {
            fn();
          } catch (err) {
            console.error(`d2pd: dock scheduled once (${name || 'anon'})`, err);
          }
        },
        delay,
        name
      );
      if (handle) {
        this._pendingOnceHandles.add(handle);
      }
      return handle;
    }

    _cancelPendingOnceHandles() {
      if (!this._pendingOnceHandles) {
        return;
      }
      const hiTimer = this.extension?._hiTimer;
      for (const handle of this._pendingOnceHandles) {
        hiTimer?.cancel?.(handle);
      }
      this._pendingOnceHandles.clear();
    }

    _getBackgroundStyle() {
      return computeDockBorderStyle(this.extension, this._position);
    }

    syncBmsTarget(enabled) {
      if (!this.fake_dash || this._destroyed) {
        return;
      }
      const targetName = enabled ? 'dash' : 'd2pdDash';
      if (this.fake_dash.name !== targetName) {
        this.fake_dash.name = targetName;
      }
    }

    /**
     * TopEdgeGeometryGuard (C5): reserve Main.panel height when dock-location
     * is TOP on the primary monitor so Dock, struts, and dwell never collide
     * with the Top Panel strip.
     *
     * @returns {number}
     */
    getTopEdgeInset() {
      if (typeof this.extension?.getTopEdgeInset === 'function') {
        return Math.max(
          0,
          this.extension.getTopEdgeInset(this._monitorIndex, this._position) || 0
        );
      }
      if (this._position !== DockPosition.TOP) {
        return 0;
      }
      if (this._monitorIndex !== Main.layoutManager.primaryIndex) {
        return 0;
      }
      if (!Main.panel || !Main.panel.visible) {
        return 0;
      }
      return Math.max(0, Main.panel.height || 0);
    }

    destroy() {
      if (!this._destroyed) {
        this._destroyed = true;
        this.undock();
        this.cancelAnimations();
        this.destroyDash();

        this.animator?.destroy();
        this.animator = null;

        this.autohider?.disable({ restoreShow: false });
        if (this.autohider) {
          this.autohider.dock = null;
          this.autohider.extension = null;
        }
        this.autohider = null;

        this.dwell?.disconnectObject(this);
        this.struts?.destroy();
        this.dwell?.destroy();
        this.struts = null;
        this.dwell = null;
      }
      super.destroy();
      this._slider = null;
      this._dashBox = null;
      this.fake_dash = null;
      this.fake_dash_background = null;
      this._background = null;
    }

    destroyDash() {
      if (this.dash) {
        this._destroyList();

        // Pre-mark every item (including hidden non-favorites and showAppsIcon)
        // before Dash.destroy() triggers Mutter 51.1 clutter_actor_destroy_all_children
        const box = Compat.getDashBox(this.dash);
        [
          ...(box?.get_children() ?? []),
          ...(this._extraIcons?.get_children() ?? []),
          Compat.getDashShowAppsIcon(this.dash),
        ].forEach((c) => {
          if (c) {
            Compat.guardDashItemDestroy(c);
            Compat.markActorTreeDestroying(c);
            this._cleanupIcon(c, false);
          }
        });

        this.dash.destroy();
        this.dash = null;
        this._extraIcons = null;
        this._separator = null;
        this._icons = null;
        this._dashItems = [];
        this._separators = [];
        this._hoveredIcon = null;
        this._lastHoveredIcon = null;
        this._nearestIcon = null;
        this._dragged = null;
        this._dragging = false;
        this._trashIcon = null;
        this._downloadsIcon = null;
      }
    }

    recreateDash() {
      this._hidden = false;
      this.opacity = 0;
      this.renderArea.opacity = 0;
      this.add_child(this.createDash());
      this._icons = null;
      this._trashIcon = null;
      this._downloadsIcon = null;
      this._needsLayout = true;
      this.relayout(true);
      this._beginAnimation();
    }

    createItem(appOrPath, id) {
      const params = {};
      if (typeof appOrPath === 'string') {
        params.appinfo_filename = appOrPath;
      } else if (appOrPath) {
        params.app = appOrPath;
      }
      if (id) {
        params.id = id;
      }
      const item = new DockItemContainer(params);
      item.dock = this;
      if (item._menu) {
        item._menu._onActivate = () => {
          this._maybeBounce(item);
        };
      }
      this._extraIcons.add_child(item);
      return item;
    }

    dock() {
      if (!this.dash) {
        this.add_child(this.createDash());
      }
      this.animator.enable();
      this.addToChrome();
      this.relayout(true);
      this._beginAnimation();
    }

    undock() {
      this._destroyList();
      this._endAnimation();
      this._cancelPendingOnceHandles();
      this._removeIconEffect();
      this.autohider?.disable({ restoreShow: false });
      this.removeFromChrome();
      this.animator?.disable();

      this.extension?._hiTimer?.cancel(this._animationSeq);
      this.extension?._loTimer?.cancel(this.debounceEndSeq);
      this.extension?._loTimer?.cancel(this._debounceBeginAnimateSeq);
      this._animationSeq = null;
      this.debounceEndSeq = null;
      this._debounceBeginAnimateSeq = null;
    }

    activateTargetIcon(target, button = 1) {
      if (!target || Compat.isActorDestroying(target)) return false;
      const showAppsIcon = Compat.getDashShowAppsIcon(this.dash);
      if (showAppsIcon && target === showAppsIcon) {
        Compat.showOverviewApps(Main.overview);
        return true;
      }
      if (target._onClick) {
        const now = Date.now();
        if (!target._lastClickTime || now - target._lastClickTime > 1000) {
          target._lastClickTime = now;
          target._onClick();
        }
        return true;
      }
      if (target._appwell) {
        const now = Date.now();
        if (
          target._lastAppwellClickTime &&
          now - target._lastAppwellClickTime < 500
        ) {
          return true;
        }
        target._lastAppwellClickTime = now;
        if (!target._menu) {
          this._maybeBounce(target);
        }
        this._maybeMinimizeOrMaximize(target._appwell.app, button);
        if (target._appwell._activate) {
          target._appwell._activate(button);
        } else if (target._appwell.activate) {
          target._appwell.activate(button);
        }
        return true;
      }
      return false;
    }

    _onButtonPressEvent() {
      return Clutter.EVENT_PROPAGATE;
    }

    _onMotionEvent() {
      if (!this._monitor?.inFullscreen) {
        this._beginAnimation();
      }
      this.autohider?._debounceCheckHide();
      return Clutter.EVENT_PROPAGATE;
    }

    _onEnterEvent() {
      if (!this._monitor?.inFullscreen) {
        this._beginAnimation();
      }
      return Clutter.EVENT_PROPAGATE;
    }

    _onLeaveEvent() {
      this.autohider?._debounceCheckHide();
      this._debounceEndAnimation();
      return Clutter.EVENT_PROPAGATE;
    }

    _debouncedBeginAnimation() {
      if (this.dash) {
        this.dash.opacity = 255;
      }

      if (this.extension?._loTimer) {
        if (!this._debounceBeginAnimateSeq) {
          this._debounceBeginAnimateSeq = this.extension._loTimer.runDebounced(
            () => {
              this._beginAnimation();
              this.autohider?._debounceCheckHide();
            },
            400,
            'debounceBeginAnimate'
          );
        } else {
          this._debounceBeginAnimateSeq = this.extension._loTimer.runDebounced(
            this._debounceBeginAnimateSeq
          );
        }
      }
    }

    _onFocusWindow() {
      this._beginAnimation();
      this.autohider?._debounceCheckHide();
      return Clutter.EVENT_PROPAGATE;
    }

    _onFullScreen() {
      this._beginAnimation();
      this.autohider?._debounceCheckHide();
      return Clutter.EVENT_PROPAGATE;
    }

    _onRestacked() {
      this._beginAnimation();
      this.autohider?._debounceCheckHide();
      return Clutter.EVENT_PROPAGATE;
    }

    _onAppsChanged() {
      this._favorite_ids = Compat.getFavoriteAppIds(Fav.getAppFavorites());
      this._icons = null;
      this._needsLayout = true;
      this._fast_forward = 20;
      this._beginAnimation();
      this.autohider?._debounceCheckHide();
      return Clutter.EVENT_PROPAGATE;
    }

    _onMonitorsChanged() {
      this._needsLayout = true;
      this.relayout();
    }

    _onClock() {
      this._clock?.redraw();
    }

    _onCalendar() {
      this._calendar?.redraw();
    }

    _createEffect(idx) {
      let effect = null;
      switch (idx) {
        case 1:
          if (TintEffect) {
            effect = new TintEffect({
              name: 'color',
              color: this.extension.icon_effect_color,
            });
            effect.preload(this.extension.path);
          }
          break;
        case 2:
          if (MonochromeEffect) {
            effect = new MonochromeEffect({
              name: 'color',
              color: this.extension.icon_effect_color,
            });
            effect.preload(this.extension.path);
          }
          break;
        default:
          break;
      }
      return effect;
    }

    _effectTargets() {
      return [this.renderArea, this._list?._box];
    }

    _updateIconEffect() {
      this._effectTargets().forEach((target) => {
        if (!target) return;
        target.remove_effect_by_name('icon-effect');
        const effect = this._createEffect(this.extension.icon_effect);
        if (effect) {
          effect.color = this.extension.icon_effect_color;
          target.add_effect_with_name('icon-effect', effect);
        }
        target.iconEffect = effect;
      });
    }

    _removeIconEffect() {
      this._effectTargets().forEach((target) => {
        if (!target) return;
        target.remove_effect_by_name('icon-effect');
        target.iconEffect = null;
      });
    }

    _updateIconEffectColor(color) {
      this._effectTargets().forEach((target) => {
        try {
          if (target && target.iconEffect) {
            target.iconEffect.color = color;
          }
        } catch (err) {
          console.error('d2pd: dock _updateIconEffectColor', err);
        }
      });
    }

    slideIn() {
      if (this._hidden) {
        this._hidden = false;
        this._beginAnimation();
      }
    }

    slideOut() {
      if (this._list && this._list.visible) {
        return;
      }
      if (!this._hidden) {
        this._hidden = true;
        this._beginAnimation();
      }
    }

    getMonitor() {
      const queryFn =
        this.extension?.queryDisplay ?? this.extension?._queryDisplay;
      if (typeof queryFn === 'function') {
        this._monitorIndex = queryFn.call(this.extension, this._monitorIndex);
      }
      const m =
        Main.layoutManager.monitors[this._monitorIndex] ||
        Main.layoutManager.primaryMonitor;
      this._monitor = m;
      return m;
    }

    createDash() {
      this._pauseAllBounce(1500);
      if (this.dash) {
        this.destroyDash();
      }

      this.Dash = Dash;
      const dash = new Dash();
      live('dash', 1);
      dash.connect('destroy', () => live('dash', -1));

      Compat.setupDashProxy(dash);

      this.dash = dash;
      const dashBg = Compat.getDashBackground(this.dash);
      if (dashBg) {
        dashBg.visible = false;
        if (dashBg.first_child && !dashBg.first_child.name) {
          dashBg.first_child.name = 'd2pdDashSizerBox';
        }
      }
      const onChildrenChanged = () => {
        this._icons = null;
        this._needsLayout = true;
        this._beginAnimation();
      };
      const bindChildRelayout = (container) => {
        container.connectObject(
          'child-added',
          onChildrenChanged,
          'child-removed',
          onChildrenChanged,
          this
        );
      };

      const dashBox = Compat.getDashBox(this.dash);
      if (dashBox) {
        dashBox.clip_to_allocation = false;
        bindChildRelayout(dashBox);
      }

      this._extraIcons = new St.BoxLayout({
        name: 'd2pdExtraIcons',
      });
      bindChildRelayout(this._extraIcons);
      if (dashBox) {
        dashBox.add_child(this._extraIcons);
      }

      this._trashIcon = null;

      this._separator = new St.Widget({
        name: 'd2pdSeparator',
        style_class: 'dash-separator',
        y_align: Clutter.ActorAlign.CENTER,
        height: 48,
      });
      this._extraIcons.add_child(this._separator);

      this.dash.reactive = true;
      this.dash.track_hover = true;
      this.dash.connectObject(
        'scroll-event',
        this._onScrollEvent.bind(this),
        'button-press-event',
        this._onButtonPressEvent.bind(this),
        'motion-event',
        this._onMotionEvent.bind(this),
        'enter-event',
        this._onEnterEvent.bind(this),
        'leave-event',
        this._onLeaveEvent.bind(this),
        this
      );

      this.dash.opacity = 0;
      return dash;
    }

    addToChrome() {
      if (this._onChrome) {
        return;
      }

      this._updateIconEffect();

      Main.layoutManager.addChrome(this.struts, {
        affectsStruts: !this.extension.autohide_dash,
        trackFullscreen: false,
      });

      Main.layoutManager.addChrome(this, {
        affectsStruts: false,
        trackFullscreen: true,
      });

      Main.layoutManager.addChrome(this.dwell, {
        affectsStruts: false,
        trackFullscreen: false,
      });

      this._onChrome = true;
    }

    removeFromChrome() {
      if (!this._onChrome) {
        return;
      }
      Main.layoutManager.removeChrome(this.struts);
      Main.layoutManager.removeChrome(this);
      Main.layoutManager.removeChrome(this.dwell);
      this._onChrome = false;
      this._removeIconEffect();
    }

    isVertical() {
      return (
        this._position === DockPosition.LEFT ||
        this._position === DockPosition.RIGHT
      );
    }

    _preferredIconSize() {
      let preferredIconSizes = this._preferredIconSizes;
      if (!preferredIconSizes) {
        preferredIconSizes = [32];
        for (let i = 16; i <= 128; i += 4) {
          preferredIconSizes.push(i);
        }
        this._preferredIconSizes = preferredIconSizes;
      }

      const scaleFactor =
        this._scaleFactor ||
        this._monitor?.geometry_scale ||
        this.getMonitor()?.geometry_scale ||
        1;

      const upscale = Math.max(1, 1 + (2 - scaleFactor));
      let idx = Math.floor(
        (this.extension.icon_size || 0) * preferredIconSizes.length
      );
      idx = Math.min(preferredIconSizes.length - 1, Math.max(0, idx));

      let iconSize = upscale * (preferredIconSizes[idx] || 64);
      iconSize *= this.extension.scale || 1;

      if (this.extension._config?.icon_size) {
        iconSize = this.extension._config.icon_size;
      }

      return iconSize;
    }

    _layoutIconCount() {
      const icons = this._icons ?? [];
      const dashBox = Compat.getDashBox(this.dash);
      const others = icons.filter(
        (c) => !(c._appwell && c.get_parent?.() === dashBox)
      ).length;

      let apps = 0;
      try {
        const favorites = Fav.getAppFavorites().getFavoriteMap();
        apps = Object.keys(favorites).length;
        if (!this.extension.favorites_only) {
          apps += Shell.AppSystem.get_default()
            .get_running()
            .filter((app) => !(app.get_id() in favorites)).length;
        }
      } catch {
        return icons.length;
      }
      return apps + others;
    }

    _getStIconFromAppwell(appwell) {
      return Compat.getStIcon(appwell);
    }

    _inspectIcon(c) {
      if (Compat.isActorDestroying(c) || !c.visible) return false;

      Compat.guardDashItemDestroy(c);

      if (c.animatingOut) {
        c.width = 0;
        c.height = 0;
        c.style = '';
        return false;
      }

      if (!c._destroyConnectId) {
        c._destroyConnectId = c.connect('destroy', () => {
          Compat.markActorTreeDestroying(c);
          this._icons = null;
          this._needsLayout = true;
          c._label = null;
          c._icon = null;
          c._appwell = null;
          c._renderer = null;
          c._badge = null;
          c._dots = null;
          c._showLabel = null;
        });
      }

      c._cls = c._cls || c.get_style_class_name();
      if (c._cls === 'dash-separator') {
        this._separators.push(c);
        this._dashItems.push(c);
        c.visible = true;
        c.style = 'margin-left: 8px; margin-right: 8px;';
        return false;
      }

      // ShowAppsIcon
      if (c.icon) {
        const stIcon = Compat.getStIcon(c) ?? c.icon.icon;
        if (stIcon) {
          c._icon = stIcon;
          c._button = c.child;
          try {
            c.icon.style = 'background-color: transparent !important;';
          } catch {
            // ignore styling errors on mock/disposed icon
          }
        }
      }

      // DashItemContainer
      if (c.child) {
        const appwell = c.child;
        let stIcon = null;
        if (appwell.icon) {
          stIcon = Compat.getStIcon(appwell) ?? appwell.icon.icon;
        }
        if (stIcon) {
          c._grid = appwell.icon;
          c._icon = stIcon;
          c._appwell = appwell;
          if (c._appwell) {
            c._appwell.visible = true;
            c._dot = c._appwell._dot;

            const appId = Compat.getAppId(c._appwell);
            if (
              !c.custom_icon &&
              this._favorite_ids &&
              !this._favorite_ids.includes(appId)
            ) {
              if (this.extension.favorites_only) {
                c._appwell.visible = false;
                c.width = -1;
                c.height = -1;
                return false;
              } else if (!c._found) {
                c._found = true;
              }
            }
          }
          if (c._dot) {
            c._dot.opacity = 0;
          }
        }
      }

      if (c._icon) {
        c._icon.opacity = 0;
        c._label = c.label;

        if (c._label && !c._destroyLabelConnectId) {
          c._destroyLabelConnectId = c._label.connect('destroy', () => {
            c._label = null;
          });
        }

        if (
          c === Compat.getDashShowAppsIcon(this.dash) &&
          this.extension.apps_icon_front &&
          !this.isVertical()
        ) {
          this._icons.unshift(c);
          this._dashItems.unshift(c);
        } else {
          this._icons.push(c);
          this._dashItems.push(c);
        }
        return true;
      }

      return false;
    }

    _cleanupIcon(c, fromIconDestroy = false) {
      if (!c) return;
      Compat.markActorTreeDestroying(c);

      const image = c._image;
      if (image) {
        c._image = null;
        c._clock = null;
        c._calendar = null;
        if (this._clock === image) this._clock = null;
        if (this._calendar === image) this._calendar = null;
        image.destroy();
      }

      c._destroyMenu?.();

      // P0-01 Mutter 51.1 safety: never synchronously remove c._label from
      // Main.uiGroup while inside St.Icon::destroy (fromIconDestroy === true).
      if (!fromIconDestroy && c._label) {
        const p = c._label.get_parent();
        if (p) {
          p.remove_child(c._label);
        }
      }
      if (fromIconDestroy) {
        c._label = null;
      }

      c._renderer = null;
      c._badge = null;
      c._dots = null;
      c._showLabel = null;
      this._needsLayout = true;
    }

    _findIcons() {
      if (!this.dash) {
        this._icons = null;
        return [];
      }

      const dashBox = Compat.getDashBox(this.dash);

      if (this._icons && !this._dragging) {
        const boxIconsLength = dashBox?.get_children().length ?? 0;
        if (boxIconsLength !== this._boxIconsLength) {
          this._icons = null;
          this._needsLayout = true;
        }
        this._boxIconsLength = boxIconsLength;
        if (this._extraIcons) {
          const extraIconsLength = this._extraIcons.get_children().length;
          if (extraIconsLength !== this._extraIconsLength) {
            this._icons = null;
            this._needsLayout = true;
          }
          this._extraIconsLength = extraIconsLength;
        }
        if (this._icons?.some((c) => c.animatingOut)) {
          this._icons = null;
          this._needsLayout = true;
        }
      }

      if (this._icons) {
        return this._icons;
      }

      if (!this._favorite_ids) {
        this._favorite_ids = Compat.getFavoriteAppIds(Fav.getAppFavorites());
      }

      this._dashItems = [];
      this._separators = [];
      this._icons = [];

      dashBox?.get_children().forEach((icon) => {
        this._inspectIcon(icon);
      });

      if (this._separators.length > 1) {
        while (this._separators.length > 0) {
          dashBox?.remove_child(this._separators[0]);
          this._separators.shift();
        }
      }

      if (this.extension.favorites_only) {
        if (this._separators.length) {
          this._separators[0].visible = false;
          this._separators = [];
        }
      } else if (this._separators.length) {
        this._separators[0].visible = true;
      }

      if (this._extraIcons) {
        this._extraIcons.get_children().forEach((icon) => {
          this._inspectIcon(icon);
        });
        this._extraIcons.visible = this._extraIcons.get_children().length > 1;
      }

      const showAppsIcon = Compat.getDashShowAppsIcon(this.dash);
      if (showAppsIcon) {
        showAppsIcon.visible = this.extension.apps_icon;
        if (this._inspectIcon(showAppsIcon)) {
          const icon = showAppsIcon._icon;
          if (!icon._connected) {
            icon._connected = true;
            icon.connectObject(
              'button-press-event',
              () => {
                const target =
                  this.animated && (this._nearestIcon || this._hoveredIcon)
                    ? this._nearestIcon || this._hoveredIcon
                    : null;
                if (target && target !== showAppsIcon) {
                  this.activateTargetIcon(target, 1);
                  return Clutter.EVENT_STOP;
                }
                Compat.showOverviewApps(Main.overview);
                return Clutter.EVENT_STOP;
              },
              'enter-event',
              () => {
                showAppsIcon.showLabel();
              },
              'leave-event',
              () => {
                showAppsIcon.hideLabel();
              },
              this
            );
          }
        }
      }

      const noAnimation = !this.extension.animate_icons_unmute;
      const pv = new Point();
      pv.x = 0.5;
      pv.y = 0.5;

      this._icons.forEach((c) => {
        if (!c._showLabel && c.showLabel) {
          c._showLabel = c.showLabel;
          c.showLabel = () => {
            if (this.extension.hide_labels || Compat.isActorDestroying(c)) {
              return;
            }
            if (c._label) {
              c._showLabel();
              try {
                this.animator?.alignLabel(c);
              } catch (err) {
                console.error('d2pd: alignLabel on showLabel', err);
              }
            }
          };
        }
        c._icon.track_hover = true;
        c._icon.reactive = true;
        c._icon.pivot_point = pv;
        if (c._button) {
          c._button.reactive = noAnimation;
          c._button.track_hover = noAnimation;
          c.toggle_mode = false;
        }
        if (c._grid) {
          c._grid.style = 'background: none !important;';
        }
        if (c._appwell && !c._appwell._activate) {
          c._appwell._activate = c._appwell.activate;
          c._appwell.activate = (button) => {
            try {
              const target =
                this.animated && (this._nearestIcon || this._hoveredIcon)
                  ? this._nearestIcon || this._hoveredIcon
                  : c;
              this.activateTargetIcon(target, button);
            } catch (e) {
              console.error('d2pd: appwell activate', e);
            }
          };
        }
        const icon = c._icon;
        if (icon && !icon._destroyConnectId) {
          icon._destroyConnectId = icon.connect('destroy', () => {
            this._cleanupIcon(c, true);
          });
        }
        const draggable = c.child?._draggable;
        if (draggable && !draggable._dragBeginId) {
          draggable._dragBeginId = draggable.connect('drag-begin', () => {
            this._dragging = true;
            this._dragged = icon;
          });
          draggable._dragEndId = draggable.connect('drag-end', () => {
            this._dragging = false;
            this._icons = null;
            this._needsLayout = true;
          });
        }
      });

      let prev = null;
      this._dashItems.forEach((c) => {
        if (prev) {
          prev._next = c;
        }
        c._prev = prev;
        prev = c;
      });

      return this._icons;
    }

    _updateExtraIcons() {
      if (!this._extraIcons) {
        return;
      }

      // Mounted volumes (in-memory GLib.KeyFile DesktopAppInfo from Services)
      {
        const extras = [...this._extraIcons.get_children()];
        const extraMountIds = extras.map((e) => e._mountId || e._mountPath);
        const mountApps = this.extension.services?.mountApps || {};
        const mountedIds = Object.keys(mountApps);

        extras.forEach((extra) => {
          if (!extra._mountType) {
            return;
          }
          const id = extra._mountId || extra._mountPath;
          if (!mountedIds.includes(id)) {
            Compat.markActorTreeDestroying(extra);
            extra.destroy();
            this._icons = null;
            this._needsLayout = true;
          }
        });

        mountedIds.forEach((mountId) => {
          if (!extraMountIds.includes(mountId)) {
            const app = mountApps[mountId];
            const mountedIcon = this.createItem(app, mountId);
            mountedIcon._mountType = true;
            mountedIcon._mountId = mountId;
            mountedIcon._mountPath = mountId;
            mountedIcon._mount =
              this.extension.services?._mounts?.[mountId] ?? null;
            this._icons = null;
            this._needsLayout = true;
          }
        });
      }

      // Downloads folder fan-out item (in-memory GLib.KeyFile DesktopAppInfo;
      // R8 removes legacy static recents-dash2dock-lite.desktop dependency)
      const downloadsPath =
        this.extension.services?._downloadsDir?.get_path() || getDownloadsDir();

      const downloadsConfig = {
        icon: '_downloadsIcon',
        folder: downloadsPath,
        path:
          this.extension.services?.folderApps?.downloads ||
          this.extension.services?.setupFolderIcon?.(
            'downloads',
            'Downloads',
            'folder-downloads',
            downloadsPath
          ),
        show: Boolean(this.extension.downloads_icon),
        items: '_downloadFiles',
        itemsLength: '_downloadFilesLength',
        prepare: () => {
          this.extension.services?._debounceCheckDownloads();
        },
      };

      if (!this._downloadsIcon && downloadsConfig.show) {
        this._downloadsIcon = DockItemList.createItem(this, downloadsConfig);
        this._icons = null;
        this._needsLayout = true;
      } else if (this._downloadsIcon && !downloadsConfig.show) {
        this._destroyList();
        Compat.markActorTreeDestroying(this._downloadsIcon);
        this._downloadsIcon.destroy();
        this._downloadsIcon = null;
        this._icons = null;
        this._needsLayout = true;
      }

      // Trash item (in-memory GLib.KeyFile DesktopAppInfo)
      if (!this._trashIcon && this.extension.trash_icon) {
        const trashApp =
          this.extension.services?.trashApp ||
          this.extension.services?.setupTrashIcon?.();
        this._trashIcon = this.createItem(trashApp, '_trashIcon');
        this._icons = null;
        this._needsLayout = true;
      } else if (this._trashIcon && !this.extension.trash_icon) {
        Compat.markActorTreeDestroying(this._trashIcon);
        this._trashIcon.destroy();
        this._trashIcon = null;
        this._icons = null;
        this._needsLayout = true;
      } else if (this._trashIcon && this.extension.trash_icon) {
        if (this._extraIcons.last_child !== this._trashIcon) {
          this._extraIcons.remove_child(this._trashIcon);
          this._extraIcons.add_child(this._trashIcon);
          this._needsLayout = true;
        }
      }
    }

    _snapToContainerEdge(container, child, edge = true) {
      if (!child || !child.get_stage()) {
        return;
      }
      child.x = container.width / 2 - child.width / 2;
      child.y = container.height / 2 - child.height / 2;
      if (edge) {
        if (this.isVertical()) {
          if (this._position === DockPosition.LEFT) {
            child.x = 0;
          } else {
            child.x = container.width - child.width;
          }
        } else if (this._position === DockPosition.TOP) {
          child.y = 0;
        } else {
          child.y = container.height - child.height;
        }
      }
    }

    relayout(force = false) {
      if (!force && !this._needsLayout && this._icons) {
        return true;
      }

      if (force) {
        this._preferred = null;
      }

      if (!this.dash || !Compat.getDashContainer(this.dash)) {
        this._needsLayout = true;
        return false;
      }
      Compat.setDashLayoutDirection(this.dash, this.extension.apps_icon_front);

      const locations = [
        DockPosition.BOTTOM,
        DockPosition.LEFT,
        DockPosition.RIGHT,
        DockPosition.TOP,
      ];
      this._position =
        locations[this.extension.dock_location] || DockPosition.BOTTOM;

      if (this._config?.position) {
        this._position = this._config.position;
      }

      this._updateExtraIcons();

      const m = this.getMonitor();
      if (!m) {
        this._needsLayout = true;
        return false;
      }

      const scaleFactor = m.geometry_scale || 1;
      const vertical = this.isVertical();
      this._scaleFactor = scaleFactor;

      this._icons = this._findIcons();

      const animationSpread = this.extension.animation_spread || 0;
      const iconCount = this._layoutIconCount();

      let iconMargins = 0;
      let iconStyle = '';
      if (this.extension.icon_spacing > 0) {
        const margin = 8 * this.extension.icon_spacing;
        if (vertical) {
          iconStyle = `margin-top: ${margin}px; margin-bottom: ${margin}px;`;
        } else {
          iconStyle = `margin-left: ${margin}px; margin-right: ${margin}px;`;
        }
        iconMargins = margin * 2 * iconCount;
      }

      let iconSize = this._preferredIconSize();
      this._iconSize = iconSize;
      let iconSizeSpaced = iconSize + 2 + 8 * animationSpread;

      let projectedWidth =
        iconSize + iconSizeSpaced * (iconCount > 3 ? iconCount : 3);
      projectedWidth += iconMargins;

      let scaleDown = 1.0;
      const limit = vertical ? 0.96 : 0.98;
      const maxWidth = (vertical ? m.height : m.width) * limit;
      if (projectedWidth * scaleFactor > maxWidth * 0.98) {
        scaleDown = (maxWidth - iconSize / 2) / (projectedWidth * scaleFactor);
      }

      iconSize *= scaleDown;
      iconSizeSpaced *= scaleDown;
      projectedWidth *= scaleDown;

      iconSize = Math.floor(iconSize / 2) * 2;
      iconSizeSpaced = Math.floor(iconSizeSpaced / 2) * 2;
      projectedWidth = Math.floor(projectedWidth / 2) * 2;

      this._projectedWidth = projectedWidth;
      this._margin = iconMargins;

      this._edge_distance =
        (this.extension.edge_distance || 0) * 20 * scaleFactor;
      if (this.extension.panel_mode) {
        this._edge_distance = 0;
      }

      const itemSize = Math.floor(iconSizeSpaced * scaleFactor);
      this._icons.forEach((icon) => {
        icon.width = itemSize;
        icon.height = itemSize;
        if (icon.style !== iconStyle) {
          icon.style = iconStyle;
        }
      });

      if (!vertical) {
        [...(this._separators ?? []), this._separator].forEach((sep) => {
          if (!sep) return;
          sep._d2pdHeight ??= sep.height;
          const sepHeight = Math.min(itemSize, sep._d2pdHeight);
          if (sep.height !== sepHeight) {
            sep.height = sepHeight;
          }
        });
      }

      if (vertical) {
        this.dash.height = -1;
        this.dash.width = itemSize;
      } else {
        this.dash.width = -1;
        this.dash.height = itemSize;
      }

      this.x = m.x;
      this.y = m.y;
      this.width = m.width;
      this.height = m.height;

      Compat.setDashOrientation(this.dash, vertical);
      if (this._extraIcons) {
        Compat.setBoxOrientation(this._extraIcons, vertical);
      }

      const magnify = (this.extension.animation_magnify || 0) * 1.8;
      const bounceHeight = this.extension.animation_bounce_height ?? 0.75;
      const bounceTravel = (iconSize / 3) * ((0.25 + bounceHeight) * 1.5);
      let edgeDistance = (this.extension.edge_distance || 0) * 20;
      if (this.extension.panel_mode) {
        edgeDistance = 0;
      }

      const topInset = this.getTopEdgeInset();
      const availableHeight = Math.max(iconSize, m.height - topInset);
      const maxMagnifyRise = iconSize * (1.2 * (1 + magnify));
      let fp = iconSize + maxMagnifyRise + bounceTravel + edgeDistance + 16;
      const maxFp = (vertical ? m.width : availableHeight) * 0.9;
      fp = Math.min(fp, maxFp / scaleFactor);

      if (vertical) {
        this.width = Math.round(fp * scaleFactor);
      } else {
        this.height = Math.round(fp * scaleFactor);
      }

      this._snapToContainerEdge(m, this, true);
      this.x += m.x;
      this.y += m.y;
      if (this._position === DockPosition.TOP && topInset > 0) {
        this.y += topInset;
      }

      this._snapToContainerEdge(this, this.dash, true);

      if (this._slider) {
        this._slider.x = 0;
        this._slider.y = 0;
        this._slider.width = this.width;
        this._slider.height = this.height;
      }
      if (this._dashBox) {
        this._dashBox.x = 0;
        this._dashBox.y = 0;
        this._dashBox.width = this.width;
        this._dashBox.height = this.height;
      }
      if (this.fake_dash) {
        this.fake_dash.x = 0;
        this.fake_dash.y = 0;
        this.fake_dash.width = this.width;
        this.fake_dash.height = this.height;
      }

      this.renderArea.x = 0;
      this.renderArea.y = 0;
      this.renderArea.width = this.width;
      this.renderArea.height = this.height;

      this._iconSizeScaledDown = iconSize;
      this._scaledDown = scaleDown;

      // Dwell edge strip (respects TopEdgeGeometryGuard topInset on TOP edge)
      const dwellThickness = 2;
      if (vertical) {
        this.dwell.width = dwellThickness;
        this.dwell.height = this.height;
        this.dwell.x =
          this._position === DockPosition.RIGHT
            ? m.x + m.width - dwellThickness
            : m.x;
        this.dwell.y = this.y;
      } else {
        this.dwell.width = this.width;
        this.dwell.height = dwellThickness;
        this.dwell.x = this.x;
        this.dwell.y =
          this._position === DockPosition.TOP
            ? this.y
            : this.y + this.height - dwellThickness;
      }

      this._needsLayout = false;
      if (!this._fast_forward || this._fast_forward <= 0) {
        this._fast_forward = 20;
      }
      return true;
    }

    layout() {
      return this.relayout(true);
    }

    queueRelayout() {
      this._needsLayout = true;
    }

    _updateTransparenies() {
      const inOverview = Boolean(
        Main.overview.visible || this.extension._inOverview
      );
      const transparent = Boolean(
        inOverview && this.extension.overview_transparent_background
      );
      const emptyBg =
        !this._background ||
        this._background.width <= 0 ||
        this._background.height <= 0;
      const bgOpacity = transparent || emptyBg ? 0 : 255;

      if (this._background) {
        this._background.opacity = bgOpacity;
      }
      if (this.fake_dash) {
        this.fake_dash.opacity = bgOpacity;
      }

      const bmsVisible = Boolean(
        !transparent && !emptyBg && this.extension.blur_background
      );
      const bmsGroup = this.animator?._bms ?? null;
      if (bmsGroup) {
        if (bmsGroup.get_parent?.() === this._dashBox) {
          bmsGroup.visible = bmsVisible;
        } else if (bmsGroup.first_child) {
          bmsGroup.first_child.visible = bmsVisible;
        }
      }

      // P0-09 / C4: NEVER mutate Main.panel inline style directly from Dock.
      // Delegate topbar overview transparency exclusively to TopbarStyleManager.
      this.extension?.topbarStyleManager?.syncOverviewState?.(
        inOverview,
        this.extension
      );
    }

    preview() {
      this._preview = PREVIEW_FRAMES;
      if (this.animator) {
        this.animator._computed = null;
      }
    }

    animate(dt = 15) {
      if (this._preview) {
        let p = null;

        if (this._icons && this._icons.length) {
          const icon = this._icons[this._icons.length >> 1];
          if (icon?._icon) {
            p = icon._icon.get_transformed_position();
            const s = icon._icon.get_transformed_size();
            p[0] += s[0] / 2;
            p[1] += s[1] / 2;
          }
        }

        if (!p && this.dash) {
          p = this.dash.get_transformed_position();
          p[0] += this.dash.width / 2;
          p[1] += this.dash.height / 2;
        }

        this.simulated_pointer = p;
        this._preview--;
      }

      this.animator?.animate(dt);

      if (!this._pauseBounce || this._pauseBounce <= 0) {
        while (this._fast_forward && this._fast_forward-- > 0) {
          this.animate(dt);
          if (this.dash) {
            this.dash.opacity = 0;
          }
        }
      }
      this.simulated_pointer = null;

      if (this._pauseBounce && this._pauseBounce > 0) {
        this._pauseBounce -= dt;
      }
    }

    _isWithinDash(p) {
      if (this._hidden || !this.struts) {
        return false;
      }
      const xy = this.struts.get_transformed_position();
      const wh = [this.struts.width, this.struts.height];
      return isInRect([xy[0], xy[1], wh[0], wh[1]], p, 20);
    }

    _beginAnimation() {
      if (this._destroyed) return;
      if (this.extension.debug_visual) {
        this.add_style_class_name('d2pd-debug-visual');
        this.struts?.add_style_class_name('d2pd-debug-visual');
        this.dwell?.add_style_class_name('d2pd-debug-visual');
      }

      this._favorite_ids = Compat.getFavoriteAppIds(Fav.getAppFavorites());
      if (!this._icons) {
        this._icons = this._findIcons();
        this._needsLayout = true;
      }

      this._snapToContainerEdge(this, this.dash, true);

      if (this.extension._loTimer && this.debounceEndSeq) {
        this.debounceEndSeq = this.extension._loTimer.runDebounced(
          this.debounceEndSeq
        );
      }

      this.animationInterval = this.extension.animationInterval || 15;
      if (this.extension._hiTimer) {
        if (!this._animationSeq) {
          this._animationSeq = this.extension._hiTimer.runLoop(
            (s) => {
              this.animate(s._delay);
            },
            this.animationInterval,
            'animationTimer'
          );
        } else {
          this._animationSeq = this.extension._hiTimer.runLoop(
            this._animationSeq
          );
        }
      }
    }

    _endAnimation() {
      if (this.extension.debug_visual) {
        this.remove_style_class_name('d2pd-debug-visual');
        this.struts?.remove_style_class_name('d2pd-debug-visual');
        this.dwell?.remove_style_class_name('d2pd-debug-visual');
      }

      this._updateFocusedIcon();

      if (this.extension._hiTimer) {
        this.extension._hiTimer.cancel(this._animationSeq);
      }
      if (this.extension._loTimer) {
        this.extension._loTimer.cancel(this.debounceEndSeq);
      }
      this.autohider?._debounceCheckHide();
      this._dragged = null;
      this._lastHoveredIcon = null;
    }

    _destroyList() {
      const list = this._list;
      this._list = null;
      list?.destroy();
    }

    _debounceEndAnimation() {
      if (this.extension._loTimer) {
        if (!this.debounceEndSeq) {
          this.debounceEndSeq = this.extension._loTimer.runDebounced(
            () => {
              this._endAnimation();
            },
            ANIM_DEBOUNCE_END_DELAY + (this.animationInterval || 15),
            'debounceEndAnimation'
          );
        } else {
          this.debounceEndSeq = this.extension._loTimer.runDebounced(
            this.debounceEndSeq
          );
        }
      }
    }

    cancelAnimations() {
      this.extension?._hiTimer?.cancel(this._animationSeq);
      this._animationSeq = null;
      this._cancelPendingOnceHandles();
      this.animator?.cancelBounces?.();
    }

    _updateFocusedIcon() {
      this._icons?.forEach((icon) => {
        if (!icon._renderer || Compat.isActorDestroying(icon)) return;
        const app = icon._appwell?.app;
        if (!app?.get_windows) return;
        const windows = this.getAppWindowsFiltered(app);
        windows.forEach((w) => {
          if (w.has_focus()) {
            icon._renderer.set_style_class_name('icon-focused');
          }
        });
      });
    }

    _maybeMinimizeOrMaximize(app, button) {
      if (!app?.get_windows) {
        return;
      }

      const windows = this.getAppWindowsFiltered(app);
      if (!windows.length) {
        return;
      }

      const event = Clutter.get_current_event();
      const modifiers = event ? event.get_state() : 0;
      let eventButton = null;
      if (event) {
        const type = event.type();
        if (
          type === Clutter.EventType.BUTTON_PRESS ||
          type === Clutter.EventType.BUTTON_RELEASE
        ) {
          eventButton = event.get_button();
        }
      }
      const shift = (modifiers & Clutter.ModifierType.SHIFT_MASK) !== 0;
      const isMiddleButton =
        (button ?? eventButton) === Clutter.BUTTON_MIDDLE ||
        (modifiers & Clutter.ModifierType.BUTTON2_MASK) !== 0;
      const isCtrlPressed =
        (modifiers & Clutter.ModifierType.CONTROL_MASK) !== 0;
      const openNewWindow =
        app.can_open_new_window() &&
        app.state === Shell.AppState.RUNNING &&
        (isCtrlPressed || isMiddleButton);
      if (openNewWindow) return;

      let focusedWindow = null;
      windows.forEach((w) => {
        if (w.has_focus()) {
          focusedWindow = w;
        }
      });

      if (focusedWindow) {
        this._scheduleOnce(
          () => {
            if (shift) {
              if (Compat.isWindowMaximized(focusedWindow)) {
                Compat.unmaximizeWindow(focusedWindow);
              } else {
                Compat.maximizeWindow(focusedWindow);
              }
            } else {
              windows.forEach((w) => {
                w.minimize();
              });
            }
          },
          50,
          'dockMinMaxFocused'
        );
      } else {
        const hidden = windows.filter((w) => w.is_hidden());
        if (!hidden.length) {
          const monitorWindows = app
            .get_windows()
            .filter((w) => w.get_monitor() === this._monitor?.index);
          if (monitorWindows.length > 0) {
            this._scheduleOnce(
              () => {
                this._raiseAndFocus(monitorWindows[0]);
              },
              50,
              'dockRaiseMonitorWin'
            );
          }
          return;
        }

        this._scheduleOnce(
          () => {
            windows.forEach((w) => {
              if (w.is_hidden()) {
                w.unminimize();
                if (w.has_focus()) {
                  w.raise();
                }
              }
            });
          },
          50,
          'dockUnminimizeWin'
        );
      }
    }

    _pauseAllBounce(t = 250) {
      this._pauseBounce = t;
    }

    _maybeBounce(container, justDoIt) {
      if (this._pauseBounce && this._pauseBounce > 0) {
        return;
      }
      if (!this.extension.open_app_animation || !container?.child) {
        return;
      }
      if (
        !container.child.app ||
        (container.child.app.get_n_windows &&
          !container.child.app.get_n_windows())
      ) {
        this.animator?.bounceIcon(container.child);
        return;
      }
      if (container.custom_icon || justDoIt) {
        this.animator?.bounceIcon(container.child);
      }
    }

    getAppWindowsFiltered(app) {
      let applyFiltering = this.extension.multi_monitor_filter !== 0;

      if (applyFiltering && this.extension.multi_monitor_preference === 0) {
        applyFiltering = false;
      }

      if (applyFiltering && Main.layoutManager.monitors.length === 1) {
        applyFiltering = false;
      }

      if (applyFiltering && this.extension.multi_monitor_filter === 2) {
        let onCurrentMonitor = false;
        let onOtherMonitor = false;

        app.get_windows().forEach((w) => {
          onCurrentMonitor =
            onCurrentMonitor || w.get_monitor() === this._monitor?.index;
          onOtherMonitor =
            onOtherMonitor || w.get_monitor() !== this._monitor?.index;
        });

        if (!(onCurrentMonitor && onOtherMonitor)) {
          applyFiltering = false;
        }
      }

      if (applyFiltering) {
        return app
          .get_windows()
          .filter((w) => w.get_monitor() === this._monitor?.index);
      }
      return app.get_windows();
    }

    _onScrollEvent(_obj, evt) {
      this._lastScrollEvent = evt;
      const target = this._nearestIcon;
      if (!target) {
        return;
      }

      if (this._scrollCounter < -2 || this._scrollCounter > 2) {
        this._scrollCounter = 0;
      }

      const icon = target;
      const device = evt.get_source_device?.();
      const touchpadType = Clutter.InputDeviceType?.TOUCHPAD_DEVICE ?? 5;
      const isTouchpad =
        device?.get_device_type?.() === touchpadType ||
        Boolean(device?.get_device_name?.()?.includes('Touch'));
      const multiplier = isTouchpad ? 1 : 5;

      const scrollResolution =
        MIN_SCROLL_RESOLUTION +
        MAX_SCROLL_RESOLUTION -
        (MAX_SCROLL_RESOLUTION * this.extension.scroll_sensitivity || 0);

      if (icon._appwell && icon._appwell.app) {
        this._lastScrollObject = icon;
        const direction = evt.get_scroll_direction();
        switch (direction) {
          case Clutter.ScrollDirection.UP:
          case Clutter.ScrollDirection.LEFT:
            this._scrollCounter += (1 / scrollResolution) * multiplier;
            break;
          case Clutter.ScrollDirection.DOWN:
          case Clutter.ScrollDirection.RIGHT:
            this._scrollCounter -= (1 / scrollResolution) * multiplier;
            break;
          default:
            break;
        }
        this._cycleWindows(icon._appwell.app, evt);
      }
    }

    _lockCycle() {
      if (this._lockedCycle) return;
      this._lockedCycle = true;
      this._scheduleOnce(
        () => {
          this._lockedCycle = false;
        },
        150,
        'dockUnlockCycle'
      );
    }

    _raiseAndFocus(w) {
      const workspaceManager = global.workspace_manager;
      const activeWs = workspaceManager.get_active_workspace();
      if (activeWs === w.get_workspace()) {
        w.raise();
        w.focus(0);
      } else {
        activeWs.activate_with_focus(w, global.get_current_time());
      }
    }

    _cycleWindows(app, evt) {
      if (this._lockedCycle) {
        this._scrollCounter = 0;
        return false;
      }

      let focusId = 0;
      const workspaceManager = global.workspace_manager;
      const activeWs = workspaceManager.get_active_workspace();

      let windows = this.getAppWindowsFiltered(app);

      if (evt.get_state() & Clutter.ModifierType.CONTROL_MASK) {
        windows = windows.filter((w) => activeWs === w.get_workspace());
      }

      const nw = windows.length;
      windows.sort((w1, w2) => (w1.get_id() > w2.get_id() ? -1 : 1));

      if (nw > 1) {
        for (let i = 0; i < nw; i++) {
          if (windows[i].has_focus()) {
            focusId = i;
          }
          if (windows[i].is_hidden()) {
            windows[i].unminimize();
            windows[i].raise();
          }
        }

        const currentFocus = focusId;

        if (this._scrollCounter < -1 || this._scrollCounter > 1) {
          focusId += Math.round(this._scrollCounter);
          if (focusId < 0) {
            focusId = nw - 1;
          }
          if (focusId >= nw) {
            focusId = 0;
          }
          this._scrollCounter = 0;
        }

        if (currentFocus === focusId) return false;
      } else if (nw === 1) {
        if (windows[0].is_hidden()) {
          windows[0].unminimize();
          windows[0].raise();
        }
      }

      const win = windows[focusId];
      if (win) {
        this._lockCycle();
        this._raiseAndFocus(win);
        return true;
      }
      return false;
    }
  }
);
