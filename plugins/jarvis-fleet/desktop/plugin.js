/**
 * Jarvis Fleet — unified Hermes Webapp & Desktop plugin.
 * Plain ESM, uncompiled (uses jsx/jsxs from react/jsx-runtime).
 */

import {
  Badge,
  Button,
  cn,
  EmptyState,
  ErrorState,
  GlyphSpinner,
  haptic,
  host,
  PALETTE_AREA,
  PanelBlock,
  PanelHeader,
  PanelMeta,
  ROUTES_AREA,
  ScrollArea,
  SIDEBAR_NAV_AREA,
  StatusDot,
  Tip,
  usePluginI18n,
  useQuery,
  useValue
} from '@hermes/plugin-sdk'
import { jsx, jsxs } from 'react/jsx-runtime'

const ID = 'jarvis-fleet'
const ROUTE = '/jarvis-fleet'
const QUERY_KEY = ['plugin', ID, 'overview']

function useFleetOverview(ctx) {
  return useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => ctx.rest('/overview', { timeoutMs: 8000 }),
    refetchInterval: 30000,
    staleTime: 10000,
    retry: 1
  })
}

function FleetStatusChip({ ctx }) {
  const t = usePluginI18n(ID)
  const query = useFleetOverview(ctx)
  const summary = query.data?.summary
  const ok = Boolean(summary?.all_ok)
  const label = summary ? t('chipCount', summary.up, summary.total) : t('chipLoading')

  return jsx(Tip, {
    label: t('chipTip'),
    children: jsxs('button', {
      type: 'button',
      className: cn(
        'inline-flex h-full items-center gap-1.5 px-1.5 text-[0.6875rem] transition-colors',
        'text-(--ui-text-tertiary) hover:bg-(--chrome-action-hover) hover:text-foreground'
      ),
      onClick: () => {
        haptic('tap')
        host.navigate(ROUTE)
      },
      children: [
        jsx(StatusDot, { status: query.isError ? 'error' : ok ? 'ok' : summary ? 'warning' : 'idle' }),
        jsx('span', { className: 'tabular-nums', children: label })
      ]
    })
  })
}

function FleetPage({ ctx }) {
  const t = usePluginI18n(ID)
  const gateway = useValue(host.state.gateway)
  const profile = useValue(host.state.profile)
  const query = useFleetOverview(ctx)
  const data = query.data
  const services = Array.isArray(data?.services) ? data.services : []
  const arch = Array.isArray(data?.architecture) ? data.architecture : []

  return jsxs('div', {
    className: 'flex h-full min-h-0 flex-col bg-(--ui-bg-primary) text-(--ui-text-primary)',
    children: [
      jsxs(PanelHeader, {
        className: 'flex items-center justify-between border-b border-(--ui-stroke-tertiary) px-4 py-3',
        children: [
          jsxs('div', {
            className: 'min-w-0',
            children: [
              jsx('div', { className: 'text-sm font-semibold', children: t('pageTitle') }),
              jsx(PanelMeta, {
                children: t('pageMeta', profile || 'default', gateway || 'unknown')
              })
            ]
          }),
          jsxs('div', {
            className: 'flex items-center gap-2',
            children: [
              data?.summary
                ? jsx(Badge, {
                    variant: data.summary.all_ok ? 'default' : 'secondary',
                    children: t('summaryBadge', data.summary.up, data.summary.total)
                  })
                : null,
              jsxs(Button, {
                size: 'sm',
                variant: 'outline',
                disabled: query.isFetching,
                onClick: () => {
                  haptic('tap')
                  query.refetch()
                },
                children: [
                  query.isFetching ? jsx(GlyphSpinner, { className: 'mr-1.5 size-3' }) : null,
                  t('refresh')
                ]
              })
            ]
          })
        ]
      }),
      jsx(ScrollArea, {
        className: 'flex-1',
        children: jsxs('div', {
          className: 'mx-auto flex max-w-5xl flex-col gap-4 p-4',
          children: [
            query.isError
              ? jsx(ErrorState, {
                  title: t('errorTitle'),
                  message: String(query.error?.message || query.error || t('errorHint'))
                })
              : services.length === 0
                ? jsx(EmptyState, {
                    title: query.isLoading ? t('loadingTitle') : t('emptyTitle'),
                    description: t('emptyDesc')
                  })
                : jsx('div', {
                    className: 'grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3',
                    children: services.map(svc =>
                      jsxs(
                        PanelBlock,
                        {
                          className: 'flex flex-col gap-2 rounded-lg border border-(--ui-stroke-tertiary) bg-(--ui-bg-secondary) p-3',
                          children: [
                            jsxs('div', {
                              className: 'flex items-center justify-between gap-2',
                              children: [
                                jsxs('div', {
                                  className: 'flex min-w-0 items-center gap-2',
                                  children: [
                                    jsx(StatusDot, { status: svc.ok ? 'ok' : 'error' }),
                                    jsx('span', { className: 'truncate text-sm font-medium', children: svc.label })
                                  ]
                                }),
                                jsx(Badge, {
                                  variant: svc.ok ? 'default' : 'destructive',
                                  children: svc.ok ? t('up') : svc.error || t('down')
                                })
                              ]
                            }),
                            jsx('div', {
                              className: 'text-xs text-(--ui-text-tertiary)',
                              children: svc.role
                            }),
                            jsxs('div', {
                              className: 'mt-auto flex items-center justify-between pt-1 text-[0.7rem] text-(--ui-text-tertiary)',
                              children: [
                                jsx('span', {
                                  className: 'tabular-nums',
                                  children: t('latency', svc.latency_ms, svc.status_code ?? '—')
                                }),
                                svc.external_url
                                  ? jsx('button', {
                                      type: 'button',
                                      className: 'underline hover:text-(--ui-text-primary)',
                                      onClick: () => ctx.os.openExternal(svc.external_url),
                                      children: t('open')
                                    })
                                  : null
                              ]
                            })
                          ]
                        },
                        svc.id
                      )
                    )
                  }),
            arch.length > 0
              ? jsxs(PanelBlock, {
                  className: 'rounded-lg border border-(--ui-stroke-tertiary) bg-(--ui-bg-secondary) p-3',
                  children: [
                    jsx('div', { className: 'mb-2 text-xs font-semibold uppercase tracking-wide text-(--ui-text-tertiary)', children: t('prioHeading') }),
                    jsx('div', {
                      className: 'flex flex-col gap-1.5',
                      children: arch.map(row =>
                        jsxs(
                          'div',
                          {
                            className: 'flex flex-wrap items-baseline gap-2 border-b border-(--ui-stroke-tertiary) pb-1.5 text-xs last:border-b-0 last:pb-0',
                            children: [
                              jsx(Badge, { variant: 'outline', children: `P${row.prio}` }),
                              jsx('span', { className: 'font-medium', children: row.layer }),
                              jsx('span', { className: 'text-(--ui-text-tertiary)', children: row.scope })
                            ]
                          },
                          row.prio
                        )
                      )
                    })
                  ]
                })
              : null
          ]
        })
      })
    ]
  })
}

