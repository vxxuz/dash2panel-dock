/*
 * Dash2Panel Dock — Live Cairo Analog Clock Widget (8 Styles + A11Y-05 Guard)
 *
 * Original work Copyright (C) 2022-2026 icedman (dash2dock-lite, adapted from gnome-shell-cairo clock)
 * Modified 2026 by vxxuz for dash2panel-dock (GNOME Shell 46-51 unification,
 * P1-04 clock_style % 8 fix opening Framed 4, try/finally ctx.$dispose(),
 * A11Y-05 light dial contrast guard)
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

export const CLOCK_STYLE_COUNT = 8;

const DEFAULT_CLOCK_SETTINGS = Object.freeze({
  dark_color: [0.2, 0.2, 0.2, 1.0],
  light_color: [1.0, 1.0, 1.0, 1.0],
  accent_color: [1.0, 0.0, 0.0, 1.0],
  secondary_color: [1.0, 0.6, 0.0, 1.0],
  dark_foreground: [0.8, 0.8, 0.8, 1.0],
  light_foreground: [0.3, 0.3, 0.3, 1.0],
  clock_style: 0,
});

function _applyFramedClockPreset(style, clockStyle, colors) {
  const { dark_color, light_color, dark_foreground, light_foreground } = colors;
  const isLight = clockStyle === 5 || clockStyle === 7;
  const hasMarks = clockStyle === 6 || clockStyle === 7;

  style.isLightDial = isLight;
  style.dial.size = 0.92;
  style.frame.background = isLight ? light_foreground : dark_foreground;
  if (isLight) {
    style.dial.background = light_color;
    style.hands.minute = dark_color;
  }
  if (hasMarks) {
    style.marks.color = isLight ? light_foreground : dark_foreground;
    style.marks.width = 2;
  } else {
    style.marks = null;
  }
  return style;
}

function _applyRoundClockPreset(style, clockStyle, colors) {
  const { dark_color, light_color, dark_foreground, light_foreground } = colors;
  const isLight = clockStyle === 1 || clockStyle === 3;
  const hasMarks = clockStyle === 2 || clockStyle === 3;

  style.isLightDial = isLight;
  style.dial.size = 0.95;
  style.dial.border = isLight ? dark_color : light_color;
  style.dial.borderWidth = 3;
  style.dial.background = isLight ? light_color : dark_color;
  if (isLight) {
    style.hands.minute = dark_color;
  }
  if (hasMarks) {
    style.marks.color = isLight ? light_foreground : dark_foreground;
    style.marks.width = 2;
  } else {
    style.marks = null;
  }
  style.frame = null;
  return style;
}

function _applyClockLightDialGuard(style) {
  if (!style.isLightDial) {
    return style;
  }
  const dialBg = style.dial.background;
  style.hands.hour = Drawing.ensureContrastColor(style.hands.hour, dialBg, 3.0);
  style.hands.minute = Drawing.ensureContrastColor(
    style.hands.minute,
    dialBg,
    3.0
  );
  style.hands.secondary = Drawing.ensureContrastColor(
    style.hands.secondary,
    dialBg,
    3.0
  );
  if (style.marks) {
    style.marks.color = Drawing.ensureContrastColor(
      style.marks.color,
      dialBg,
      3.0
    );
  }
  return style;
}

/**
 * Pure style resolver for all 8 Clock styles (0..3 Round 1-4, 4..7 Framed 1-4).
 * Fixes upstream `% 7` bug so case 7 (Framed 4) is reachable, and applies the
 * A11Y-05 contrast guard on light dials (>= 3.0:1).
 *
 * @param {object} rawSettings Widget drawing settings
 * @returns {object} Resolved clock drawing spec
 */
export function resolveClockStyle(rawSettings = {}) {
  const settings = {
    ...DEFAULT_CLOCK_SETTINGS,
    ...rawSettings,
  };

  const rawIndex = Number.isFinite(settings.clock_style)
    ? Math.trunc(settings.clock_style)
    : 0;
  const clockStyle =
    ((rawIndex % CLOCK_STYLE_COUNT) + CLOCK_STYLE_COUNT) % CLOCK_STYLE_COUNT;

  const style = {
    styleIndex: clockStyle,
    isLightDial: false,
    hands: {
      hour: settings.accent_color,
      minute: settings.light_color,
      secondary: settings.secondary_color,
    },
    marks: {
      color: [0.5, 0.5, 0.5, 1.0],
      width: 0,
    },
    dial: {
      size: 0.84,
      background: settings.dark_color,
      border: [0.85, 0.85, 0.85, 1.0],
      borderWidth: 0,
    },
    frame: {
      size: 0.9,
      background: [0.5, 0.5, 0.5, 1.0],
      border: [0.25, 0.25, 0.25, 1.0],
      borderWidth: 0,
    },
  };

  if (clockStyle >= 4) {
    _applyFramedClockPreset(style, clockStyle, settings);
  } else {
    _applyRoundClockPreset(style, clockStyle, settings);
  }

  return _applyClockLightDialGuard(style);
}

