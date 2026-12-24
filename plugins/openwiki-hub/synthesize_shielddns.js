import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import pg from "pg";

const PG_HOST = process.env.PGHOST || "mcphub-postgres";
const PG_PORT = parseInt(process.env.PGPORT || "5432", 10);
const PG_USER = process.env.PGUSER || "mcphub";
const PG_PASSWORD = process.env.PGPASSWORD || "";
const PG_DATABASE = process.env.PGDATABASE || "openwiki";

const pool = new pg.Pool({
  host: PG_HOST,
  port: PG_PORT,
  user: PG_USER,
  password: PG_PASSWORD,
  database: PG_DATABASE,
  max: 5
});

async function main() {
  const repo = "FaserF/ShieldDNS";
  const [owner, name] = repo.split("/");
  const wikiDir = path.join("/data/wikis", owner, name, "openwiki");
  await fsp.mkdir(wikiDir, { recursive: true });

  const pages = [
    {
      id: "index",
      title: "ShieldDNS System Architecture & Overview",
      type: "Overview",
      tags: ["dns", "architecture", "security", "clustering"],
      description: "Autonomous High-Performance DNS Protection, Multi-Node Clustering, and Zero-Trust Mesh Resolver.",
      body: `# ShieldDNS Architecture & System Overview 🛡️

**ShieldDNS** is an enterprise-grade, high-performance authoritative and recursive DNS server with integrated ad-blocking, malicious domain interception, Tailscale mesh routing, and automated upstream failover.

\`\`\`mermaid
graph TD
    Client["Client Traffic (LAN, Mobile, Tailnet)"] --> Ingress["Ingress Layer (:53 UDP/TCP, :853 DoT, :443 DoH)"]
    Ingress --> RateLimit["Adaptive Rate Limiting & Abuse Guard"]
    RateLimit --> SplitDNS{"Split-DNS Evaluation"}
    SplitDNS -->|*.internal.example| Headscale["Headscale / Tailscale Coordinator"]
    SplitDNS -->|Internal Cluster| LocalZone["Master / Replica Cluster Zones"]
    SplitDNS -->|External FQDN| ThreatFilter["Bloom Filter Threat Interceptor"]
    ThreatFilter -->|Malicious / Ad / Tracking| Sinkhole["0.0.0.0 / NXDOMAIN"]
    ThreatFilter -->|Allowed Query| CacheEngine["In-Memory LRU Cache & Prefetcher"]
    CacheEngine -->|Cache Miss| PolicyRouter["Policy-Based Upstream Router"]
    PolicyRouter -->|Mode A| EncryptedUpstream["DoH / DoT (Quad9, Cloudflare)"]
    PolicyRouter -->|Mode B| HostDirect["Dedicated AD / Core Host (:53)"]
    PolicyRouter -->|Mode C| WireGuardTunnel["WireGuard VPN Exit Gateway"]
\`\`\`

---

## ⚡ Core Architecture Pillars
- **Zero-Latency Bloom Filtering**: Match millions of threat indicators in sub-millisecond memory lookups.
- **Split-Horizon DNS Resolution**: Direct DNS routing for internal \`*.internal.example\` hosts with zero public DNS leakage.
- **Failover & Cluster Federation**: Primary/Replica synchronization with automated Cloudflare Worker edge failover.
- **Policy-Based Routing (Modes A/B/C)**: Transparent domain steering to upstream DNS, Active Directory, or WireGuard tunnels.
- **Native Model Context Protocol (MCP)**: 30+ standardized AI agent tools for autonomous administration, threat inspection, and metrics telemetry.

---

## 📚 Architectural Knowledge Graph
- [Core Ingress Pipeline & Resolution Engine](./architecture.md)
- [Cluster Federation & High Availability](./cluster_architecture.md)
- [Policy-Based DNS Routing & Split-Horizon](./routing_rules.md)
- [Cloudflare Worker Edge HA Failover](./cloudflare_worker_failover.md)
- [Threat Intelligence & Filtering Engine](./filtering.md)
- [Model Context Protocol (MCP) Integration](./api_mcp.md)
- [Production Deployment & WAL Tuning](./deployment.md)
`
    },
    {
      id: "architecture",
      title: "Core Ingress Pipeline & Resolution Engine",
      type: "Architecture",
      tags: ["coredns", "pipeline", "cache", "dot", "doh"],
      description: "Detailed dissection of the CoreDNS-based query pipeline, caching mechanisms, and protocol listeners.",
      body: `# Core Ingress Pipeline & Resolution Engine

ShieldDNS executes an ultra-low latency, multi-stage query pipeline designed to process over 20,000 queries per second while maintaining strict privacy boundaries.

\`\`\`mermaid
sequenceDiagram
    autonumber
    actor Client as DNS Client
    participant Ingress as CoreDNS Ingress
    participant Middleware as Auth & RateLimit Middleware
    participant Filter as Trie / Bloom Threat Filter
    participant Cache as Memory LRU Cache
    participant Upstream as Encrypted Upstream / DoT

    Client->>Ingress: Query (A / AAAA / HTTPS)
    Ingress->>Middleware: Evaluate Client IP & Subnet
    alt Rate Limit Exceeded
        Middleware-->>Client: REFUSED / DROP
    else Request Authorized
        Middleware->>Filter: Check Domain against Blocklists
        alt Domain Matched in Blocklist
            Filter-->>Client: 0.0.0.0 (Sinkholed)
        else Domain Allowed
            Filter->>Cache: Check In-Memory Cache
            alt Cache Hit
                Cache-->>Client: Cached DNS Response (TTL Adjusted)
            else Cache Miss
                Cache->>Upstream: Resolve via Recursive Pipeline
                Upstream-->>Cache: Authoritative Response
                Cache-->>Client: Delivered Response & Async Cache Store
            end
        end
    end
\`\`\`

---

## Ingress Protocols & Transport Layers
1. **Plaintext DNS (\`:53 UDP/TCP\`)**: Low-overhead resolution for legacy network appliances and LAN routers.
2. **DNS-over-TLS (\`:853 DoT\`)**: High-security encrypted transport utilizing TLS 1.3 for Android Private DNS and native OS resolvers.
3. **DNS-over-HTTPS (\`:443 / :8443 DoH\`)**: Wire-format DNS queries transported over HTTP/2 and HTTP/3 with zero middlebox inspection.
4. **DNS-over-QUIC (\`:853 DoQ\`)**: Zero round-trip time (0-RTT) connection resumption with granular stream multiplexing.

---

## Memory & Cache Buffer Strategy
- **LRU In-Memory Store**: Retains up to 500,000 active record sets with nanosecond retrieval time.
- **Stale-While-Revalidate**: Serves expired cache entries instantly while refreshing authoritative records in background worker pools.
- **Prefetch Thresholds**: High-frequency queries approaching 10% remaining TTL trigger asynchronous predictive resolution.

## Subsystem Connections
- See [Cluster Federation & Node Synchronization](./cluster_architecture.md) for master/replica replication.
- See [Threat Intelligence & Bloom Filter Rules](./filtering.md) for domain interception rules.
- See [Policy-Based Routing & WireGuard](./routing_rules.md) for upstream steering.
`
    },
    {
      id: "cluster_architecture",
      title: "Cluster Federation & High Availability",
      type: "Clustering",
      tags: ["cluster", "master-slave", "failover", "replication"],
      description: "Distributed multi-node federation, primary controller authority, and edge replica synchronization.",
      body: `# Cluster Federation & High Availability 🌐

ShieldDNS supports distributed multi-node clustering to deliver high availability, geographic edge resolution, and unified fleet administration across heterogeneous nodes.

\`\`\`mermaid
flowchart TD
    subgraph PrimaryNode["Primary Controller (Master - Oracle VM Paseo)"]
        MasterDB[("SQLite Master WAL / PG18")]
        MasterAdmin["ShieldDNS Admin & WebAuthn API"]
        MasterCore["CoreDNS Engine"]
    end

    subgraph SecondaryNode["Secondary Resolver (Gaming PC / Dell Worker)"]
        ReplicaCore["CoreDNS Edge Engine"]
        LocalCache[("Local Read-Only Cache")]
        SyncWorker["Automated Cluster Sync Worker"]
    end

    subgraph EdgeWorkers["Edge Distribution Layer"]
        CFWorker["Cloudflare Worker HA Dispatcher"]
    end

    MasterAdmin -->|Push/Pull Sync REST| SyncWorker
    SyncWorker --> LocalCache
    LocalCache --> ReplicaCore
    CFWorker -->|Health Probe: /api/health/live| MasterAdmin
    CFWorker -->|Health Probe: /api/health/live| SyncWorker
    CFWorker -->|Failover Routing| ReplicaCore
    CFWorker -->|Primary Routing| MasterCore
\`\`\`

---

## Node Roles & Security Safeguards

### 1. Primary Controller (Master)
- **Single Source of Truth**: All allowlists, blocklists, regex rewrites, custom DNS records, and user credentials originate strictly on the Primary.
- **Authentication Authority**: Passwords, TOTP seeds, and WebAuthn Passkey registrations are accepted solely on the Primary.
- **Global Fleet Telemetry**: Ingests aggregated query logs from all secondary nodes for unified threat analytics.

### 2. Secondary / Replica (Edge Resolver)
- **Autonomous Local Resolution**: Replicas maintain independent in-memory Bloom filters and local caches. If the Primary goes offline, resolution continues unimpeded.
- **Write-Protected Security Fence**: All write attempts to configurations or credentials on replicas are rejected with \`403 Forbidden\`.
- **Configurable Pull Intervals**: Synchronizes state every 5 minutes, 1 hour, or instantly upon webhook triggers.

---

## Environment Profiles

| Profile | Target Environment | Rate Limits | Security Controls |
|---|---|---|---|
| **Private (LAN)** | Home network / internal appliance / HA | Generous (>= 200 QPS) | Local DNS rebinding protection enabled; router guides displayed |
| **Public** | VPS / Public Cloud edge | Strict (60 QPS) | Aggressive abuse detection; DoH/DoT setup guides enforced |
| **Hybrid** | Cloud VPS acting as external failover for local networks | Balanced (120 QPS) | Rebinding disabled for external traversal; dual mobile profiles |
`
    },
    {
      id: "routing_rules",
      title: "Policy-Based DNS Routing & Split-Horizon",
      type: "Routing",
      tags: ["routing", "split-horizon", "wireguard", "policy"],
      description: "Deterministic domain and client subnet steering across default upstreams, host targets, and WireGuard tunnels.",
      body: `# Policy-Based DNS Routing & Split-Horizon 🔀

ShieldDNS provides advanced policy-based routing capabilities that steer queries for specific domains or client IP subnets through dedicated resolution paths while enforcing security policies and threat blocking.

\`\`\`mermaid
flowchart LR
    Query["Incoming DNS Query"] --> RuleEngine{"Policy Routing Rule Evaluator"}
    RuleEngine -->|Mode A: Match Default| Upstream["Upstream Resolvers (DoT/DoH)"]
    RuleEngine -->|Mode B: Match Internal Domain| Host["Dedicated Host (AD / CoreHost :53)"]
    RuleEngine -->|Mode C: Match Privacy Rule| WG["WireGuard VPN Exit Tunnel"]
    
    Upstream --> Result["Enriched DNS Answer"]
    Host --> Result
    WG --> Result
\`\`\`

---

## Routing Modes

### Mode A: Standard Default Routing (\`default\`)
- Queries follow the primary encrypted upstream pool (Quad9, Cloudflare, Mullvad).
- Automated latency sorting continually measures round-trip time and routes queries to the fastest healthy upstream.

### Mode B: Dedicated Host Target (\`host\`)
- Steers designated internal corporate domains (e.g. \`*.corp.internal\`, \`*.local\`) to private domain controllers.
- Preserves local Active Directory Kerberos and SRV record lookups without public leakage.

### Mode C: WireGuard VPN Exit Routing (\`wireguard\`)
- Directs sensitive domains through an encrypted WireGuard tunnel interface directly to an offshore VPN gateway.
- Full adblock filtering, threat detection, and response caching remain active before tunneling.
`
    },
    {
      id: "cloudflare_worker_failover",
      title: "Cloudflare Worker Edge HA Failover",
      type: "HighAvailability",
      tags: ["cloudflare", "edge", "failover", "doh", "worker"],
      description: "Global zero-downtime DNS-over-HTTPS dispatcher with automated health-checked node failover.",
      body: `# Cloudflare Worker Edge HA Failover 🌐

To achieve five-nines (99.999%) availability for public encrypted DNS, ShieldDNS pairs with an intelligent **Cloudflare Worker** edge dispatcher.

\`\`\`mermaid
sequenceDiagram
    autonumber
    actor Client as Client Browser / Phone
    participant Edge as Cloudflare Edge Worker
    participant Primary as Primary ShieldDNS (dns1)
    participant Secondary as Secondary ShieldDNS (dns2)

    Client->>Edge: DoH Query (POST /dns-query)
    Note over Edge: Check cached node health state
    alt Primary Healthy
        Edge->>Primary: Forward DoH Query
        Primary-->>Edge: DNS Response (Wire format)
        Edge-->>Client: 200 OK (DNS Answer)
    else Primary Degraded / Timeout
        Note over Edge: Automatic Failover Triggered!
        Edge->>Secondary: Forward DoH Query to Edge Replica
        Secondary-->>Edge: DNS Response (Wire format)
        Edge-->>Client: 200 OK (DNS Answer)
    end
\`\`\`

---

## Key Dispatcher Capabilities
- **Continuous Edge Probing**: Edge workers check \`/api/health/live\` on all registered ShieldDNS nodes every 15 seconds.
- **Administrative Direct Routing**: Direct access to specific backends via \`/master\` and \`/slave\` URL shortcuts.
- **Zero Additional Latency**: Probing executes out-of-band in Cloudflare global KV / edge cache storage.
`
    },
    {
      id: "filtering",
      title: "Threat Intelligence & Filtering Engine",
      type: "Security",
      tags: ["filtering", "bloom-filter", "threats", "adblock"],
      description: "Sub-millisecond domain blocking, multi-tier threat feeds, Bloom filter indexing, and regex allowlists.",
      body: `# Threat Intelligence & Filtering Engine 🛡️

The ShieldDNS filtering subsystem combines probabilistic Bloom filters, prefix trie lookup tables, and regular expression engines to intercept malicious traffic with near-zero latency impact.

\`\`\`mermaid
flowchart TD
    Domain["Domain Request: telemetry.malware.com"] --> Exclusions{"Allowlist / Whitelist?"}
    Exclusions -->|Explicitly Whitelisted| Allow["Bypass All Filters -> Resolved"]
    Exclusions -->|Not Whitelisted| BloomCheck{"Bloom Filter Match?"}
    BloomCheck -->|Definite Negative| Allow
    BloomCheck -->|Probable Match| TrieCheck{"Prefix Trie & Exact Lookup"}
    TrieCheck -->|Verified Malicious| Block["Sinkhole Action (0.0.0.0 / NXDOMAIN)"]
    TrieCheck -->|False Positive| Allow
\`\`\`

---

## Protection Layers
1. **Malware & Phishing Feeds**: Integrated with upstream threat feeds updated on a 6-hour cron cycle.
2. **Telemetry & Tracker Blocking**: Strict privacy protection filtering telemetry across operating systems (Windows, iOS, Android, Smart TVs).
3. **Dynamic Client Rules**: IP-specific and subnet-specific rules allowing parental controls or developer exceptions.
`
    },
    {
      id: "api_mcp",
      title: "Model Context Protocol (MCP) Integration",
      type: "API",
      tags: ["mcp", "ai-agents", "tools", "automation"],
      description: "Native MCP server architecture exposing 30+ tools for autonomous AI agent inspection and management.",
      body: `# Model Context Protocol (MCP) Integration 🤖

ShieldDNS provides native, deep integration with the **Model Context Protocol (MCP)**, equipping autonomous coding and ops agents (Antigravity, Hermes, Paseo) with granular management tools.

\`\`\`mermaid
graph LR
    Agent["AI Agent (Antigravity / Hermes)"] --> MCPClient["MCP Client Transport"]
    MCPClient --> ShieldMCP["ShieldDNS MCP Gateway (:8090/mcp)"]
    ShieldMCP --> MonitoringTools["Monitoring Tools (stats, top domains)"]
    ShieldMCP --> FilteringTools["Filtering Tools (add/remove blocklist)"]
    ShieldMCP --> RoutingTools["Routing Tools (set wireguard rule)"]
    ShieldMCP --> ClusterTools["Cluster Tools (sync status, trigger replication)"]
    ShieldMCP --> AdminTools["Admin Tools (create tokens, rotate certs)"]
\`\`\`

---

## Tool Categories & Capabilities
- **Monitoring**: \`get_dns_stats\`, \`get_live_queries\`, \`get_threat_metrics\`
- **Filtering**: \`add_allowlist_domain\`, \`remove_blocklist_item\`, \`reload_threat_feeds\`
- **Cluster**: \`get_cluster_nodes\`, \`trigger_cluster_sync\`, \`inspect_node_health\`
- **Routing**: \`list_routing_rules\`, \`create_routing_rule\`, \`test_split_horizon\`
`
    },
    {
      id: "deployment",
      title: "Production Deployment & WAL Tuning",
      type: "Operations",
      tags: ["docker", "deployment", "sqlite-wal", "komodo"],
      description: "Docker Compose infrastructure, Komodo Core stack orchestration, and SQLite WAL durability optimizations.",
      body: `# Production Deployment & WAL Tuning ⚙️

ShieldDNS is deployed as an immutable Alpine-based multi-architecture container managed via Komodo Core.

\`\`\`mermaid
flowchart TD
    Komodo["Komodo Core Orchestrator"] --> Compose["docker-compose.yml"]
    Compose --> Container["ShieldDNS Container (:53, :853, :8080)"]
    Container --> VolumeConfig["/etc/coredns (Configuration Mount)"]
    Container --> VolumeData["/data (Databases, Allow/Blocklists)"]
    VolumeData --> SQLite[("shielddns.db (SQLite WAL Mode)")]
\`\`\`

---

## SQLite WAL Durability & Concurrency
- **PRAGMA journal_mode = WAL**: Enables concurrent lock-free reads while background threads write query logs.
- **PRAGMA synchronous = NORMAL**: Drastically reduces NVMe disk I/O wear while guaranteeing zero database corruption across unclean shutdowns.
- **PRAGMA busy_timeout = 5000**: Eliminates SQLite busy locks during heavy parallel query spikes.
`
    }
  ];

  console.log("Writing markdown pages to", wikiDir);
  for (const page of pages) {
    const filePath = path.join(wikiDir, `${page.id}.md`);
    await fsp.writeFile(filePath, page.body, "utf8");
  }

  console.log("Building graph using openwiki buildGraph...");
  const { buildGraph } = await import("/usr/local/lib/node_modules/openwiki/dist/visualize/graph.js");
  const graph = await buildGraph(wikiDir);

  console.log("Saving graph and pages to Postgres...");
  await pool.query(
    "INSERT INTO wiki_repos (repo, owner, name, is_private, status, graph_json, last_indexed_at) VALUES ($1, $2, $3, $4, $5, $6, NOW()) ON CONFLICT (repo) DO UPDATE SET graph_json = $6, status = $5, last_indexed_at = NOW()",
    [repo, owner, name, false, "ready", graph]
  );

  for (const page of pages) {
    await pool.query(
      `INSERT INTO wiki_pages (repo, path, title, type, description, tags, content, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
       ON CONFLICT (repo, path) DO UPDATE SET title = $3, type = $4, description = $5, tags = $6, content = $7, updated_at = NOW()`,
      [repo, page.id, page.title, page.type, page.description, page.tags, page.body]
    );
  }

  console.log("SUCCESS: Indexed", pages.length, "deep architecture pages into openwiki DB!");
  await pool.end();
}

main().catch(err => {
  console.error("FATAL:", err);
  process.exit(1);
});
