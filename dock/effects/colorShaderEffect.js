/*
 * Dash2Panel Dock — Base GLSL Color Shader Effect (GNOME Shell 46-51 Hardened)
 *
 * Original work Copyright (C) 2022-2026 icedman (dash2dock-lite)
 * Modified 2026 by vxxuz for dash2panel-dock (GNOME Shell 46-51 unification,
 * P1-08 D2PD* GType prefix, boolean set_shader_source() guard with graceful
 * disable, Gio.File fallback reader)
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
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';

let Shell = null;
let Clutter = null;

try {
  Shell = (await import('gi://Shell')).default;
} catch {
  // Shell unavailable in standalone GJS unit-test environments
}
try {
  Clutter = (await import('gi://Clutter')).default;
} catch {
  // Clutter unavailable in standalone GJS unit-test environments
}

const shaderSourceCache = new Map();

function _readUtf8FileSync(path) {
  if (Shell && typeof Shell.get_file_contents_utf8_sync === 'function') {
    return Shell.get_file_contents_utf8_sync(path);
  }
  const file = Gio.File.new_for_path(path);
  const [ok, bytes] = file.load_contents(null);
  if (!ok) {
    throw new Error(`unable to read shader file ${path}`);
  }
  return new TextDecoder().decode(bytes);
}

/**
 * Load and cache a GLSL shader file from dock/effects/ (with legacy effects/
 * fallback).
 *
 * @param {string} extensionDir Extension root directory
 * @param {string} filename Shader filename (e.g. 'tint_effect.glsl')
 * @returns {string|null}
 */
export const getShaderSource = (extensionDir, filename) => {
  if (!extensionDir || !filename) {
    return null;
  }
  const cacheKey = `${extensionDir}:${filename}`;
  if (shaderSourceCache.has(cacheKey)) {
    return shaderSourceCache.get(cacheKey);
  }

  const candidates = [
    GLib.build_filenamev([extensionDir, 'dock', 'effects', filename]),
    GLib.build_filenamev([extensionDir, 'effects', filename]),
  ];

  for (const shaderPath of candidates) {
    if (!Gio.File.new_for_path(shaderPath).query_exists(null)) {
      continue;
    }
    try {
      const src = _readUtf8FileSync(shaderPath);
      shaderSourceCache.set(cacheKey, src);
      return src;
    } catch (e) {
      console.error(`d2pd: error loading shader from ${shaderPath}`, e);
      return null;
    }
  }

  console.warn(`d2pd: shader file not found: ${filename}`);
  return null;
};

/**
 * Compile a GLSL shader source onto a Clutter.ShaderEffect (or test double)
 * with P1-08 boolean return guard. Never throws; disables the effect gracefully
 * and emits at most one warning per target if compilation fails.
 *
 * @param {object} target Clutter.ShaderEffect instance or mock
 * @param {string|null} source GLSL fragment shader source
 * @param {string} filename Shader filename for warning context
 * @returns {boolean} True if shader compiled cleanly
 */
export const compileShaderWithGuard = (target, source, filename = '') => {
  if (!target) {
    return false;
  }
  if (!source) {
    target._shaderReady = false;
    target.set_enabled?.(false);
    return false;
  }
  let compiled = false;
  try {
    compiled = Boolean(target.set_shader_source(source));
  } catch (e) {
    compiled = false;
    console.warn(`d2pd: shader compile threw for ${filename}`, e);
  }

  target._shaderReady = compiled;
  if (!compiled) {
    target.set_enabled?.(false);
    if (!target._warnedShaderFailure) {
      target._warnedShaderFailure = true;
      console.warn(`d2pd: shader compile failed for ${filename}`);
    }
  }
  return compiled;
};

function _toFloatUniform(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return 0.0;
  }
  // Subtract 1e-6 so GJS passes a GLfloat rather than a GLint for 0 or 1
  return Math.max(0.0, num - 1e-6);
}

export const D2PDColorShaderEffect = Clutter?.ShaderEffect
  ? GObject.registerClass(
      {},
      class D2PDColorShaderEffect extends Clutter.ShaderEffect {
        _init(params = {}, shaderFilename = '') {
          this._red = null;
          this._green = null;
          this._blue = null;
          this._blend = null;
          this._static = true;
          this._shaderFilename = shaderFilename;
          this._source = null;
          this._shaderReady = false;
          this._warnedShaderFailure = false;

          const initParams = { ...params };
          const initialColor = initParams.color;
          delete initParams.color;

          super._init(initParams);

          if (initialColor) {
            this.color = initialColor;
          }
        }

        _pushUniform(name, value) {
          if (!this._shaderReady || value == null) {
            return;
          }
          try {
            this.set_uniform_value(name, _toFloatUniform(value));
          } catch (e) {
            console.error(`d2pd: shader set_uniform_value ${name}`, e);
          }
        }

        preload(extensionDir) {
          if (!this._shaderFilename) {
            return false;
          }
          this._source = getShaderSource(extensionDir, this._shaderFilename);
          const ok = compileShaderWithGuard(
            this,
            this._source,
            this._shaderFilename
          );
          if (ok) {
            this._pushUniform('red', this._red);
            this._pushUniform('green', this._green);
            this._pushUniform('blue', this._blue);
            this._pushUniform('blend', this._blend);
          }
          this.update_enabled();
          return ok;
        }

        get red() {
          return this._red;
        }

        set red(value) {
          if (this._red !== value) {
            this._red = value;
            this._pushUniform('red', this._red);
          }
        }

        get green() {
          return this._green;
        }

        set green(value) {
          if (this._green !== value) {
            this._green = value;
            this._pushUniform('green', this._green);
          }
        }

        get blue() {
          return this._blue;
        }

        set blue(value) {
          if (this._blue !== value) {
            this._blue = value;
            this._pushUniform('blue', this._blue);
          }
        }

        get blend() {
          return this._blend;
        }

        set blend(value) {
          let adjusted = value;
          if (adjusted > 0.5) {
            adjusted *= 0.75;
            if (adjusted < 0.5) {
              adjusted = 0.5;
            }
          }
          if (this._blend !== adjusted) {
            this._blend = adjusted;
            this._pushUniform('blend', this._blend);
          }
          this.update_enabled();
        }

        get color() {
          return [this.red, this.green, this.blue, this.blend];
        }

        set color(rgba) {
          if (rgba && rgba.length === 4) {
            const [r, g, b, a] = rgba;
            this.red = r;
            this.green = g;
            this.blue = b;
            this.blend = a;
          }
        }

        set(params) {
          if (params && params.color) {
            this.color = params.color;
          }
        }

        update_enabled() {
          this.set_enabled(
            Boolean(this._shaderReady && this.blend > 0 && this._static)
          );
        }

        vfunc_paint_target(paint_node = null, paint_context = null) {
          if (this._shaderReady) {
            this.set_uniform_value('tex', 0);
          }

          if (paint_node && paint_context) {
            super.vfunc_paint_target(paint_node, paint_context);
          } else if (paint_node) {
            super.vfunc_paint_target(paint_node);
          } else {
            super.vfunc_paint_target();
          }
        }
      }
    )
  : null;

export const ColorShaderEffect = D2PDColorShaderEffect;