function _drawFrame(ctx, size, settings) {
  if (!settings.frame) {
    return;
  }
  const { background, border, borderWidth } = settings.frame;
  const radius = 18;

  ctx.save();
  const bgSize = size * settings.frame.size;
  Drawing.draw_rounded_rect(
    ctx,
    background,
    -bgSize / 2,
    -bgSize / 2,
    bgSize,
    bgSize,
    0,
    radius
  );
  if (borderWidth) {
    Drawing.draw_rounded_rect(
      ctx,
      border,
      -bgSize / 2,
      -bgSize / 2,
      bgSize,
      bgSize,
      borderWidth,
      radius
    );
  }
  ctx.restore();
}

function _drawDial(ctx, size, settings) {
  if (!settings.dial) {
    return;
  }
  const { background, border, borderWidth } = settings.dial;

  ctx.save();
  const bgSize = size * settings.dial.size;
  Drawing.draw_circle(ctx, background, 0, 0, bgSize);
  if (borderWidth) {
    Drawing.draw_circle(ctx, border, 0, 0, bgSize, borderWidth);
  }
  ctx.restore();
}

function _drawMarks(ctx, size, settings) {
  if (!settings.marks) {
    return;
  }
  const { color, width } = settings.marks;

  ctx.save();
  for (let i = 0; i < 12; i++) {
    const a = (360 / 12) * i;
    const mark = size * 0.75;
    const isCardinal = i % 3 === 0;
    const tickColor =
      isCardinal && settings.hands?.secondary ? settings.hands.secondary : color;
    Drawing.draw_rotated_line(
      ctx,
      tickColor,
      width,
      a * (Math.PI / 180),
      -Math.floor((size * 0.9) / 2.7),
      -Math.floor(mark / 2.7)
    );
  }
  ctx.restore();
}

function _drawHands(ctx, size, date, settings) {
  const { hour, minute } = settings.hands;
  const h0 = date.getHours();
  const m0 = date.getMinutes();

  Drawing.draw_rotated_line(
    ctx,
    minute,
    size / 20,
    (h0 * 30 + (m0 * 30) / 60) * (Math.PI / 180),
    -Math.floor(size / 3.7)
  );
  Drawing.draw_circle(ctx, minute, 0, 0, size / 12);
  Drawing.draw_rotated_line(
    ctx,
    hour,
    size / 33,
    m0 * 6 * (Math.PI / 180),
    -Math.floor(size / 2.7)
  );
}

function _drawClock(ctx, date, x, y, size, settings) {
  ctx.save();
  ctx.translate(x, y);
  ctx.moveTo(0, 0);

  _drawFrame(ctx, size, settings);
  _drawDial(ctx, size, settings);
  _drawMarks(ctx, size, settings);
  _drawHands(ctx, size, date, settings);

  ctx.restore();
}

const ClockCanvas = St
  ? GObject.registerClass(
      {},
      class D2PDClockCanvas extends St.DrawingArea {
        _init(settings = {}) {
          super._init({
            name: 'd2pdClockCanvas',
          });

          this.settings = {
            ...DEFAULT_CLOCK_SETTINGS,
            ...settings,
          };
          this._hideIcon = true;
        }

        redraw() {
          this.queue_repaint();
        }

        vfunc_repaint() {
          const ctx = this.get_context();
          try {
            const [width] = this.get_surface_size();
            ctx.setOperator(Cairo.Operator.CLEAR);
            ctx.paint();

            const size = width;
            ctx.translate(size / 2, size / 2);
            ctx.setLineWidth(1);
            ctx.setLineCap(Cairo.LineCap.ROUND);
            ctx.setOperator(Cairo.Operator.SOURCE);

            const style = resolveClockStyle(this.settings);
            _drawClock(ctx, new Date(), 0, 0, size, style);
            this._hideIcon = true;
          } finally {
            ctx.$dispose();
          }
        }
      }
    )
  : null;

export const Clock = St
  ? GObject.registerClass(
      {},
      class D2PDClock extends St.Widget {
        _init(x, settings = {}) {
          super._init({
            name: 'd2pdClock',
          });

          const size = x || 400;
          this.settings = settings;
          this._canvas = new ClockCanvas(settings);
          this._canvas.width = size;
          this._canvas.height = size;
          this.add_child(this._canvas);
        }

        redraw() {
          this._canvas.settings = this.settings;
          this._canvas.redraw();
        }

        shouldHideIcon() {
          return Boolean(this._canvas && this._canvas._hideIcon);
        }
      }
    )
  : null;
