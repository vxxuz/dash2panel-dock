# Dash2Panel Dock — Canonical Build, Verification & Packaging Makefile
# Copyright (C) 2026 vxxuz (derived in part from dash2dock-lite by icedman)
# SPDX-License-Identifier: GPL-3.0-or-later

SHELL := /usr/bin/env bash
.SHELLFLAGS := -euo pipefail -c

UUID := dash2panel-dock@vxxuz.github.com
EXT_DIR := $(or $(XDG_DATA_HOME),$(HOME)/.local/share)/gnome-shell/extensions/$(UUID)
DIST_DIR := dist
RUNTIME_DIR ?= $(or $(XDG_RUNTIME_DIR),/run/user/$(shell id -u))
DISABLE_EXT_FLAG := $(RUNTIME_DIR)/gnome-shell-disable-extensions
VERSION ?=

.PHONY: all build install install-zip uninstall package pack package-check clean \
	check xml-lint check-settings check-license lint test-unit test smoke \
	check-all prefs

all: build check xml-lint check-settings check-license test-unit

build:
	glib-compile-schemas --strict --targetdir=schemas schemas

package: build
	./tools/package.sh $(VERSION)

pack: package

package-check: build
	./tools/package.sh --dry-run $(VERSION)
	./tools/package.sh --verify-fallback $(VERSION)

install: package
	gnome-extensions install --force "$(DIST_DIR)/$(UUID).shell-extension.zip"
	@echo "Installed $(UUID) -> $(EXT_DIR)"

install-zip:
	@test -f "$(DIST_DIR)/$(UUID).shell-extension.zip" || { \
		echo "error: run 'make package' first" >&2; exit 1; }
	gnome-extensions install --force "$(DIST_DIR)/$(UUID).shell-extension.zip"

uninstall:
	-gnome-extensions disable "$(UUID)" 2>/dev/null || true
	rm -rf "$(EXT_DIR)"

clean:
	rm -rf build "$(DIST_DIR)" schemas/gschemas.compiled

# Layer 1a: Fast ESM syntax check (shipped runtime JS + tests)
check:
	find . \( -path ./node_modules -o -path ./build -o -path ./dist -o -path ./tools -o -path ./.git \) -prune \
		-o -name '*.js' -type f -print0 \
		| xargs -0 -n1 node --experimental-default-type=module --check
	@echo "check: OK"

# Layer 1b: XML validation (.gschema.xml & pure-vector .svg icons)
xml-lint:
	find schemas icons -type f \( -name '*.gschema.xml' -o -name '*.svg' \) -print0 \
		| xargs -0 -n1 xmllint --noout
	@echo "xml-lint: OK"

# Layer 1c: 4-way GSettings consistency check (117 keys)
check-settings:
	python3 tools/check-settings.py

# Layer 1d: GPLv3 SPDX, canonical LICENSE SHA-256, zero-PNG & zero-donation gate
check-license:
	python3 tools/check-license.py

# Layer 2: ESLint 9 flat config (zero error)
lint:
	npx --no-install eslint .

# Layer 3: 8 GJS native unit & regression test suites
test-unit:
	./tools/run-unit-tests.sh

test: test-unit

# Layer 5: Headless GNOME Shell 3-profile smoke & strict leak test
smoke: install
	rm -f "$(DISABLE_EXT_FLAG)"
	D2PD_SMOKE_STRICT_LEAKS=1 ./tools/smoke-shell.sh --all-profiles 5

check-all: build check xml-lint check-settings check-license lint test-unit package-check

prefs:
	gnome-extensions prefs "$(UUID)"
