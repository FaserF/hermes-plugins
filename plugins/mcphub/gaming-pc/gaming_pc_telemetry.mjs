import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { IS_NOTEBOOK, NODE_DNS_NAME, getIdleStatus } from './gaming_pc_ops.mjs';
import { AUTONOMOUS_MODE, PROTECTED_PATTERNS, runPowershell } from './gaming_pc_security.mjs';

const execFileAsync = promisify(execFile);

let _cachedGpu = {
  ts: 0,
  val: IS_NOTEBOOK ? 'Intel UHD Graphics 620 (Integrated)' : 'NVIDIA GeForce RTX 3060 (idle)',
};

export async function getHardwareTelemetry(activeCount, totalAgents) {
  const defaultGpu = IS_NOTEBOOK ? 'Intel UHD Graphics 620 (Integrated)' : 'NVIDIA GeForce RTX 3060 (idle)';
  if (!IS_NOTEBOOK && Date.now() - _cachedGpu.ts > 60000) {
    const gpuRes = await execFileAsync(
      'nvidia-smi',
      ['--query-gpu=name,memory.total,memory.used,memory.free,temperature.gpu,utilization.gpu,power.draw', '--format=csv,noheader'],
      { timeout: 3000, windowsHide: true }
    ).catch(() => ({ stdout: defaultGpu }));
    _cachedGpu = { ts: Date.now(), val: (gpuRes.stdout || defaultGpu).trim() };
  }
  const disks = [];
  for (const drv of ['C:\\', 'D:\\']) {
    try {
      if (fs.existsSync(drv) && typeof fs.statfsSync === 'function') {
        const st = fs.statfsSync(drv);
        const totalGb = Math.round(((st.bsize * st.blocks) / 1073741824) * 10) / 10;
        const freeGb = Math.round(((st.bsize * st.bavail) / 1073741824) * 10) / 10;
        if (totalGb > 0) disks.push({ drive: drv.slice(0, 2), total_gb: totalGb, free_gb: freeGb });
      }
    } catch (_) {}
  }

  const totalMemGb = Math.round((os.totalmem() / 1073741824) * 10) / 10;
  const freeMemGb = Math.round((os.freemem() / 1073741824) * 10) / 10;
  return {
    status: 'online',
    node: NODE_DNS_NAME,
    hostname: os.hostname(),
    role: IS_NOTEBOOK ? 'notebook-worker' : 'gaming-pc',
    autonomous_mode: AUTONOMOUS_MODE,
    platform: 'win32-x64',
    uptime_hours: Math.round((os.uptime() / 3600) * 10) / 10,
    cpu: { model: os.cpus()[0]?.model?.trim() || 'Intel Core Processor', cores: os.cpus().length },
    memory: { total_gb: totalMemGb, free_gb: freeMemGb, used_gb: Math.round((totalMemGb - freeMemGb) * 10) / 10 },
    gpu: _cachedGpu.val,
    disks,
    idle_power: getIdleStatus(activeCount),
    windows_mcp: { engine: 'CursorTouch/Windows-MCP', endpoint: `http://${NODE_DNS_NAME}:8000/mcp`, transport: 'streamable-http' },
    active_agents: activeCount,
    total_agents: totalAgents,
  };
}

export async function analyzeCleanup() {
  const script = `$r = @{ drives = @(Get-CimInstance Win32_LogicalDisk | ? { $_.DriveType -eq 3 } | % { @{ drive=$_.DeviceID; label=$_.VolumeName; total_gb=[math]::Round($_.Size/1GB,1); free_gb=[math]::Round($_.FreeSpace/1GB,1) } }); top_processes = @(Get-Process | sort WorkingSet64 -Desc | select -First 10 | % { @{ name=$_.ProcessName; id=$_.Id; ram_mb=[math]::Round($_.WorkingSet64/1MB,1); cpu_s=[math]::Round($_.CPU,1) } }); safe_temp_targets = @(); review_required_large_dirs = @() }; $safe = @(@{ id='user_temp'; name='User Temp'; path=$env:TEMP }, @{ id='win_temp'; name='Win Temp'; path='C:\\Windows\\Temp' }, @{ id='npm_cache'; name='NPM'; path="$env:LOCALAPPDATA\\npm-cache" }, @{ id='pip_cache'; name='Pip'; path="$env:LOCALAPPDATA\\pip\\Cache" }, @{ id='nv_dx_cache'; name='NVIDIA'; path="$env:LOCALAPPDATA\\NVIDIA\\DXCache" }, @{ id='crash_dumps'; name='CrashDumps'; path="$env:LOCALAPPDATA\\CrashDumps" }); foreach ($t in $safe) { if (Test-Path $t.path) { $sz = (Get-ChildItem $t.path -Recurse -File -Force -EA SilentlyContinue | measure Length -Sum).Sum; $r.safe_temp_targets += @{ id=$t.id; name=$t.name; path=$t.path; size_mb=[math]::Round(($sz/1MB),1); safe_auto=$true } } }; $r | ConvertTo-Json -Depth 5 -Compress`;
  const res = await runPowershell(script, 45);
  try { return JSON.parse(res.stdout); } catch (_) { return { raw: res.stdout, stderr: res.stderr }; }
}

export async function executeApprovedCleanup({
  targetIds = ['user_temp', 'npm_cache', 'pip_cache', 'crash_dumps'],
  customPaths = [],
  fabianApproved = false,
}) {
  if (!fabianApproved && !AUTONOMOUS_MODE) {
    return { ok: false, blocked: true, reason: 'SAFETY_GATE: Cleanup execution requires fabian_approved=true.' };
  }
  const safeMap = {
    user_temp: process.env.TEMP,
    win_temp: 'C:\\Windows\\Temp',
    npm_cache: path.join(process.env.LOCALAPPDATA || '', 'npm-cache'),
    pip_cache: path.join(process.env.LOCALAPPDATA || '', 'pip', 'Cache'),
    nv_dx_cache: path.join(process.env.LOCALAPPDATA || '', 'NVIDIA', 'DXCache'),
    crash_dumps: path.join(process.env.LOCALAPPDATA || '', 'CrashDumps'),
  };
  const results = [];
  for (const id of targetIds) {
    const dir = safeMap[id];
    if (!dir || !fs.existsSync(dir)) continue;
    const r = await runPowershell(
      `Get-ChildItem -LiteralPath '${dir.replace(/'/g, "''")}' -Force -EA SilentlyContinue | Remove-Item -Recurse -Force -EA SilentlyContinue; Write-Output "Cleaned ${id}"`,
      30
    );
    results.push({ id, dir, ok: r.ok, output: r.stdout });
  }
  for (const p of customPaths) {
    if (PROTECTED_PATTERNS.some((re) => re.test(p))) {
      results.push({ path: p, ok: false, blocked: true, reason: 'Path matches protected user/system directory blacklist.' });
      continue;
    }
    if (fs.existsSync(p)) {
      const r = await runPowershell(
        `Remove-Item -LiteralPath '${p.replace(/'/g, "''")}' -Recurse -Force -ErrorAction Stop; Write-Output "Removed"`,
        20
      );
      results.push({ path: p, ok: r.ok, output: r.stdout || r.stderr });
    }
  }
  return { ok: true, cleaned: results };
}
