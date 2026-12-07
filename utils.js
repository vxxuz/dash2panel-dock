/*
 * Dash2Panel Dock — Pure Utility Helpers & Safe Process/URI Launchers
 *
 * Original work Copyright (C) 2022-2026 icedman (dash2dock-lite)
 * Modified 2026 by vxxuz for dash2panel-dock (GNOME Shell 46-51 unification,
 * P0-02 safe argv process spawning, Gio.Cancellable file loading)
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

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

const pointerWrapper = {
  get_position: () => {
    const [px, py] = global.get_pointer();
    return [{}, px, py];
  },
  warp: (screen, x, y) => {
    screen.simulated_pointer = [x, y];
  },
};

/**
 * Return a path in the user runtime directory with the d2pd- prefix.
 *
 * @param {string} path Relative filename suffix
 * @returns {string}
 */
export const tempPath = (path) => {
  const runtimeDir = GLib.get_user_runtime_dir() || GLib.get_tmp_dir();
  return GLib.build_filenamev([runtimeDir, `d2pd-${path}`]);
};

export const getPointer = () => {
  return pointerWrapper;
};

export const warpPointer = (pointer, x, y, extension) => {
  pointer.warp(extension, x, y);
};

export const get_distance_sqr = (pos1, pos2) => {
  const a = pos1[0] - pos2[0];
  const b = pos1[1] - pos2[1];
  return a * a + b * b;
};

export const get_distance = (pos1, pos2) => {
  return Math.sqrt(get_distance_sqr(pos1, pos2));
};

export const isOverlapRect = (r1, r2) => {
  const [r1x, r1y, r1w, r1h] = r1;
  const [r2x, r2y, r2w, r2h] = r2;
  return (
    r1x + r1w >= r2x &&
    r1x <= r2x + r2w &&
    r1y + r1h >= r2y &&
    r1y <= r2y + r2h
  );
};

export const isInRect = (r, p, pad) => {
  const [x1, y1, w, h] = r;
  const x2 = x1 + w;
  const y2 = y1 + h;
  const [px, py] = p;
  return px + pad >= x1 && px - pad < x2 && py + pad >= y1 && py - pad < y2;
};

/**
 * Build a shell-free argv array for launching a file explorer on targetPath.
 * Parses custom fileExplorer strings with GLib.shell_parse_argv() and appends
 * targetPath as an isolated argument so untrusted filenames can never inject
 * shell commands (P0-02).
 *
 * @param {string|string[]} fileExplorer Custom command or argv array
 * @param {string} targetPath Target file or directory path / URI
 * @returns {string[]}
 */
export const buildFileExplorerArgv = (fileExplorer, targetPath) => {
  let baseArgv = ['xdg-open'];
  if (Array.isArray(fileExplorer) && fileExplorer.length > 0) {
    baseArgv = fileExplorer.map((arg) => String(arg)).filter(Boolean);
  } else if (typeof fileExplorer === 'string' && fileExplorer.trim().length > 0) {
    try {
      const [ok, parsed] = GLib.shell_parse_argv(fileExplorer.trim());
      if (ok && Array.isArray(parsed) && parsed.length > 0) {
        baseArgv = parsed;
      }
    } catch (err) {
      console.error('d2pd: utils buildFileExplorerArgv parse error', err);
      baseArgv = ['xdg-open'];
    }
  }
  if (!baseArgv.length) {
    baseArgv = ['xdg-open'];
  }
  if (typeof targetPath === 'string' && targetPath.length > 0) {
    return [...baseArgv, targetPath];
  }
  return baseArgv;
};

/**
 * Build a safe argv array for opening a DockItemList entry without invoking a
 * shell (P0-02).
 *
 * @param {object} item List item descriptor ({ path, type, execArgv })
 * @param {string|string[]} fileExplorer Configured file explorer command
 * @returns {string[]|null}
 */
export const buildOpenArgv = (item, fileExplorer = 'xdg-open') => {
  if (!item || typeof item !== 'object') {
    return null;
  }
  const type = typeof item.type === 'string' ? item.type : '';
  if (Array.isArray(item.execArgv) && item.execArgv.length > 0) {
    return item.execArgv.map((arg) => String(arg));
  }
  const targetPath = typeof item.path === 'string' ? item.path : '';
  if (!targetPath) {
    return null;
  }
  if (type.includes('directory')) {
    return buildFileExplorerArgv(fileExplorer, targetPath);
  }
  return ['xdg-open', targetPath];
};

/**
 * Spawn an external process using an explicit argv array without a shell
 * (P0-02). Rejects if argv is empty or Gio.Subprocess fails.
 *
 * @param {string[]} argv Non-empty argument vector
 * @returns {Promise<Gio.Subprocess>}
 */
export const spawnArgv = (argv) => {
  return new Promise((resolve, reject) => {
    if (!Array.isArray(argv) || argv.length === 0) {
      reject(new Error('d2pd: spawnArgv requires a non-empty argv array'));
      return;
    }
    try {
      const proc = Gio.Subprocess.new(
        argv.map((arg) => String(arg)),
        Gio.SubprocessFlags.NONE
      );
      resolve(proc);
    } catch (err) {
      reject(err);
    }
  });
};

/**
 * Open a URI or local filesystem path via Gio.AppInfo.launch_default_for_uri()
 * without invoking a shell (P0-02).
 *
 * @param {string} uriOrPath URI (e.g. file:///..., trash:///) or local path
 * @param {Gio.AppLaunchContext|null} context Optional launch context
 * @returns {Promise<boolean>}
 */
export const launchUri = (uriOrPath, context = null) => {
  return new Promise((resolve, reject) => {
    if (typeof uriOrPath !== 'string' || uriOrPath.length === 0) {
      reject(new Error('d2pd: launchUri requires a non-empty URI or path'));
      return;
    }
    try {
      const uri = uriOrPath.includes('://')
        ? uriOrPath
        : Gio.File.new_for_path(uriOrPath).get_uri();
      const ok = Gio.AppInfo.launch_default_for_uri(uri, context);
      resolve(Boolean(ok));
    } catch (err) {
      reject(err);
    }
  });
};

export const getDownloadsDir = () => {
  return (
    GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD) ||
    GLib.build_filenamev([GLib.get_home_dir(), 'Downloads'])
  );
};

export const getDocumentsDir = () => {
  return (
    GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOCUMENTS) ||
    GLib.build_filenamev([GLib.get_home_dir(), 'Documents'])
  );
};

/**
 * Asynchronously read a UTF-8 file with optional Gio.Cancellable support.
 *
 * @param {string|Gio.File} fn File path or Gio.File
 * @param {Gio.Cancellable|null} cancellable Optional cancellable
 * @returns {Promise<string>}
 */
export const loadFile = (fn, cancellable = null) => {
  return new Promise((resolve, reject) => {
    const file = typeof fn === 'string' ? Gio.File.new_for_path(fn) : fn;
    if (!file || !file.query_exists(cancellable)) {
      reject(new Error('file not found'));
      return;
    }
    file.load_contents_async(cancellable, (f, res) => {
      try {
        const [ok, contents] = f.load_contents_finish(res);
        if (!ok) {
          reject(new Error('unable to load file'));
          return;
        }
        const decoder = new TextDecoder();
        resolve(decoder.decode(contents));
      } catch (err) {
        reject(err);
      }
    });
  });
};
