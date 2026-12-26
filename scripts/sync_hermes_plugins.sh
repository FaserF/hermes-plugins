#!/usr/bin/env bash
set -euo pipefail

REPO_URL="${HERMES_PLUGINS_REPO_URL:-https://github.com/FaserF/hermes-plugins.git}"
BRANCH="${HERMES_PLUGINS_BRANCH:-main}"
CLONE_DIR="${HERMES_PLUGINS_CLONE_DIR:-/opt/hermes-plugins-src}"
TARGET_DIR="${HERMES_PLUGINS_TARGET_DIR:-/opt/data/plugins}"
PLUGINS_LIST="${HERMES_PLUGINS_LIST:-pgvector jarvis-fleet}"
SYNC_REPO_TEMPLATE_AGY_SUITE="${SYNC_REPO_TEMPLATE_AGY_SUITE:-true}"
REPO_TEMPLATE_REPO_URL="${REPO_TEMPLATE_REPO_URL:-https://github.com/FaserF/repo-template.git}"
REPO_TEMPLATE_BRANCH="${REPO_TEMPLATE_BRANCH:-main}"
REPO_TEMPLATE_CLONE_DIR="${REPO_TEMPLATE_CLONE_DIR:-/opt/repo-template-src}"
SYNC_AEGISBOT_PLATFORM="${SYNC_AEGISBOT_PLATFORM:-true}"
AEGISBOT_REPO_URL="${AEGISBOT_REPO_URL:-https://github.com/FaserF/AegisBot.git}"
AEGISBOT_BRANCH="${AEGISBOT_BRANCH:-main}"
AEGISBOT_CLONE_DIR="${AEGISBOT_CLONE_DIR:-/opt/aegisbot-src}"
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

changed=0
if [ "${prev_sha}" != "${new_sha}" ]; then
  changed=1
fi

sync_external_plugin() {
  local enabled="$1"
  local url="$2"
  local branch="$3"
  local clone_dir="$4"
  local subpath="$5"
  local dest_name="$6"
  if [ "${enabled}" != "true" ]; then
    return 0
  fi
  local p_sha=""
  if [ -d "${clone_dir}/.git" ]; then
    p_sha="$(git -C "${clone_dir}" rev-parse HEAD 2>/dev/null || true)"
    git -C "${clone_dir}" fetch --depth 1 origin "${branch}"
    git -C "${clone_dir}" checkout -q "${branch}"
    git -C "${clone_dir}" pull --ff-only origin "${branch}"
  else
    mkdir -p "$(dirname "${clone_dir}")"
    git clone --depth 1 --branch "${branch}" "${url}" "${clone_dir}"
  fi
  local n_sha
  n_sha="$(git -C "${clone_dir}" rev-parse HEAD)"
  local src="${clone_dir}/${subpath}"
  local dst="${TARGET_DIR}/${dest_name}"
  if [ -d "${src}" ]; then
    mkdir -p "${dst}"
    if command -v rsync >/dev/null 2>&1; then
      rsync -a --delete --exclude='__pycache__' --exclude='*.pyc' --exclude='*.bak*' --exclude='node_modules' --exclude='tests' "${src}/" "${dst}/"
    else
      find "${dst}" -mindepth 1 -maxdepth 4 ! -name '*.bak*' -exec rm -rf {} + 2>/dev/null || true
      cp -a "${src}/." "${dst}/"
    fi
    echo "synced: ${dest_name} -> ${dst} (${n_sha:0:8})"
    if [ "${p_sha}" != "${n_sha}" ]; then
      changed=1
    fi
  else
    echo "warning: external plugin source missing at ${src}" >&2
  fi
}

sync_external_plugin "${SYNC_REPO_TEMPLATE_AGY_SUITE}" "${REPO_TEMPLATE_REPO_URL}" "${REPO_TEMPLATE_BRANCH}" "${REPO_TEMPLATE_CLONE_DIR}" "packages/faserf-agy-suite" "faserf-agy-suite"
sync_external_plugin "${SYNC_AEGISBOT_PLATFORM}" "${AEGISBOT_REPO_URL}" "${AEGISBOT_BRANCH}" "${AEGISBOT_CLONE_DIR}" "hermes_plugin/aegisbot" "aegisbot-platform"

if [ "${changed}" -eq 0 ]; then
  echo "up-to-date: ${new_sha:0:8} (reload skipped)"
  exit 0
fi

echo "updated: ${prev_sha:-none} -> ${new_sha:0:8}"
if [ -n "${RELOAD_CMD}" ]; then
  echo "running reload hook..."
  bash -c "${RELOAD_CMD}"
fi
