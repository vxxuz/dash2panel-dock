/*
 * Dash2Panel Dock — Easing Curves (Penner & AHEasing)
 *
 * Original work Copyright (C) 2022-2026 icedman (dash2dock-lite)
 * Modified 2026 by vxxuz for dash2panel-dock (GNOME Shell 46-51 unification)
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

/*
 * t - current time
 * b - beginning value
 * c - change in value
 * d - duration
 */

export const Linear = {
  easeNone: (t, b, c, d) => {
    return (c * t) / d + b;
  },
  easeIn: (t, b, c, d) => {
    return (c * t) / d + b;
  },
  easeOut: (t, b, c, d) => {
    return (c * t) / d + b;
  },
  easeInOut: (t, b, c, d) => {
    return (c * t) / d + b;
  },
};

export const Bounce = {
  easeIn: (t, b, c, d) => {
    return c - Bounce.easeOut(d - t, 0, c, d) + b;
  },

  easeOut: (t, b, c, d) => {
    let ratio = t / d;
    if (ratio < 1 / 2.75) {
      return c * (7.5625 * ratio * ratio) + b;
    } else if (ratio < 2 / 2.75) {
      ratio -= 1.5 / 2.75;
      return c * (7.5625 * ratio * ratio + 0.75) + b;
    } else if (ratio < 2.5 / 2.75) {
      ratio -= 2.25 / 2.75;
      return c * (7.5625 * ratio * ratio + 0.9375) + b;
    } else {
      ratio -= 2.625 / 2.75;
      return c * (7.5625 * ratio * ratio + 0.984375) + b;
    }
  },

  easeInOut: (t, b, c, d) => {
    if (t < d / 2) {
      return Bounce.easeIn(t * 2, 0, c, d) * 0.5 + b;
    }
    return Bounce.easeOut(t * 2 - d, 0, c, d) * 0.5 + c * 0.5 + b;
  },
};

export const QuadraticEaseOut = (p) => {
  return -(p * (p - 2));
};

export const CubicEaseOut = (p) => {
  const f = p - 1;
  return f * f * f + 1;
};
