<p align="center">
  <img src="icons/hicolor/scalable/apps/dash2panel-dock-logo.svg" alt="Dash2Panel Dock" width="96" height="96">
</p>

# Dash2Panel Dock

**Unified animated edge dock and native top-panel dash for GNOME Shell 46–51.**

- **UUID:** `dash2panel-dock@vxxuz.github.com`
- **GSettings Schema:** `org.gnome.shell.extensions.dash2panel-dock`
- **Supported GNOME Shell:** `46`, `47`, `48`, `49`, `50`, `51` (including Mutter `51.1+`)
- **License:** `GPL-3.0-or-later`
- **Repository:** <https://github.com/vxxuz/dash2panel-dock>

---

## Overview

Dash2Panel Dock combines the full feature sets of **Dash2Dock Animated** (`dash2dock-lite`) and **Dash in Panel** (`dash-in-panel`) inside a single GNOME Shell extension with unified single-owner resource controllers:

- **Dual-Surface Default (`dock-enabled=true`, `panel-enabled=true`):** Native running-app strip in the GNOME Top Panel alongside an auto-hiding animated dock at the screen edge.
- **Dock-Only Mode (`dock-enabled=true`, `panel-enabled=false`):** 1:1 animated dock parity with parabolic magnification, autohide/dodge/pressure-sense, live Cairo widgets (Clock, Calendar), dynamic Trash/Downloads/Mounts icons, GLSL icon shaders, and Blur my Shell v70+ / Compiz Magic Lamp integration; `Main.panel` stays untouched.
- **Panel-Only Mode (`dock-enabled=false`, `panel-enabled=true`):** 1:1 native top-panel dash parity with running-only filtering, workspace-aware indicator dimming, colored accent dots, window cycling click behavior, `dateMenu`/`activities` layout toggles, and HiDPI-aware panel height; zero dock animation loops running.
- **Standby Mode (`dock-enabled=false`, `panel-enabled=false`):** Automatically restores GNOME Shell's stock `Main.overview.dash` when policy is set to `Auto`.

---

## Key Engineering Highlights

- **Single-Owner Shell Boundaries:** `OverviewDashOwner`, `PanelOwner`, and `TopbarStyleManager` coordinate `Main.overview.dash`, `Main.panel`, `Main.sessionMode.panel`, and scoped topbar CSS without wildcard `#panelBox #panel *` leaks or inline `Main.panel.style` clobbering.
- **Mutter 51.1 Anti-`SIGABRT` Hardening:** Unified `Compat.guardDashItemDestroy()` and `Compat.markActorTreeDestroying()` prevent re-entrant `BaseIcon._createIconTexture()` allocations during `clutter_actor_destroy_all_children()`, paired with per-item signal ownership (`connectObject(..., item)`) and full `GLib.Source` teardown.
- **Zero Destructive `_restart()`:** All 117 GSettings keys flow through a coalesced `GLib.idle_add` dispatcher (`core/reactions.js`, 36 deterministic actions) with live in-place updates and zero blind 500 ms startup timers.
- **Security & Stability Fixes:** Eliminates shell command injection in Downloads/folder actions (uses `Gio.Subprocess` argv arrays), removes `/tmp/recents.txt` and deprecated `Clutter.Canvas`, adds `MonitorsConfig.destroy()` D-Bus cleanup, and fixes the upstream multi-window Overview click `TypeError` (`item.child.app?.activate()`).
- **Modern GTK4 / Libadwaita 1.5+ Preferences:** Programmatic 5-page Preferences UI (`Dock`, `Top Panel`, `Appearance`, `Widgets`, `Advanced`) with 18 pure-vector `.svg` icons, WCAG 2.2 AA contrast (`L* = 0.179129` topbar auto-contrast), interactive conflict banners, and built-in non-destructive dconf migration.

---

## Installation

### Option 1 — Defensive Installer Script (Recommended)

From a local clone:

```bash
./install.sh --local
```

With automatic legacy conflict disabling and non-destructive settings migration:

```bash
./install.sh --local --disable-legacy --migrate
```

From a GitHub release tag (supports `--dry-run`, `--yes`, `--version <tag>`):

```bash
./install.sh --version v1.0.2 --disable-legacy --migrate
```

### Option 2 — Build & Install via `Makefile` (Zero `zip` Binary Required)

```bash
make build
make install
gnome-extensions enable dash2panel-dock@vxxuz.github.com
```

Then log out and back in on Wayland (or press `Alt+F2` → `r` on X11) if GNOME Shell has not yet loaded the newly installed extension directory.

---

## Migrating from `dash2dock-lite` and `dash-in-panel`

Running `dash2panel-dock` simultaneously with `dash2dock-lite@icedman.github.com` or `dash-in-panel@fthx` will cause competing mutations on `Main.overview.dash` and `Main.panel`. Migrate safely without deleting your existing settings:

```bash
# 1. Preview mapped keys without writing anything
python3 tools/migrate-settings.py --dry-run

# 2. Disable legacy extensions and copy user-modified settings & custom themes
gnome-extensions disable dash2dock-lite@icedman.github.com 2>/dev/null || true
gnome-extensions disable dash-in-panel@fthx 2>/dev/null || true
python3 tools/migrate-settings.py

# 3. Enable Dash2Panel Dock
gnome-extensions enable dash2panel-dock@vxxuz.github.com
```

You can also run the migration assistant directly inside **Preferences → Advanced → dconf Migration Assistant**.

### Instant Rollback

Migration never deletes legacy dconf keys or `~/.config/d2da` backups. To roll back at any time:

```bash
gnome-extensions disable dash2panel-dock@vxxuz.github.com
gnome-extensions enable dash2dock-lite@icedman.github.com   # or dash-in-panel@fthx
```

---

## Development & Verification

```bash
# Install ESLint 9 devDependencies (never bundled in extension .zip)
npm ci

# Run L1-L4 gates (schema compile, ESM syntax, XML/SVG lint, 4-way settings,
# GPLv3 compliance, ESLint 9, 8 GJS unit suites / 141+ assertions, and dual-packer audit)
make check-all

# Run L5 headless GNOME Shell smoke & strict leak test (requires local gnome-shell)
make smoke
```

---

## License & Attribution

**Dash2Panel Dock** is free software licensed under the **GNU General Public License v3.0 or later (`GPL-3.0-or-later`)**. See [LICENSE](./LICENSE) and [NOTICE](./NOTICE) for full legal details.

This unified extension builds directly upon the outstanding work of two upstream GNOME Shell extensions:
- **Dash2Dock Animated (`dash2dock-lite`)** by **[@icedman](https://github.com/icedman)** — licensed under GNU GPLv3.
- **Dash in Panel (`dash-in-panel`)** by **[@fthx](https://github.com/fthx)** — licensed under GNU GPLv3.

All original copyright notices have been preserved, upstream modifications are documented in [NOTICE](./NOTICE) and source headers per GPLv3 §5(a), and bug reports for this unified build should be filed exclusively at [vxxuz/dash2panel-dock/issues](https://github.com/vxxuz/dash2panel-dock/issues).
