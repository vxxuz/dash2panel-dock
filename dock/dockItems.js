/*
 * Dash2Panel Dock — Custom Dock Items, Overlays, Context Menu & Background
 *
 * Original work Copyright (C) 2022-2026 icedman (dash2dock-lite)
 * Modified 2026 by vxxuz for dash2panel-dock (GNOME Shell 46-51 unification,
 * P0-01 Compat.guardDashItemDestroy, P0-10 zero static GioUnix import,
 * P1-01 native Gio unmount delegation, d2pd namespace, dynamic accessible_name)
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
import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import * as Dialog from 'resource:///org/gnome/shell/ui/dialog.js';

import GObject from 'gi://GObject';
import Clutter from 'gi://Clutter';
import St from 'gi://St';

import {
  DashIcon,
  DashItemContainer,
} from 'resource:///org/gnome/shell/ui/dash.js';

import { DockPosition } from '../constants.js';
import {
  guardDashItemDestroy,
  createDesktopAppInfoFromFilename,
} from '../compat.js';
import {
  RUNNING_INDICATOR_STYLES,
  NOTIFICATION_BADGE_STYLES,
} from './widgets/dot.js';

class DockItemMenu extends PopupMenu.PopupMenu {
  constructor(sourceActor, side = St.Side.TOP, params = {}) {
    if (Clutter.get_default_text_direction() === Clutter.TextDirection.RTL) {
      if (side === St.Side.LEFT) side = St.Side.RIGHT;
      else if (side === St.Side.RIGHT) side = St.Side.LEFT;
    }

    super(sourceActor, 0.5, side);

    const { desktopApp } = params;
    this.item = params.item || sourceActor;
    this._confirmDialog = null;
    if (!desktopApp) return;

    this.desktopApp = desktopApp;

    this._newWindowItem = this.addAction('Open Window', () => {
      const workspaceManager = global.workspace_manager;
      const workspace = workspaceManager.get_active_workspace();
      const ctx = global.create_app_launch_context(0, workspace);
      desktopApp.launch([], ctx);
      this._onActivate();
    });

    if (desktopApp.list_actions) {
      desktopApp.list_actions().forEach((action) => {
        const name = desktopApp.get_action_name(action);
        this.addAction(name, () => {
          if (action === 'trash' || name === 'Empty Trash') {
            this._confirmEmptyTrash(desktopApp, action);
            return;
          }
          if (action === 'unmount') {
            const services = this.item?.dock?.extension?.services;
            if (this.item?._mount && services?.unmountVolume) {
              services.unmountVolume(this.item._mount);
              return;
            }
          }
          const workspaceManager = global.workspace_manager;
          const workspace = workspaceManager.get_active_workspace();
          const ctx = global.create_app_launch_context(0, workspace);
          desktopApp.launch_action(action, ctx);
          this.item?.dock?.extension?.animate?.({ refresh: true });
        });
      });
    }
  }

  _confirmEmptyTrash(desktopApp, action) {
    if (this._confirmDialog) {
      this._confirmDialog.open();
      return;
    }

    const dialog = new ModalDialog.ModalDialog();
    this._confirmDialog = dialog;

    const content = new Dialog.MessageDialogContent({
      title: 'Empty Trash?',
      description: 'All items in the Trash will be permanently deleted.',
    });
    dialog.contentLayout.add_child(content);

    dialog.addButton({
      label: 'Cancel',
      action: () => {
        dialog.close();
      },
      key: Clutter.KEY_Escape,
    });

    const emptyButton = dialog.addButton({
      label: 'Empty Trash',
      action: () => {
        dialog.close();
        const services = this.item?.dock?.extension?.services;
        if (services?.emptyTrash) {
          services.emptyTrash();
        } else {
          const workspaceManager = global.workspace_manager;
          const workspace = workspaceManager.get_active_workspace();
          const ctx = global.create_app_launch_context(0, workspace);
          desktopApp.launch_action(action, ctx);
          this.item?.dock?.extension?.animate?.({ refresh: true });
        }
      },
      default: true,
    });
    emptyButton?.add_style_class_name('destructive-action');

    const cleanUp = () => {
      if (this._confirmDialog === dialog) {
        this._confirmDialog = null;
      }
    };
    dialog.connect('closed', cleanUp);
    dialog.connect('destroy', cleanUp);

    dialog.open();
  }

  _onActivate() {}

  popup() {
    this.open(BoxPointer.PopupAnimation.FULL);
    this._menuManager.ignoreRelease();
  }

  destroy() {
    if (this._confirmDialog) {
      const dialog = this._confirmDialog;
      this._confirmDialog = null;
      dialog.close();
      dialog.destroy();
    }
    super.destroy();
  }
}

const DockItemOverlay = GObject.registerClass(
  {},
  class D2PDDockItemOverlay extends St.Widget {
    _init(renderer, params) {
      super._init({
        name: params?.name || 'd2pdItemOverlay',
        ...params,
      });

      this.renderer = renderer;
      if (renderer) {
        this.add_child(renderer);
      }
    }
  }
);

export const DockItemDotsOverlay = GObject.registerClass(
  {},
  class D2PDDockItemDotsOverlay extends DockItemOverlay {
    _init(renderer, params = {}) {
      super._init(renderer, {
        name: 'd2pdDotsOverlay',
        ...params,
      });
    }

    update(icon, data) {
      const renderer = this.renderer;
      const { appCount, position, vertical, extension, dock } = data;

      renderer.width = dock._iconSizeScaledDown || icon._icon.width;
      renderer.height = dock._iconSizeScaledDown || icon._icon.height;
      renderer.pivot_point = icon._icon.pivot_point;

      let canvasScale = renderer.width / renderer._canvas.width;
      const scale = dock._monitor?.geometry_scale || 1;
      canvasScale *= scale;
      renderer._canvas.set_scale(canvasScale, canvasScale);

      let offsetX = 0;
      let offsetY = renderer.height * 0.125 * scale;
      if (vertical) {
        offsetX = position === DockPosition.RIGHT ? offsetY : -offsetY;
        offsetY = 0;
      } else if (position === DockPosition.TOP) {
        offsetY = -offsetY;
      }

      renderer.translationX = offsetX;
      renderer.translationY = offsetY;

      const options =
        extension.running_indicator_style_options ?? RUNNING_INDICATOR_STYLES;
      const runningIndicatorStyle = options[extension.running_indicator_style];
      const runningIndicatorColor = extension.running_indicator_color;

      renderer.set_state({
        count: appCount,
        color: runningIndicatorColor || [1, 1, 1, 1],
        style: runningIndicatorStyle || 'default',
        size: extension.running_indicator_size || 0,
        rotate: vertical
          ? position === DockPosition.RIGHT
            ? -90
            : 90
          : position === DockPosition.TOP
            ? 180
            : 0,
      });
    }
  }
);

export const DockItemBadgeOverlay = GObject.registerClass(
  {},
  class D2PDDockItemBadgeOverlay extends DockItemOverlay {
    _init(renderer, params = {}) {
      super._init(renderer, {
        name: 'd2pdBadgeOverlay',
        ...params,
      });
    }

    update(icon, data) {
      const renderer = this.renderer;
      const { noticesCount, extension, dock } = data;

      const baseIconSize = dock._iconSizeScaledDown || icon._icon.width;
      renderer.width = baseIconSize;
      renderer.height = baseIconSize;
      renderer.pivot_point = icon._icon.pivot_point;

      let canvasScale = renderer.width / renderer._canvas.width;
      const scale = dock._monitor?.geometry_scale || 1;
      canvasScale *= scale;
      renderer._canvas.set_scale(canvasScale, canvasScale);

      const options =
        extension.notification_badge_style_options ?? NOTIFICATION_BADGE_STYLES;
      const notificationBadgeStyle = options[extension.notification_badge_style];
      const notificationBadgeColor = extension.notification_badge_color;

      // Dot canvas draws near bottom; translate shifts it to top-right corner.
      renderer.translationX = 0;
      renderer.translationY = 0;

      renderer.set_state({
        count: noticesCount,
        color: notificationBadgeColor || [1, 1, 1, 1],
        style: notificationBadgeStyle || 'default',
        size: extension.notification_badge_size || 0,
        translate: [0.35, -0.85],
      });
    }
  }
);

export const DockIcon = GObject.registerClass(
  {},
  class D2PDDockIcon extends DashIcon {
    _init(app) {
      super._init(app);
      this._dot.visible = false;

      if (this._draggable) {
        this._draggable.inhibit = true;
        this._draggable._onButtonPress = () => Clutter.EVENT_STOP;
        this._draggable._onTouchEvent = () => Clutter.EVENT_STOP;
        this._draggable._grabActor = () => {};
      }
    }

    _createIcon(size) {
      this._iconActor = new St.Icon({
        name: 'd2pdDockIconActor',
        icon_name: this._default_icon_name || 'file',
        icon_size: size,
        style_class: this._default_icon_style_class || '',
        track_hover: true,
      });

      const container = this.get_parent();
      const icon = this._iconActor;
      icon.reactive = true;
      icon.track_hover = true;

      icon.connectObject(
        'enter-event',
        () => {
          try {
            container?.showLabel?.();
          } catch (err) {
            console.error('d2pd: dockIcon enter-event', err);
          }
        },
        'leave-event',
        () => {
          try {
            container?.hideLabel?.();
          } catch (err) {
            console.error('d2pd: dockIcon leave-event', err);
          }
        },
        'button-press-event',
        (_actor, evt) => {
          if (evt.get_button() !== 1) {
            if (container?._menu) {
              container._menu.popup();
            }
          } else {
            const dock = container?.dock;
            const target =
              dock?.animated && (dock._nearestIcon || dock._hoveredIcon)
                ? dock._nearestIcon || dock._hoveredIcon
                : container;
            if (target && target !== container) {
              if (dock?.activateTargetIcon) {
                dock.activateTargetIcon(target, 1);
              } else if (target._onClick) {
                target._onClick();
              } else if (target._appwell) {
                target._appwell.activate(1);
              }
              return Clutter.EVENT_STOP;
            }
            const now = Date.now();
            if (
              container &&
              (!container._lastClickTime || now - container._lastClickTime > 1000)
            ) {
              container._lastClickTime = now;
              if (container._onClick) {
                container._onClick();
              }
            }
          }
          return Clutter.EVENT_STOP;
        },
        this
      );

      return this._iconActor;
    }
  }
);

export const DockItemContainer = GObject.registerClass(
  {},
  class D2PDDockItemContainer extends DashItemContainer {
    _init(params = {}) {
      super._init({
        name: 'd2pdItemContainer',
        style_class: 'dash-item-container',
        ...params,
        scale_x: 1,
        scale_y: 1,
      });

      this.custom_icon = true;

      let desktopApp = params.app ?? null;
      if (!desktopApp && params.appinfo_filename) {
        desktopApp = createDesktopAppInfoFromFilename(params.appinfo_filename);
      }
      if (!desktopApp) {
        desktopApp = {};
      }

      if (!desktopApp.get_id) {
        desktopApp.get_id = () => null;
      }
      if (!desktopApp.get_name) {
        desktopApp.get_name = () => '';
      }
      if (!desktopApp.get_icon) {
        desktopApp.can_open_new_window = () => false;
        desktopApp.create_icon_texture = () => null;
        desktopApp.get_windows = () => null;
        desktopApp.get_icon = () => ({
          get_names: () => [],
        });
      }
      if (!desktopApp.can_open_new_window) {
        desktopApp.can_open_new_window = () => false;
        desktopApp.activate = () => {};
      }

      const dashIcon = new DockIcon(desktopApp, {
        name: 'd2pdDockIcon',
        style_class: 'dash-item-container',
        ...params,
      });
      if (params.id) {
        dashIcon._id = params.id;
      }
      this.set_scale(1, 1);
      this.setChild(dashIcon);
      guardDashItemDestroy(this);

      try {
        const displayName = desktopApp.get_name() || '';
        this.setLabelText(displayName);
        if (displayName) {
          this.accessible_name = displayName;
          dashIcon.accessible_name = displayName;
        }
        const iconNames =
          desktopApp.get_icon()?.get_names?.() ||
          desktopApp.get_icon()?.names ||
          [];
        dashIcon._default_icon_name = iconNames[0] || 'file';
      } catch (err) {
        console.error('d2pd: DockItemContainer metadata init', err);
      }

      if (params.appinfo_filename || params.app) {
        this._menu = new DockItemMenu(this, St.Side.TOP, {
          desktopApp,
          item: this,
        });
        this._menu.item = this;
        this._menuManager = new PopupMenu.PopupMenuManager(this);
        this._menu._menuManager = this._menuManager;
        Main.uiGroup.add_child(this._menu.actor);
        this._menuManager.addMenu(this._menu);
        this._menu.close();
        dashIcon._menu = this._menu;
        this.connect('destroy', () => this._destroyMenu());
      }
    }

    _destroyMenu() {
      const menu = this._menu;
      if (!menu) return;
      this._menu = null;
      this._menuManager?.removeMenu(menu);
      this._menuManager = null;
      if (this.child?._menu === menu) {
        this.child._menu = null;
      }
      menu.destroy();
    }

    activateNewWindow() {
      if (this._menu && this._menu._newWindowItem) {
        this._menu._newWindowItem.emit('activate', null);
      }
    }

    _onClick() {
      this.activateNewWindow();
    }
  }
);

export const DockBackground = GObject.registerClass(
  {},
  class D2PDDockBackground extends St.Widget {
    _init(params) {
      super._init({
        name: 'd2pdBackground',
        ...params,
      });
    }

    update(params) {
      const {
        first,
        last,
        iconSize,
        scaleFactor,
        vertical,
        panel_mode,
        dock,
      } = params;

      this._padding = 0;

      if (!first || !last || first === last) {
        this.opacity = 0;
        return;
      }

      const dp = dock.dash.get_transformed_position();
      if (Number.isNaN(dp[0]) || Number.isNaN(dp[1])) return;

      const padding =
        iconSize * 0.1 * (dock.extension.dock_padding || 0) * scaleFactor;

      const tx = first._icon.translationX;
      const ty = first._icon.translationY;
      const tx2 = last._icon.translationX;
      const ty2 = last._icon.translationY;

      this.x = dp[0];
      this.y = dp[1];
      let width = dock.dash.width;
      let height = dock.dash.height;

      if (dock.isVertical()) {
        this.y += ty;
        height += ty2 - ty;
      } else {
        this.x += tx;
        width += tx2 - tx;
      }

      this.x -= padding;
      width += padding * 2;
      this.y -= padding;
      height += padding * 2;

      if (!Number.isNaN(width)) {
        this.width = width;
      }
      if (!Number.isNaN(height)) {
        this.height = height;
      }

      this.x -= dock.x;
      this.y -= dock.y;
      this._padding = padding;

      const az = -padding;
      this.x += az / 2;
      this.width -= az * (1 + !vertical);
      this.y += az / 2;
      this.height -= az * (1 + vertical);

      if (panel_mode) {
        if (vertical) {
          this.y = 0;
          this.height = dock.height;
        } else {
          this.x = 0;
          this.width = dock.width;
        }
      }

      this.opacity = 255;
      dock.dash.opacity = this.opacity;
    }
  }
);
