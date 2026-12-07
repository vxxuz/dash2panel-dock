/*
 * Dash2Panel Dock — Mutter DisplayConfig D-Bus Monitor Enumeration
 *
 * Original work Copyright (C) 2022-2026 icedman (dash2dock-lite, adapted from Dash-to-Dock)
 * Modified 2026 by vxxuz for dash2panel-dock (GNOME Shell 46-51 unification,
 * P0-03 MonitorsConfig.destroy() + disconnectSignal() + Gio.Cancellable,
 * null-safe display-name and clone-mode guards)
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

import Gio from 'gi://Gio';
import GObject from 'gi://GObject';

// Process-isolated Layer 1 module: zero Shell UI or GTK imports so it can
// safely run in both GNOME Shell and GTK4 Preferences.
export const MonitorsConfig = GObject.registerClass(
  {
    Signals: {
      updated: {},
    },
  },
  class MonitorsConfig extends GObject.Object {
    static get XML_INTERFACE() {
      return '<node>\
            <interface name="org.gnome.Mutter.DisplayConfig">\
                <method name="GetCurrentState">\
                <arg name="serial" direction="out" type="u" />\
                <arg name="monitors" direction="out" type="a((ssss)a(siiddada{sv})a{sv})" />\
                <arg name="logical_monitors" direction="out" type="a(iiduba(ssss)a{sv})" />\
                <arg name="properties" direction="out" type="a{sv}" />\
                </method>\
                <signal name="MonitorsChanged" />\
            </interface>\
        </node>';
    }

    static get ProxyWrapper() {
      return Gio.DBusProxy.makeProxyWrapper(MonitorsConfig.XML_INTERFACE);
    }

    constructor(options = null) {
      super();

      this._destroyed = false;
      this._cancellable = new Gio.Cancellable();
      this._primaryMonitor = null;
      this._monitors = [];
      this._logicalMonitors = [];
      this._monitorsChangedId = 0;

      if (options && typeof options === 'object' && options.proxy) {
        this._monitorsConfigProxy = options.proxy;
      } else {
        this._monitorsConfigProxy = new MonitorsConfig.ProxyWrapper(
          Gio.DBus.session,
          'org.gnome.Mutter.DisplayConfig',
          '/org/gnome/Mutter/DisplayConfig',
          (_proxy, err) => {
            if (err && !this._destroyed && !this._cancellable?.is_cancelled()) {
              console.error('d2pd: MonitorsConfig proxy init', err);
            }
          },
          this._cancellable
        );
      }

      if (typeof this._monitorsConfigProxy?.connectSignal === 'function') {
        this._monitorsChangedId = this._monitorsConfigProxy.connectSignal(
          'MonitorsChanged',
          () => {
            if (!this._destroyed) {
              this._updateResources();
            }
          }
        );
      }

      this._updateResources();
    }

    _updateResources() {
      if (this._destroyed || !this._monitorsConfigProxy) {
        return;
      }

      const cancellable = this._cancellable;
      this._monitorsConfigProxy.GetCurrentStateRemote((resources, err) => {
        if (this._destroyed || cancellable?.is_cancelled()) {
          return;
        }
        if (err) {
          console.error('d2pd: MonitorsConfig GetCurrentState', err);
          return;
        }
        if (!Array.isArray(resources) || resources.length < 3) {
          return;
        }

        const [, monitors = [], logicalMonitors = []] = resources;
        const nextMonitors = [];
        let primaryMonitor = null;
        let index = 0;

        for (const monitor of monitors) {
          const [monitorSpecs = [], , props = {}] = monitor;
          const [connector = '', vendor = '', product = '', serial = ''] =
            monitorSpecs;
          const unpackedDisplayName =
            props && typeof props['display-name']?.unpack === 'function'
              ? props['display-name'].unpack()
              : typeof props?.['display-name'] === 'string'
                ? props['display-name']
                : null;
          const fallbackName =
            [vendor, product || connector].filter(Boolean).join(' ').trim() ||
            connector ||
            `Display ${index + 1}`;

          nextMonitors.push({
            index: index++,
            active: false,
            isPrimary: false,
            connector,
            vendor,
            product,
            serial,
            displayName: unpackedDisplayName || fallbackName,
          });
        }

        for (const logicalMonitor of logicalMonitors) {
          const [, , , , isPrimary, monitorsSpecs = []] = logicalMonitor;

          for (const monitorSpecs of monitorsSpecs) {
            const [connector, vendor, product, serial] = monitorSpecs;
            const monitor = nextMonitors.find(
              (m) =>
                m.connector === connector &&
                m.vendor === vendor &&
                m.product === product &&
                m.serial === serial
            );

            if (monitor) {
              monitor.active = true;
              monitor.isPrimary = Boolean(isPrimary);
              if (monitor.isPrimary) {
                primaryMonitor = monitor;
              }
              break;
            }
          }
        }

        const activeMonitors = nextMonitors.filter((m) => m.active);
        if (activeMonitors.length > 1 && logicalMonitors.length === 1) {
          // Clone mode: only keep the primary monitor (or first active fallback) active
          const target = primaryMonitor ?? activeMonitors[0] ?? null;
          nextMonitors.forEach((m) => {
            m.active = false;
          });
          if (target) {
            target.active = true;
          }
        }

        this._monitors = nextMonitors;
        this._logicalMonitors = logicalMonitors;
        this._primaryMonitor = primaryMonitor;
        this.emit('updated');
      }, cancellable);
    }

    destroy() {
      if (this._destroyed) {
        return;
      }
      this._destroyed = true;

      try {
        this._cancellable?.cancel();
      } catch (e) {
        console.error('d2pd: MonitorsConfig cancel', e);
      }
      this._cancellable = null;

      if (this._monitorsConfigProxy && this._monitorsChangedId) {
        try {
          this._monitorsConfigProxy.disconnectSignal(this._monitorsChangedId);
        } catch (e) {
          console.error('d2pd: MonitorsConfig disconnectSignal', e);
        }
        this._monitorsChangedId = 0;
      }

      this._monitorsConfigProxy = null;
      this._monitors = [];
      this._logicalMonitors = [];
      this._primaryMonitor = null;
    }

    get primaryMonitor() {
      return this._primaryMonitor;
    }

    get monitors() {
      return this._monitors;
    }
  }
);
