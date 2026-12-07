/*
 * Dash2Panel Dock — Cairo/Pango Drawing Primitives & WCAG Contrast Helpers
 *
 * Original work Copyright (C) 2022-2026 icedman (dash2dock-lite)
 * Modified 2026 by vxxuz for dash2panel-dock (GNOME Shell 46-51 unification,
 * P1-04 Cogl.Color uint8 /255 fix, zero-red channel fix, A11Y-05 contrast guard)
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

let PangoCairo = null;
let Pango = null;
let Cogl = null;
let Clutter = null;

try {
  PangoCairo = (await import('gi://PangoCairo')).default;
} catch {
  // optional in minimal headless GJS environments
}
try {
  Pango = (await import('gi://Pango')).default;
} catch {
  // optional in minimal headless GJS environments
}
try {
  Cogl = (await import('gi://Cogl')).default;
} catch {
  // optional outside GNOME Shell
}
try {
  Clutter = (await import('gi://Clutter')).default;
} catch {
  // optional outside GNOME Shell
}

const LIGHT_DIAL_FALLBACK_SECONDARY = [0.702, 0.349, 0.0, 1.0]; // #b35900 (4.83:1 on #ffffff)

function _clamp01(v) {
  if (typeof v !== 'number' || Number.isNaN(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function _parseHexColor(str) {
  const trimmed = str.trim();
  const shortMatch = /^#([0-9a-f]{3})$/i.exec(trimmed);
  if (shortMatch) {
    const [r, g, b] = shortMatch[1].split('').map((ch) => parseInt(ch + ch, 16) / 255);
    return [r, g, b, 1.0];
  }
  const fullMatch = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(trimmed);
  if (fullMatch) {
    const hex = fullMatch[1];
    const r = parseInt(hex.slice(0, 2), 16) / 255;
    const g = parseInt(hex.slice(2, 4), 16) / 255;
    const b = parseInt(hex.slice(4, 6), 16) / 255;
    const a = fullMatch[2] ? parseInt(fullMatch[2], 16) / 255 : 1.0;
    return [r, g, b, a];
  }
  return null;
}

/**
 * Convert any supported color representation (hex/CSS string, Cogl/Clutter
 * Color object with uint8 or float channels, or [r,g,b,a?] tuple) to normalized
 * [r, g, b, a] in [0, 1]. Fixes upstream SV-7 uint8/255 and red===0 bugs.
 *
 * @param {string|object|number[]} clr Color input
 * @param {number} [alpha] Optional alpha override
 * @returns {number[]} [r, g, b, a] in 0..1
 */
function parseColorToRgba(clr, alpha) {
  let r = 0;
  let g = 0;
  let b = 0;
  let a = alpha !== undefined ? alpha : 1.0;

  if (typeof clr === 'string') {
    const fn = Cogl?.Color?.from_string ?? Clutter?.Color?.from_string ?? null;
    let parsed = null;
    if (fn) {
      try {
        const [ok, cc] = fn(clr);
        if (ok && cc) {
          parsed = [
            cc.red / 255,
            cc.green / 255,
            cc.blue / 255,
            alpha !== undefined ? alpha : (cc.alpha ?? 255) / 255,
          ];
        }
      } catch {
        // fall through to pure hex parser
      }
    }
    if (!parsed) {
      parsed = _parseHexColor(clr) ?? [0, 0, 0, a];
      if (alpha !== undefined) {
        parsed[3] = alpha;
      }
    }
    [r, g, b, a] = parsed;
  } else if (clr && typeof clr === 'object' && typeof clr.red === 'number') {
    const isUint8 =
      clr.red > 1 ||
      clr.green > 1 ||
      clr.blue > 1 ||
      (typeof clr.alpha === 'number' && clr.alpha > 1);
    const divisor = isUint8 ? 255 : 1;
    r = clr.red / divisor;
    g = clr.green / divisor;
    b = clr.blue / divisor;
    if (alpha === undefined && typeof clr.alpha === 'number') {
      a = clr.alpha / divisor;
    }
  } else if (Array.isArray(clr)) {
    r = clr[0] ?? 0;
    g = clr[1] ?? 0;
    b = clr[2] ?? 0;
    if (alpha === undefined && typeof clr[3] === 'number') {
      a = clr[3];
    }
  }

  return [_clamp01(r), _clamp01(g), _clamp01(b), _clamp01(a)];
}

