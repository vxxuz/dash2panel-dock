# Changelog

All notable changes to **Dash2Panel Dock** (`dash2panel-dock@vxxuz.github.com`) are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.4] - 2026-12-08

### Fixed
- **Auto-Hide honored in GNOME Overview and App Grid (`dock/autohide.js`).** `AutoHide._checkOverlap()` previously returned `false` unconditionally whenever `_inOverview` was active, forcing the Dock to remain visible across the bottom of the App Grid even when `autohide-dash=true`. Auto-hide now hides the Dock by default in Overview and App Grid while still allowing on-demand reveal from the screen-edge dwell strip, keeping the Dock visible during pointer hover and icon drag operations (`_dragging`). Added GJS regression coverage (`T14b` in `tests/sa2_subsystems_check.js`).
- **Consistent Liquid Glass pill when summoned in Overview (`themes/liquid-glass.json`).** Updated the built-in `Liquid Glass` preset to keep `overview-transparent-background: false` so summoning the auto-hidden Dock inside Overview or App Grid displays the same translucent glass capsule as on the desktop.

## [1.0.3] - 2026-12-08

### Added
- **Native Blur my Shell v75+/v78+ Liquid Glass dock support.** Upgraded `Dock` (`dock/dock.js`) from the legacy stub `_slider` object to a real `Clutter.Actor` hierarchy (`_slider: St.Bin` → `_dashBox: St.Widget` → `fake_dash: St.Widget` → `_background: DockBackground` with `.dash-background`) and switched `Dock` `offscreen_redirect` to `AUTOMATIC_FOR_OPACITY` so Blur my Shell v78's `DockSurface` and `DynamicPipeline` (`pipeline_liquid_glass` GPU optical refraction, Fresnel glare, and rounded pill clipping) attach natively to the Dock without stale frames.
- **Built-in Dock-only `Liquid Glass` theme preset (`themes/liquid-glass.json`).** Ships a clear translucent capsule preset (`customize-topbar: false`, `blur-background: true`, `border-radius: 6` / `32px`, `1px` specular white rim, frosted hover labels, and subtle inset top-edge specular highlight in `core/topbarStyleManager.js` and `dock/style.js`) while leaving the Top Panel untouched.

### Changed
- **Adaptive Blur my Shell integration (`dock/integrations.js`).** Detects native BMS v75+/v78+ `DockSurface` (`queue_discovery` / `try_blur`) to skip legacy `update_size` patching and manual `set_clip()` overrides while preserving full backwards compatibility for BMS v70–v74. Added GJS regression coverage (`T08b`, `T14`, `T21` in `tests/sa2_subsystems_check.js`) and 3-theme parity checks across `tools/check-settings.py`, `tools/package.sh`, `tests/sa3_static_audit.py`, and `tests/sa3_panel_and_prefs_check.js`.

## [1.0.2] - 2026-12-08

### Fixed
- **Window-backed app close `SIGABRT` crash eliminated (`WINDOW-BACKED-SIGABRT-01`).** Closing the last window of a window-backed application (`app.is_window_backed() === true`, no `.desktop` entry) transitions `Shell.App` to `STOPPED` with `app->running_state->windows == NULL` and emits `notify::state`. Calling `app.get_name()` unconditionally from `panel/dashPanel.js:_applyItemAccessibility()` triggered GNOME Shell's fatal C assertion `src/shell-app.c:182:window_backed_app_get_window: assertion failed: (app->running_state->windows)`, crashing the Wayland session (`SIGABRT`). Added `Compat.getSafeAppName(app)` in `compat.js` (checking `is_window_backed()`, `get_n_windows()`, `get_windows()`, and `state === RUNNING` before reading `get_name()`), wired it into `panel/dashPanel.js`, added defensive window-backed guards in `_onClicked()` and `_cycleOrActivateAppWindows()`, and added GJS regression assertions in `tests/compat_check.js` (`TC-CMP-10a/b/c`) and `tests/panel_signal_cleanup_check.js` (`TC-PNL-07`).
- **Headless smoke startup diagnostics improved.** `tools/smoke-shell.sh` now prints the last 60 lines of the headless log when `gnome-shell` exits before D-Bus Extensions readiness to simplify CI container debugging.

## [1.0.1] - 2026-12-07

