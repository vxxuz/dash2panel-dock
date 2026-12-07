/*
 * Dash2Panel Dock — Live Cairo Calendar Widget (4 Styles + Localized Weekday)
 *
 * Original work Copyright (C) 2022-2026 icedman (dash2dock-lite)
 * Modified 2026 by vxxuz for dash2panel-dock (GNOME Shell 46-51 unification,
 * P1-04 4 calendar-style variants + remove B-30 visible=true + Intl weekday +
 * try/finally ctx.$dispose() + A11Y-05 contrast guard)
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

export const CALENDAR_STYLE_COUNT = 4;

const FALLBACK_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const DEFAULT_CALENDAR_SETTINGS = Object.freeze({
  dark_color: [0.2, 0.2, 0.2, 1.0],
  light_color: [1.0, 1.0, 1.0, 1.0],
  accent_color: [1.0, 0.0, 0.0, 1.0],
  secondary_color: [1.0, 0.6, 0.0, 1.0],
  dark_foreground: [0.8, 0.8, 0.8, 1.0],
  light_foreground: [0.3, 0.3, 0.3, 1.0],
  calendar_style: 0,
});

/**
 * Format localized short weekday name via Intl.DateTimeFormat with safe fallback.
 *
 * @param {Date} date Date instance
 * @param {string|undefined} [locale] Optional BCP-47 locale override
 * @returns {string}
 */
export function formatWeekday(date = new Date(), locale = undefined) {
  try {
    const formatted = new Intl.DateTimeFormat(locale, {
      weekday: 'short',
    }).format(date);
    if (formatted && formatted.length > 0) {
      return formatted;
    }
  } catch {
    // fall back to English day abbreviations
  }
  return FALLBACK_DAYS[date.getDay()] ?? 'Sun';
}

function _buildCalendarPreset(styleIndex, colors) {
  const {
    dark_color,
    light_color,
    accent_color,
    secondary_color,
    dark_foreground,
    light_foreground,
  } = colors;

  const presets = [
    {
      styleIndex: 0,
      name: 'Overlay 1',
      isLightCard: true,
      framed: false,
      showHeaderBand: true,
      background: light_color,
      borderColor: light_foreground,
      borderWidth: 0,
      headerColor: accent_color,
      dayColor: [1.0, 1.0, 1.0, 1.0],
      dateColor: dark_color,
    },
    {
      styleIndex: 1,
      name: 'Overlay 2',
      isLightCard: false,
      framed: false,
      showHeaderBand: true,
      background: dark_color,
      borderColor: dark_foreground,
      borderWidth: 0,
      headerColor: accent_color,
      dayColor: [1.0, 1.0, 1.0, 1.0],
      dateColor: light_color,
    },
    {
      styleIndex: 2,
      name: 'Framed 1',
      isLightCard: true,
      framed: true,
      showHeaderBand: false,
      background: light_color,
      borderColor: light_foreground,
      borderWidth: 4,
      headerColor: accent_color,
      dayColor: secondary_color,
      dateColor: accent_color,
    },
    {
      styleIndex: 3,
      name: 'Framed 2',
      isLightCard: false,
      framed: true,
      showHeaderBand: true,
      background: dark_color,
      borderColor: dark_foreground,
      borderWidth: 4,
      headerColor: accent_color,
      dayColor: [1.0, 1.0, 1.0, 1.0],
      dateColor: dark_foreground,
    },
  ];
  return presets[styleIndex] ?? presets[0];
}

function _applyCalendarContrastGuard(spec) {
  spec.dateColor = Drawing.ensureContrastColor(
    spec.dateColor,
    spec.background,
    4.5
  );
  if (spec.isLightCard && !spec.showHeaderBand) {
    spec.dayColor = Drawing.ensureContrastColor(
      spec.dayColor,
      spec.background,
      3.0
    );
  }
  if (spec.showHeaderBand) {
    spec.dayColor = Drawing.ensureContrastColor(
      spec.dayColor,
      spec.headerColor,
      4.5
    );
  }
  return spec;
}

