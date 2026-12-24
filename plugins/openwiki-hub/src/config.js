import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import pg from "pg";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, "..");

export const PORT = parseInt(process.env.PORT || "8095", 10);
export const HOST = "0.0.0.0";
export const DATA_DIR = process.env.DATA_DIR || "/data";
export const REPOS_DIR = path.join(DATA_DIR, "repos");
export const WIKIS_DIR = path.join(DATA_DIR, "wikis");

fs.mkdirSync(REPOS_DIR, { recursive: true });
fs.mkdirSync(WIKIS_DIR, { recursive: true });

export const PG_HOST = process.env.PGHOST || "mcphub-postgres";
export const PG_PORT = parseInt(process.env.PGPORT || "5432", 10);
export const PG_USER = process.env.PGUSER || "mcphub";
export const PG_PASSWORD = process.env.PGPASSWORD || "";
export const PG_DATABASE = process.env.PGDATABASE || "openwiki";

export const pool = new pg.Pool({
  host: PG_HOST,
  port: PG_PORT,
  user: PG_USER,
  password: PG_PASSWORD,
  database: PG_DATABASE,
  max: 10,
  idleTimeoutMillis: 30000,
});

export const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || "";
export const BOT_USERNAME = process.env.TELEGRAM_BOT_USERNAME || "";
export const HUB_PUBLIC_URL = (process.env.HUB_PUBLIC_URL || "").replace(/\/+$/, "");
export const ALLOWED_USER_ID = (process.env.TELEGRAM_ALLOWED_USER_ID || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
export const COOKIE_NAME = "hub_session";
export const SESSION_SECRET =
  process.env.HUB_SESSION_SECRET ||
  (BOT_TOKEN ? crypto.createHash("sha256").update(`hub:${BOT_TOKEN}`).digest() : crypto.randomBytes(32));

export const PUBLIC_WHITELIST = [
  "faserf",
  "muenchnerfurs",
  "ph0b0s101",
  "eidolf",
  "knorr3",
  "adrianknorr",
];

export const activeJobs = new Map();

export const STAGES = {
  cloning: { name: "Repository Ingestion & Git Shallow Clone", weight: 0.15 },
  inspecting: { name: "AST Codebase Analysis & File Vector Inspection", weight: 0.20 },
  ai_synthesizing: { name: "OmniRoute Code Intelligence & Deep Mapping", weight: 0.35 },
  topology_building: { name: "Topological Knowledge Graph & Claims Synthesis", weight: 0.15 },
  pg_persisting: { name: "PostgreSQL 18 Vector Persistence & Indexing", weight: 0.15 },
};
export const STAGE_KEYS = Object.keys(STAGES);

export function getEstimatedDuration(fileCount = 30, repoSizeKb = 500) {
  const baseSec = 25;
  const filePenalty = Math.min(60, Math.floor(fileCount * 0.8));
  const sizePenalty = Math.min(40, Math.floor(repoSizeKb / 100));
  return baseSec + filePenalty + sizePenalty;
}

export async function runCommand(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], ...opts });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d) => (stdout += d));
    proc.stderr.on("data", (d) => (stderr += d));
    proc.on("close", (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`Command ${cmd} exited with code ${code}: ${stderr || stdout}`));
    });
    proc.on("error", reject);
  });
}
