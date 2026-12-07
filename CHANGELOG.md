# Changelog

All notable changes to **Dash2Panel Dock** (`dash2panel-dock@vxxuz.github.com`) are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-06

### Added
- **Unified Single-Owner Extension (`dash2panel-dock@vxxuz.github.com`):** Merged full 1:1 features of `dash2dock-lite` (`@icedman`, commit `91050a8`) and `dash-in-panel` (`@fthx`, commit `759c113`) for GNOME Shell `46`–`51`.
- **Single-Owner Core Controllers (`core/`):**
  - `OverviewDashOwner` with 8-row deterministic visibility truth table and full snapshot/restore of `Main.overview.dash`.
  - `PanelOwner` with exclusive `STATUS_AREA_ROLE = 'dash2panel-dock-panel'`, idempotent `PanelSlotStateMachine` (`dateMenu` and `activities`), and `TopEdgeGeometryGuard` (`topInset` on primary monitor when `dock-location = TOP`).
  - `TopbarStyleManager` with scoped selectors excluding `.d2pd-panel-dash-button`, class-based `.d2pd-topbar-overview-transparent`, GNOME 46 `.d2pd-gnome46` accent fallback, and WCAG 2.2 AA auto-contrast (`L* = 0.179129`, `>= 4.58:1`).
  - Unified `core/reactions.js` coalesced idle dispatcher with 36 deterministic actions (`ACTION_ORDER`) replacing destructive `_restart()` reloads.
- **Unified 117-Key GSettings Schema (`org.gnome.shell.extensions.dash2panel-dock`):** 97 preserved dock keys (`icon-size` double) + 16 `panel-*` keys (`panel-icon-size` int, resolving the upstream GVariant collision) + 4 surface/migration control keys (`dock-enabled`, `panel-enabled`, `overview-dash-visibility`, `migration-state`).
- **Programmatic 5-Page GTK4 / Libadwaita 1.5+ Preferences:** `Dock`, `Top Panel`, `Appearance`, `Widgets`, and `Advanced` pages with zero deprecated GTK 4.10+ APIs, 5-state interactive `ConflictBannerController` (`S1`–`S5`), non-destructive dconf migration assistant, theme preset manager (29 themed keys), and 18 pure-vector `.svg` icons.
- **6-Layer Automated Verification & Zero-`zip` Packaging:**
  - `tools/check-settings.py` (4-way schema/keys/reactions/themes/prefs validator), `tools/check-license.py` (GPLv3/SPDX/zero-PNG/zero-donation gate), `tools/package.sh` (dual-packer: `gnome-extensions pack` + `python3 -m zipfile` fallback with post-pack manifest audit), `tools/migrate-settings.py`, `tools/run-unit-tests.sh`, `tools/smoke-shell.sh`, `tools/release.sh`, and defensive `install.sh`.
  - 8 GJS native unit & regression test suites (`141` assertions, `tests/*.js`) and GitHub Actions CI/Release workflows (`.github/workflows/{ci,release}.yml`).

### Fixed
- **P0-01 (Mutter 51.1 `SIGABRT`):** Unified `Compat.guardDashItemDestroy()` and `Compat.markActorTreeDestroying()` across Dock items, custom `DockItemContainer`, `DashPanel` items, `_showAppsIcon`, and `_dashContainer`, plus safe `_cleanupIcon(c, fromIconDestroy)`.
- **P0-02 (Command Injection & `/tmp`):** Replaced shell-interpolated `xdg-open` / file-explorer commands with `Gio.Subprocess` argv arrays; removed `apps/recents.js` and `/tmp/recents.txt`.
- **P0-03 (`MonitorsConfig` D-Bus Leak):** Added `MonitorsConfig.destroy()`, `disconnectSignal()`, `Gio.Cancellable`, and null-guards for headless `display-name` and clone mode.
- **P0-04 (`dash-in-panel` L269 Crash):** Fixed `this.app.activate()` `TypeError` during multi-window Overview clicks to use `item.child.app?.activate()`.
- **P0-05 / P0-07 (Reloads, Timers & Signal Leaks):** Removed destructive `_restart()` and blind 500 ms `DashButton` timeout; enforced per-item signal ownership (`connectObject(..., item)`), tracked bounce/`runOnce` handles, cleared `Timer._subscribers` on `shutdown()`, and tightened `_loTimer` to `100 ms`.
- **P0-08 (Third-Party Integrations):** Migrated Compiz Magic Lamp and Blur my Shell v70+ integration to `Compat.getDashBox()` and `Compat.getAppFromDashElement()`, fixed `lamp-app-animation` runtime toggling, and cleanly released hooks when `dock-enabled=false` while preserving `name='dashtodockContainer'` + `fake_dash`.
- **P0-10 / P1-04 (GNOME 46–51 Compat & Live Widgets):** Dynamic `GioUnix.DesktopAppInfo` loading, removal of deprecated `Clutter.Canvas`, `clock % 8` fix unlocking `Framed 4`, 4-style `Calendar`, `drawing.js` `Cogl.Color / 255` normalization, and `AutoHide` HiDPI quadratic pressure area `(40 * scale) ** 2`.
- **P0-11 (GPLv3 & Asset Hygiene):** Fixed corrupted upstream SPDX (`GPL-_queryDisplay2.0-or-later`) and non-SPDX `"GPLv3"`, removed all 14 raster `.png`/`.jpg` assets, upstream donation links, and `blur-my-shell@aunetx` domain leak; added verbatim canonical GNU GPLv3 `LICENSE` and `NOTICE`.
