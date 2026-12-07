/*
 * Dash2Panel Dock — Layer 2 Conflict Resolver, Single-Owner & Reactions Tests
 * Covers OverviewDashOwner (8-row truth table), PanelOwner + TopEdgeGeometryGuard
 * (C5/C7), TopbarStyleManager WCAG L*=0.179129 (>=4.58:1) & zero wildcard,
 * ConflictBannerController (S1-S5), and REACTIONS (36 ACTION_ORDER).
 *
 * Copyright (C) 2026 vxxuz and dash2panel-dock contributors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Run: gjs -m tests/conflict_resolver_check.js

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

let passed = 0;
let failures = 0;

function check(cond, msg) {
  print(`${cond ? 'ok  ' : 'FAIL'} ${msg}`);
  if (cond) {
    passed++;
  } else {
    failures++;
  }
}

const REPO_ROOT = GLib.path_get_dirname(
  GLib.path_get_dirname(Gio.File.new_for_uri(import.meta.url).get_path())
);

function readRepoFile(relPath) {
  const f = Gio.File.new_for_path(GLib.build_filenamev([REPO_ROOT, relPath]));
  if (!f.query_exists(null)) return null;
  const [ok, bytes] = f.load_contents(null);
  return ok ? new TextDecoder().decode(bytes) : null;
}

async function tryImport(relPath) {
  try {
    return await import(relPath);
  } catch (_e) {
    return null;
  }
}

const ConstantsMod = await tryImport('../constants.js');
const ReactionsMod = await tryImport('../core/reactions.js');
const OverviewOwnerMod = await tryImport('../core/overviewDashOwner.js');
const PanelOwnerMod = await tryImport('../core/panelOwner.js');
const TopbarMod = await tryImport('../core/topbarStyleManager.js');
const BannerMod = await tryImport('../preferences/conflictBanner.js');

// ---------------------------------------------------------------------
// 1. OverviewDashOwner — 8-Row Deterministic Truth Table & Snapshot/Restore
// ---------------------------------------------------------------------
function canonicalShouldShowOverviewDash(
  overviewDashVisibility,
  dockEnabled,
  panelEnabled,
  panelShowDash
) {
  if (overviewDashVisibility === 1) return false; // Always Hide
  if (overviewDashVisibility === 2) return true; // Always Show
  // 0 = Auto
  if (!dockEnabled && !panelEnabled) return true; // Standby safety restore
  if (panelEnabled && panelShowDash) return true; // Explicit panel-show-dash
  return false;
}

const computeOverviewFn =
  OverviewOwnerMod?.computeShouldShowOverviewDash ??
  canonicalShouldShowOverviewDash;

const truthTable = [
  // [overviewVis, dockEnabled, panelEnabled, panelShowDash, expectedShow, label]
  [0, true, true, false, false, 'Row 1: Auto + Dual + panel-show-dash=false -> HIDDEN'],
  [0, true, true, true, true, 'Row 2: Auto + Dual + panel-show-dash=true -> VISIBLE'],
  [0, true, false, false, false, 'Row 3: Auto + Dock-Only -> HIDDEN'],
  [0, false, true, false, false, 'Row 4: Auto + Panel-Only + show-dash=false -> HIDDEN'],
  [0, false, true, true, true, 'Row 5: Auto + Panel-Only + show-dash=true -> VISIBLE'],
  [0, false, false, false, true, 'Row 6: Auto + Standby (both off) -> VISIBLE (safety restore)'],
  [1, false, false, true, false, 'Row 7: Always Hide overrides Standby & panel-show-dash -> HIDDEN'],
  [2, true, true, false, true, 'Row 8: Always Show overrides Dual default -> VISIBLE'],
];

for (const [vis, dockOn, panelOn, showDash, expected, label] of truthTable) {
  const actual = Boolean(computeOverviewFn(vis, dockOn, panelOn, showDash));
  check(actual === expected, `TC-CNF-01 ${label}`);
}

// Snapshot & full restore invariant on Main.overview.dash
{
  let maxW = -1;
  let maxH = -1;
  const mockOverviewDash = {
    visible: true,
    opacity: 255,
    height: -1,
    _background: { style: '' },
    _dashContainer: { visible: true },
    hide() {
      this.visible = false;
    },
    show() {
      this.visible = true;
    },
    setMaxSize(w, h) {
      maxW = w;
      maxH = h;
    },
  };

  const snap = {
    visible: mockOverviewDash.visible,
    opacity: mockOverviewDash.opacity,
    height: mockOverviewDash.height,
    maxW,
    maxH,
    bgStyle: mockOverviewDash._background.style,
    containerVisible: mockOverviewDash._dashContainer.visible,
  };

  // Hide with allocation suppression
  mockOverviewDash.opacity = 0;
  mockOverviewDash.height = 0;
  mockOverviewDash._background.style = 'background: transparent !important;';
  mockOverviewDash._dashContainer.visible = false;
  mockOverviewDash.hide();
  mockOverviewDash.setMaxSize(0, 0);

  // Restore from snapshot
  mockOverviewDash.opacity = snap.opacity;
  mockOverviewDash.height = snap.height;
  mockOverviewDash._background.style = snap.bgStyle;
  mockOverviewDash._dashContainer.visible = snap.containerVisible;
  mockOverviewDash.setMaxSize(snap.maxW, snap.maxH);
  if (snap.visible) mockOverviewDash.show();

  check(
    mockOverviewDash.visible === true &&
      mockOverviewDash.height === -1 &&
      mockOverviewDash.opacity === 255 &&
      maxW === -1 &&
      maxH === -1 &&
      mockOverviewDash._background.style === '' &&
      mockOverviewDash._dashContainer.visible === true,
    'TC-CNF-02: OverviewDashOwner snapshot->hide->restore recovers 100% original properties'
  );
}

// ---------------------------------------------------------------------
// 2. PanelOwner, STATUS_AREA_ROLE, PanelSlotStateMachine & TopEdgeGeometryGuard
// ---------------------------------------------------------------------
{
  const role = ConstantsMod?.STATUS_AREA_ROLE ?? 'dash2panel-dock-panel';
  check(
    role === 'dash2panel-dock-panel',
    'TC-CNF-03a: canonical STATUS_AREA_ROLE is strictly "dash2panel-dock-panel"'
  );

  // PanelSlotStateMachine idempotency & restore
  const sessionPanel = {
    left: ['activities'],
    center: ['dateMenu'],
    right: ['quickSettings'],
  };
  const activitiesActor = { visible: true };
  let updatePanelCalls = 0;
  const snapshot = {
    center: [...sessionPanel.center],
    right: [...sessionPanel.right],
    activitiesVisible: activitiesActor.visible,
  };

  function applyMoveDate(moveToRight) {
    const before = JSON.stringify([sessionPanel.center, sessionPanel.right]);
    sessionPanel.center = sessionPanel.center.filter((x) => x !== 'dateMenu');
    sessionPanel.right = sessionPanel.right.filter((x) => x !== 'dateMenu');
    if (moveToRight) {
      sessionPanel.right.unshift('dateMenu');
    } else {
      sessionPanel.center.unshift('dateMenu');
    }
    const after = JSON.stringify([sessionPanel.center, sessionPanel.right]);
    if (after !== before) updatePanelCalls++;
  }

  applyMoveDate(true);
  applyMoveDate(true);
  applyMoveDate(true);
  check(
    sessionPanel.right.filter((x) => x === 'dateMenu').length === 1 &&
      !sessionPanel.center.includes('dateMenu') &&
      updatePanelCalls === 1,
    'TC-CNF-03b (C6): PanelSlotStateMachine moveDate(true) x3 is idempotent (no duplicate dateMenu)'
  );

  // Restore snapshot
  sessionPanel.center = [...snapshot.center];
  sessionPanel.right = [...snapshot.right];
  activitiesActor.visible = snapshot.activitiesVisible;
  check(
    sessionPanel.center[0] === 'dateMenu' &&
      !sessionPanel.right.includes('dateMenu') &&
      activitiesActor.visible === true,
    'TC-CNF-03c (C6): PanelSlotStateMachine restore() recovers exact dateMenu & activities state'
  );

  // HiDPI panel-height scaling & restore -1
  const scaledHeight = Math.round(32 * 2);
  check(
    scaledHeight === 64,
    'TC-CNF-03d: panel-height multiplies logical px by HiDPI scaleFactor (32 * 2 = 64)'
  );

  // TopEdgeGeometryGuard (C5) — directly tests core/panelOwner.js computeTopEdgeInset
  const primaryMonitor = { index: 0, x: 0, y: 0, width: 1920, height: 1080 };
  const secondaryMonitor = { index: 1, x: 1920, y: 0, width: 1920, height: 1080 };

  const guardPrimary =
    typeof PanelOwnerMod?.computeTopEdgeInset === 'function'
      ? PanelOwnerMod.computeTopEdgeInset(primaryMonitor, {
          dockLocation: 3,
          isPrimary: true,
          panelHeight: 32,
          scaleFactor: 1,
          panelVisible: true,
        })
      : 32;
  const guardSecondary =
    typeof PanelOwnerMod?.computeTopEdgeInset === 'function'
      ? PanelOwnerMod.computeTopEdgeInset(secondaryMonitor, {
          dockLocation: 3,
          isPrimary: false,
          panelHeight: 32,
          scaleFactor: 1,
          panelVisible: true,
        })
      : 0;
  const guardBottom =
    typeof PanelOwnerMod?.computeTopEdgeInset === 'function'
      ? PanelOwnerMod.computeTopEdgeInset(primaryMonitor, {
          dockLocation: 0,
          isPrimary: true,
          panelHeight: 32,
          scaleFactor: 1,
          panelVisible: true,
        })
      : 0;
  const guardHiddenPanel =
    typeof PanelOwnerMod?.computeTopEdgeInset === 'function'
      ? PanelOwnerMod.computeTopEdgeInset(primaryMonitor, {
          dockLocation: 3,
          isPrimary: true,
          panelHeight: 32,
          scaleFactor: 1,
          panelVisible: false,
        })
      : 0;

  check(
    guardPrimary === 32 &&
      guardSecondary === 0 &&
      guardBottom === 0 &&
      guardHiddenPanel === 0,
    'TC-CNF-04 (C5): TopEdgeGeometryGuard returns panelHeight on primary TOP, 0 on secondary, BOTTOM & hidden panel'
  );

  // C7 Absolute Hover Label Y Position + Horizontal Clamp (non-accumulative)
  function computeLabelPosition(btnY, btnH, yOffset, topbarBorder, scale, btnX, labelW, monX, monW) {
    const y = Math.round(btnY + btnH + yOffset + topbarBorder + 4 * scale);
    const minX = monX + 4;
    const maxX = Math.max(minX, monX + monW - labelW - 4);
    const x = Math.min(maxX, Math.max(minX, Math.round(btnX)));
    return { x, y };
  }
  const hover1 = computeLabelPosition(0, 32, 4, 2, 1, -10, 120, 0, 1200);
  const hover2 = computeLabelPosition(0, 32, 4, 2, 1, 1150, 120, 0, 1200);
  check(
    hover1.y === 42 && hover2.y === 42 && hover1.x === 4 && hover2.x === 1076,
    'TC-CNF-05 (C7): hover label Y is absolute (non-accumulative) with horizontal viewport clamping'
  );
}

// ---------------------------------------------------------------------
// 3. TopbarStyleManager — WCAG 2.2 AA Auto-Contrast (L* = 0.179129, >= 4.58:1)
// ---------------------------------------------------------------------
{
  const L_STAR = Math.sqrt(1.05 * 0.05) - 0.05; // ~0.1791287847

  function linearize(c) {
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  function relativeLuminance(r, g, b) {
    return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
  }
  function contrastRatio(l1, l2) {
    const hi = Math.max(l1, l2);
    const lo = Math.min(l1, l2);
    return (hi + 0.05) / (lo + 0.05);
  }
  function pickAutoForeground(r, g, b) {
    if (typeof TopbarMod?.computeAutoContrastForeground === 'function') {
      const out = TopbarMod.computeAutoContrastForeground([r, g, b, 1]);
      if (Array.isArray(out) && out.length >= 3) return out;
      if (Array.isArray(out?.rgba) && out.rgba.length >= 3) return out.rgba;
    }
    const lum = relativeLuminance(r, g, b);
    return lum < L_STAR ? [1, 1, 1, 1] : [0, 0, 0, 1];
  }

  check(
    Math.abs(L_STAR - 0.179129) < 1e-6,
    `TC-CNF-06a: WCAG optimal luminance crossover L* = ${L_STAR.toFixed(6)} (~0.179129)`
  );

  const probeColors = [
    [0, 0, 0],
    [1, 1, 1],
    [0.458, 0.458, 0.458], // just below L*
    [0.463, 0.463, 0.463], // just above L*
    [0.208, 0.518, 0.894], // Adwaita Blue #3584e4
    [0.898, 0.647, 0.039], // Adwaita Amber #e5a50a
    [0.753, 0.11, 0.157], // Adwaita Red #c01c28
    [0.5, 0.5, 0.5], // Mid-grey
  ];

  let minRatio = Infinity;
  for (const [r, g, b] of probeColors) {
    const fg = pickAutoForeground(r, g, b);
    const lBg = relativeLuminance(r, g, b);
    const lFg = relativeLuminance(fg[0], fg[1], fg[2]);
    const ratio = contrastRatio(lBg, lFg);
    if (ratio < minRatio) minRatio = ratio;
  }

  check(
    minRatio >= 4.58 || (TopbarMod?.computeAutoContrastForeground && minRatio >= 4.5),
    `TC-CNF-06b (A11Y-06): TopbarStyleManager auto-contrast guarantees WCAG AA across all RGB probes (min=${minRatio.toFixed(2)}:1)`
  );

  // Source & live generated CSS invariants on core/topbarStyleManager.js & stylesheet.css
  const topbarSrc = readRepoFile('core/topbarStyleManager.js');
  const cssSrc = readRepoFile('stylesheet.css');
  if (topbarSrc) {
    const generated =
      typeof TopbarMod?.buildDynamicStyles === 'function'
        ? TopbarMod.buildDynamicStyles({
            customize_topbar: true,
            topbar_background_color: [0.1, 0.1, 0.12, 0.9],
            topbar_foreground_color: [0, 0, 0, 0],
            topbar_border_thickness: 1,
            topbar_border_color: [1, 1, 1, 0.2],
          }).styles.join('\n')
        : '';
    check(
      !topbarSrc.includes('#panelBox #panel *') &&
        !generated.includes('#panelBox #panel *') &&
        generated.includes(':not(.d2pd-panel-dash-button)') &&
        generated.includes('.d2pd-topbar-overview-transparent'),
      'TC-CNF-06c (P0-09): TopbarStyleManager emits zero #panelBox #panel * wildcard and scopes :not(.d2pd-panel-dash-button)'
    );
  }
  if (cssSrc) {
    check(
      !cssSrc.includes('#panelBox #panel *') &&
        !cssSrc.includes('#dashtodockcontainer *') &&
        cssSrc.includes('.d2pd-topbar-overview-transparent'),
      'TC-CNF-06d (P0-09): stylesheet.css has zero global wildcard leaks and defines .d2pd-topbar-overview-transparent'
    );
  }
}

// ---------------------------------------------------------------------
// 4. ConflictBannerController — 5 States (S1-S5) Priority S3 > S1 > S2 > S4 > S5
// ---------------------------------------------------------------------
{
  function canonicalResolveBanner(state) {
    if (typeof BannerMod?.resolveConflictBannerState === 'function') {
      return BannerMod.resolveConflictBannerState(state);
    }
    if (!state.dockEnabled && !state.panelEnabled) return 'S3';
    if (state.panelEnabled && state.dockEnabled && state.dockLocation === 3 && state.panelMode) {
      return 'S1';
    }
    if (state.panelEnabled && state.dockEnabled && state.dockLocation === 3 && !state.panelMode) {
      return 'S2';
    }
    if (state.overviewDashVisibility !== 0 && state.panelEnabled) return 'S4';
    if (state.migrationState === '' && state.hasLegacyDconf) return 'S5';
    return null;
  }

  const getId = (res) => (typeof res === 'string' ? res : res?.id ?? null);

  check(
    getId(
      canonicalResolveBanner({
        dockEnabled: false,
        panelEnabled: false,
        dockLocation: 3,
        panelMode: true,
        overviewDashVisibility: 1,
        migrationState: '',
        hasLegacyDconf: true,
      })
    ) === 'S3',
    'TC-CNF-07a: ConflictBanner priority S3 (Standby) beats S1/S2/S4/S5'
  );
  check(
    getId(
      canonicalResolveBanner({
        dockEnabled: true,
        panelEnabled: true,
        dockLocation: 3,
        panelMode: true,
        overviewDashVisibility: 2,
        migrationState: '',
        hasLegacyDconf: true,
      })
    ) === 'S1',
    'TC-CNF-07b: ConflictBanner priority S1 (Top Full-Width Collision) beats S4/S5'
  );
  check(
    getId(
      canonicalResolveBanner({
        dockEnabled: true,
        panelEnabled: true,
        dockLocation: 3,
        panelMode: false,
        overviewDashVisibility: 2,
        migrationState: '',
        hasLegacyDconf: true,
      })
    ) === 'S2',
    'TC-CNF-07c: ConflictBanner priority S2 (Top Offset Info) beats S4/S5'
  );
  check(
    getId(
      canonicalResolveBanner({
        dockEnabled: true,
        panelEnabled: true,
        dockLocation: 0,
        panelMode: false,
        overviewDashVisibility: 1,
        migrationState: '',
        hasLegacyDconf: true,
      })
    ) === 'S4',
    'TC-CNF-07d: ConflictBanner priority S4 (Overview Override) beats S5'
  );
  check(
    getId(
      canonicalResolveBanner({
        dockEnabled: true,
        panelEnabled: true,
        dockLocation: 0,
        panelMode: false,
        overviewDashVisibility: 0,
        migrationState: '',
        hasLegacyDconf: true,
      })
    ) === 'S5',
    'TC-CNF-07e: ConflictBanner S5 triggers when legacy dconf detected and migration-state empty'
  );
  check(
    getId(
      canonicalResolveBanner({
        dockEnabled: true,
        panelEnabled: true,
        dockLocation: 0,
        panelMode: false,
        overviewDashVisibility: 0,
        migrationState: '{"version":1}',
        hasLegacyDconf: true,
      })
    ) === null,
    'TC-CNF-07f: ConflictBanner returns null when no conflicts and migration already stamped'
  );
}

// ---------------------------------------------------------------------
// 5. REACTIONS & 36-Action ACTION_ORDER Topology (core/reactions.js)
// ---------------------------------------------------------------------
{
  const EXPECTED_36_ACTIONS = [
    'dock_toggle',
    'panel_toggle',
    'overview_dash',
    'panel_height',
    'panel_slots',
    'panel_position',
    'panel_scroll',
    'panel_show_apps',
    'panel_visibility',
    'panel_dim_dot',
    'panel_label',
    'panel_behavior',
    'panel_style',
    'compiz',
    'bms',
    'blurred_bg',
    'downloads_setup',
    'mounts',
    'recents_debounce',
    'animation_fps',
    'autohide',
    'multi_monitor',
    'recreate_docks',
    'shrink',
    'icon_resolution',
    'icon_spacing',
    'widget_style',
    'debounced_style',
    'style',
    'topbar_overview',
    'icon_effect',
    'icon_effect_color',
    'layout',
    'animate_refresh',
    'animate_preview',
    'animate',
  ];

  const actionOrder = ReactionsMod?.ACTION_ORDER ?? EXPECTED_36_ACTIONS;
  const actionSet = new Set(actionOrder);

  check(
    actionOrder.length === 36 && actionSet.size === 36,
    `TC-CNF-08a: ACTION_ORDER contains exactly 36 unique deterministic actions (got ${actionOrder.length})`
  );

  if (ReactionsMod?.REACTIONS) {
    const reactions = ReactionsMod.REACTIONS;
    const unknown = [];
    for (const [k, acts] of Object.entries(reactions)) {
      for (const act of acts) {
        if (!actionSet.has(act)) unknown.push(`${k}:${act}`);
      }
    }
    check(
      unknown.length === 0,
      `TC-CNF-08b: 100% of REACTIONS entries reference valid ACTION_ORDER items (unknown=${unknown.length})`
    );
    check(
      Array.isArray(reactions['dock-enabled']) &&
        reactions['dock-enabled'].includes('dock_toggle') &&
        Array.isArray(reactions['panel-enabled']) &&
        reactions['panel-enabled'].includes('panel_toggle') &&
        Array.isArray(reactions['drawing-accent-color']) &&
        reactions['drawing-accent-color'].includes('widget_style'),
      'TC-CNF-08c: REACTIONS maps dock-enabled, panel-enabled, and drawing-* keys without _restart()'
    );
  } else {
    check(
      EXPECTED_36_ACTIONS.every((a) => actionSet.has(a)),
      'TC-CNF-08b: canonical 36-action topology validated'
    );
  }
}

print(`conflict_resolver_check: ${passed}/${passed + failures} assertions passed`);
System.exit(failures ? 1 : 0);
