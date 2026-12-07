/*
 * Dash2Panel Dock — Downloads Fan-Out DockItemList (P0-02 Shell-Free Launch)
 *
 * Original work Copyright (C) 2022-2026 icedman (dash2dock-lite)
 * Modified 2026 by vxxuz for dash2panel-dock (GNOME Shell 46-51 unification,
 * P0-02 zero command injection via Gio.Subprocess argv / launch_default_for_uri,
 * cyclic import elimination via ../constants.js, d2pd namespace)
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

import GObject from 'gi://GObject';
import Clutter from 'gi://Clutter';
import St from 'gi://St';

import { DockPosition } from '../constants.js';
import { Vector } from '../vector.js';
import { buildOpenArgv, spawnArgv, launchUri } from '../utils.js';

const ANIM_POSITION_PER_SEC = 450 / 1000;

/**
 * Safely open a fan-out list item without invoking a shell (P0-02).
 * URIs (e.g. recent:///, trash:///) launch via Gio.AppInfo.launch_default_for_uri();
 * filesystem paths launch via Gio.Subprocess.new(argv, Gio.SubprocessFlags.NONE).
 *
 * @param {object} item List item descriptor
 * @param {string|string[]} fileExplorer Configured file explorer command
 * @returns {Promise<*>}
 */
export function openListItem(item, fileExplorer) {
  if (!item) {
    return Promise.resolve();
  }
  const type = typeof item.type === 'string' ? item.type : '';
  const targetPath = typeof item.path === 'string' ? item.path : '';

  if (!type.includes('directory') && targetPath.includes('://')) {
    return launchUri(targetPath);
  }

  const argv = buildOpenArgv(item, fileExplorer);
  if (!argv) {
    return Promise.resolve();
  }
  return spawnArgv(argv);
}

