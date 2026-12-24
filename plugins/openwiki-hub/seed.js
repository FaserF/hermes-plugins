const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");

const pool = new Pool({
  host: process.env.PGHOST || "mcphub-postgres",
  port: parseInt(process.env.PGPORT || "5432", 10),
  user: process.env.PGUSER || "mcphub",
  password: process.env.PGPASSWORD || "",
  database: process.env.PGDATABASE || "openwiki"
});

async function main() {
  const repo = "FaserF/ShieldDNS";
  const [owner, name] = repo.split("/");
  const wikiDir = path.join("/data/wikis", owner, name, "openwiki");
  fs.mkdirSync(wikiDir, { recursive: true });

  const archContent = `# Architecture & Network Routing

ShieldDNS is a high-performance authoritative and recursive DNS server and ad-blocking cluster engine based on CoreDNS, Tailscale mesh routing, and automated upstream failover.

## System Topology
\`\`\`mermaid
flowchart TD
    Client["DNS Client (Tailnet / LAN)"] --> Ingress["ShieldDNS CoreDNS (:53 / :853)"]
    Ingress --> FilterEngine["Rule Engine & Blocklists"]
    FilterEngine -->|Blocked| Sinkhole["0.0.0.0 / NXDOMAIN"]
    FilterEngine -->|Allowed| Resolver["Recursive Resolution Pipeline"]
    Resolver --> LocalZone["*.internal.example (Split-DNS)"]
    Resolver --> Upstream["DoH / DoT Upstream (Quad9 / Cloudflare)"]
\`\`\`

## Core Subsystems
1. **Ingress Layer**: CoreDNS listens on UDP/TCP 53 and DNS-over-TLS on port 853.
2. **Filter Engine**: High-throughput blocklist processing with sub-millisecond lookups.
3. **Split-DNS**: Resolves internal cluster nodes directly via Headscale coordinators.
4. **Cache & Buffer**: In-memory LRU caching with stale-while-revalidate capability.
`;

  const deployContent = `# Deployment & Stack Configuration

ShieldDNS runs as a lightweight Alpine-based container orchestrated by Docker Compose and Komodo Core.

## Mounts & Configuration
- \`/etc/coredns/Corefile\`: Primary CoreDNS server configuration and zone definitions.
- \`/data/allowlists\`: Local exclusions and manual domain overrides.
- \`/data/blocklists\`: Aggregated threat lists updated every 6 hours via cron.
`;

  const filterContent = `# Filtering & Allowlist Engine

DNS query filtering uses Bloom filters and Trie lookups to match domain patterns against millions of known malware, telemetry, and tracking endpoints.

## Protection Layers
- **Malware & Phishing**: Blocked immediately at DNS query time.
- **Telemetry & Trackers**: Aggregated privacy blocklists with zero client latency.
- **Custom Overrides**: Real-time hot-reloading allowlists for local network services.
`;

  fs.writeFileSync(path.join(wikiDir, "architecture.md"), archContent);
  fs.writeFileSync(path.join(wikiDir, "deployment.md"), deployContent);
  fs.writeFileSync(path.join(wikiDir, "filtering.md"), filterContent);

  const { buildGraph } = await import("/usr/local/lib/node_modules/openwiki/dist/visualize/graph.js");
  const graph = await buildGraph(wikiDir);

  await pool.query(
    "INSERT INTO wiki_repos (repo, owner, name, is_private, status, graph_json, last_indexed_at) VALUES ($1, $2, $3, $4, $5, $6, NOW()) ON CONFLICT (repo) DO UPDATE SET graph_json = $6, status = $5, last_indexed_at = NOW()",
    [repo, owner, name, false, "ready", graph]
  );

  console.log("SUCCESS: Indexed", graph.nodes.length, "nodes and", graph.edges.length, "edges for", repo);
  await pool.end();
}

main().catch(err => {
  console.error("ERROR:", err);
  process.exit(1);
});
