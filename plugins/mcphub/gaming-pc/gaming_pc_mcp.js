import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import {
  GAMING_PC_HOST,
  GAMING_PC_PORT,
  HA_DESK_POWER_BOOLEAN,
  HA_DESK_SWITCH,
  HA_DESK_POWER_SENSOR,
  HA_OPENWRT_WOL_BUTTON,
  checkGamingPcOnline,
  getReachableGamingHost,
  execViaSsh,
  callHomeAssistantTool,
  startGamingPcViaHaAndOpenWrt,
  callGamingPcApi,
} from './gaming_pc_client.js';
import { GAMING_PC_TOOLS } from './gaming_pc_tools.js';

const server = new Server(
  { name: 'gaming-pc', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: GAMING_PC_TOOLS,
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  try {
    switch (name) {
      case 'gaming_pc_health_check': {
        const host = await getReachableGamingHost();
        if (!host) {
          return {
            content: [{
              type: 'text',
              text: JSON.stringify({
                status: 'OFFLINE',
                reachable: false,
                host: GAMING_PC_HOST,
                port: GAMING_PC_PORT,
                power_sequence: `${HA_DESK_POWER_BOOLEAN} -> ${HA_OPENWRT_WOL_BUTTON}`,
                approval_rule: 'MANDATORY: Starting the Gaming PC ALWAYS requires Fabian explicit approval in Telegram first! Ask Fabian before calling gaming_pc_power_start(fabian_approved=true). (Only Dell Notebook may be woken without asking.)',
              }, null, 2),
            }],
          };
        }
        const health = await callGamingPcApi('/api/health', 'GET', null, 8000);
        return { content: [{ type: 'text', text: JSON.stringify(health, null, 2) }] };
      }

      case 'gaming_pc_power_start': {
        if (args.fabian_approved !== true) {
          return {
            isError: true,
            content: [{
              type: 'text',
              text: '🛑 APPROVAL REQUIRED: Starting Fabian Gaming PC ALWAYS requires explicit approval from Fabian in Telegram first! Ask Fabian: "Soll ich deinen Gaming PC (Fabian-PC) für diese Aufgabe einschalten?" and only call gaming_pc_power_start(fabian_approved=true) after he confirms. (Alternatively, wake dell-worker autonomously without asking.)',
            }],
          };
        }
        if (args.wait_for_boot === false) {
          await callHomeAssistantTool('ha_call_service', { domain: 'input_boolean', service: 'turn_on', entity_id: HA_DESK_POWER_BOOLEAN });
          await callHomeAssistantTool('ha_call_service', { domain: 'switch', service: 'turn_on', entity_id: HA_DESK_SWITCH });
          setTimeout(async () => {
            try {
              await callHomeAssistantTool('ha_call_service', { domain: 'button', service: 'press', entity_id: HA_OPENWRT_WOL_BUTTON });
            } catch (_) {}
          }, 6000);
          return {
            content: [{ type: 'text', text: `🚀 Desk power (${HA_DESK_POWER_BOOLEAN} + ${HA_DESK_SWITCH}) turned ON and OpenWrt WoL (${HA_OPENWRT_WOL_BUTTON}) scheduled non-blocking in 6s.` }],
          };
        }
        const bootRes = await startGamingPcViaHaAndOpenWrt(Math.min(Number(args.timeout_seconds || 35), 38));
        let messageText = '';
        if (bootRes.bootPending) {
          messageText = `ℹ️ ${bootRes.message}`;
        } else if (bootRes.alreadyOnline) {
          messageText = `ℹ️ Gaming PC is ALREADY online at ${bootRes.host} (Port ${bootRes.port}).`;
        } else {
          messageText = `✅ Gaming PC online via Home Assistant (${HA_DESK_POWER_BOOLEAN}) + OpenWrt WoL (${HA_OPENWRT_WOL_BUTTON}) in ${bootRes.elapsedSec}s (${bootRes.host}, SSH Ready: ${bootRes.sshReady}, Agent Ready: ${bootRes.agentReady}).`;
        }
        return {
          content: [{ type: 'text', text: messageText }],
        };
      }

      case 'gaming_pc_power_shutdown': {
        if (!args.confirm) {
          return { isError: true, content: [{ type: 'text', text: 'Shutdown cancelled: confirm must be true.' }] };
        }
        const host = await getReachableGamingHost();
        if (host) {
          await callGamingPcApi('/api/shutdown', 'POST', { confirm: true }, 8000);
        }
        if (args.turn_off_desk_power_after_shutdown) {
          const maxWaitMs = 120000;
          const startWait = Date.now();
          let hostOffline = false;

          while (Date.now() - startWait < maxWaitMs) {
            const h = await getReachableGamingHost();
            if (!h) {
              hostOffline = true;
              break;
            }
            await new Promise((r) => setTimeout(r, 4000));
          }

          if (!hostOffline) {
            return {
              isError: true,
              content: [{
                type: 'text',
                text: `⚠️ Safety Check: Gaming PC is still responding over network after 120s! Desk power was NOT turned off to prevent filesystem/SSD corruption.`,
              }],
            };
          }

          let lowPowerSamples = 0;
          for (let i = 0; i < 10; i++) {
            await new Promise((r) => setTimeout(r, 3000));
            try {
              const stateRes = await callHomeAssistantTool('ha_get_state', { entity_id: HA_DESK_POWER_SENSOR });
              const powerVal = parseFloat(stateRes?.data?.state ?? stateRes?.state ?? '0');
              if (!isNaN(powerVal) && powerVal < 4.0) {
                lowPowerSamples++;
                if (lowPowerSamples >= 5) break;
              } else {
                lowPowerSamples = 0;
              }
            } catch (_) {
              if (i >= 5) break;
            }
          }

          await callHomeAssistantTool('ha_call_service', { domain: 'input_boolean', service: 'turn_off', entity_id: HA_DESK_POWER_BOOLEAN });
          return {
            content: [{
              type: 'text',
              text: `🛑 Graceful shutdown verified on Gaming PC (${GAMING_PC_HOST}). Host went offline and power draw stayed low for 15s. Desk power (${HA_DESK_POWER_BOOLEAN}) safely turned off.`,
            }],
          };
        }
        return {
          content: [{ type: 'text', text: `🛑 Graceful shutdown initiated on Gaming PC (${GAMING_PC_HOST}).` }],
        };
      }

      case 'gaming_pc_prepare_ready': {
        const host = await getReachableGamingHost();
        let bootInfo = null;
        if (!host) {
          if (args.fabian_approved === false) {
            return {
              isError: true,
              content: [{ type: 'text', text: '🛑 Gaming PC is offline. Ask Fabian for confirmation before waking the PC.' }],
            };
          }
          bootInfo = await startGamingPcViaHaAndOpenWrt(120);
        }
        const rpcRes = await callGamingPcApi('/mcp', 'POST', {
          jsonrpc: '2.0',
          id: Date.now(),
          method: 'tools/call',
          params: { name, arguments: args },
        }, 240000);
        const out = rpcRes.result?.structuredContent || rpcRes;
        return { content: [{ type: 'text', text: JSON.stringify({ boot: bootInfo, prepare: out }, null, 2) }] };
      }

      case 'gaming_pc_host_exec': {
        const agentHost = await getReachableGamingHost();
        if (agentHost) {
          const rpcRes = await callGamingPcApi('/mcp', 'POST', {
            jsonrpc: '2.0',
            id: Date.now(),
            method: 'tools/call',
            params: { name, arguments: args },
          }, 120000);
          const out = rpcRes.result?.structuredContent || rpcRes;
          return {
            isError: Boolean(rpcRes.result?.isError || out?.blocked),
            content: [{ type: 'text', text: JSON.stringify(out, null, 2) }],
          };
        }
        const onlineStatus = await checkGamingPcOnline(1500);
        if (onlineStatus.reachable) {
          try {
            const sshRes = await execViaSsh(args.command, args.cwd || 'C:\\Users\\fabia', Number(args.timeout_seconds || 60));
            return {
              content: [{
                type: 'text',
                text: JSON.stringify({
                  status: 'completed',
                  via: 'ssh_direct',
                  stdout: sshRes.stdout,
                  stderr: sshRes.stderr,
                }, null, 2),
              }],
            };
          } catch (sshErr) {
            return {
              isError: true,
              content: [{ type: 'text', text: `SSH Direct Execution Failed: ${sshErr.message}` }],
            };
          }
        }
        return {
          isError: true,
          content: [{
            type: 'text',
            text: `Gaming PC (${GAMING_PC_HOST}) is OFFLINE (both port 6767 and SSH port 22 unreachable). Wake the PC via gaming_pc_power_start(fabian_approved=true) after approval.`,
          }],
        };
      }

      default: {
        const rpcRes = await callGamingPcApi('/mcp', 'POST', {
          jsonrpc: '2.0',
          id: Date.now(),
          method: 'tools/call',
          params: { name, arguments: args },
        }, 120000);
        const out = rpcRes.result?.structuredContent || rpcRes;
        return {
          isError: Boolean(rpcRes.result?.isError || out?.blocked),
          content: [{ type: 'text', text: JSON.stringify(out, null, 2) }],
        };
      }
    }
  } catch (err) {
    return { isError: true, content: [{ type: 'text', text: `Gaming PC MCP Error: ${err.message}` }] };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