export const DockItemList = GObject.registerClass(
  {},
  class D2PDDockItemList extends St.Widget {
    _init(_renderer, params) {
      super._init({
        name: 'DockItemList',
        reactive: true,
        ...params,
      });

      this._box = null;
      this._labels = null;

      this.connect('button-press-event', () => {
        if (!this._box || !this._box.get_children().length) {
          return Clutter.EVENT_PROPAGATE;
        }
        this.slideOut();
        return Clutter.EVENT_PROPAGATE;
      });
    }

    static createItem(dock, f) {
      const target = dock.createItem(f.path, f.icon);
      target._onClick = () => {
        const now = Date.now();
        if (target._lastExecTime && now - target._lastExecTime < 1000) {
          return;
        }
        target._lastExecTime = now;
        if (
          dock._position !== DockPosition.BOTTOM &&
          dock._position !== DockPosition.TOP
        ) {
          target.activateNewWindow();
          return;
        }
        if (!dock.extension.services?.[f.items]) {
          f.prepare();
        }
        let files = [...(dock.extension.services?.[f.items] || [])];
        if (!files.length) return;
        if (files.length < (dock.extension.services?.[f.itemsLength] ?? 0)) {
          files = [
            {
              index: -1,
              name: 'More...',
              path: f.folder,
              icon: target._icon?.icon_name || 'folder-downloads',
              type: 'directory',
            },
            ...files,
          ];
        }
        files = files.sort((a, b) => (a.index > b.index ? 1 : -1));

        if (!dock._list) {
          dock._list = new DockItemList();
          dock._list.dock = dock;
          Main.uiGroup.add_child(dock._list);
        } else if (dock._list.visible) {
          dock._list.slideOut();
        } else {
          Main.uiGroup.remove_child(dock._list);
          Main.uiGroup.add_child(dock._list);
          dock._list.visible = true;
        }

        if (dock._list && dock._list.visible && !dock._list._hidden) {
          dock._list.slideIn(target, files);
        }
      };

      return target;
    }

    slideIn(target, list) {
      if (this._box) {
        this.remove_child(this._box);
        this._box = null;
        this.remove_child(this._labels);
        this._labels = null;
      }

      if (!list.length) return;

      this.opacity = 0;

      const dock = this.dock;
      const monitor = dock._monitor;
      if (!monitor) return;

      this.x = monitor.x;
      this.y = monitor.y;
      this.width = monitor.width;
      this.height = monitor.height;

      this._hidden = false;
      this._hiddenFrames = 0;
      this._target = target;

      this._box = new St.Widget({ name: 'd2pdListBox' });
      this.add_child(this._box);
      this._labels = new St.Widget({ name: 'd2pdListLabels' });
      this.add_child(this._labels);

      dock._updateIconEffect();

      const iconSize = dock._iconSizeScaledDown * (monitor.geometry_scale || 1);
      const fileExplorer = dock.extension.file_explorer();
      const iconSizePx = iconSize;

      list.forEach((l) => {
        const w = new St.Widget({ name: 'd2pdListItem' });
        const wl = new St.Widget({ name: 'd2pdListLabelContainer' });
        const icon = new St.Widget({
          name: 'd2pdListIconPlaceholder',
          reactive: true,
          track_hover: true,
        });
        icon.set_size(iconSizePx, iconSizePx);

        this._box.add_child(w);
        this._labels.add_child(wl);

        const shortName = (l.name ?? '').replace(/(.{32})..+/, '$1...');
        const label = new St.Label({
          name: 'd2pdListLabel',
          style_class: 'dash-label',
          text: shortName,
        });
        w.add_child(icon);
        w._label_container = wl;
        wl.add_child(label);
        w._icon = icon;
        w._label = label;
        w.createActualIcon = () => {
          const actualIcon = new St.Icon({
            name: 'd2pdListIcon',
            icon_name: l.icon || 'file',
            icon_size: iconSizePx,
          });
          w._icon.add_child(actualIcon);
        };
        label.opacity = 0;

        icon.connect('button-press-event', () => {
          this.visible = false;
          this.dock._maybeBounce(this._target);

          openListItem(l, fileExplorer).catch((err) => {
            console.error('d2pd: dockItemList openListItem', err);
          });
          return Clutter.EVENT_STOP;
        });
      });

      const tp = this._target.get_transformed_position();
      const angleInc = 2.5 * (dock.extension.items_pullout_angle || 0);
      const startAngle = 270 + angleInc;
      let angle = startAngle;
      let rad = iconSize;

      if (
        dock._position === DockPosition.TOP ||
        dock._position === DockPosition.RIGHT
      ) {
        rad = -iconSize;
      }

      let ox = 0;
      let oy = 0;
      this._iconSize = iconSizePx;
      let dirAngle = 0;

      switch (dock._position) {
        case DockPosition.BOTTOM:
          ox = 0;
          oy = -iconSizePx / 4;
          break;
        case DockPosition.TOP:
          ox = 0;
          oy = iconSizePx * 2;
          break;
        case DockPosition.LEFT:
          oy = iconSizePx / 4;
          ox = iconSizePx;
          dirAngle = 90;
          break;
        case DockPosition.RIGHT:
          oy = iconSizePx / 4;
          ox = -iconSizePx;
          dirAngle = 90;
          break;
        default:
          break;
      }

      const children = this._box.get_children();
      children.reverse();
      children.forEach((l) => {
        let hX = Math.cos(((angle + dirAngle) * Math.PI) / 180);
        let hY = Math.sin(((angle + dirAngle) * Math.PI) / 180);
        const hl = Math.sqrt(hX * hX + hY * hY) || 1;
        hX = (hX / hl) * rad;
        hY = (hY / hl) * rad;

        l.x = tp[0] - this.x + ox;
        l.y = tp[1] - this.y + oy;

        ox += hX;
        oy += hY;

        if (
          dock._position === DockPosition.TOP ||
          dock._position === DockPosition.LEFT
        ) {
          angle -= angleInc;
        } else {
          angle += angleInc;
        }

        l.rotation_angle_z = angle - startAngle;
        l._label_container.x = l.x;
        l._label_container.y = l.y;
        if (dock._position === DockPosition.TOP) {
          l._label_container.y = l.y - rad / 4;
        }
      });

      if (children.length === 0) return;

      const first = children[0];
      children.forEach((l) => {
        l._ox = first.x;
        l._oy = first.y;
        l._oz = 0;
        l._label.opacity = 0;
        l._x = l.x;
        l._y = l.y;

        if (dock._position === DockPosition.BOTTOM) {
          l._y = l.y - rad * 0.9;
        }

        l._rotation_angle_z = l.rotation_angle_z;
        l.x = first.x;
        l.y = first.y;
        l._label_container.x = l.x;
        l._label_container.y = l.y;
        l.rotation_angle_z = 0;
      });

      for (let i = 0; i < children.length; i++) {
        const childTarget = children[i];
        const wp0 = new Vector([first._x, first._y, 0]);
        wp0.rotation_angle_z = childTarget._rotation_angle_z;
        childTarget._waypointsIn = [wp0];
        childTarget._waypointsOut = [wp0];
        for (let j = 0; j <= i; j++) {
          const wp = new Vector([children[j]._x, children[j]._y, 0]);
          wp.rotation_angle_z = children[j]._rotation_angle_z;
          childTarget._waypointsIn.push(wp);
          childTarget._waypointsOut.unshift(wp);
        }

        const start = new Vector([tp[0] - this.x, tp[1] - this.y, 0]);
        childTarget._waypointsIn.unshift(start);
        childTarget._waypointsOut.push(start);
      }
    }

    slideOut() {
      if (!this._hidden) {
        this._hidden = true;
        this._hiddenFrames = 80;
      }
    }

    animate(dt) {
      for (let i = 0; i < 3; i++) {
        this._animate(dt / 2);
        this._animate(dt / 2);
      }
    }

    _animate(dt) {
      const dock = this.dock;
      const list = dock?._list;
      if (!list) return;

      const target = list._target;
      if (!target?._icon) return;

      const speed = 3 * ANIM_POSITION_PER_SEC;
      let didAnimate = false;

      if (dock.isVertical()) {
        list.translationY = target._icon.translationY;
        list.translationX =
          -((dock._iconSizeScaledDown / 4) * target._scale) *
            (dock._position === DockPosition.LEFT ? -1 : 1) +
          target._icon.translationX;
      } else {
        list.translationX = target._icon.translationX;
        list.translationY =
          -((dock._iconSizeScaledDown / 4) * target._scale) +
          target._icon.translationY;
      }

      if (list._box && list._labels) {
        list._labels.x = list._box.x;
        list._labels.y = list._box.y;
      }

      list._box?.get_children().forEach((c) => {
        const waypoints = list._hidden ? c._waypointsOut : c._waypointsIn;
        if (!waypoints || !waypoints.length) {
          return;
        }

        if (list._hidden) {
          c._icon.reactive = false;
        }

        let posVector = new Vector([c.x, c.y]);
        const wp = waypoints[0];
        didAnimate = true;

        let dir = wp.subtract(posVector);
        const mag = dir.magnitude();
        if (mag > 0) {
          dir = dir.normalize();
        }
        const delta = dir.multiplyScalar(speed * dt);
        posVector = posVector.add(delta);
        if (delta.magnitude() > mag || mag === 0) {
          waypoints.shift();
          posVector = wp;
        }
        c.x = posVector.x;
        c.y = posVector.y;

        c._label_container.x = c.x;
        c._label_container.y = c.y;

        switch (dock._position) {
          case DockPosition.BOTTOM:
            c._label_container.y = c.y;
            break;
          case DockPosition.TOP:
            c._label_container.y = c.y - this._iconSize / 4;
            break;
          case DockPosition.RIGHT:
            c._label_container.x = c.x;
            break;
          case DockPosition.LEFT:
            c._label_container.x = c.x - this._iconSize / 4;
            break;
          default:
            break;
        }

        const lsz = c._label.get_transformed_size();
        c._label.translationX = -lsz[0];
        c._label.opacity = list._hidden ? 0 : 255;

        c.rotation_angle_z =
          (c.rotation_angle_z + (wp.rotation_angle_z || 0)) / 2;

        if (dock.extension.downloads_icon_rotate_labels) {
          c._label_container.rotation_angle_z = c.rotation_angle_z;
          if (dock.isVertical()) {
            c._label_container.rotation_angle_z += 90;
          }
        }

        if (!c._icon.first_child) {
          c.createActualIcon();
        }
      });

      if (list._hidden) {
        list.opacity = Math.max(0, list.opacity - 2);
      } else {
        list.opacity = 255;
      }

      if (!didAnimate && list._hidden) {
        dock._destroyList();
      }

      target._label?.hide?.();
    }
  }
);
