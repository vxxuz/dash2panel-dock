/*
 * Dash2Panel Dock — Dual/Tri-Resolution Cooperative Timer with Auto-Hibernate
 *
 * Original work Copyright (C) 2022-2026 icedman (dash2dock-lite)
 * Modified 2026 by vxxuz for dash2panel-dock (GNOME Shell 46-51 unification,
 * P0-07 shutdown() subscriber cleanup, P1-02 GLib.Source.remove & 100ms loTimer,
 * P2 runSequence reset fix)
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

// Module-wide monotonic counter so handles from a previous Timer (e.g. before
// disable/enable) can never collide with subscriptions of the current Timer.
let nextSubscriberId = 0xff;

export const Timer = class {
  constructor(name) {
    this._name = name;
    this._subscribers = [];
    this._timeoutId = null;
    this._paused = false;
    this._time = 0;
  }

  initialize(resolution) {
    this._resolution = resolution || 1000;
    this._autoStart = true;
    this._autoHibernate = true;

    this._hibernating = false;
    this._hibernatCounter = 0;
    this._hibernateWait = 250 + this._resolution * 2;
  }

  shutdown() {
    this._autoStart = false;
    this._hibernating = false;
    this._paused = false;
    this.stop();
    this._subscribers = [];
  }

  start(resolution) {
    if (this.is_running()) {
      return;
    }
    this._resolution = resolution || this._resolution || 1000;
    this._time = 0;
    const sourceId = GLib.timeout_add(
      GLib.PRIORITY_DEFAULT,
      this._resolution,
      () => {
        let keep = false;
        try {
          keep = this.onUpdate();
        } catch (e) {
          console.error(`d2pd: timer ${this._name} update`, e);
        }
        if (keep && this._timeoutId === sourceId) {
          return GLib.SOURCE_CONTINUE;
        }
        if (this._timeoutId === sourceId) {
          this._timeoutId = null;
        }
        return GLib.SOURCE_REMOVE;
      }
    );
    this._timeoutId = sourceId;
    this._hibernating = false;
    this.onStart();
  }

  stop() {
    if (!this.is_running()) {
      return;
    }
    const id = this._timeoutId;
    this._timeoutId = null;
    try {
      GLib.Source.remove(id);
    } catch (e) {
      console.error(`d2pd: timer ${this._name} stop`, e);
    }
    this.onStop();
  }

  restart(resolution) {
    this.stop();
    this.start(resolution || this._resolution || 1000);
  }

  pause() {
    if (!this.is_running()) {
      return;
    }
    this._paused = true;
    this.onPause();
  }

  resume() {
    if (!this.is_running()) {
      return;
    }
    this._paused = false;
    this.onResume();
  }

  hibernate() {
    if (!this.is_running()) {
      return;
    }
    this.stop();
    this._hibernating = true;
    this._hibernatCounter = 0;
  }

  is_running() {
    return this._timeoutId != null;
  }

  toggle_pause() {
    if (!this.is_running()) {
      return;
    }
    if (!this._paused) {
      this.pause();
    } else {
      this.resume();
    }
  }

  onStart() {
    this._subscribers.forEach((s) => {
      if (s.onStart) {
        s.onStart(s);
      }
    });
  }

  onStop() {
    this._subscribers.forEach((s) => {
      if (s.onStop) {
        s.onStop(s);
      }
    });
  }

  onPause() {
    this._subscribers.forEach((s) => {
      if (s.onPause) {
        s.onPause(s);
      }
    });
  }

  onResume() {
    this._subscribers.forEach((s) => {
      if (s.onResume) {
        s.onResume(s);
      }
    });
  }

  onUpdate() {
    if (!this._timeoutId || this._paused) {
      return true;
    }

    const subscribers = this._subscribers;
    const count = subscribers.length;
    for (let i = 0; i < count; i++) {
      const s = subscribers[i];
      if (!s || !s.onUpdate) {
        continue;
      }
      try {
        s.onUpdate(s, this._resolution);
      } catch (e) {
        console.error(
          `d2pd: timer ${this._name} subscriber ${s._name ?? s._id}`,
          e
        );
      }
    }

    this._time += this._resolution;

    if (this._autoHibernate) {
      if (!this._subscribers.length) {
        this._hibernatCounter += this._resolution;
        if (this._hibernatCounter >= this._hibernateWait) {
          this.hibernate();
        }
      } else {
        this._hibernatCounter = 0;
      }
    }

    return true;
  }

  runningTime() {
    return this._time;
  }

  subscribe(obj) {
    if (!obj) {
      return null;
    }
    // Stale handle from another (e.g. pre-disable) Timer: treat as new
    if (obj._timer && obj._timer !== this) {
      delete obj._id;
      delete obj._timer;
    }
    if (!obj._id) {
      obj._id = nextSubscriberId++;
    }
    obj._timer = this;
    const idx = this._subscribers.findIndex((s) => s._id === obj._id);
    if (idx === -1) {
      this._subscribers.push(obj);
    } else {
      this._subscribers[idx] = {
        ...this._subscribers[idx],
        ...obj,
      };
      obj = this._subscribers[idx];
    }

    if (
      (this._hibernating || this._autoStart) &&
      this._subscribers.length > 0 &&
      !this.is_running()
    ) {
      this.start(this._resolution);
    }

    return obj;
  }

  unsubscribe(obj) {
    if (!obj) {
      return;
    }
    const idx = this._subscribers.findIndex((s) => s._id === obj._id);
    if (idx !== -1) {
      if (this._subscribers.length === 1) {
        this._subscribers = [];
      } else {
        this._subscribers = [
          ...this._subscribers.slice(0, idx),
          ...this._subscribers.slice(idx + 1),
        ];
      }
    }
  }

  subscriberNames() {
    return this._subscribers.map((s) => {
      if (s._name) {
        return s._name;
      }
      return `${s._id}`;
    });
  }

  dumpSubscribers() {
    if (this._name) {
      console.debug(`d2pd: timer -------- ${this._name}`);
    }
    this._subscribers.forEach((s) => {
      const summary = Object.keys(s)
        .filter((k) => typeof s[k] !== 'function')
        .map((k) => `${k}=${String(s[k])}`)
        .join(', ');
      console.debug(`d2pd: timer subscriber ${summary}`);
    });
  }

  _registerTimedJob(type, func, delay, name, onFire) {
    if (typeof func === 'object') {
      func._time = 0;
      return this.subscribe(func);
    }
    const obj = {
      _name: name,
      _type: type,
      _time: 0,
      _delay: delay,
      _func: func,
      onUpdate: (s, dt) => {
        s._time += dt;
        if (s._time >= s._delay) {
          onFire(s);
        }
      },
    };
    return this.subscribe(obj);
  }

  runLoop(func, delay, name) {
    return this._registerTimedJob('loop', func, delay, name, (s) => {
      s._time -= s._delay;
      s._func(s);
    });
  }

  runUntil(func, delay, name) {
    return this._registerTimedJob('until', func, delay, name, (s) => {
      s._time -= s._delay;
      if (s._func(s)) {
        s._timer.unsubscribe(s);
      }
    });
  }

  runOnce(func, delay, name) {
    return this._registerTimedJob('once', func, delay, name, (s) => {
      s._timer.unsubscribe(s);
      s._func(s);
    });
  }

  runDebounced(func, delay, name) {
    return this._registerTimedJob('debounced', func, delay, name, (s) => {
      s._timer.unsubscribe(s);
      s._func(s);
    });
  }

  runSequence(array, settings) {
    if (typeof array === 'object' && !Array.isArray(array)) {
      array._time = 0;
      array._currentIdx = 0;
      return this.subscribe(array);
    }
    const obj = {
      _time: 0,
      _currentIdx: 0,
      _sequences: [...array],
      ...settings,
      onUpdate: (s, dt) => {
        const current = s._sequences[s._currentIdx];
        if (!current) {
          s._timer.unsubscribe(s);
          return;
        }
        s._time += dt;
        if (s._time >= current.delay) {
          current.func(current);
          s._time = 0;
          s._currentIdx++;
          if (s._currentIdx >= s._sequences.length && s._loop) {
            s._currentIdx = 0;
          }
        }
      },
    };
    return this.subscribe(obj);
  }

  runAnimation(array, settings) {
    if (typeof array === 'object' && !Array.isArray(array)) {
      array._time = 0;
      return this.subscribe(array);
    }

    let duration = 0;
    const clonedFrames = array.map((frame) => {
      const f = { ...frame };
      if (!f._start) {
        f._start = duration;
      }
      duration += f._duration;
      return f;
    });

    const obj = {
      _time: 0,
      _duration: duration,
      _loop: false,
      _frames: clonedFrames,
      ...settings,
      onUpdate: (s, dt) => {
        s._time += dt;

        let frames = [];
        if (s._frames) {
          frames = s._frames.filter((f) => {
            return f._start <= s._time && s._time < f._start + f._duration;
          });
        }
        s._currentFrames = frames;

        if (!s._func) {
          s._func = (sub) => {
            sub._currentFrames.forEach((f) => {
              f._time = sub._time - f._start;
              f._func(f, sub);
            });
          };
        }

        if (s._time > s._duration) {
          s._timer.unsubscribe(s);
          s._time = s._duration;
          s._func(s);
          return;
        }
        s._func(s);
      },
    };
    return this.subscribe(obj);
  }

  cancel(obj) {
    if (obj) {
      this.unsubscribe(obj);
    }
  }
};