export default {
  id: ID,
  name: 'Jarvis Fleet',
  register(ctx) {
    ctx.i18n.register({
      en: {
        navLabel: 'Fleet',
        paletteLabel: 'Open Jarvis Fleet',
        pageTitle: 'Jarvis Fleet Overview',
        pageMeta: (profile, state) => `Profile: ${profile} · Gateway: ${state}`,
        summaryBadge: (up, total) => `${up}/${total} online`,
        chipCount: (up, total) => `Fleet ${up}/${total}`,
        chipLoading: 'Fleet …',
        chipTip: 'Open Jarvis Fleet overview',
        refresh: 'Refresh',
        up: 'UP',
        down: 'DOWN',
        open: 'Open',
        latency: (ms, code) => `${ms} ms · HTTP ${code}`,
        errorTitle: 'Fleet backend unavailable',
        errorHint: 'Enable plugin "jarvis-fleet" in config.yaml (plugins.enabled) to load plugin_api.py.',
        loadingTitle: 'Probing fleet services…',
        emptyTitle: 'No fleet telemetry yet',
        emptyDesc: 'Click Refresh to query internal fleet endpoints.',
        prioHeading: 'Target Priority Architecture'
      },
      de: {
        navLabel: 'Fleet',
        paletteLabel: 'Jarvis Fleet öffnen',
        pageTitle: 'Jarvis Fleet-Übersicht',
        pageMeta: (profile, state) => `Profil: ${profile} · Gateway: ${state}`,
        summaryBadge: (up, total) => `${up}/${total} online`,
        chipCount: (up, total) => `Fleet ${up}/${total}`,
        chipLoading: 'Fleet …',
        chipTip: 'Jarvis Fleet-Übersicht öffnen',
        refresh: 'Aktualisieren',
        up: 'OK',
        down: 'DOWN',
        open: 'Öffnen',
        latency: (ms, code) => `${ms} ms · HTTP ${code}`,
        errorTitle: 'Fleet-Backend nicht erreichbar',
        errorHint: 'Plugin "jarvis-fleet" in config.yaml (plugins.enabled) aktivieren, damit plugin_api.py geladen wird.',
        loadingTitle: 'Prüfe Fleet-Dienste…',
        emptyTitle: 'Noch keine Telemetrie',
        emptyDesc: 'Auf Aktualisieren klicken, um die Dienste abzufragen.',
        prioHeading: 'Ziel-Prioritätenarchitektur'
      }
    })

    ctx.register({
      id: 'fleet-page',
      area: ROUTES_AREA,
      data: { path: ROUTE },
      render: () => jsx(FleetPage, { ctx })
    })

    ctx.register({
      id: 'fleet-nav',
      area: SIDEBAR_NAV_AREA,
      order: 60,
      data: { path: ROUTE, label: 'Fleet', codicon: 'server-environment' }
    })

    ctx.register({
      id: 'fleet-chip',
      area: 'statusBar.right',
      order: 120,
      render: () => jsx(FleetStatusChip, { ctx })
    })

    ctx.register({
      id: 'fleet-command',
      area: PALETTE_AREA,
      data: {
        label: 'Open Jarvis Fleet',
        keywords: ['fleet', 'jarvis', 'omniroute', 'mcphub', 'health'],
        run: () => host.navigate(ROUTE)
      }
    })
  }
}
