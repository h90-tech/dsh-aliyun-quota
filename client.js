window.__ModuleLoader__.load({
  id: 'dsh-aliyun-quota',
  factory(require) {
    const React = require('react')
    const { createPortal } = require('react-dom')
    const h = React.createElement

    const NS = 'aliyunQuotaUi'
    const SLOT = 'conversation.composer.dock'
    const ENTRY_ID = 'aliyun-quota'
    const API_PATH = '/aliyun-quota/api/assets'

    const ZH = {
      'badge.label': '阿里云资产',
      'badge.tip': '阿里云资产：查看卡券余额和资金账户资产（只读）',
      'dialog.title': '阿里云资产',
      'dialog.refresh': '刷新',
      'dialog.refreshHint': '刷新：重新查询阿里云费用与成本',
      'dialog.close': '关闭',
      'status.loading': '正在读取…',
      'status.updated': '更新于 {time}',
      'cards.title': '卡券剩余额度',
      'cards.detail': '代金券 {count} 张 · 面值合计 {face}',
      'cards.prepaid': '储值卡 {count} 张 · 余额 {balance}',
      'cards.partial': '共 {count} 张，当前页仅汇总 {rows} 张。',
      'cards.empty': '尚未读取卡券余额',
      'funds.title': '资金账户 · 资产信息',
      'funds.available': '可用额度',
      'funds.cash': '现金余额',
      'funds.stored': '储值卡',
      'funds.count': '{count} 张',
      'funds.empty': '尚未读取资金账户资产',
      'empty.noSnapshot': '暂无资产数据。点刷新重试。',
      'empty.cardsHint': '点刷新重新查询。',
      'empty.fundsHint': '点刷新重新查询。',
      'error.title': '读取失败',
      'error.retry': '重试',
      'error.network': '网络错误，请稍后重试。',
      'error.badResponse': '接口返回了无法解析的内容。',
      'footer.scope': '只读 · 阿里云费用与成本 API',
      'footer.hint': '点击刷新会重新查询阿里云费用与成本。',
    }

    const EN = {
      'badge.label': 'Alibaba Cloud assets',
      'badge.tip': 'Alibaba Cloud assets: view coupon balance and fund-account assets (read-only)',
      'dialog.title': 'Alibaba Cloud assets',
      'dialog.refresh': 'Refresh',
      'dialog.refreshHint': 'Refresh: re-query Alibaba Cloud Billing and Cost',
      'dialog.close': 'Close',
      'status.loading': 'Loading…',
      'status.updated': 'Updated {time}',
      'cards.title': 'Coupon balance',
      'cards.detail': 'Vouchers: {count} · Total face value {face}',
      'cards.prepaid': 'Stored-value cards: {count} · Balance {balance}',
      'cards.partial': '{count} total; only the first {rows} on this page are summed.',
      'cards.empty': 'Coupon balance not loaded yet',
      'funds.title': 'Fund account · Assets',
      'funds.available': 'Available limit',
      'funds.cash': 'Cash balance',
      'funds.stored': 'Stored-value cards',
      'funds.count': '{count}',
      'funds.empty': 'Fund-account assets not loaded yet',
      'empty.noSnapshot': 'No asset data yet. Refresh to retry.',
      'empty.cardsHint': 'Refresh to query again.',
      'empty.fundsHint': 'Refresh to query again.',
      'error.title': 'Load failed',
      'error.retry': 'Retry',
      'error.network': 'Network error. Please try again.',
      'error.badResponse': 'The endpoint returned an unreadable response.',
      'footer.scope': 'Read-only · Alibaba Cloud Billing and Cost API',
      'footer.hint': 'Refresh queries Alibaba Cloud Billing and Cost again.',
    }

    const STYLES = `
.aqp-root{display:inline-flex;flex:none;order:2;max-width:100%;font-size:var(--dsh-content-font-size-secondary,13px);line-height:calc(20px + var(--dsh-content-font-delta-secondary,0px));font-variant-numeric:tabular-nums}
.aqp-trigger{display:inline-flex;align-items:center;gap:6px;flex:none;max-width:100%;padding:1px 8px;border:none;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:inherit;font-variant-numeric:tabular-nums;line-height:inherit;white-space:nowrap;cursor:pointer}
.aqp-trigger[aria-expanded='true']{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-primary)}
@media (hover:hover){.aqp-trigger:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-primary)}}
.aqp-trigger:focus-visible,.aqp-smallbtn:focus-visible,.aqp-iconbtn:focus-visible,.aqp-retry:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.aqp-trigger-icon{display:inline-flex;width:14px;height:14px;flex:none;color:var(--dsw-alias-brand-primary)}
.aqp-trigger-icon svg{display:block;width:14px;height:14px}
.aqp-trigger-label{min-width:0;overflow:hidden;text-overflow:ellipsis}
.aqp-panel{position:fixed;z-index:1100;box-sizing:border-box;left:0;top:0;visibility:hidden;width:min(388px,calc(100vw - 24px));max-height:calc(100dvh - 12px - max(12px,var(--dsh-frame-overlay-top,12px)));padding:14px;border:0;border-radius:var(--dsw-radius-lg,14px);background:var(--dsw-specific-menu,var(--dsw-alias-bg-overlay));backdrop-filter:var(--dsw-menu-backdrop-filter,blur(12px));--dsw-elevation-stroke-color:var(--dsw-alias-border-l1);box-shadow:var(--dsw-elevation-prominent,0 8px 28px rgba(0,0,0,.18));font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);cursor:default;overflow-x:hidden;overflow-y:auto;--dsh-scrollbar-thumb:var(--dsw-alias-border-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-label-secondary)}
.aqp-panel:focus{outline:none}
.aqp-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px}
.aqp-title{display:flex;align-items:center;gap:6px;min-width:0;color:var(--dsw-alias-label-primary);font-size:13px;font-weight:600}
.aqp-title svg{display:block;width:16px;height:16px;flex:none;color:var(--dsw-alias-brand-primary)}
.aqp-head-actions{display:flex;align-items:center;gap:4px;flex:none}
.aqp-smallbtn,.aqp-iconbtn{border:0.5px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;cursor:pointer}
.aqp-smallbtn{height:24px;padding:0 8px;border-radius:var(--dsw-radius-sm,6px)}
.aqp-iconbtn{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border-radius:var(--dsw-radius-sm,6px)}
.aqp-iconbtn svg{display:block;width:12px;height:12px}
@media (hover:hover){.aqp-smallbtn:hover,.aqp-iconbtn:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-primary)}}
.aqp-smallbtn:disabled{opacity:.5;cursor:default}
.aqp-section-head{display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin-top:6px}
.aqp-section-title{color:var(--dsw-alias-label-primary);font-size:12px;font-weight:500}
.aqp-muted{color:var(--dsw-alias-label-secondary);font-size:11px;white-space:nowrap}
.aqp-balance{margin-top:4px;color:var(--dsw-alias-label-primary);font-size:28px;line-height:34px;font-weight:600;font-variant-numeric:tabular-nums;letter-spacing:-0.02em}
.aqp-detail{margin-top:2px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;overflow-wrap:anywhere}
.aqp-help{margin-top:4px;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px}
.aqp-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin-top:6px}
.aqp-stat{padding:8px 9px;border:0.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-layer-1)}
.aqp-stat-label{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.aqp-stat-value{margin-top:2px;font-size:14px;line-height:20px;font-weight:600;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.aqp-section-divider{height:0.5px;margin:10px 0 0;border-top:0.5px solid var(--dsw-alias-border-l1)}
.aqp-empty,.aqp-loading{padding:12px 0 4px;color:var(--dsw-alias-label-secondary);font-size:12px}
.aqp-loading[role='status']{display:flex;align-items:center;gap:7px}
.aqp-loading::before{content:'';width:10px;height:10px;flex:none;border:1.5px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-brand-primary);border-radius:999px;animation:aqp-spin .8s linear infinite}
@keyframes aqp-spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.aqp-loading::before{animation:none}}
.aqp-note{margin-top:7px;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:17px;overflow-wrap:anywhere}
.aqp-warning{color:var(--dsw-alias-state-warn-primary)}
.aqp-error{padding:10px;border:0.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-layer-1);margin-top:8px}
.aqp-error-title{color:var(--dsw-alias-state-error-primary);font-weight:500}
.aqp-error-text{margin-top:3px;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.aqp-error-hint{margin-top:3px;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:17px;overflow-wrap:anywhere}
.aqp-retry{height:24px;margin-top:8px;padding:0 10px;border:0.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;cursor:pointer}
@media (hover:hover){.aqp-retry:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-1))}}
.aqp-foot{display:flex;flex-wrap:wrap;justify-content:space-between;gap:2px 10px;margin-top:10px;padding-top:8px;border-top:0.5px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px}
.aqp-foot-hint{margin-top:5px;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px}
`

    const moneyTwo = new Intl.NumberFormat(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
    const moneyExact = new Intl.NumberFormat(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 10,
    })
    const countFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 })

    function isNumber(value) {
      return typeof value === 'number' && Number.isFinite(value)
    }

    function fmtMoney(value, exact = false) {
      if (!isNumber(value)) return '—'
      return `¥${(exact ? moneyExact : moneyTwo).format(value)}`
    }

    function fmtCount(value) {
      return isNumber(value) ? countFormat.format(value) : '—'
    }

    function shortTime(iso) {
      const date = new Date(iso)
      if (Number.isNaN(date.getTime())) return ''
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    }

    function dayTime(iso) {
      const date = new Date(iso)
      if (Number.isNaN(date.getTime())) return ''
      return date.toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    }

    function gaugeGlyph({ size = 14 } = {}) {
      return h(
        'svg',
        {
          viewBox: '0 0 36 36',
          width: size,
          height: size,
          fill: 'none',
          'aria-hidden': true,
          focusable: 'false',
        },
        h('path', {
          d: 'M9.42 27.2A11.2 11.2 0 1 1 26.58 27.2',
          stroke: 'currentColor',
          strokeWidth: 3.2,
          strokeLinecap: 'round',
        }),
        h('path', {
          d: 'M18 21L24.4 14.75',
          stroke: 'currentColor',
          strokeWidth: 2.2,
          strokeLinecap: 'round',
        }),
        h('circle', { cx: 18, cy: 21, r: 2, fill: 'currentColor' }),
      )
    }

    function closeGlyph() {
      return h(
        'svg',
        {
          viewBox: '0 0 16 16',
          width: 12,
          height: 12,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinecap: 'round',
          'aria-hidden': true,
          focusable: 'false',
        },
        h('path', { d: 'M4 4l8 8M12 4l-8 8' }),
      )
    }

    function QuotaAssetDock(props) {
      const t = props.t
      const [open, setOpen] = React.useState(false)
      const [data, setData] = React.useState(null)
      const [error, setError] = React.useState(null)
      const [loading, setLoading] = React.useState(false)
      const [reloadKey, setReloadKey] = React.useState(0)
      const modeRef = React.useRef('cache')
      const rootRef = React.useRef(null)
      const buttonRef = React.useRef(null)
      const panelRef = React.useRef(null)
      const generatedId = React.useId()
      const panelId = `aqp-panel-${generatedId.replace(/[^A-Za-z0-9_-]/g, '')}`

      React.useEffect(() => {
        if (!open) return undefined
        const onPointerDown = (event) => {
          if (rootRef.current?.contains(event.target) || panelRef.current?.contains(event.target)) {
            return
          }
          const focusWasInside = panelRef.current?.contains(document.activeElement)
          setOpen(false)
          if (focusWasInside) buttonRef.current?.focus({ preventScroll: true })
        }
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            setOpen(false)
            buttonRef.current?.focus()
            return
          }
          if (event.key !== 'Tab') return
          const panel = panelRef.current
          if (!panel) return
          const focusables = Array.from(
            panel.querySelectorAll(
              'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
            ),
          ).filter((element) => element.getClientRects().length > 0)
          if (focusables.length === 0) {
            event.preventDefault()
            panel.focus()
            return
          }
          const first = focusables[0]
          const last = focusables[focusables.length - 1]
          const active = document.activeElement
          if (active === panel) {
            event.preventDefault()
            ;(event.shiftKey ? last : first).focus()
            return
          }
          if (event.shiftKey) {
            if (active === first || !panel.contains(active)) {
              event.preventDefault()
              last.focus()
            }
          } else if (active === last || !panel.contains(active)) {
            event.preventDefault()
            first.focus()
          }
        }
        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('keydown', onKeyDown)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown, true)
          document.removeEventListener('keydown', onKeyDown)
        }
      }, [open])

      React.useEffect(() => {
        if (!open) return undefined
        let cancelled = false
        const controller = new AbortController()
        const mode = modeRef.current
        modeRef.current = 'cache'
        setLoading(true)
        setError(null)
        async function load() {
          try {
            const query = mode === 'refresh' ? `?refresh=1&_=${Date.now()}` : `?_=${Date.now()}`
            const response = await fetch(`${API_PATH}${query}`, {
              signal: controller.signal,
              headers: { Accept: 'application/json' },
              cache: 'no-store',
            })
            let payload = null
            try {
              payload = await response.json()
            } catch {
              payload = null
            }
            if (!response.ok) {
              const info = payload?.error
              if (info) {
                throw Object.assign(new Error(info.message || `HTTP ${response.status}`), { info })
              }
              throw Object.assign(new Error(`HTTP ${response.status}`), { code: 'HTTP' })
            }
            if (!payload || typeof payload !== 'object') {
              throw Object.assign(new Error('BAD_RESPONSE'), { code: 'BAD_RESPONSE' })
            }
            if (!payload.ok) {
              const info = payload.error || { code: 'UNKNOWN_ERROR', message: 'UNKNOWN' }
              throw Object.assign(new Error(info.message || 'UNKNOWN'), { info })
            }
            if (!cancelled) {
              setData(payload)
              setError(null)
            }
          } catch (caught) {
            if (cancelled || caught?.name === 'AbortError') return
            if (caught?.info) setError(caught.info)
            else if (caught?.code === 'BAD_RESPONSE') setError({ code: 'BAD_RESPONSE' })
            else if (caught?.code === 'HTTP') {
              setError({ code: 'HTTP', message: caught?.message || 'HTTP error' })
            } else setError({ code: 'NETWORK' })
          } finally {
            if (!cancelled) setLoading(false)
          }
        }
        load()
        return () => {
          cancelled = true
          controller.abort()
        }
      }, [open, reloadKey])

      React.useLayoutEffect(() => {
        if (!open) return undefined
        const place = () => {
          const panel = panelRef.current
          const trigger = buttonRef.current
          if (panel === null || trigger === null) return
          const rect = trigger.getBoundingClientRect()
          const margin = 12
          const width = panel.offsetWidth
          const height = panel.offsetHeight
          const rawSafeTop = parseFloat(
            window.getComputedStyle(document.documentElement).getPropertyValue('--dsh-frame-overlay-top'),
          )
          const safeTop = Number.isFinite(rawSafeTop) ? Math.max(12, rawSafeTop) : 12
          const left = Math.min(
            Math.max(rect.left, margin),
            Math.max(margin, window.innerWidth - width - margin),
          )
          let top = rect.top - height - 8
          if (top < safeTop) top = Math.min(rect.bottom + 8, window.innerHeight - height - margin)
          panel.style.left = `${Math.round(left)}px`
          panel.style.top = `${Math.max(safeTop, Math.round(top))}px`
          panel.style.visibility = 'visible'
        }
        place()
        window.addEventListener('resize', place)
        window.addEventListener('scroll', place, true)
        return () => {
          window.removeEventListener('resize', place)
          window.removeEventListener('scroll', place, true)
        }
      }, [open, loading, data, error])

      React.useEffect(() => {
        if (!open) return
        panelRef.current?.focus({ preventScroll: true })
      }, [open])

      function refresh() {
        modeRef.current = 'refresh'
        setReloadKey((value) => value + 1)
      }

      function errorBlock(errorInfo) {
        const message =
          errorInfo?.code === 'BAD_RESPONSE'
            ? t('error.badResponse')
            : errorInfo?.code === 'NETWORK' || !errorInfo
              ? t('error.network')
              : errorInfo?.message || t('error.network')
        return h(
          'div',
          { className: 'aqp-error', role: 'alert' },
          h('div', { className: 'aqp-error-title' }, t('error.title')),
          h('div', { className: 'aqp-error-text' }, message),
          errorInfo?.hint ? h('div', { className: 'aqp-error-hint' }, errorInfo.hint) : null,
          h(
            'button',
            { type: 'button', className: 'aqp-retry', onClick: refresh },
            t('error.retry'),
          ),
        )
      }

      const assets = data?.assets ?? null
      const cards = assets?.cards ?? null
      const funds = assets?.funds ?? null
      const warnings = Array.isArray(data?.warnings) ? data.warnings : []

      function updatedText(iso) {
        const time = iso ? dayTime(iso) : ''
        return time ? t('status.updated', { time }) : ''
      }

      function sectionHead(title, iso) {
        return h(
          'div',
          { className: 'aqp-section-head' },
          h('span', { className: 'aqp-section-title' }, title),
          updatedText(iso) ? h('span', { className: 'aqp-muted' }, updatedText(iso)) : null,
        )
      }

      function cardsSection() {
        if (!cards) {
          return h(
            React.Fragment,
            null,
            sectionHead(t('cards.title')),
            h('div', { className: 'aqp-empty' }, t('cards.empty')),
            h('div', { className: 'aqp-help' }, t('empty.cardsHint')),
          )
        }
        return h(
          React.Fragment,
          null,
          sectionHead(t('cards.title'), cards.updated_at),
          h(
            'div',
            { className: 'aqp-balance' },
            fmtMoney(
              isNumber(cards.total_balance) ? cards.total_balance : cards.coupon_balance,
              true,
            ),
          ),
          h(
            'div',
            { className: 'aqp-detail' },
            t('cards.detail', {
              count: fmtCount(cards.coupon_count),
              face: fmtMoney(cards.coupon_face_total),
            }),
          ),
          h(
            'div',
            { className: 'aqp-detail' },
            t('cards.prepaid', {
              count: fmtCount(cards.prepaid_count),
              balance: fmtMoney(cards.prepaid_balance),
            }),
          ),
        )
      }

      function fundsSection() {
        if (!funds) {
          return h(
            React.Fragment,
            null,
            sectionHead(t('funds.title')),
            h('div', { className: 'aqp-empty' }, t('funds.empty')),
            h('div', { className: 'aqp-help' }, t('empty.fundsHint')),
          )
        }
        const stat = (label, value) =>
          h(
            'div',
            { className: 'aqp-stat' },
            h('div', { className: 'aqp-stat-label' }, label),
            h('div', { className: 'aqp-stat-value' }, value),
          )
        return h(
          React.Fragment,
          null,
          sectionHead(t('funds.title'), funds.updated_at),
          h(
            'div',
            { className: 'aqp-stats' },
            stat(t('funds.available'), fmtMoney(funds.available_limit)),
            stat(t('funds.cash'), fmtMoney(funds.cash_balance)),
            stat(t('funds.stored'), t('funds.count', { count: fmtCount(funds.stored_card_count) })),
          ),
        )
      }

      const latestStamp = [cards?.updated_at, funds?.updated_at]
        .filter(Boolean)
        .sort()
        .at(-1)

      const panel = h(
        'div',
        {
          ref: panelRef,
          id: panelId,
          className: 'aqp-panel',
          role: 'dialog',
          tabIndex: -1,
          'aria-label': t('dialog.title'),
          'aria-busy': loading,
          'data-aliyun-quota-dialog': '',
        },
        h(
          'div',
          { className: 'aqp-head' },
          h(
            'div',
            { className: 'aqp-title' },
            gaugeGlyph({ size: 16 }),
            h('span', null, t('dialog.title')),
          ),
          h(
            'div',
            { className: 'aqp-head-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'aqp-smallbtn',
                disabled: loading,
                title: t('dialog.refreshHint'),
                'aria-label': t('dialog.refreshHint'),
                onClick: refresh,
              },
              t('dialog.refresh'),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'aqp-iconbtn',
                'aria-label': t('dialog.close'),
                onClick: () => {
                  setOpen(false)
                  buttonRef.current?.focus()
                },
              },
              closeGlyph(),
            ),
          ),
        ),
        loading
          ? h('div', { className: 'aqp-loading', role: 'status', 'aria-live': 'polite' }, t('status.loading'))
          : null,
        error ? errorBlock(error) : null,
        warnings.map((warning, index) =>
          h('div', { key: index, className: 'aqp-note aqp-warning', role: 'status' }, warning),
        ),
        data && !assets
          ? h(React.Fragment, null, h('div', { className: 'aqp-empty' }, t('empty.noSnapshot')))
          : null,
        assets
          ? h(
              React.Fragment,
              null,
              cardsSection(),
              h('div', { className: 'aqp-section-divider', 'aria-hidden': true }),
              fundsSection(),
            )
          : null,
        h(
          'div',
          { className: 'aqp-foot' },
          h(
            'span',
            null,
            t('footer.scope'),
          ),
          h(
            'span',
            null,
            latestStamp ? t('status.updated', { time: shortTime(latestStamp) }) : t('footer.hint'),
          ),
        ),
        latestStamp ? h('div', { className: 'aqp-foot-hint' }, t('footer.hint')) : null,
      )

      return h(
        React.Fragment,
        null,
        h('style', { 'data-plugin-css': ENTRY_ID }, STYLES),
        h(
          'span',
          { ref: rootRef, className: 'aqp-root', 'data-aliyun-quota': '' },
          h(
            'button',
            {
              ref: buttonRef,
              type: 'button',
              className: 'aqp-trigger',
              'aria-haspopup': 'dialog',
              'aria-expanded': open,
              'aria-controls': open ? panelId : undefined,
              'aria-label': t('badge.tip'),
              title: t('badge.tip'),
              onClick: () => setOpen((value) => !value),
            },
            h('span', { className: 'aqp-trigger-icon', 'aria-hidden': true }, gaugeGlyph()),
            h('span', { className: 'aqp-trigger-label' }, t('badge.label')),
          ),
          open ? createPortal(panel, document.body) : null,
        ),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(
          () => ctx.locale.register(NS, { zh: ZH, en: EN }),
          'aliyun-quota: composer dictionary',
        )
        ctx.slots.inject(SLOT, () =>
          ctx.slots.register(
            { name: SLOT, id: ENTRY_ID, order: 20, locale: NS },
            QuotaAssetDock,
          ),
        )
      },
    }
  },
})
