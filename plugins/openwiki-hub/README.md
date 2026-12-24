# AetherCode Wiki Hub (`openwiki-hub`)

AetherCode Wiki provides autonomous living architecture documentation, force-directed topological knowledge graphs, and real-time AST/vector code claims for repositories in the Jarvis ecosystem.

## Subsystem Architecture
- **Location:** `apps/openwiki-hub/`
- **Port:** `8095`
- **Upstream Gateway:** configurable via environment variable (see `src/config.js`)
- **Core Files:**
  - [`server.js`](file:///c:/Users/fabia/GitHub/Jarvis/apps/openwiki-hub/server.js): HTTP server, REST & SSE endpoints, Telegram HMAC authentication, OmniRoute synthesis, dynamic step-tracker, and visualizer rendering.
  - [`seed.js`](file:///c:/Users/fabia/GitHub/Jarvis/apps/openwiki-hub/seed.js): Database initialization and default repository seeding (`wiki_repos`, `wiki_pages`).
  - [`Dockerfile`](file:///c:/Users/fabia/GitHub/Jarvis/apps/openwiki-hub/Dockerfile): Alpine Node.js 22 runtime with native OpenWiki CLI.
  - [`package.json`](file:///c:/Users/fabia/GitHub/Jarvis/apps/openwiki-hub/package.json): ESM package configuration and dependencies (`openwiki`, `pg`).

## Features
- **Dynamic Step Tracker:** Real-time generation progress (0-100%) with 5 distinct phases and vector-learned ETA.
- **Telegram Auth & Rights Sync:** Synced directly with Jarvis Hub / Hermes user permissions (`TELEGRAM_ALLOWED_USER_ID`).
- **Interactive Knowledge Graph:** Obsidian-style force-directed graph with automatic initial node selection and instant Mermaid diagram rendering.
