import { bestSshHost, ensureDellOnline, fireWol, sshExec } from './shared/compute_nodes.js';

export async function handleDellHostTool(name, args) {
  if (name === 'worker_wake_dell') {
    const inhibMin = Number(args.inhibit_minutes || 90);
    if (args.wait_for_boot === false) {
      await fireWol();
      return { content: [{ type: 'text', text: '🔌 WoL packet sent to Dell Precision via Home Assistant (no boot-wait).' }] };
    }
    const result = await ensureDellOnline(90, inhibMin);
    return {
      content: [{
        type: 'text',
        text: result.alreadyOnline
          ? `ℹ️ Dell already online. Inhibit lock refreshed to ${inhibMin}m.`
          : `✅ Dell booted via WoL in ${result.elapsedSec}s. Inhibit lock set to ${inhibMin}m.`,
      }],
    };
  }

  if (name === 'dell_host_exec') {
    await ensureDellOnline(90, 60);
    const timeout = Math.min(Number(args.timeout_seconds || 60), 300);
    const res = await sshExec(args.command, timeout, args.cwd || '/root');
    let text = `Exit Code: ${res.exitCode}\n`;
    if (res.stdout) text += `\nSTDOUT:\n${res.stdout}`;
    if (res.stderr) text += `\nSTDERR:\n${res.stderr}`;
    return { isError: !res.ok, content: [{ type: 'text', text }] };
  }

  if (name === 'dell_host_get_status') {
    const sshReach = await bestSshHost('dell');
    if (!sshReach) {
      return { content: [{ type: 'text', text: '💤 Dell Precision is currently OFFLINE (100% available for WoL).' }] };
    }
    const script = [
      'echo "=== UPTIME & LOAD ===" && uptime',
      'echo "=== MEMORY ===" && free -h',
      'echo "=== DISK ===" && df -h / /boot/efi 2>/dev/null',
      'echo "=== WOL & IDLE DAEMON ==="',
      'echo "Idle Counter: $(cat /var/run/idle_counter 2>/dev/null || echo 0) min (Threshold: 20 min)"',
      'if [ -f /var/run/inhibit_idle_shutdown ]; then EXPIRE=$(cat /var/run/inhibit_idle_shutdown 2>/dev/null || echo 0); echo "Inhibit Lock: ACTIVE (expires: $(date -d @$EXPIRE 2>/dev/null || echo $EXPIRE))"; else echo "Inhibit Lock: NONE"; fi',
      'echo "=== DOCKER ===" && docker ps --format "table {{.Names}}\\t{{.Status}}\\t{{.Image}}"',
    ].join('\n');
    const res = await sshExec(script, 15);
    return { isError: !res.ok, content: [{ type: 'text', text: `💻 **Dell Precision Status:**\n\`\`\`\n${res.stdout || res.stderr}\n\`\`\`` }] };
  }

  if (name === 'dell_host_list_dir') {
    await ensureDellOnline(90, 60);
    const targetPath = args.path || '/opt/docker';
    const flags = args.show_hidden ? '-la' : '-l';
    const safePath = targetPath.replace(/'/g, "'\\''");
    const res = await sshExec(`ls ${flags} '${safePath}'`, 10);
    return { isError: !res.ok, content: [{ type: 'text', text: `📂 **Dell Directory \`${targetPath}\`:**\n\`\`\`\n${res.stdout || res.stderr}\n\`\`\`` }] };
  }

  if (name === 'dell_host_read_file') {
    await ensureDellOnline(90, 60);
    const targetPath = args.path;
    const start = Math.max(1, Number(args.start_line || 1));
    const end = Math.max(start, Number(args.end_line || start + 199));
    const safePath = targetPath.replace(/'/g, "'\\''");
    const cmd = `if [ -f '${safePath}' ]; then sed -n '${start},${end}p' '${safePath}'; else echo "File not found: ${safePath}"; exit 1; fi`;
    const res = await sshExec(cmd, 15);
    return { isError: !res.ok, content: [{ type: 'text', text: `📄 **Dell File \`${targetPath}\` (Lines ${start}-${end}):**\n\`\`\`\n${res.stdout || res.stderr}\n\`\`\`` }] };
  }

  if (name === 'dell_host_write_file') {
    await ensureDellOnline(90, 60);
    const targetPath = args.path;
    const safePath = targetPath.replace(/'/g, "'\\''");
    const b64 = Buffer.from(args.content || '', 'utf-8').toString('base64');
    const mode = String(args.mode || '0644').replace(/[^0-7]/g, '') || '0644';
    const cmd = `dir=$(dirname '${safePath}') && mkdir -p "$dir" && echo '${b64}' | base64 -d > '${safePath}' && chmod ${mode} '${safePath}' && ls -l '${safePath}'`;
    const res = await sshExec(cmd, 15);
    return {
      isError: !res.ok,
      content: [{ type: 'text', text: res.ok ? `✅ File written: \`${targetPath}\`\n\`\`\`\n${res.stdout}\n\`\`\`` : `❌ Failed to write \`${targetPath}\`:\n${res.stderr}` }],
    };
  }

  if (name === 'dell_host_docker_ps') {
    await ensureDellOnline(90, 60);
    const res = await sshExec(`docker ps ${args.all !== false ? '-a' : ''} --format "table {{.ID}}\\t{{.Names}}\\t{{.Status}}\\t{{.Ports}}\\t{{.Image}}"`, 10);
    return { isError: !res.ok, content: [{ type: 'text', text: `🐳 **Dell Docker Containers:**\n\`\`\`\n${res.stdout || res.stderr}\n\`\`\`` }] };
  }

  if (name === 'dell_host_docker_logs') {
    await ensureDellOnline(90, 60);
    const tail = Math.min(Number(args.tail || 50), 500);
    const res = await sshExec(`docker logs --tail ${tail} "${args.container}"`, 15);
    return { isError: !res.ok, content: [{ type: 'text', text: `📋 **Logs for \`${args.container}\` (${tail} lines):**\n\`\`\`\n${res.stdout || res.stderr || 'No output.'}\n\`\`\`` }] };
  }

  if (name === 'dell_host_power_action') {
    const action = args.action;
    if (action === 'status') {
      const cmd = `/usr/local/bin/idle-shutdown.sh 2>&1 || true; cat /var/run/idle_counter 2>/dev/null; [ -f /var/run/inhibit_idle_shutdown ] && echo "Lock: $(cat /var/run/inhibit_idle_shutdown)" || echo "Lock: NONE"`;
      const res = await sshExec(cmd, 10);
      return { content: [{ type: 'text', text: `⚡ **Power Status:**\n\`\`\`\n${res.stdout || res.stderr}\n\`\`\`` }] };
    }
    if (action === 'inhibit') {
      const res = await sshExec(`/usr/local/bin/inhibit-shutdown ${Number(args.duration_minutes || 60)}`, 10);
      return { content: [{ type: 'text', text: `🛡️ **Shutdown Inhibit:** ${res.stdout || res.stderr}` }] };
    }
    if (action === 'allow') {
      const res = await sshExec('/usr/local/bin/allow-shutdown', 10);
      return { content: [{ type: 'text', text: `🟢 **Shutdown Allowed:** ${res.stdout || res.stderr}` }] };
    }
    if (action === 'reboot' || action === 'poweroff') {
      await sshExec(`/usr/local/bin/allow-shutdown 2>/dev/null; systemctl ${action} --no-block`, 10);
      return { content: [{ type: 'text', text: `⏻ ${action} command issued to Dell Precision.` }] };
    }
    throw new Error(`Unknown action: ${action}`);
  }

  return null;
}
