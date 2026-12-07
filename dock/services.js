/*
 * Dash2Panel Dock — Async Background Services & Live Widget Controller
 *
 * Original work Copyright (C) 2022-2026 icedman (dash2dock-lite)
 * Modified 2026 by vxxuz for dash2panel-dock (GNOME Shell 46-51 unification,
 * P0-02/R8 eliminate legacy temp-file recents helper & static .desktop files -> in-memory GLib.KeyFile,
 * P0-10 zero static GioUnix import -> Compat.createDesktopAppInfoFromKeyFile,
 * P1-01 async Gio I/O + Gio.Cancellable + Gio.Mount.unmount_with_operation,
 * SV-6 Compat.getNotificationSourceAppId, dynamic accessible_name updates)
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
import * as Compat from '../compat.js';
import { getDownloadsDir, getDocumentsDir } from '../utils.js';

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { Clock } from './widgets/clock.js';
import { Calendar } from './widgets/calendar.js';

// Synchronized with Animator
const CANVAS_SIZE = 120;
const DEBOUNCE_CHECK_TIMEOUT = 750;
const ASYNC_BATCH_SIZE = 64;
const MAX_TRASH_COUNT_PROBE = 100;

function _isCancelledError(err, cancellable) {
  return Boolean(
    cancellable?.is_cancelled() ||
      (err?.matches && err.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
  );
}

function _enumerateChildrenAsync(dir, attributes, flags, cancellable) {
  return new Promise((resolve, reject) => {
    dir.enumerate_children_async(
      attributes,
      flags,
      GLib.PRIORITY_DEFAULT,
      cancellable,
      (source, res) => {
        try {
          resolve(source.enumerate_children_finish(res));
        } catch (e) {
          reject(e);
        }
      }
    );
  });
}

function _nextFilesAsync(enumerator, count, cancellable) {
  return new Promise((resolve, reject) => {
    enumerator.next_files_async(
      count,
      GLib.PRIORITY_DEFAULT,
      cancellable,
      (source, res) => {
        try {
          resolve(source.next_files_finish(res));
        } catch (e) {
          reject(e);
        }
      }
    );
  });
}

function _deleteFileAsync(file, cancellable) {
  return new Promise((resolve, reject) => {
    file.delete_async(GLib.PRIORITY_DEFAULT, cancellable, (source, res) => {
      try {
        resolve(source.delete_finish(res));
      } catch (e) {
        reject(e);
      }
    });
  });
}

function _closeEnumeratorAsync(enumerator) {
  if (!enumerator) return Promise.resolve();
  return new Promise((resolve) => {
    try {
      enumerator.close_async(GLib.PRIORITY_DEFAULT, null, (source, res) => {
        try {
          source.close_finish(res);
        } catch {
          // ignore close errors on teardown
        }
        resolve();
      });
    } catch {
      resolve();
    }
  });
}

function _getModTimeSeconds(fileInfo) {
  if (typeof fileInfo.get_modification_date_time === 'function') {
    const dt = fileInfo.get_modification_date_time();
    if (dt) {
      return dt.to_unix();
    }
  }
  if (typeof fileInfo.get_modification_time === 'function') {
    const tv = fileInfo.get_modification_time();
    if (tv && typeof tv.tv_sec === 'number') {
      return tv.tv_sec;
    }
  }
  return 0;
}

class ServiceCounter {
  constructor(name, interval, callback, advance = 0) {
    this.name = name;
    this._interval = interval;
    this._ticks = advance === -1 ? interval : advance;
    this._callback = callback;
  }

  update(elapsed) {
    this._ticks += elapsed;
    if (this._ticks >= this._interval) {
      this._ticks -= this._interval;
      if (this._callback) {
        try {
          this._callback();
        } catch (e) {
          console.error(`d2pd: service ${this.name} update`, e);
        }
      }
      return true;
    }
    return false;
  }
}

export const Services = class {
  enable() {
    this._cancellable = new Gio.Cancellable();
    this._mounts = {};
    this.trashApp = null;
    this.trashFull = false;
    this.trashCount = 0;
    this.folderApps = {};
    this.mountApps = {};
    this._downloadFiles = [];
    this._downloadFilesLength = 0;
    this._appNotices = {};
    this._disableNotifications = 0;
    this._deferredMounts = [];

    this._services = [
      new ServiceCounter('trash', 1000 * 15, () => {
        this.checkTrash().catch((e) => {
          console.error('d2pd: service trash counter', e);
        });
      }),
      new ServiceCounter(
        'clock',
        1000 * 60,
        () => {
          (this.extension?.docks ?? []).forEach((d) => {
            d._onClock();
          });
        },
        -1
      ),
      new ServiceCounter(
        'calendar',
        1000 * 60 * 15,
        () => {
          (this.extension?.docks ?? []).forEach((d) => {
            d._onCalendar();
          });
        },
        -1
      ),
      new ServiceCounter(
        'ping',
        1000 * 5,
        () => {
          this._commitMounts();
          this.checkNotifications();
        },
        0
      ),
    ];

    this._volumeMonitor = Gio.VolumeMonitor.get();
    this._volumeMonitor.connectObject(
      'mount-added',
      this._onMountAdded.bind(this),
      'mount-removed',
      this._onMountRemoved.bind(this),
      this
    );

    this._trashDir = Gio.File.new_for_uri('trash:///');
    this._trashMonitor = this._createDirectoryMonitor(
      this._trashDir,
      () => {
        this.checkTrash().catch((e) => {
          console.error('d2pd: services trashMonitor checkTrash', e);
        });
      },
      'trash'
    );

    this.setupDownloads();
    this.checkTrash().catch((e) => {
      console.error('d2pd: services startup checkTrash', e);
    });
    this.checkNotifications();
    this.checkMounts();
    this._commitMounts();
  }

  disable() {
    this._cancellable?.cancel();
    this._cancellable = null;
    this._downloadsMonitor?.cancel();
    this._downloadsMonitor?.disconnectObject(this);
    this._downloadsMonitor = null;
    this._services = [];
    this._volumeMonitor?.disconnectObject(this);
    this._volumeMonitor = null;
    this._trashMonitor?.cancel();
    this._trashMonitor?.disconnectObject(this);
    this._trashMonitor = null;
    this._trashDir = null;
    this.extension?._loTimer?.cancel(this._debounceDownloadsSeq);
    this._debounceDownloadsSeq = null;
    this._mounts = {};
    this.trashApp = null;
    this.folderApps = {};
    this.mountApps = {};
    this._downloadFiles = [];
    this._downloadFilesLength = 0;
    this._appNotices = {};
  }

  setupDownloads() {
    if (this._downloadsMonitor) {
      this._downloadsMonitor.cancel();
      this._downloadsMonitor.disconnectObject(this);
      this._downloadsMonitor = null;
    }
    this._downloadsUserDir = this.extension?.downloads_path || null;
    const fn = this._downloadsUserDir
      ? Gio.File.new_for_path(this._downloadsUserDir)
      : null;
    if (!fn || !fn.query_exists(null)) {
      this._downloadsUserDir = null;
    }
    this._downloadsDir = this._downloadsUserDir
      ? Gio.File.new_for_path(this._downloadsUserDir)
      : Gio.File.new_for_path(getDownloadsDir());

    this._downloadsMonitor = this._createDirectoryMonitor(
      this._downloadsDir,
      () => this._debounceCheckDownloads(),
      'downloads'
    );

    this._debounceCheckDownloads();
  }

  _createDirectoryMonitor(dir, onChange, label) {
    try {
      const monitor = dir.monitor(
        Gio.FileMonitorFlags.WATCH_MOVES,
        this._cancellable
      );
      monitor.connectObject(
        'changed',
        (_fileMonitor, _file, _otherFile, eventType) => {
          switch (eventType) {
            case Gio.FileMonitorEvent.CHANGED:
            case Gio.FileMonitorEvent.CREATED:
            case Gio.FileMonitorEvent.MOVED_IN:
              return;
            default:
              break;
          }
          onChange();
        },
        this
      );
      return monitor;
    } catch (e) {
      console.error(`d2pd: services ${label} monitor init`, e);
      return null;
    }
  }

  _commitMounts() {
    if (this._deferredMounts && this._deferredMounts.length) {
      const mounts = [...this._deferredMounts];
      this._deferredMounts = [];
      mounts.forEach((m) => {
        this._onMountAdded(null, m);
      });
    }
  }

  _onMountAdded(_monitor, mount) {
    if (!this.extension?.mounted_icon) {
      return false;
    }

    this.last_mounted = mount;
    this.setupMountIcon(mount);
    this.extension.animate({ refresh: true });
    return true;
  }

  _onMountRemoved(_monitor, mount) {
    const appname = this._getMountAppName(mount);
    delete this._mounts[appname];
    if (this.mountApps) {
      delete this.mountApps[appname];
    }
    this.extension?.animate?.({ refresh: true });
  }

  update(elapsed) {
    this._services.forEach((s) => {
      try {
        s.update(elapsed);
      } catch (e) {
        console.error(`d2pd: service ${s.name} update`, e);
      }
    });
  }

  _createAppInfoFromData(desktopContent) {
    const kf = new GLib.KeyFile();
    const bytes = new TextEncoder().encode(desktopContent);
    kf.load_from_data(desktopContent, bytes.length, GLib.KeyFileFlags.NONE);
    return Compat.createDesktopAppInfoFromKeyFile(kf);
  }

  setupTrashIcon() {
    const openApp = 'nautilus --select';
    const content = [
      '[Desktop Entry]',
      'Version=1.0',
      'Terminal=false',
      'Type=Application',
      'Name=Trash',
      `Exec=${openApp} trash:///`,
      'Icon=user-trash',
      'StartupWMClass=trash-dash2panel-dock',
      'Actions=trash;',
      '',
      '[Desktop Action trash]',
      'Name=Empty Trash',
      'Exec=gio trash --empty',
      'Terminal=false',
      '',
    ].join('\n');
    this.trashApp = this._createAppInfoFromData(content);
    return this.trashApp;
  }

  setupFolderIcon(name, title, icon, path) {
    const fullPath = Gio.File.new_for_path(path).get_path() || path;
    const quotedPath = GLib.shell_quote(fullPath);
    const openApp = 'nautilus --select';
    const safeTitle = this._escapeDesktopValue(title);

    const content = [
      '[Desktop Entry]',
      'Version=1.0',
      'Terminal=false',
      'Type=Application',
      `Name=${safeTitle}`,
      `Exec=${openApp} ${quotedPath}`,
      `Icon=${icon}`,
      `StartupWMClass=${name}-dash2panel-dock`,
      '',
    ].join('\n');

    const appInfo = this._createAppInfoFromData(content);
    if (!this.folderApps) {
      this.folderApps = {};
    }
    this.folderApps[name] = appInfo;
    return appInfo;
  }

  setupFolderIcons() {
    this.setupTrashIcon();
    this.setupFolderIcon(
      'downloads',
      'Downloads',
      'folder-downloads',
      getDownloadsDir()
    );
    this.setupFolderIcon(
      'documents',
      'Documents',
      'folder-documents',
      getDocumentsDir()
    );
  }

  setupMountIcon(mount) {
    const label = this._escapeDesktopValue(this._getMountName(mount));
    const appname = this._getMountAppName(mount);
    const location = mount.get_default_location();
    const fullpath = location?.get_path() || location?.get_uri() || '';
    const quotedPath = GLib.shell_quote(fullpath);
    let icon = 'drive-harddisk-solidstate';
    if (mount.get_icon() && mount.get_icon().names) {
      icon =
        this.extension?.lookup_icon_from_names?.(mount.get_icon().names) ?? icon;
    }

    // Use GVFS-native `gio mount -u` as desktop action fallback; DockItemMenu
    // prefers services.unmountVolume(mount) via Gio.Mount.unmount_with_operation().
    const unmountExec = `gio mount -u ${quotedPath}`;
    const wmClass = appname.replace(/\.desktop$/, '');

    const content = [
      '[Desktop Entry]',
      'Version=1.0',
      'Terminal=false',
      'Type=Application',
      `Name=${label}`,
      `Exec=xdg-open ${quotedPath}`,
      `Icon=${icon}`,
      `StartupWMClass=${wmClass}`,
      'Actions=unmount;',
      '',
      '[Desktop Action unmount]',
      'Name=Unmount',
      `Exec=${unmountExec}`,
      'Terminal=false',
      '',
    ].join('\n');

    const appInfo = this._createAppInfoFromData(content);
    if (!this.mountApps) {
      this.mountApps = {};
    }
    this.mountApps[appname] = appInfo;
    this._mounts[appname] = mount;
    return appInfo;
  }

  /**
   * Unmount a Gio.Mount cleanly via native GVFS/udisks2 async API (P1-01 SV-5).
   *
   * @param {Gio.Mount} mount Mounted volume
   * @returns {Promise<boolean>}
   */
  unmountVolume(mount) {
    if (!mount || typeof mount.unmount_with_operation !== 'function') {
      return Promise.resolve(false);
    }
    const cancellable = this._cancellable ?? null;
    return new Promise((resolve) => {
      try {
        mount.unmount_with_operation(
          Gio.MountUnmountFlags.NONE,
          null,
          cancellable,
          (source, res) => {
            try {
              const ok = source.unmount_with_operation_finish(res);
              this.extension?.animate?.({ refresh: true });
              resolve(Boolean(ok));
            } catch (e) {
              if (!_isCancelledError(e, cancellable)) {
                console.error('d2pd: services unmountVolume finish', e);
              }
              resolve(false);
            }
          }
        );
      } catch (e) {
        console.error('d2pd: services unmountVolume', e);
        resolve(false);
      }
    });
  }

  checkNotifications() {
    if (this._disableNotifications > 4) return;

    const sources = Main.messageTray?.getSources?.() ?? [];
    this._appNotices = this._appNotices || {};

    Object.keys(this._appNotices).forEach((k) => {
      this._appNotices[k].previous = this._appNotices[k].count;
      this._appNotices[k].count = 0;
    });

    const appMap = {
      'org.gnome.Evolution-alarm-notify.desktop': 'org.gnome.Calendar.desktop',
    };

    sources.forEach((source) => {
      let appId =
        Compat.getNotificationSourceAppId?.(source) ??
        source.app?.get_id?.() ??
        source.policy?.id ??
        source._app?.get_id?.() ??
        source._appId ??
        '?';
      if (!appId) {
        appId = '?';
      }

      appId = appMap[appId] || appId;

      if (!this._appNotices[appId]) {
        this._appNotices[appId] = {
          count: 0,
          previous: 0,
          urgency: 0,
          source,
        };
      }
      this._appNotices[appId].count = source.count ?? 0;
      if (!appId.endsWith('desktop')) {
        this._appNotices[`${appId}.desktop`] = this._appNotices[appId];
      }
    });

    let hasUpdates = false;
    Object.keys(this._appNotices).forEach((k) => {
      if (this._appNotices[k].previous !== this._appNotices[k].count) {
        hasUpdates = true;
      }
    });

    const update = {};
    Object.keys(this._appNotices).forEach((k) => {
      if (this._appNotices[k].count > 0) {
        update[k] = this._appNotices[k];
      }
    });
    this._appNotices = update;

    if (hasUpdates) {
      this.extension?.animate?.({ refresh: true });
    }
  }

  async emptyTrash() {
    if (!this._trashDir) return;

    const cancellable = this._cancellable ?? null;
    let enumerator = null;
    try {
      enumerator = await _enumerateChildrenAsync(
        this._trashDir,
        'standard::name',
        Gio.FileQueryInfoFlags.NONE,
        cancellable
      );

      while (!cancellable?.is_cancelled()) {
        const infos = await _nextFilesAsync(
          enumerator,
          ASYNC_BATCH_SIZE,
          cancellable
        );
        if (!infos || infos.length === 0) {
          break;
        }
        for (const info of infos) {
          if (cancellable?.is_cancelled()) {
            break;
          }
          const child = enumerator.get_child(info);
          try {
            await _deleteFileAsync(child, cancellable);
          } catch (e) {
            if (_isCancelledError(e, cancellable)) {
              break;
            }
            console.error('d2pd: services emptyTrash child delete', e);
          }
        }
      }
    } catch (e) {
      if (!_isCancelledError(e, cancellable)) {
        console.error('d2pd: services emptyTrash', e);
      }
    } finally {
      await _closeEnumeratorAsync(enumerator);
    }

    if (!cancellable?.is_cancelled()) {
      await this.checkTrash();
      this.extension?.animate?.({ refresh: true });
    }
  }

  async checkTrash() {
    if (!this.extension?.trash_icon || !this._trashDir) {
      return this.trashFull;
    }

    const cancellable = this._cancellable ?? null;
    let enumerator = null;
    try {
      enumerator = await _enumerateChildrenAsync(
        this._trashDir,
        'standard::name',
        Gio.FileQueryInfoFlags.NONE,
        cancellable
      );
      const infos = await _nextFilesAsync(
        enumerator,
        MAX_TRASH_COUNT_PROBE,
        cancellable
      );
      if (cancellable?.is_cancelled()) {
        return this.trashFull;
      }
      const prevFull = this.trashFull;
      const prevCount = this.trashCount;
      this.trashCount = infos?.length ?? 0;
      this.trashFull = this.trashCount > 0;
      if (prevFull !== this.trashFull || prevCount !== this.trashCount) {
        this.extension?.animate?.({ refresh: true });
      }
      return this.trashFull;
    } catch (e) {
      if (!_isCancelledError(e, cancellable)) {
        console.error('d2pd: services checkTrash', e);
      }
      return this.trashFull;
    } finally {
      await _closeEnumeratorAsync(enumerator);
    }
  }

  async checkRecentFilesInFolder(path) {
    const maxs = [5, 8, 10, 12, 15, 20, 25];
    const maxRecentItems = maxs[this.extension?.max_recent_items || 0] ?? 5;
    const downloadFiles = [];
    const cancellable = this._cancellable ?? null;

    const directory = Gio.File.new_for_path(path);
    let enumerator = null;
    try {
      enumerator = await _enumerateChildrenAsync(
        directory,
        [
          Gio.FILE_ATTRIBUTE_STANDARD_CONTENT_TYPE,
          Gio.FILE_ATTRIBUTE_STANDARD_NAME,
          Gio.FILE_ATTRIBUTE_STANDARD_ICON,
          Gio.FILE_ATTRIBUTE_TIME_MODIFIED,
        ].join(','),
        Gio.FileQueryInfoFlags.NONE,
        cancellable
      );

      while (!cancellable?.is_cancelled()) {
        const infos = await _nextFilesAsync(
          enumerator,
          ASYNC_BATCH_SIZE,
          cancellable
        );
        if (!infos || infos.length === 0) {
          break;
        }
        for (const fileInfo of infos) {
          const fileName = fileInfo.get_name();
          const modSec = _getModTimeSeconds(fileInfo);

          let icon = 'file';
          const gicon = fileInfo.get_icon();
          if (gicon && gicon.names) {
            icon =
              this.extension?.lookup_icon_from_names?.(gicon.names) ?? icon;
          }

          downloadFiles.push({
            index: 0,
            name: fileName,
            display: fileName,
            icon,
            type: fileInfo.get_content_type() || 'application/octet-stream',
            path: GLib.build_filenamev([path, fileName]),
            date: { tv_sec: modSec },
            fileInfo,
          });
        }
      }

      if (cancellable?.is_cancelled()) {
        return [[], 0];
      }

      const downloadFilesLength = downloadFiles.length;
      downloadFiles.sort((a, b) => (a.date.tv_sec > b.date.tv_sec ? -1 : 1));

      downloadFiles.forEach((f, idx) => {
        f.index = idx;
      });

      downloadFiles.splice(maxRecentItems);
      return [downloadFiles, downloadFilesLength];
    } catch (e) {
      if (!_isCancelledError(e, cancellable)) {
        console.error('d2pd: services checkRecentFilesInFolder', e);
      }
      return [[], 0];
    } finally {
      await _closeEnumeratorAsync(enumerator);
    }
  }

  async checkDownloads() {
    const cancellable = this._cancellable ?? null;
    try {
      const path = this._downloadsDir?.get_path();
      if (!path) return;
      const [files, totalLen] = await this.checkRecentFilesInFolder(path);
      if (cancellable?.is_cancelled()) return;
      this._downloadFiles = files;
      this._downloadFilesLength = totalLen;
    } catch (err) {
      if (!_isCancelledError(err, cancellable)) {
        console.error('d2pd: services checkDownloads', err);
      }
    }
  }

  _debounceCheckDownloads() {
    if (this.extension?._loTimer) {
      if (!this._debounceDownloadsSeq) {
        this._debounceDownloadsSeq = this.extension._loTimer.runDebounced(
          () => {
            this.checkDownloads();
          },
          DEBOUNCE_CHECK_TIMEOUT,
          'debounceCheckDownloads'
        );
      } else {
        this._debounceDownloadsSeq = this.extension._loTimer.runDebounced(
          this._debounceDownloadsSeq
        );
      }
    }
  }

  // Keyed by root URI SHA1 so volumes with identical names stay distinct and safe
  _getMountAppName(mount) {
    const uri = mount.get_root()?.get_uri() ?? this._getMountName(mount);
    const key = GLib.compute_checksum_for_string(
      GLib.ChecksumType.SHA1,
      uri,
      -1
    );
    return `mount-${key}-dash2panel-dock.desktop`;
  }

  _escapeDesktopValue(value) {
    return String(value ?? '')
      .replace(/\\/g, '\\\\')
      .replace(/\n/g, '\\n')
      .replace(/\r/g, '\\r')
      .replace(/\t/g, '\\t');
  }

  _getMountName(mount) {
    let name = mount.get_name();
    if (!name && mount.get_drive()) {
      name = mount.get_drive().get_name();
    }
    if (!name && mount.get_volume()) {
      name = mount.get_volume().get_name();
    }
    if (!name && mount.get_default_location()) {
      name = mount.get_default_location().get_basename();
    }
    return name || 'Volume';
  }

  checkMounts() {
    if (!this.extension?.mounted_icon) {
      this._mounts = {};
      this.mountApps = {};
      return;
    }

    const mounts = this._volumeMonitor?.get_mounts() || [];
    this.mounts = mounts;
    mounts.forEach((mount) => {
      this._deferredMounts.push(mount);
    });
  }

  _syncDynamicAccessibleName(item, iconName) {
    if (!item) return;
    if (this.extension?.trash_icon && iconName.startsWith('user-trash')) {
      const nextName =
        this.trashCount > 0
          ? `Trash (${this.trashCount} item${this.trashCount === 1 ? '' : 's'})`
          : 'Trash';
      if (item.accessible_name !== nextName) {
        item.accessible_name = nextName;
      }
    } else if (
      this.extension?.downloads_icon &&
      item === item.dock?._downloadsIcon
    ) {
      const count = this._downloadFilesLength || 0;
      const nextName =
        count > 0 ? `Downloads (${count} recent files)` : 'Downloads';
      if (item.accessible_name !== nextName) {
        item.accessible_name = nextName;
      }
    } else if (this.extension?.clock_icon && iconName === 'org.gnome.clocks') {
      const now = new Date();
      const hh = String(now.getHours()).padStart(2, '0');
      const mm = String(now.getMinutes()).padStart(2, '0');
      const nextName = `Clock, ${hh}:${mm}`;
      if (item.accessible_name !== nextName) {
        item.accessible_name = nextName;
      }
    } else if (
      this.extension?.calendar_icon &&
      iconName === 'org.gnome.Calendar'
    ) {
      const now = new Date();
      let dateStr;
      try {
        dateStr = new Intl.DateTimeFormat(undefined, {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
        }).format(now);
      } catch {
        dateStr = now.toDateString();
      }
      const nextName = `Calendar, ${dateStr}`;
      if (item.accessible_name !== nextName) {
        item.accessible_name = nextName;
      }
    }
  }

  updateIcon(item, settings) {
    if (!item || Compat.isActorDestroying(item)) {
      return;
    }
    const icon = item._icon;
    if (!icon || !icon.icon_name) {
      return;
    }

    const { dock } = settings;

    this._syncDynamicAccessibleName(item, icon.icon_name);

    // Trash icon state
    if (this.extension?.trash_icon && icon.icon_name.startsWith('user-trash')) {
      const newIcon = this.trashFull ? 'user-trash-full' : 'user-trash';
      if (newIcon !== icon.icon_name) {
        icon.icon_name = newIcon;
      }
    }

    // Live Clock widget
    if (icon.icon_name === 'org.gnome.clocks') {
      if (this.extension?.clock_icon && Clock) {
        let clock = item._clock;
        if (!clock) {
          clock = new Clock(CANVAS_SIZE, dock.extension._widgetStyle);
          dock._clock = clock;
          item._clock = clock;
          item._image = clock;
          clock.connect('destroy', () => {
            if (item._image === clock) item._image = null;
            if (item._clock === clock) item._clock = null;
            if (dock._clock === clock) dock._clock = null;
          });
          dock.renderArea.add_child(clock);
        }
        if (clock && item._renderer) {
          clock._icon = icon;
          clock.width = item._renderer.width * item._renderer.scaleX;
          clock.height = clock.width;
          const canvasScale = clock.width / (clock._canvas.width + 2);
          clock._canvas.set_scale(canvasScale, canvasScale);
          clock.x = item._renderer.x;
          clock.y = item._renderer.y;
          clock.opacity = item._renderer.opacity;
          clock.show();
          item._renderer.opacity = clock.shouldHideIcon() ? 0 : 255;
        }
      } else {
        const clock = item._clock;
        item._icon.visible = true;
        clock?.hide();
      }
    }

    // Live Calendar widget
    if (icon.icon_name === 'org.gnome.Calendar') {
      if (this.extension?.calendar_icon && Calendar) {
        let calendar = item._calendar;
        if (!calendar) {
          calendar = new Calendar(CANVAS_SIZE, dock.extension._widgetStyle);
          dock._calendar = calendar;
          item._calendar = calendar;
          item._image = calendar;
          calendar.connect('destroy', () => {
            if (item._image === calendar) item._image = null;
            if (item._calendar === calendar) item._calendar = null;
            if (dock._calendar === calendar) dock._calendar = null;
          });
          dock.renderArea.add_child(calendar);
        }
        if (calendar && item._renderer) {
          calendar._icon = icon;
          calendar.width = item._renderer.width * item._renderer.scaleX;
          calendar.height = calendar.width;
          const canvasScale = calendar.width / (calendar._canvas.width + 2);
          calendar._canvas.set_scale(canvasScale, canvasScale);
          calendar.x = item._renderer.x;
          calendar.y = item._renderer.y;
          calendar.opacity = item._renderer.opacity;
          calendar.show();
          item._renderer.opacity = calendar.shouldHideIcon() ? 0 : 255;
        }
      } else {
        const calendar = item._calendar;
        item._icon.visible = true;
        calendar?.hide();
      }
    }
  }
};
