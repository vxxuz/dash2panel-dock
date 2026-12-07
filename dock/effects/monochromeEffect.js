/*
 * Dash2Panel Dock — Monochrome Icon Shader Effect
 *
 * Original work Copyright (C) 2022-2026 icedman (dash2dock-lite, adapted from Blur-My-Shell)
 * Modified 2026 by vxxuz for dash2panel-dock (GNOME Shell 46-51 unification,
 * D2PDMonochromeEffect GType prefix)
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

import GObject from 'gi://GObject';
import { D2PDColorShaderEffect } from './colorShaderEffect.js';

export const D2PDMonochromeEffect = D2PDColorShaderEffect
  ? GObject.registerClass(
      {},
      class D2PDMonochromeEffect extends D2PDColorShaderEffect {
        _init(params = {}) {
          super._init(params, 'monochrome_effect.glsl');
        }
      }
    )
  : null;

export const MonochromeEffect = D2PDMonochromeEffect;
