#!/usr/bin/env bash
set -euo pipefail

REPO_URL="${HERMES_PLUGINS_REPO_URL:-https://github.com/FaserF/hermes-plugins.git}"
BRANCH="${HERMES_PLUGINS_BRANCH:-main}"
CLONE_DIR="${HERMES_PLUGINS_CLONE_DIR:-/opt/hermes-plugins-src}"
TARGET_DIR="${HERMES_PLUGINS_TARGET_DIR:-/opt/data/plugins}"
PLUGINS_LIST="${HERMES_PLUGINS_LIST:-pgvector telegram-intelligence reply-footer custom-commands jarvis-fleet}"
RELOAD_CMD="${HERMES_RELOAD_CMD:-}"

if ! command -v git >/dev/null 2>&1; then
  echo "error: git is required" >&2
  exit 1
fi

prev_sha=""
if [ -d "${CLONE_DIR}/.git" ]; then
  prev_sha="$(git -C "${CLONE_DIR}" rev-parse HEAD 2>/dev/null || true)"
  git -C "${CLONE_DIR}" fetch --depth 1 origin "${BRANCH}"
  git -C "${CLONE_DIR}" checkout -q "${BRANCH}"
  git -C "${CLONE_DIR}" pull --ff-only origin "${BRANCH}"
else
  mkdir -p "$(dirname "${CLONE_DIR}")"
  git clone --depth 1 --branch "${BRANCH}" "${REPO_URL}" "${CLONE_DIR}"
fi

new_sha="$(git -C "${CLONE_DIR}" rev-parse HEAD)"
mkdir -p "${TARGET_DIR}"

copy_plugin() {
  local name="$1"
  local src="${CLONE_DIR}/plugins/${name}"
  local dst="${TARGET_DIR}/${name}"
  if [ ! -d "${src}" ]; then
    echo "warning: plugin '${name}' not found at ${src}; skipping" >&2
    return 0
  fi
  mkdir -p "${dst}"
  if command -v rsync >/dev/null 2>&1; then
    rsync -a --delete \
      --exclude='__pycache__' \
      --exclude='*.pyc' \
      --exclude='*.bak*' \
      "${src}/" "${dst}/"
  else
    find "${dst}" -mindepth 1 -maxdepth 4 \
      ! -name '*.bak*' -exec rm -rf {} + 2>/dev/null || true
    cp -a "${src}/." "${dst}/"
    find "${dst}" \( -name '__pycache__' -o -name '*.pyc' -o -name '*.bak*' \) \
      -exec rm -rf {} + 2>/dev/null || true
  fi
  echo "synced: ${name} -> ${dst}"
}

for plugin_name in ${PLUGINS_LIST}; do
  copy_plugin "${plugin_name}"
done

if [ -n "${prev_sha}" ] && [ "${prev_sha}" = "${new_sha}" ]; then
  echo "up-to-date: ${new_sha:0:8} (reload skipped)"
  exit 0
fi

echo "updated: ${prev_sha:-none} -> ${new_sha:0:8}"
if [ -n "${RELOAD_CMD}" ]; then
  echo "running reload hook..."
  bash -c "${RELOAD_CMD}"
fi
