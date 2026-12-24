<!-- readme:header-start -->
<!-- ha-marketplace:exclude-start -->
<p align="center">
  <img src="https://opengraph.githubassets.com/1/FaserF/hermes-plugins" alt="hermes-plugins Banner" width="100%">
</p>
<!-- ha-marketplace:exclude-end -->

# hermes-plugins

<!-- ha-marketplace:exclude-start -->
[![CI](https://github.com/FaserF/hermes-plugins/actions/workflows/ci.yml/badge.svg)](https://github.com/FaserF/hermes-plugins/actions/workflows/ci.yml)
[![GitHub Release](https://img.shields.io/github/v/release/FaserF/hermes-plugins?style=flat-square)](https://github.com/FaserF/hermes-plugins/releases)
[![License](https://img.shields.io/github/license/FaserF/hermes-plugins.svg?style=flat-square)](LICENSE)
[![Hermes Agent](https://img.shields.io/badge/managed_by-Hermes_Fleet_AI-blue.svg)](https://github.com/apps/faserf-hermes-agent)
<!-- ha-marketplace:exclude-end -->

## 🧭 Quick Links

| | | | |
| :--- | :--- | :--- | :--- |
| [📖 Repository](https://github.com/FaserF/hermes-plugins) | [✨ Features](#-features) | [📦 Installation](#-installation) | [🐛 Issues](https://github.com/FaserF/hermes-plugins/issues) |
| [🛡️ Security](SECURITY.md) | [🤝 Contributing](#-contributing) | [❤️ Support](#-support-this-project) | [📄 License](#-license) |
<!-- readme:header-end -->

<!-- readme:auto-start -->

## 🏗️ Architecture Overview

Standardized FaserF `generic` repository.

- **Type:** `generic`
- **Repository:** `https://github.com/FaserF/hermes-plugins`
- **Detected API Endpoints:** 9 route(s) (`jarvis-fleet` dashboard API)

## 📋 Prerequisites

- Git

## 🚀 Quickstart

```bash
git clone https://github.com/FaserF/hermes-plugins.git
cd hermes-plugins
```

## ⚙️ Configuration

No extra runtime configuration keys detected — uses repository defaults.

## 🔌 Plugins & Endpoints

| Plugin | Path | Description |
| :--- | :--- | :--- |
| **PGVector Memory** | [`plugins/pgvector/`](plugins/pgvector/) | Hybrid PG19 `vector(384)` HNSW + German `tsvector`/`pg_trgm` RRF memory provider with tiered ONNX embeddings, feedback learning, folded recall HTML, and 30-day compaction |
| **Telegram Intelligence** | [`plugins/telegram-intelligence/`](plugins/telegram-intelligence/) | Canonical 10-topic SSoT router, semantic coalescing live cards, self-healing CI cards, silent auto-pin dashboards, Bot API 9.x HTML, and deduplicated audit worker |
| **Reply Footer** | [`plugins/reply-footer/`](plugins/reply-footer/) | Single-line HTML OmniRoute model, latency, and token footer compatible with Telegram `parse_mode="HTML"` |
| **Custom Commands** | [`plugins/custom-commands/`](plugins/custom-commands/) | Env-configured Telegram slash commands, Home Assistant bridge, live notification helpers, card/topic routing, and agent telemetry |
| **Jarvis Fleet** | [`plugins/jarvis-fleet/`](plugins/jarvis-fleet/) | Unified Webapp & Desktop fleet health, AGY quota, finance, GameSeerr, shop, news, and memory summary API |
| **OmniDesk** | [`plugins/omnidesk/`](plugins/omnidesk/) | Rust HID/keyboard/ambilight/tray daemon, firmware tools, and Windows 11 LampArray UMDF driver |
| **OpenWiki Hub** | [`plugins/openwiki-hub/`](plugins/openwiki-hub/) | Living repository wiki explorer & architecture visualizer web app |
| **Windows Automation** | [`plugins/windows-automation/`](plugins/windows-automation/) | Tasker-compatible Windows rule engine, Ad-Silence auto-mute, and unified permissions inspector |

### `jarvis-fleet` HTTP Routes

- `GET /health` — Plugin health & version
- `GET /overview` — Service availability probes (Hermes API, Hub, OmniRoute, MCPHub, Home Assistant)
- `GET /fleet/nodes` — Compute node health telemetry (env-configured)
- `GET /agy/overview` — Cached AGY quota & rotation overview
- `GET /finance/summary` — Proxied portfolio & cashflow summary
- `GET /games/discover` — Steam featured categories discovery
- `GET /shop/status` — Digital Shop Studio operational mode
- `GET /news/summary` — Personalized news feed summary
- `GET /memory/status` — Hermes memory & knowledge graph counts

### `windows-automation` HTTP Routes

- `GET /health` — Plugin health & version
- `GET /rules` — List persisted Windows automation rules and mute state
- `POST /rules/toggle` — Toggle a rule by `rule_id`
- `POST /rules/run` — Execute a rule's actions on demand
- `GET /permissions` — Win32 input, audio, startup tray, OmniDesk HID, battery saver, and approval gate snapshot

## 🔄 Auto-Update Sync Script

Use [`scripts/sync_hermes_plugins.sh`](scripts/sync_hermes_plugins.sh) to pull and sync the configured plugin list into your Hermes plugins directory (idempotent; runs `HERMES_RELOAD_CMD` only when the Git `HEAD` SHA changes):

```bash
HERMES_PLUGINS_TARGET_DIR=/opt/data/plugins \
HERMES_PLUGINS_LIST="pgvector telegram-intelligence reply-footer custom-commands jarvis-fleet" \
HERMES_RELOAD_CMD="s6-svc -r /run/service/main-hermes" \
bash scripts/sync_hermes_plugins.sh
```

All personal IDs, topic thread IDs, and service endpoints are strictly loaded from environment variables or `config.yaml` (`HERMES_TOPIC_IDS_JSON`, `TELEGRAM_ALLOWED_USER_ID`, `HASS_URL`, `ONNX_EMBED_URL`).

## 📚 Documentation

- Plugin manifests (`plugin.yaml`) document provided hooks, tools, and dashboard APIs inside each plugin directory.
- Shared vector, Telegram Bot API 9.x, and topic contracts come from [`faserf-ai-core`](https://github.com/FaserF/repo-template).

## 🔗 Automatic FaserF Ecosystem Connectors

| Connector | Protocol | Integration |
| :--- | :--- | :--- |
| **FaserF Repo Template** | `github-actions` | Standardized CI, releases, security scanning & parity checks |

## 🛠️ Troubleshooting

- Check application / Home Assistant logs with `debug` logging enabled.
- Verify `/api/health` returns `200 OK` (for services/add-ons with a web backend).
- Open an issue at `https://github.com/FaserF/hermes-plugins/issues` with redacted diagnostics.

<!-- readme:auto-end -->

<!-- readme:install-start -->
## 📦 Installation

```bash
git clone https://github.com/FaserF/hermes-plugins.git
cd hermes-plugins
```
<!-- readme:install-end -->

<!-- readme:support-start -->
## ❤️ Support This Project

> I maintain this project in my **free time** — bug hunting, new features, and testing on real hardware. Every donation helps keep open-source projects independent and 100% free.

<div align="center">

[![GitHub Sponsors](https://img.shields.io/badge/Sponsor%20on-GitHub-%23EA4AAA?style=for-the-badge&logo=github-sponsors&logoColor=white)](https://github.com/sponsors/FaserF)&nbsp;&nbsp;
[![PayPal](https://img.shields.io/badge/Donate%20via-PayPal-%2300457C?style=for-the-badge&logo=paypal&logoColor=white)](https://paypal.me/FaserF)

</div>

More sponsorship options: [https://github.com/sponsors/FaserF](https://github.com/sponsors/FaserF)
<!-- readme:support-end -->

<!-- readme:footer-start -->
## 🤖 Autonomous Agent Commands

Interact with `faserf-hermes-agent[bot]` in issues and pull requests:

- `@faserf-hermes-agent review` — Request an on-demand automated code review.
- `@faserf-hermes-agent resolve` — Request autonomous investigation and bugfix PR generation.
- `@faserf-hermes-agent help` — Display supported commands and capabilities.

## 🤝 Contributing

Contributions, issues, and feature requests are welcome via the [issues page](https://github.com/FaserF/hermes-plugins/issues).

## 📄 License

Distributed under the [MIT License](LICENSE).
<!-- readme:footer-end -->
