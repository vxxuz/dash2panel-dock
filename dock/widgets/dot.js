/*
 * Dash2Panel Dock — Running Indicator & Notification Badge Cairo Widget
 *
 * Original work Copyright (C) 2022-2026 icedman (dash2dock-lite; adapted from
 * dash-to-panel & dash-to-dock)
 * Modified 2026 by vxxuz for dash2panel-dock (GNOME Shell 46-51 unification,
 * P1-03 try/finally ctx.$dispose(), Math.PI rotation, array-by-value state diff,
 * remove B-30 visible=true in redraw())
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
import Cairo from 'gi://cairo';

import { Drawing } from '../../drawing.js';

let St = null;
try {
  St = (await import('gi://St')).default;
} catch {
  // St unavailable in standalone GJS unit-test environments
}

export const RUNNING_INDICATOR_STYLES = Object.freeze([
  'default',
  'dots',
  'dot',
  'dashes',
  'dash',
  'squares',
  'square',
  'segmented',
  'solid',
  'triangles',
  'triangle',
  'diamonds',
  'diamond',
  'binary',
]);

export const NOTIFICATION_BADGE_STYLES = Object.freeze([
  'default',
  'dot',
  'dash',
  'square',
  'triangle',
  'diamond',
]);

/**
 * Value equality check for small numeric arrays (RGBA color / translate pairs)
 * to prevent redundant Cairo repaints when callers pass freshly created arrays.
 *
 * @param {Array|null|undefined} a First array
 * @param {Array|null|undefined} b Second array
 * @returns {boolean}
 */