/**
 * Pure style resolver for the 4 calendar-style variants:
 *   0 = Overlay 1 (Light card, accent header strip, crisp dark date)
 *   1 = Overlay 2 (Dark card, accent header strip, crisp light date)
 *   2 = Framed 1  (Light card with frame border, secondary weekday, accent date)
 *   3 = Framed 2  (Dark card with frame border, accent header strip, light date)
 *
 * Applies A11Y-05 contrast guard on light cards.
 *
 * @param {object} rawSettings Widget drawing settings
 * @returns {object}
 */
export function resolveCalendarStyle(rawSettings = {}) {
  const settings = {
    ...DEFAULT_CALENDAR_SETTINGS,
    ...rawSettings,
  };

  const rawIndex = Number.isFinite(settings.calendar_style)
    ? Math.trunc(settings.calendar_style)
    : 0;
  const styleIndex =
    ((rawIndex % CALENDAR_STYLE_COUNT) + CALENDAR_STYLE_COUNT) %
    CALENDAR_STYLE_COUNT;

  const spec = _buildCalendarPreset(styleIndex, settings);
  return _applyCalendarContrastGuard(spec);
}

const CalendarCanvas = St
  ? GObject.registerClass(
      {},
      class D2PDCalendarCanvas extends St.DrawingArea {
        _init(settings = {}) {
          super._init({
            name: 'd2pdCalendarCanvas',
          });

          this.settings = {
            ...DEFAULT_CALENDAR_SETTINGS,
            ...settings,
          };
        }

        redraw() {
          this.queue_repaint();
        }

        vfunc_repaint() {
          const ctx = this.get_context();
          try {
            const [width] = this.get_surface_size();
            const size = width;
            const spec = resolveCalendarStyle(this.settings);

            ctx.setOperator(Cairo.Operator.CLEAR);
            ctx.paint();

            ctx.translate(size / 2, size / 2);
            ctx.setLineWidth(1);
            ctx.setLineCap(Cairo.LineCap.ROUND);
            ctx.setOperator(Cairo.Operator.SOURCE);

            const bgSize = size * 0.85;
            const halfBg = bgSize / 2;
            const radius = 16;

            Drawing.draw_rounded_rect(
              ctx,
              spec.background,
              -halfBg,
              -halfBg,
              bgSize,
              bgSize,
              0,
              radius
            );

            if (spec.showHeaderBand) {
              const headerH = bgSize * 0.34;
              Drawing.draw_rounded_rect(
                ctx,
                spec.headerColor,
                -halfBg,
                -halfBg,
                bgSize,
                headerH,
                0,
                Math.min(radius, headerH / 2)
              );
              Drawing.draw_rect(
                ctx,
                spec.headerColor,
                -halfBg,
                -halfBg + headerH / 2,
                bgSize,
                headerH / 2,
                0
              );
            }

            if (spec.framed && spec.borderWidth > 0) {
              Drawing.draw_rounded_rect(
                ctx,
                spec.borderColor,
                -halfBg,
                -halfBg,
                bgSize,
                bgSize,
                spec.borderWidth,
                radius
              );
            }

            const now = new Date();
            const weekday = formatWeekday(now);

            Drawing.set_color(ctx, spec.dayColor, 1.0);
            ctx.moveTo(0, -halfBg + bgSize * 0.18);
            Drawing.draw_text(ctx, weekday, 'DejaVuSans Bold 18');

            Drawing.set_color(ctx, spec.dateColor, 1.0);
            ctx.moveTo(0, halfBg * 0.32);
            Drawing.draw_text(ctx, `${now.getDate()}`, 'DejaVuSans Bold 40');
          } finally {
            ctx.$dispose();
          }
        }
      }
    )
  : null;

export const Calendar = St
  ? GObject.registerClass(
      {},
      class D2PDCalendar extends St.Widget {
        _init(x, settings = {}) {
          super._init({
            name: 'd2pdCalendar',
          });

          const size = x || 400;
          this.settings = settings;
          this._canvas = new CalendarCanvas(settings);
          this._canvas.width = size;
          this._canvas.height = size;
          this.add_child(this._canvas);
        }

        redraw() {
          // Do not force this.visible = true (fixes B-30)
          this._canvas.settings = this.settings;
          this._canvas.redraw();
        }

        shouldHideIcon() {
          return true;
        }
      }
    )
  : null;
