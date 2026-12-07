/*
 * Dash2Panel Dock — ESLint 9 Flat Configuration (GJS ESM)
 *
 * Original work Copyright (C) 2022-2026 icedman (dash2dock-lite)
 * Modified 2026 by vxxuz for dash2panel-dock
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import js from '@eslint/js';

const GJS_GLOBALS = {
  global: 'readonly',
  imports: 'readonly',
  ARGV: 'readonly',
  console: 'readonly',
  log: 'readonly',
  logError: 'readonly',
  print: 'readonly',
  printerr: 'readonly',
  TextEncoder: 'readonly',
  TextDecoder: 'readonly',
};

const BASE_RESTRICTED_SYNTAX = [
  {
    selector:
      'MethodDefinition[key.name="_init"] > FunctionExpression[params.length=1] > BlockStatement[body.length=1] CallExpression[arguments.length=1][callee.object.type="Super"][callee.property.name="_init"] > Identifier:first-child',
    message: '_init() that only calls super._init() is unnecessary',
  },
  {
    selector:
      'MethodDefinition[key.name="_init"] > FunctionExpression[params.length=0] > BlockStatement[body.length=1] CallExpression[arguments.length=0][callee.object.type="Super"][callee.property.name="_init"]',
    message: '_init() that only calls super._init() is unnecessary',
  },
  {
    selector:
      'MemberExpression[object.name="imports"][property.name="misc"]',
    message:
      'Legacy imports.misc is forbidden in GNOME Shell 46-51 ESM; use ESM resource:/// imports',
  },
  {
    selector:
      'MemberExpression[object.name="imports"][property.name="mainloop"]',
    message:
      'Legacy imports.mainloop is forbidden; use GLib.timeout_add/idle_add with explicit GLib.Source.remove cleanup',
  },
];

const OVERVIEW_DASH_OWNER_GUARD = {
  selector:
    'CallExpression[callee.object.property.name="dash"][callee.property.name=/^(hide|show|setMaxSize)$/]',
  message:
    'Mutate Main.overview.dash only through core/overviewDashOwner.js to enforce single ownership',
};

export default [
  {
    ignores: ['build/**', 'dist/**', 'node_modules/**', 'tools/**'],
  },
  js.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: GJS_GLOBALS,
    },
    rules: {
      'no-undef': 'error',
      'no-unused-vars': [
        'error',
        {
          varsIgnorePattern: '^(_|unused)',
          argsIgnorePattern: '^(_|unused)',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
      'no-var': 'error',
      eqeqeq: ['error', 'smart'],
      'no-restricted-syntax': ['error', ...BASE_RESTRICTED_SYNTAX],
    },
  },
  {
    // Architectural guardrail: only core/overviewDashOwner.js & compat.js
    // may directly mutate Main.overview.dash visibility or size.
    files: ['**/*.js'],
    ignores: ['compat.js', 'core/overviewDashOwner.js', 'tests/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...BASE_RESTRICTED_SYNTAX,
        OVERVIEW_DASH_OWNER_GUARD,
      ],
    },
  },
  {
    files: ['tests/**/*.js'],
    rules: {
      'no-console': 'off',
    },
  },
];