### Fixed
- **Headless GNOME Shell shutdown `Gjs-CRITICAL` storm eliminated (`RUNTIME-DISPOSE-01`).** During GNOME Shell `51.2` teardown, `'destroy'` signal callbacks run after C `clutter_actor_dispose()` has already disposed child GObjects, so reading `actor.child` and calling `actor.get_children()` in `Compat.markActorTreeDestroying()` emitted `864` `Gjs-CRITICAL` errors across the 3-profile smoke matrix. `Compat.guardDashItemDestroy()` now pre-captures actor references while alive and only sets JS expando flags inside `'destroy'` handlers, `Compat.markActorTreeDestroying()` safely detects disposed GObjects without triggering GJS criticals (also wired in `dock/dock.js`), and `tests/destroy_guard_check.js` adds GJS regression tests verifying `0` `Gjs-CRITICAL` on disposed GObjects.
- **Non-English locale extension state detection fixed (`SMOKE-LOCALE-01`).** Under localized host environments such as `LANG=id_ID.UTF-8`, `gnome-extensions info` translated the `State:` label (for example `Keadaan:`), leaving `sed -n 's/^ *State: *//p'` empty in `tools/smoke-shell.sh` and `install.sh`. Both scripts now force `LC_ALL=C` for `gnome-extensions info`, and `install.sh` refactors archive resolution to parent-shell `ZIP_PATH` assignment so stdout logs never corrupt archive paths and `TMP_DIR` always cleans up on exit.
- **Standalone checkout and CI test portability fixed (`CI-PORTABILITY-01`).** `tests/sa3_panel_and_prefs_check.js` and `tests/sa3_static_audit.py` previously read `../../design-team-1/final/tokens/design_tokens.json` outside the repository root, failing with `ENOENT` in standalone clones and GitHub Actions. Both suites now load the shipped `themes/dark.json` and `themes/light.json` directly relative to the repository root.
- **Fedora 42 L5 headless smoke container runtime fixed (`CI-FEDORA-L5-01`).** The `headless-shell-smoke` job in `.github/workflows/ci.yml` previously omitted software OpenGL drivers under `--setopt=install_weak_deps=False` and lacked `XDG_RUNTIME_DIR` and `LIBGL_ALWAYS_SOFTWARE=1`, causing `gnome-shell --headless` to exit before startup. The Fedora 42 job now installs `mesa-dri-drivers` and `mesa-libEGL`, initializes a `0700` `XDG_RUNTIME_DIR` via `mktemp -d`, sets `LIBGL_ALWAYS_SOFTWARE=1`, and verifies dual-packer parity (`./tools/package.sh --verify-fallback`).

### Security
- **GitHub Actions supply-chain and runner hardening.** Pinned all `9/9` action references across `.github/workflows/ci.yml` and `.github/workflows/release.yml` to immutable 40-character commit SHAs (`actions/checkout`, `actions/setup-node`, `actions/upload-artifact`, `softprops/action-gh-release`), scoped top-level `permissions` to `contents: read` with job-level `contents: write` only on `verify-and-release`, added `persist-credentials: false` on every checkout, added bounded `timeout-minutes` (`10`-`20`) to every job, and added `.github/dependabot.yml` for weekly GitHub Actions and npm dependency updates.

### Changed
- **CI runner dependencies, bytecode hygiene, and suite documentation synchronized.** Added Ubuntu `gir1.2-freedesktop` and `gir1.2-pango-1.0` typelibs for GJS cairo unit tests, redirected `py_compile` output via `PYTHONPYCACHEPREFIX`, integrated `tests/sa3_static_audit.py` into CI, release workflow, and `tools/release.sh`, committed deterministic `package-lock.json`, and synchronized `8` GJS unit suite documentation (`141+` assertions) across `tools/run-unit-tests.sh`, `README.md`, and `CHANGELOG.md`.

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
  - 8 GJS native unit & regression test suites (`tests/*.js`, 141 baseline assertions) and GitHub Actions CI/Release workflows (`.github/workflows/{ci,release}.yml`).

### Fixed
- **P0-01 (Mutter 51.1 `SIGABRT`):** Unified `Compat.guardDashItemDestroy()` and `Compat.markActorTreeDestroying()` across Dock items, custom `DockItemContainer`, `DashPanel` items, `_showAppsIcon`, and `_dashContainer`, plus safe `_cleanupIcon(c, fromIconDestroy)`.
- **P0-02 (Command Injection & `/tmp`):** Replaced shell-interpolated `xdg-open` / file-explorer commands with `Gio.Subprocess` argv arrays; removed `apps/recents.js` and `/tmp/recents.txt`.
- **P0-03 (`MonitorsConfig` D-Bus Leak):** Added `MonitorsConfig.destroy()`, `disconnectSignal()`, `Gio.Cancellable`, and null-guards for headless `display-name` and clone mode.
- **P0-04 (`dash-in-panel` L269 Crash):** Fixed `this.app.activate()` `TypeError` during multi-window Overview clicks to use `item.child.app?.activate()`.
- **P0-05 / P0-07 (Reloads, Timers & Signal Leaks):** Removed destructive `_restart()` and blind 500 ms `DashButton` timeout; enforced per-item signal ownership (`connectObject(..., item)`), tracked bounce/`runOnce` handles, cleared `Timer._subscribers` on `shutdown()`, and tightened `_loTimer` to `100 ms`.
- **P0-08 (Third-Party Integrations):** Migrated Compiz Magic Lamp and Blur my Shell v70+ integration to `Compat.getDashBox()` and `Compat.getAppFromDashElement()`, fixed `lamp-app-animation` runtime toggling, and cleanly released hooks when `dock-enabled=false` while preserving `name='dashtodockContainer'` + `fake_dash`.
- **P0-10 / P1-04 (GNOME 46–51 Compat & Live Widgets):** Dynamic `GioUnix.DesktopAppInfo` loading, removal of deprecated `Clutter.Canvas`, `clock % 8` fix unlocking `Framed 4`, 4-style `Calendar`, `drawing.js` `Cogl.Color / 255` normalization, and `AutoHide` HiDPI quadratic pressure area `(40 * scale) ** 2`.
- **P0-11 (GPLv3 & Asset Hygiene):** Fixed corrupted upstream SPDX (`GPL-_queryDisplay2.0-or-later`) and non-SPDX `"GPLv3"`, removed all 14 raster `.png`/`.jpg` assets, upstream donation links, and `blur-my-shell@aunetx` domain leak; added verbatim canonical GNU GPLv3 `LICENSE` and `NOTICE`.