export function arraysEqual(a, b) {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

const DotCanvas = St
  ? GObject.registerClass(
      {},
      class D2PDDotCanvas extends St.DrawingArea {
        _init() {
          super._init({
            name: 'd2pdDotCanvas',
          });

          this.state = {};
          this._padding = 8;
          this._barHeight = 6;
        }

        redraw() {
          this.queue_repaint();
        }

        set_state(s) {
          if (!s) return;
          if (
            !this.state ||
            this.state.count !== s.count ||
            !arraysEqual(this.state.color, s.color) ||
            this.state.style !== s.style ||
            this.state.rotate !== s.rotate ||
            !arraysEqual(this.state.translate, s.translate) ||
            this.state.scale !== s.scale ||
            this.state.size !== s.size
          ) {
            this.state = {
              ...s,
              color: Array.isArray(s.color) ? [...s.color] : s.color,
              translate: Array.isArray(s.translate)
                ? [...s.translate]
                : s.translate,
            };
            this.redraw();
          }
        }

        dot_size(h) {
          const sz = [0.8, 0.5, 1.0];
          return h * (sz[this.state.size] ?? 1.0);
        }

        vfunc_repaint() {
          const ctx = this.get_context();
          try {
            const [width, height] = this.get_surface_size();

            ctx.setOperator(Cairo.Operator.CLEAR);
            ctx.paint();

            if (!this.state || !this.state.color || !this.state.count) {
              return;
            }

            ctx.setLineWidth(1);
            ctx.setLineCap(Cairo.LineCap.ROUND);
            ctx.setOperator(Cairo.Operator.SOURCE);

            ctx.save();

            ctx.translate(width / 2, height / 2);
            if (this.state.translate) {
              ctx.translate(
                this.state.translate[0] * width,
                this.state.translate[1] * height
              );
            }
            if (this.state.rotate) {
              ctx.rotate((this.state.rotate * Math.PI) / 180);
            }
            ctx.translate(-width / 2, -height / 2);

            const func = this[`_draw_${this.state.style}`];
            if (typeof func === 'function') {
              func.call(this, ctx, this.state);
            }

            ctx.restore();
          } finally {
            ctx.$dispose();
          }
        }

        _draw_segmented(ctx, state) {
          const [size] = this.get_surface_size();
          const count = Math.min(4, state.count);
          const height = this.dot_size(this._barHeight);
          const width = size - this._padding * 2;
          ctx.translate(this._padding, size - height * 2.5);

          const spacing = Math.ceil(width / 18);
          const dashLength = Math.ceil((width - (count - 1) * spacing) / count);

          for (let i = 0; i < count; i++) {
            ctx.newSubPath();
            ctx.rectangle(i * dashLength + i * spacing, 0, dashLength, height);
          }

          ctx.strokePreserve();
          Drawing.set_color(ctx, state.color, state.color[3]);
          ctx.fill();
        }

        _draw_solid(ctx, state) {
          this._draw_segmented(ctx, { ...state, count: 1 });
        }

        _draw_dashes(ctx, state) {
          const [size] = this.get_surface_size();
          const count = Math.min(4, state.count);
          const height = this.dot_size(this._barHeight + 2);
          const width = size - this._padding * 2;

          const sz = width / 14;
          const spacing = Math.ceil(width / 16);
          const dashLength = Math.floor(width / 4) - spacing;

          ctx.translate(
            Math.floor((size - count * dashLength - (count - 1) * spacing) / 2),
            size - height * 1.5
          );

          for (let i = 0; i < count; i++) {
            ctx.newSubPath();
            ctx.rectangle(i * dashLength + i * spacing, 0, dashLength, sz);
          }

          ctx.strokePreserve();
          Drawing.set_color(ctx, state.color, state.color[3]);
          ctx.fill();
        }

        _draw_dash(ctx, state) {
          this._draw_dashes(ctx, { ...state, count: 1 });
        }

        _draw_squares(ctx, state) {
          const [size] = this.get_surface_size();
          const count = Math.min(4, state.count);
          const height = this.dot_size(this._barHeight + 5);
          const width = size - this._padding * 2;

          const spacing = Math.ceil(width / 18);
          const dashLength = height;

          ctx.translate(
            Math.floor((size - count * dashLength - (count - 1) * spacing) / 2),
            size - height * 1.5
          );

          for (let i = 0; i < count; i++) {
            ctx.newSubPath();
            ctx.rectangle(i * dashLength + i * spacing, 0, dashLength, height);
          }

          ctx.strokePreserve();
          Drawing.set_color(ctx, state.color, state.color[3]);
          ctx.fill();
        }

        _draw_square(ctx, state) {
          this._draw_squares(ctx, { ...state, count: 1 });
        }

        _draw_triangles(ctx, state) {
          const [size] = this.get_surface_size();
          const count = Math.min(4, state.count);
          const height = this.dot_size(this._barHeight + 6);
          const width = size - this._padding * 2;

          const spacing = Math.ceil(width / 16);
          const dashLength = height + 8;

          ctx.translate(
            Math.floor((size - count * dashLength - (count - 1) * spacing) / 2),
            size - height * 1.5
          );

          for (let i = 0; i < count; i++) {
            ctx.newSubPath();
            ctx.moveTo(i * dashLength + i * spacing + dashLength / 2, 0);
            ctx.lineTo(i * dashLength + i * spacing, height);
            ctx.lineTo(i * dashLength + i * spacing + dashLength, height);
          }

          ctx.strokePreserve();
          Drawing.set_color(ctx, state.color, state.color[3]);
          ctx.fill();
        }

        _draw_triangle(ctx, state) {
          this._draw_triangles(ctx, { ...state, count: 1 });
        }

        _draw_diamonds(ctx, state) {
          const [size] = this.get_surface_size();
          const count = Math.min(4, state.count);
          const height = this.dot_size(this._barHeight + 10);
          const width = size - this._padding * 2;

          const spacing = Math.ceil(width / 16);
          const dashLength = height;

          ctx.translate(
            Math.floor((size - count * dashLength - (count - 1) * spacing) / 2),
            size - height * 1.5
          );

          for (let i = 0; i < count; i++) {
            ctx.newSubPath();
            ctx.moveTo(i * dashLength + i * spacing + dashLength / 2, 0);
            ctx.lineTo(i * dashLength + i * spacing, height / 2);
            ctx.lineTo(i * dashLength + i * spacing + dashLength / 2, height);
            ctx.lineTo(i * dashLength + i * spacing + dashLength, height / 2);
          }

          ctx.strokePreserve();
          Drawing.set_color(ctx, state.color, state.color[3]);
          ctx.fill();
        }

        _draw_diamond(ctx, state) {
          this._draw_diamonds(ctx, { ...state, count: 1 });
        }

        _draw_dots(ctx, state) {
          const [size] = this.get_surface_size();
          const count = Math.min(4, state.count);
          const height = this.dot_size(this._barHeight);
          const width = size - this._padding * 2;

          const spacing = Math.ceil(width / 18);
          const radius = height;

          ctx.translate(
            Math.floor(
              (size - count * radius - (count - 1) * spacing) / 2 - radius / 2
            ),
            size - height
          );

          for (let i = 0; i < count; i++) {
            ctx.newSubPath();
            ctx.arc(
              (2 * i + 1) * radius + i * radius,
              -radius,
              radius,
              0,
              2 * Math.PI
            );
          }

          ctx.strokePreserve();
          Drawing.set_color(ctx, state.color, state.color[3]);
          ctx.fill();
        }

        _draw_binary(ctx, state) {
          const [size] = this.get_surface_size();
          const count = 4;
          const n = Math.min(15, state.count);
          const binaryValue = String('0000' + (n >>> 0).toString(2)).slice(-4);

          const height = this.dot_size(this._barHeight + 2);
          const width = size - this._padding * 2;

          const spacing = Math.ceil(width / 14);
          const dashLength = height * 1.4;
          const radius = height * 0.9;

          ctx.translate(
            Math.floor((size - count * dashLength - (count - 1) * spacing) / 2),
            size - height * 1.5 - radius / 2
          );

          for (let i = 0; i < count; i++) {
            ctx.newSubPath();
            if (binaryValue[i] === '1') {
              ctx.arc(
                i * dashLength + i * spacing + dashLength / 2,
                radius / 2,
                radius,
                0,
                2 * Math.PI
              );
            } else {
              ctx.rectangle(
                i * dashLength + i * spacing,
                0,
                dashLength,
                height - 2
              );
            }
          }

          ctx.strokePreserve();
          Drawing.set_color(ctx, state.color, state.color[3]);
          ctx.fill();
        }

        _draw_dot(ctx, state) {
          this._draw_dots(ctx, { ...state, count: 1 });
        }
      }
    )
  : null;

export const Dot = St
  ? GObject.registerClass(
      {},
      class D2PDDot extends St.Widget {
        _init(x) {
          super._init({
            name: 'd2pdDot',
          });

          const size = x || 400;
          this._canvas = new DotCanvas();
          this._canvas.width = size;
          this._canvas.height = size;
          this.add_child(this._canvas);

          this.set_state = this._canvas.set_state.bind(this._canvas);
        }

        redraw() {
          // Do not force this.visible = true (fixes B-30)
          this._canvas.redraw();
        }
      }
    )
  : null;
