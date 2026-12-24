import fs from "node:fs";
import path from "node:path";
import {
  STAGES,
  STAGE_KEYS,
  WIKIS_DIR,
  activeJobs,
  getEstimatedDuration,
  pool,
} from "./config.js";
import { authenticateRequest, isRepoAllowed, syncUsersFromHermes } from "./auth.js";
import { triggerGeneration } from "./generator.js";

export async function handleApiRoutes(req, res, urlObj, pathname) {
  // 2. Health
  if (pathname === "/api/health" || pathname === "/healthz") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({ status: "ok", service: "openwiki-hub", timestamp: new Date().toISOString() })
    );
    return true;
  }

  // 3. Repos list
  if (pathname === "/api/repos") {
    await syncUsersFromHermes();
    const auth = authenticateRequest(req);
    try {
      const q = auth.authenticated
        ? "SELECT r.*, count(p.id) as pages_count FROM wiki_repos r LEFT JOIN wiki_pages p ON p.repo = r.repo GROUP BY r.repo ORDER BY r.last_indexed_at DESC NULLS LAST"
        : "SELECT r.*, count(p.id) as pages_count FROM wiki_repos r LEFT JOIN wiki_pages p ON p.repo = r.repo WHERE r.is_private = FALSE GROUP BY r.repo ORDER BY r.last_indexed_at DESC NULLS LAST";
      const { rows } = await pool.query(q);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          authenticated: auth.authenticated,
          user: auth.user,
          profile: auth.profile || null,
          repos: rows,
        })
      );
    } catch (e) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: e.message }));
    }
    return true;
  }

  // 4. API Graph
  if (pathname === "/api/graph") {
    const repo = urlObj.searchParams.get("repo");
    if (!repo) {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Missing repo query param" }));
      return true;
    }
    const [owner, name] = repo.split("/");
    const auth = authenticateRequest(req);
    if (!isRepoAllowed(owner, name, auth.authenticated)) {
      res.writeHead(403, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          error: "Repository is not whitelisted for public access. Authentication required.",
        })
      );
      return true;
    }

    try {
      const repoRes = await pool.query(
        "SELECT graph_json, status FROM wiki_repos WHERE repo = $1",
        [repo]
      );
      if (repoRes.rows.length && repoRes.rows[0].graph_json) {
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(repoRes.rows[0].graph_json));
        return true;
      }

      const wikiDir = path.join(WIKIS_DIR, owner, name, "openwiki");
      if (fs.existsSync(wikiDir)) {
        const { buildGraph } = await import(
          "/usr/local/lib/node_modules/openwiki/dist/visualize/graph.js"
        );
        const graph = await buildGraph(wikiDir);
        await pool.query(
          "UPDATE wiki_repos SET graph_json = $1, last_indexed_at = NOW() WHERE repo = $2",
          [graph, repo]
        );
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(graph));
        return true;
      }

      // Empty or pending
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          root: name,
          generatedAt: new Date().toISOString(),
          types: ["Overview"],
          nodes: [
            {
              id: "pending",
              title: "Wiki Generation In Progress",
              type: "Overview",
              description:
                "This repository has not been indexed yet or generation is currently running.",
              tags: ["pending"],
              body: `# ${repo}\n\nDocumentation is being generated or waiting for build trigger.`,
              size: 100,
              links: [],
              backlinks: [],
            },
          ],
          edges: [],
        })
      );
    } catch (e) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: e.message }));
    }
    return true;
  }

  // 5. Trigger Generate / Update
  if (pathname === "/api/generate" && req.method === "POST") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      try {
        const payload = JSON.parse(body || "{}");
        const repo = payload.repo;
        if (!repo || !repo.includes("/")) {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "Invalid repository format" }));
          return;
        }
        const [owner, name] = repo.split("/");
        const auth = authenticateRequest(req);
        if (!isRepoAllowed(owner, name, auth.authenticated)) {
          res.writeHead(403, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "Repository is not whitelisted" }));
          return;
        }

        if (activeJobs.has(repo)) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ status: "already_running", repo }));
          return;
        }

        // Start background generation
        triggerGeneration(owner, name, auth.authenticated);

        res.writeHead(202, { "content-type": "application/json" });
        res.end(JSON.stringify({ status: "accepted", repo }));
      } catch (e) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return true;
  }

  // 5b. Job Status & Real-time Progress Tracking
  if (pathname === "/api/status") {
    const repo = urlObj.searchParams.get("repo");
    if (!repo) {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Missing repo param" }));
      return true;
    }

    const job = activeJobs.get(repo);
    if (job) {
      const now = Date.now();
      const elapsed = Math.round((now - job.startedAt) / 1000);
      const stageIdx = STAGE_KEYS.indexOf(job.stage);
      const basePct = Math.round(((stageIdx >= 0 ? stageIdx : 0) / STAGE_KEYS.length) * 100);
      const estimatedTotal = getEstimatedDuration(job.fileCount, job.repoSizeKb);
      const remaining = Math.max(5, estimatedTotal - elapsed);

      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          status: "generating",
          repo,
          stage: job.stage,
          stageName: STAGES[job.stage]?.name || job.stage,
          percent: Math.min(95, Math.max(10, basePct + Math.min(15, Math.floor(elapsed / 4)))),
          elapsedSeconds: elapsed,
          etaSeconds: remaining,
          etaHuman: remaining < 60 ? `${remaining}s` : `~${Math.ceil(remaining / 60)} min`,
          completedSteps: STAGE_KEYS.slice(0, Math.max(0, stageIdx)).map((k) => STAGES[k].name),
          currentStep: STAGES[job.stage]?.name || "In progress",
          remainingSteps: STAGE_KEYS.slice(Math.max(0, stageIdx + 1)).map((k) => STAGES[k].name),
          fileCount: job.fileCount || 0,
        })
      );
      return true;
    }

    // Check DB for ready status
    try {
      const { rows } = await pool.query(
        "SELECT status, last_indexed_at FROM wiki_repos WHERE repo = $1",
        [repo]
      );
      if (rows.length && rows[0].status === "ready") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            status: "ready",
            repo,
            percent: 100,
            etaSeconds: 0,
            currentStep: "Architecture Indexed & Ready",
            completedSteps: STAGE_KEYS.map((k) => STAGES[k].name),
            remainingSteps: [],
            lastIndexed: rows[0].last_indexed_at,
          })
        );
        return true;
      }
    } catch {}

    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        status: "idle",
        repo,
        percent: 0,
        etaSeconds: 0,
        currentStep: "Not started",
        completedSteps: [],
        remainingSteps: STAGE_KEYS.map((k) => STAGES[k].name),
      })
    );
    return true;
  }

  return false;
}