function _linearizeChannel(c) {
  const clamped = _clamp01(c);
  return clamped <= 0.04045
    ? clamped / 12.92
    : Math.pow((clamped + 0.055) / 1.055, 2.4);
}

/**
 * WCAG 2.2 linearized sRGB relative luminance in [0, 1].
 *
 * @param {string|object|number[]} clr Color input
 * @returns {number}
 */
function relativeLuminance(clr) {
  const [r, g, b] = parseColorToRgba(clr, 1.0);
  return (
    0.2126 * _linearizeChannel(r) +
    0.7152 * _linearizeChannel(g) +
    0.0722 * _linearizeChannel(b)
  );
}

/**
 * WCAG 2.2 contrast ratio between two opaque colors (1.0 .. 21.0).
 *
 * @param {string|object|number[]} c1 Foreground color
 * @param {string|object|number[]} c2 Background color
 * @returns {number}
 */
function contrastRatio(c1, c2) {
  const l1 = relativeLuminance(c1);
  const l2 = relativeLuminance(c2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * A11Y-05 guard: ensure a widget foreground/accent color meets minRatio
 * (default 3.0:1 WCAG 2.2 SC 1.4.11) against its dial/card background.
 * On light dials where default amber (#ff9900) falls below 3.0:1 (2.14:1),
 * smoothly darkens or substitutes #b35900 (4.83:1).
 *
 * @param {string|object|number[]} fg Foreground color
 * @param {string|object|number[]} bg Background color
 * @param {number} [minRatio=3.0] Minimum WCAG contrast ratio
 * @returns {number[]} Normalized [r, g, b, a]
 */
function ensureContrastColor(fg, bg, minRatio = 3.0) {
  const fgRgba = parseColorToRgba(fg);
  const bgRgba = parseColorToRgba(bg, 1.0);
  if (contrastRatio(fgRgba, bgRgba) >= minRatio) {
    return fgRgba;
  }

  const bgLum = relativeLuminance(bgRgba);
  const isLightBg = bgLum > 0.5;

  // Match canonical A11Y-05 amber guard on light dials
  if (
    isLightBg &&
    fgRgba[0] > 0.85 &&
    fgRgba[1] > 0.45 &&
    fgRgba[1] < 0.75 &&
    fgRgba[2] < 0.2
  ) {
    if (contrastRatio(LIGHT_DIAL_FALLBACK_SECONDARY, bgRgba) >= minRatio) {
      return [
        LIGHT_DIAL_FALLBACK_SECONDARY[0],
        LIGHT_DIAL_FALLBACK_SECONDARY[1],
        LIGHT_DIAL_FALLBACK_SECONDARY[2],
        fgRgba[3],
      ];
    }
  }

  // Iteratively adjust luminance toward dark (on light bg) or light (on dark bg)
  let adjusted = [...fgRgba];
  for (let step = 1; step <= 12; step++) {
    const t = step / 12;
    if (isLightBg) {
      adjusted = [
        fgRgba[0] * (1 - t),
        fgRgba[1] * (1 - t),
        fgRgba[2] * (1 - t),
        fgRgba[3],
      ];
    } else {
      adjusted = [
        fgRgba[0] + (1 - fgRgba[0]) * t,
        fgRgba[1] + (1 - fgRgba[1]) * t,
        fgRgba[2] + (1 - fgRgba[2]) * t,
        fgRgba[3],
      ];
    }
    if (contrastRatio(adjusted, bgRgba) >= minRatio) {
      return adjusted;
    }
  }
  return isLightBg ? [0.118, 0.118, 0.141, fgRgba[3]] : [1.0, 1.0, 1.0, fgRgba[3]];
}

function draw_rotated_line(ctx, color, width, angle, len, offset) {
  offset = offset || 0;
  ctx.save();
  ctx.rotate(angle);
  set_color(ctx, color, 1);
  ctx.setLineWidth(width);
  ctx.moveTo(0, offset);
  ctx.lineTo(0, len);
  ctx.stroke();
  ctx.restore();
}

function draw_line(ctx, color, width, x, y, x2, y2) {
  ctx.save();
  set_color(ctx, color, 1);
  ctx.setLineWidth(width);
  ctx.moveTo(x, y);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

function draw_circle(ctx, color, x, y, diameter, line_width) {
  ctx.save();
  set_color(ctx, color, 1);
  ctx.arc(x, y, diameter / 2 - diameter / 20, 0, 2 * Math.PI);
  ctx.setLineWidth(line_width || 0);
  if (line_width > 0) {
    ctx.stroke();
  } else {
    ctx.fill();
  }
  ctx.restore();
}

function draw_rounded_rect(
  ctx,
  color,
  x,
  y,
  h_size,
  v_size,
  line_width,
  border_radius
) {
  ctx.save();
  set_color(ctx, color, 1);
  ctx.translate(x, y);
  ctx.setLineWidth(line_width || 0);
  ctx.moveTo(border_radius, 0);
  ctx.lineTo(h_size - border_radius, 0);
  ctx.curveTo(h_size - border_radius, 0, h_size, 0, h_size, border_radius);
  ctx.lineTo(h_size, v_size - border_radius);
  ctx.curveTo(
    h_size,
    v_size - border_radius,
    h_size,
    v_size,
    h_size - border_radius,
    v_size
  );
  ctx.lineTo(border_radius, v_size);
  ctx.curveTo(border_radius, v_size, 0, v_size, 0, v_size - border_radius);
  ctx.lineTo(0, border_radius);
  ctx.curveTo(0, border_radius, 0, 0, border_radius, 0);
  if (line_width === 0) {
    ctx.fill();
  } else {
    ctx.stroke();
  }
  ctx.restore();
}

function draw_rect(ctx, color, x, y, h_size, v_size, line_width) {
  ctx.save();
  set_color(ctx, color, 1);
  ctx.translate(x, y);
  ctx.setLineWidth(line_width || 0);
  ctx.moveTo(0, 0);
  ctx.lineTo(h_size, 0);
  ctx.lineTo(h_size, v_size);
  ctx.lineTo(0, v_size);
  ctx.lineTo(0, 0);
  if (line_width === 0) {
    ctx.fill();
  } else {
    ctx.stroke();
  }
  ctx.restore();
}

function draw_text(ctx, showtext, font = 'DejaVuSans 42') {
  if (!PangoCairo || !Pango) {
    return [0, 0];
  }
  ctx.save();
  const pl = PangoCairo.create_layout(ctx);
  pl.set_text(showtext, -1);
  pl.set_font_description(Pango.FontDescription.from_string(font));
  PangoCairo.update_layout(ctx, pl);
  const [w, h] = pl.get_pixel_size();
  ctx.relMoveTo(-w / 2, -h / 2);
  PangoCairo.show_layout(ctx, pl);
  ctx.relMoveTo(w / 2, 0);
  ctx.restore();
  return [w, h];
}

function set_color(ctx, clr, alpha) {
  const [r, g, b, a] = parseColorToRgba(clr, alpha);
  ctx.setSourceRGBA(r, g, b, a);
}

function set_color_rgba(ctx, red, green, blue, alpha) {
  ctx.setSourceRGBA(red, green, blue, alpha);
}

export const Drawing = {
  set_color,
  set_color_rgba,
  parseColorToRgba,
  relativeLuminance,
  contrastRatio,
  ensureContrastColor,
  draw_rotated_line,
  draw_line,
  draw_circle,
  draw_rect,
  draw_rounded_rect,
  draw_text,
};
