// Console pages across apps: status, app list, outbound queue, suppressions, logs, reports,
// IP warm-up, developer invites, MCP and the setup wizard.

export const SYSTEM_PAGES_JS = String.raw`
let appsCache = null
let liveTimer = null
/** 'admin' or 'guest' (a pass holder); guests call /console/api and see only their apps. */
let ROLE = 'admin'
let BASE = '/admin'
let ME = null
const isAdmin = () => ROLE === 'admin'

async function apps() {
  if (!appsCache) appsCache = (await api('GET', '/apps')).apps
  return appsCache
}
const appSlug = (id) => (appsCache || []).find((a) => a.id === id)?.slug || (id ? id.slice(0, 8) : '')
const appFilter = (value, onchange) => filterSelect(t('App'), value, [['', t('All')], ...(appsCache || []).map((a) => [a.id, a.name])], onchange)

/** A row that opens a line of details under itself. */
function expandable(cells, details) {
  const open = h('button', { type: 'button', class: 'icon-btn expander', 'aria-expanded': 'false', 'aria-label': t('Details') }, icon('right', 15))
  const row = tr([h('td', { class: 'open-cell' }, open), ...cells])
  row.classList.add('click')
  let detail = null
  row.addEventListener('click', (e) => {
    if (e.target.closest('a,button:not(.expander)') || String(getSelection())) return
    if (detail) { detail.remove(); detail = null } else {
      detail = h('tr', { class: 'detail' }, h('td', { colspan: row.cells.length }, h('div', { class: 'stack' }, details())))
      row.after(detail)
    }
    open.setAttribute('aria-expanded', String(Boolean(detail)))
  })
  return row
}

// ---------------------------------------------------------------- system status

function blocklistCard(b) {
  if (!b || !b.enabled) return [h('p', { class: 'muted' }, t('Blocklist monitoring is off (set OUTBOUND_IPS).'))]
  const st = b.status
  if (!st) return [h('p', { class: 'muted' }, t('First blocklist check has not run yet.'))]
  return [
    h('div', { class: 'row' }, st.hits.length ? badge('Listed', 'err') : st.failed ? badge('Incomplete', 'warn') : badge('Clean', 'ok'), h('span', { class: 'muted small' }, t('Last check: '), when(st.checked_at))),
    h('div', { class: 'tags' }, [...st.ips, ...st.domains].map((x) => h('code', { class: 'tag' }, x))),
    (st.failed > 0 || !st.spamhaus) && h('p', { class: 'muted small' }, [st.failed > 0 && tf('{n} of {all} queries failed', { n: st.failed, all: st.queries }), !st.spamhaus && t('Spamhaus off (no DQS key)')].filter(Boolean).join(' · ')),
    st.hits.length > 0 && table([t('List'), t('Listed'), t('Codes')], st.hits.map((x) => tr([x.list, h('code', {}, x.target), h('code', {}, x.codes.join(', '))])))]
}

async function pageStatus() {
  const soft = (path) => api('GET', path, undefined, true).catch((err) => { if (err.name === 'AbortError') throw err; return null })
  const [o, problems, bl, al] = await Promise.all([api('GET', '/overview'), api('GET', '/logs?level=warn&limit=8'), soft('/blocklists'), soft('/alerts')])
  await apps()
  const out = o.outbound_24h
  const done = (out.delivered || 0) + (out.bounced || 0)
  const paused = appsCache.filter((a) => a.sending_paused)
  render(
    pageHead(t('System status'), { text: t('The last 24 hours across all apps.') }),
    bl?.status?.hits.length > 0 && callout('err', t('Our address is on a blocklist'), bl.status.hits.map((x) => x.target + ' · ' + x.list).join(', ')),
    paused.map((a) => callout('warn', tf('Sending is paused for {name}', { name: a.name }), a.sending_paused_reason, btn(t('Open'), '', null, { href: '#/apps/' + a.id }))),
    metrics(lead(metric(t('Delivered'), number(out.delivered), tf('{rate} of finished mail', { rate: percent(out.delivered || 0, done) }), '#/outbound?status=delivered')),
      lead(metric(t('Bounced'), number(out.bounced), '', '#/outbound?status=bounced')),
      lead(metric(t('Waiting in the queue'), number(o.outbound_queued), '', '#/outbound?status=queued')),
      lead(metric(t('Errors'), number(o.logs_24h.error), tf('{n} warnings', { n: number(o.logs_24h.warn) }), '#/logs?level=error&range=24h'))),
    h('div', { class: 'cols even' },
      h('section', { class: 'card stack' }, sectionHead(t('Blocklists')), blocklistCard(bl)),
      h('section', { class: 'card stack' }, sectionHead(t('Alerts'), '', al?.channels.length > 0 && btn(t('Send test alert'), '', async () => { await api('POST', '/alerts/test'); toast(t('Test alert sent')) }, { small: true })),
        al?.channels.length ? h('p', {}, t('Alerts go to: ') + al.channels.join(', ')) : h('p', { class: 'muted' }, t('Alerts are only logged. Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID to get them on Telegram.')))),
    h('section', { class: 'card flush' }, sectionHead(t('Latest warnings and errors'), '', btn(t('All logs'), 'ghost', null, { href: '#/logs?level=warn', small: true })),
      problems.events.length ? logTable(problems.events) : nothing(t('No warnings or errors in recent logs.'))),
    metrics(metric(t('Apps'), number(o.apps.total), o.apps.suspended > 0 ? tf('{n} suspended', { n: o.apps.suspended }) : '', '#/apps'), metric(t('Accounts'), number(o.accounts), '', '#/accounts'), metric(t('Stored messages'), number(o.messages.count), fmtBytes(o.messages.bytes)), metric(t('Suppression list'), number(o.suppressions), '', '#/suppressions')),
  )
}

// ---------------------------------------------------------------- apps

/** The guest's pass limits, shown on their screens. */
function passSummary(count) {
  const p = ME && ME.pass
  if (!p) return ''
  const on = Object.keys(FEATURES).filter((f) => p.features[f]).map(featureName)
  return h('section', { class: 'card stack' }, sectionHead(t('Your invite'), t('What your apps may use.')),
    h('dl', { class: 'kv' }, h('dt', {}, t('Apps')), h('dd', {}, count + ' / ' + p.max_apps), h('dt', {}, t('Daily send limit')), h('dd', {}, tf('at most {n} per app', { n: number(p.max_daily_send_limit) })), h('dt', {}, t('Accounts')), h('dd', {}, p.max_accounts === null ? t('unlimited') : tf('at most {n} per app', { n: p.max_accounts })),
      p.expires_at && [h('dt', {}, t('Expires')), h('dd', {}, fmtTime(p.expires_at))], h('dt', {}, t('Features')), h('dd', { class: 'tags' }, on.map((x) => h('span', { class: 'tag' }, x)))))
}

async function pageApps() {
  appsCache = null
  const list = await apps()
  const full = !isAdmin() && list.length >= ME.pass.max_apps
  const create = (kind) => btn(t('New app'), kind, null, { href: '#/setup', icon: 'plus' })
  render(
    pageHead(t('Apps'), { text: t('Each app has its own domain, accounts, keys and limits.'), actions: list.length > 0 && !full && create('primary') }),
    list.length
      ? h('div', { class: 'tiles' }, list.map((a) => h('a', { class: 'card tile', href: '#/apps/' + a.id },
        h('div', { class: 'row' }, avatar(a.name), a.status !== 'active' ? statusBadge(a.status) : a.sending_paused ? badge('sending paused', 'warn') : badge('active', 'ok')),
        h('div', {}, h('strong', {}, a.name), h('span', { class: 'muted small' }, a.mail_domain)))))
      : h('div', { class: 'card' }, empty('apps', t('Set up the first app'), t('An app is one project that sends or receives mail. The setup takes about a minute.'), create('primary'))),
    passSummary(list.length))
}

async function pageAllAccounts(params) {
  await apps()
  const f = { app_id: params.get('app_id') || '', q: params.get('q') || '' }
  const change = () => { keepQuery('#/accounts', f); return list.refresh() }
  const list = remoteList(accountCols(true), [searchBox(f.q, t('Search address'), (v) => { f.q = v; change() }), appFilter(f.app_id, (v) => { f.app_id = v; change() })], async () => {
    const { accounts } = await api('GET', '/accounts' + qs(f))
    return { rows: accounts.map((x) => { const href = '#/apps/' + x.app_id + '/accounts/' + x.id; return tr([mainCell(x.address, x.display_name, href), x.app_slug, number(x.messages), x.forward_to.length ? x.forward_to.join(', ') + (x.forward_keep_copy ? '' : t(' (no copy)')) : h('span', { class: 'muted' }, '–'), when(x.created_at)], href) }) }
  })
  render(pageHead(t('Accounts'), { text: t('Every mailbox on this server. New accounts are opened inside an app.') }), list)
  await list.refresh()
}

// ---------------------------------------------------------------- outbound queue

const OUTBOUND_STATUSES = [['', t('All')], ['queued', t('Waiting')], ['delivered', t('Delivered')], ['bounced', t('Bounced')], ['suppressed', t('Suppressed')], ['canceled', t('Canceled')], ['expired', t('Expired')]]

async function pageOutbound(params, a) {
  await apps()
  const f = { app_id: a ? a.id : params.get('app_id') || '', status: params.get('status') || '', q: params.get('q') || '' }
  const base = a ? appPath(a, 'outbound') : '#/outbound'
  const change = () => { keepQuery(base, a ? { ...f, app_id: '' } : f); return Promise.all([list.refresh(), showDeferred()]) }
  const deferred = h('div', { hidden: true })
  /** Mail that failed for now: the reason to open this page, so its action comes first. */
  const showDeferred = async () => {
    const { outbound } = await api('GET', '/outbound' + qs({ app_id: f.app_id, status: 'queued', limit: 500 }))
    const waiting = outbound.filter((o) => o.attempts > 0)
    deferred.hidden = waiting.length === 0
    if (!waiting.length) return
    const next = waiting.map((o) => o.next_attempt_at).sort()[0]
    deferred.replaceChildren(callout('warn', tf(waiting.length === 1 ? '{n} mail is deferred' : '{n} mails are deferred', { n: number(waiting.length) + (outbound.length === 500 ? '+' : '') }),
      [t('The receiving servers asked us to try later. Next automatic attempt: '), when(next)],
      btn(t('Retry all now'), 'primary', async () => {
        const r = await api('POST', '/outbound/retry' + qs({ app_id: f.app_id }))
        toast(tf('{n} mails will be tried now', { n: number(r.retried) })); await change()
      }, { icon: 'refresh' })))
  }
  const act = async (o, action) => {
    await api('POST', '/outbound/' + o.id + '/' + action)
    toast(action === 'retry' ? t('Will be tried on the next run') : t('Delivery canceled')); await change()
  }
  const list = remoteList(['', t('To'), ...(a ? [] : [t('App')]), t('Status'), t('Last response'), t('Time'), ''], [
    searchBox(f.q, t('Address or subject'), (v) => { f.q = v; change() }), !a && appFilter(f.app_id, (v) => { f.app_id = v; change() })],
  async (cursor) => {
    const r = await api('GET', '/outbound' + qs({ ...f, before: cursor }))
    return { next: r.next_before, rows: r.outbound.map((o) => {
      const line = (k, v) => v ? [h('dt', {}, k), h('dd', {}, v)] : []
      const late = o.status === 'queued' && o.attempts > 0
      return expandable([mainCell(o.to, o.subject || t('(no subject)')), ...(a ? [] : [o.app_slug]), badge(late ? 'deferred' : o.status === 'queued' ? 'waiting' : o.status, TONES[o.status]), h('span', { class: 'clip muted' }, o.last_response || '–'), when(o.created_at),
        rowActions(o.status === 'queued' && [iconBtn('refresh', t('Retry now'), () => act(o, 'retry')), iconBtn('ban', t('Cancel delivery'), () => confirmDialog(t('Cancel delivery'), tf('The mail to {name} will not be sent.', { name: o.to }), t('Cancel delivery'), () => act(o, 'cancel')), 'danger')])],
      () => h('dl', { class: 'kv' }, line(t('From'), o.from), line(t('Subject'), o.subject), line(t('Last response'), o.last_response && h('code', {}, o.last_response)), line(t('Receiving server'), o.mx), line(t('Attempts'), number(o.attempts)), line(t('Next attempt'), o.status === 'queued' && fmtTime(o.next_attempt_at)), line(t('Created'), fmtTime(o.created_at)), line(t('Last change'), fmtTime(o.updated_at))))
    }) }
  }, { below: h('div', { class: 'toolbar' }, segmented(t('Status'), f.status, OUTBOUND_STATUSES, (v) => { f.status = v; change() })), empty: () => nothing(f.q || f.status ? t('No matching results') : t('No mail has been sent yet.')) })
  render(pageHead(t('Outbound queue'), { text: t('Every mail on its way out, one line per recipient.') }), deferred, list)
  await Promise.all([list.refresh(), showDeferred()])
}

const REASONS = { hard_bounce: [t('Address does not exist'), 'err'], soft_bounce: [t('Kept bouncing'), 'warn'], complaint: [t('Marked as spam'), 'err'], unsubscribe: [t('Unsubscribed'), ''], unsubscribed: [t('Unsubscribed'), ''], manual: [t('Added by hand'), ''] }

async function pageSuppressions(params, a) {
  await apps()
  const f = { app_id: a ? a.id : params.get('app_id') || '', q: params.get('q') || '' }
  const change = () => { keepQuery(a ? appPath(a, 'suppressions') : '#/suppressions', a ? { q: f.q } : f); return list.refresh() }
  const list = remoteList([t('Address'), ...(a ? [] : [t('App')]), t('Reason'), t('Detail'), t('Added'), ''], [searchBox(f.q, t('Search address'), (v) => { f.q = v; change() }), !a && appFilter(f.app_id, (v) => { f.app_id = v; change() })], async () => {
    const { suppressions } = await api('GET', '/suppressions' + qs(f))
    return { rows: suppressions.map((s) => tr([h('strong', {}, s.address), ...(a ? [] : [s.app_slug]), badge(...(REASONS[s.reason] || [s.reason, ''])), h('span', { class: 'clip muted', title: s.detail || '' }, s.detail || '–'), when(s.created_at),
      rowActions(btn(t('Allow again'), 'ghost', () => confirmDialog(t('Allow again'), tf('{name} will get mail again. If the address does not exist, repeated bounces hurt our reputation.', { name: s.address }), t('Allow again'), async () => { await api('DELETE', '/suppressions/' + s.app_id + '/' + encodeURIComponent(s.address)); toast(t('Removed from the list')); await list.refresh() }, { kind: 'primary' }), { small: true }))])) }
  }, { empty: () => f.q ? nothing(t('No matching results')) : empty('suppressions', t('Nobody is blocked'), t('Addresses that bounce or complain land here by themselves.')) })
  render(pageHead(t('Suppression list'), { text: t('We do not send to these addresses, to protect our reputation.') }), list)
  await list.refresh()
}

// ---------------------------------------------------------------- logs

const CATEGORIES = [['http', 'API'], ['smtp_in', t('Incoming mail')], ['outbound', t('Outgoing mail')], ['webhook', t('Webhooks')], ['jmap', 'JMAP'], ['imap', 'IMAP'], ['system', t('System')]]
const RANGES = [['', t('Any time')], ['1h', t('Last hour')], ['24h', t('Last 24 hours')], ['7d', t('Last 7 days')], ['custom', t('Choose dates…')]]
const RANGE_HOURS = { '1h': 1, '24h': 24, '7d': 168 }

function logRow(e, scoped) {
  const x = { ...(e.fields || {}) }
  let title = e.message
  // Requests read better as "POST /path 422" than as a list of fields;
  // the console's own calls are shortened (the full path is in the details).
  if (e.category === 'http' && x.method && x.path) { title = x.method + ' ' + String(x.path).replace(/^\/(admin|console\/api)\/apps\/[0-9a-f-]{36}(?=\/)/, '…'); delete x.method; delete x.path }
  const text = (v) => typeof v === 'object' ? JSON.stringify(v) : String(v)
  const line = Object.entries(x).map(([k, v]) => [h('b', {}, k), ' ', text(v), '  '])
  return expandable([when(e.time, true), e.level === 'info' ? h('span', { class: 'muted' }, 'info') : badge(e.level === 'warn' ? 'warning' : 'error', TONES[e.level]), labelOf(CATEGORIES, e.category), ...(scoped ? [] : [e.app_id ? appSlug(e.app_id) : h('span', { class: 'muted' }, '–')]),
    h('div', { class: 'main-cell' }, h('span', { class: 'event' }, title), line.length > 0 && h('small', { class: 'fields-line mono clip wide' }, line))],
  () => h('dl', { class: 'kv mono' }, h('dt', {}, 'time'), h('dd', {}, fmtTime(e.time)), h('dt', {}, 'message'), h('dd', {}, e.message), Object.entries(e.fields || {}).map(([k, v]) => [h('dt', {}, k), h('dd', {}, text(v))])))
}
const logCols = (scoped) => ['', t('Time'), t('Level'), t('Category'), ...(scoped ? [] : [t('App')]), t('Event')]
const logTable = (events, scoped) => table(logCols(scoped), events.map((e) => logRow(e, scoped)), 'log')

async function pageLogs(params, a) {
  await apps()
  const f = Object.fromEntries(['level', 'category', 'account_id', 'q', 'range', 'since', 'until'].map((k) => [k, params.get(k) || '']))
  f.app_id = a ? a.id : params.get('app_id') || ''
  if (!f.range && (f.since || f.until)) f.range = 'custom'
  const base = a ? appPath(a, 'logs') : '#/logs'
  const chosen = new Set(f.category ? f.category.split(',') : [])
  let newest = 0
  const query = () => { const { range, ...rest } = f; if (RANGE_HOURS[range]) rest.since = new Date(Date.now() - RANGE_HOURS[range] * 3600000).toISOString(); return rest }
  const change = () => { f.category = [...chosen].join(','); keepQuery(base, a ? { ...f, app_id: '' } : f); return list.refresh() }
  const since = h('input', { type: 'datetime-local', value: toLocalInput(f.since), 'aria-label': t('Start'), onchange: () => { f.since = since.value ? new Date(since.value).toISOString() : ''; change() } })
  const until = h('input', { type: 'datetime-local', value: toLocalInput(f.until), 'aria-label': t('End'), onchange: () => { f.until = until.value ? new Date(until.value).toISOString() : ''; change() } })
  const custom = h('div', { class: 'row', hidden: f.range !== 'custom' }, h('span', { class: 'filter' }, since), '–', h('span', { class: 'filter' }, until))
  const tail = async () => {
    if (!list.isConnected) { clearInterval(liveTimer); liveTimer = null; return }
    const r = await api('GET', '/logs' + qs({ ...query(), until: '', after: newest, limit: 200 }), undefined, true)
    for (const e of r.events) { const row = logRow(e, a); list.list.paint(row); list.list.body.prepend(row); newest = Math.max(newest, e.id) }
  }
  const live = h('button', { type: 'button', class: 'btn live', 'aria-pressed': 'false', title: t('Shows new entries as they come'), onclick: () => {
    const on = live.getAttribute('aria-pressed') !== 'true'
    live.setAttribute('aria-pressed', String(on))
    clearInterval(liveTimer); liveTimer = null
    if (on) { tail().catch(() => {}); liveTimer = setInterval(() => tail().catch(() => {}), 3000) }
  } }, t('Live'))
  const list = remoteList(logCols(a), [
    searchBox(f.q, t('text, address, IP…'), (v) => { f.q = v; change() }),
    segmented(t('Level'), f.level === 'info' ? '' : f.level, [['', t('All')], ['warn', t('Warnings and errors')], ['error', t('Errors')]], (v) => { f.level = v; change() }),
    filterSelect(t('Time'), f.range, RANGES, (v) => { f.range = v; custom.hidden = v !== 'custom'; if (v !== 'custom') { f.since = f.until = ''; since.value = until.value = '' } change() }),
    !a && appFilter(f.app_id, (v) => { f.app_id = v; change() }), custom],
  async (cursor) => {
    const r = await api('GET', '/logs' + qs({ ...query(), before: cursor }))
    if (!cursor) newest = r.events[0]?.id || 0
    return { next: r.next_before, rows: r.events.map((e) => logRow(e, a)) }
  }, { class: 'log', more: t('Load older'), below: h('div', { class: 'toolbar' }, chipFilter(t('Category'), chosen, CATEGORIES, change)) })
  const account = f.account_id && callout('info', '', t('Only the logs of one account are shown.'), btn(t('Show all'), '', null, { href: base, small: true }))
  render(pageHead(t('Logs'), { text: a ? t('What this app did: API calls, mail in and out, sign-ins.') : t('What the server did: API calls, mail in and out, sign-ins.'), actions: live }), account, list)
  await list.refresh()
}

// ---------------------------------------------------------------- IP warm-up

const VOLUME_MODES = { fixed: t('Fixed count per day'), percent: t('% of the room real traffic leaves'), fill: t('Fill the remainder (flexible)') }
const rateText = (x) => (x === null || x === undefined ? '–' : (x * 100).toFixed(1) + '%')

async function pageWarmup() {
  const w = await api('GET', '/warmup')
  const s = w.settings, b = w.budget
  const start = h('input', { type: 'date', value: s.start_date || '' })
  const schedule = h('textarea', { rows: 2, class: 'mono' }, s.schedule.map((x) => x[0] + ':' + x[1]).join(', '))
  const mode = select(Object.entries(VOLUME_MODES), s.volume_mode)
  const value = h('input', { type: 'number', min: 0, value: s.volume_value })
  const valueField = field('', value)
  const showValue = () => { valueField.hidden = mode.value === 'fill'; valueField.firstChild.textContent = mode.value === 'percent' ? t('Percent') : t('Mails per day'); value.max = mode.value === 'percent' ? 100 : '' }
  mode.onchange = showValue
  valueField.prepend(document.createTextNode('')); showValue()
  const perSeed = h('input', { type: 'number', min: 1, max: 1000, value: s.per_seed_cap })
  const taper = h('input', { type: 'checkbox', checked: s.taper_enabled })
  const save = async (patch) => { await api('PATCH', '/warmup', patch); toast(t('Saved')); reload() }
  const state = !s.seeding_enabled ? badge('off', '') : s.tapered_at ? badge('reduced', 'warn') : badge('on', 'ok')
  render(
    pageHead(t('IP warm-up'), { badge: state, text: t('The daily cap grows step by step so that mail providers get to know our address. Seed mails fill the room that real mail leaves; real mail always goes first.'),
      actions: s.seeding_enabled
        ? btn(t('Stop seed mails'), 'warn', () => confirmDialog(t('Stop seed mails'), t('No seed mail goes out until you start them again. Real mail is not affected.'), t('Stop seed mails'), () => save({ seeding_enabled: false })), { icon: 'pause' })
        : btn(t('Start seed mails'), 'primary', () => save({ seeding_enabled: true }), { icon: 'play' }) }),
    b.reason && callout('info', t(b.reason), ''),
    metrics(lead(metric(t('Warm-up day'), s.day === null ? '–' : s.day, s.day === null ? t('not started') : tf('of {n}', { n: s.schedule_end_day }))), lead(metric(t('Daily cap today'), number(b.cap))), lead(metric(t('Real mail'), number(b.real), t('last 24 hours and queued'))), lead(metric(t('Seed mails'), number(w.attempts_24h.warmup), tf('{n} left today', { n: number(b.remaining) }))), metric(t('Seed inboxes'), w.seeds ?? '–')),
    h('section', { class: 'card flush' }, sectionHead(t('Where seed mails land'), t('Below 5% spam is good.')), w.placement.length
      ? table([t('Day'), [t('Spam rate'), 'num'], [t('Inbox'), 'num'], [t('Spam'), 'num'], [t('Missing'), 'num'], [t('Replied'), 'num'], [t('Seed inboxes'), 'num']], w.placement.map((d) => tr([h('strong', {}, d.day), d.spam_rate === null ? '–' : badge(rateText(d.spam_rate), d.spam_rate >= 0.05 ? 'err' : 'ok'), d.inbox, d.spam, d.missing, d.replied, d.seeds])))
      : nothing(t('No reports from the warm-up add-on yet.'))),
    h('section', { class: 'card flush' }, sectionHead(t('Paused receivers'), t('After a “slow down” reply a provider gets no mail for 15 minutes to 4 hours.')),
      w.pauses === null ? nothing(t('This process does not deliver mail, so it has no pause list.')) : w.pauses.length ? table([t('Receiver'), t('Paused until'), t('Back-off')], w.pauses.map((p) => tr([h('strong', {}, p.key), when(p.until), Math.round(p.backoff_ms / 60000) + ' ' + t('min')]))) : nothing(t('No receiver is paused.'))),
    h('form', { class: 'card stack', onsubmit: () => save({ start_date: start.value || null, schedule: schedule.value, volume_mode: mode.value, ...(mode.value === 'fill' ? {} : { volume_value: Number(value.value || 0) }), per_seed_cap: Number(perSeed.value), taper_enabled: taper.checked }) },
      sectionHead(t('Plan')),
      h('div', { class: 'fields' }, field(t('First day'), start, t('Empty: no daily cap')), field(t('Daily caps'), schedule, t('day:cap, separated by commas'), 'wide'), field(t('Seed volume'), mode), valueField, field(t('Per seed inbox and day'), perSeed, t('at most'))),
      check(taper, t('Reduce by itself'), t('After the schedule, when spam placement stays under 5% for 14 days, the volume is halved and kept there.')),
      h('div', { class: 'actions' }, btn(t('Save'), 'primary'))),
  )
}

// ---------------------------------------------------------------- DMARC and TLS reports

const dayRange = (from, to) => { const d = (x) => new Date(x).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' }); return h('span', { class: 'nowrap', title: fmtTime(from) + ' – ' + fmtTime(to) }, d(from) === d(to) ? d(from) : d(from) + ' – ' + d(to)) }

async function pageReports(params) {
  const f = { days: params.get('days') || '30', domain: params.get('domain') || '' }
  const [d, tls] = await Promise.all([api('GET', '/reports/dmarc' + qs(f)), api('GET', '/reports/tls' + qs({ days: f.days }))])
  const go = () => { location.hash = '#/reports' + qs(f) }
  const pass = d.domains.reduce((n, x) => n + x.pass, 0), fail = d.domains.reduce((n, x) => n + x.fail, 0)
  render(
    pageHead(t('DMARC and TLS reports'), { text: t('What Gmail, Outlook, Yahoo and others say about mail sent in the name of your domains.'), actions: [
      d.domains.length > 1 || f.domain ? filterSelect(t('Domain'), f.domain, [['', t('All')], ...d.domains.map((x) => [x.domain, x.domain])], (v) => { f.domain = v; go() }) : '',
      filterSelect(t('Period'), f.days, ['7', '30', '90', '365'].map((v) => [v, v + t(' days')]), (v) => { f.days = v; go() })] }),
    d.domains.length > 0 && metrics(lead(metric(t('Passed DMARC'), rateText(pass + fail ? pass / (pass + fail) : null), tf('{n} mails', { n: number(pass + fail) }))), lead(metric(t('Failed'), number(fail), t('mails'))), lead(metric(t('Reports'), number(d.domains.reduce((n, x) => n + x.reports, 0))))),
    h('section', { class: 'card flush' }, sectionHead(t('Who sends in your name'), t('An address you do not know with failed checks may be someone faking your domain.')), d.sources.length
      ? table([t('Source IP'), t('From domain'), 'DKIM', 'SPF', t('Result'), [t('Mails'), 'num'], t('Reported by')], d.sources.map((x) => tr([h('strong', {}, x.source_ip), x.header_from, statusBadge(x.dkim), statusBadge(x.spf), x.disposition === 'none' ? t('delivered') : t(x.disposition), number(x.count), (x.reporters || []).join(', ')])))
      : h('div', {}, nothing(t('No DMARC reports in this period.'), t('To receive them, add this to the domain’s DMARC record:')), d.rua && h('div', { class: 'center' }, copyable('rua=' + d.rua)))),
    d.domains.length > 1 && h('section', { class: 'card flush' }, sectionHead(t('Domains')), table([t('Domain'), [t('Pass rate'), 'num'], [t('Passed'), 'num'], [t('Failed'), 'num'], [t('Reports'), 'num']], d.domains.map((x) => tr([h('strong', {}, x.domain), rateText(x.pass + x.fail ? x.pass / (x.pass + x.fail) : null), number(x.pass), number(x.fail), number(x.reports)])))),
    d.reports.length > 0 && h('section', { class: 'card flush' }, sectionHead(t('Received reports')), table([t('Reporter'), t('Domain'), t('Period'), t('Policy'), [t('Passed'), 'num'], [t('Failed'), 'num']], d.reports.map((r) => tr([mainCell(r.organization, '', '#/reports/dmarc/' + r.id), r.domain, dayRange(r.begin_at, r.end_at), h('code', {}, 'p=' + (r.policy.p || '')), number(r.pass), r.fail ? badge(number(r.fail), 'err') : '0'], '#/reports/dmarc/' + r.id)))),
    h('section', { class: 'card flush' }, sectionHead(t('Encrypted connections (TLS)'), t('Whether other servers could reach ours over an encrypted connection.')), tls.reports.length
      ? table([t('Reporter'), t('Period'), [t('Successful'), 'num'], [t('Failed'), 'num'], t('Failures')], tls.reports.map((r) => tr([h('strong', {}, r.organization), dayRange(r.beginAt, r.endAt), number(r.successCount), r.failureCount ? badge(number(r.failureCount), 'err') : '0', r.policies.flatMap((p) => (p.failures || []).map((x) => x.type + (x.mx ? ' @' + x.mx : '') + ' ×' + x.count)).join(', ') || '–'])))
      : nothing(t('No TLS reports in this period.'))),
  )
}

async function pageDmarcReport(id) {
  const { report: r } = await api('GET', '/reports/dmarc/' + id)
  render(
    pageHead(r.organization + ' · ' + r.domain, { back: [t('DMARC and TLS reports'), '#/reports'], text: [fmtTime(r.beginAt) + ' – ' + fmtTime(r.endAt)] }),
    h('div', { class: 'card list' }, table([t('Source IP'), t('From domain'), 'DKIM', 'SPF', t('Result'), [t('Mails'), 'num']], r.records.map((x) => tr([h('strong', {}, x.sourceIp), x.headerFrom, statusBadge(x.dkim), statusBadge(x.spf), x.disposition === 'none' ? t('delivered') : t(x.disposition), number(x.count)])))),
    h('section', { class: 'card stack' }, sectionHead(t('Details')), h('dl', { class: 'kv' }, h('dt', {}, t('Policy')), h('dd', {}, h('code', {}, Object.entries(r.policy).map(([k, v]) => k + '=' + v).join('; '))), h('dt', {}, t('Report ID')), h('dd', {}, h('code', {}, r.reportId)))))
}

// ---------------------------------------------------------------- developer invites (admin)

function passFields(p) {
  const note = h('input', { value: p?.note || '', placeholder: t('Who is it for?'), maxlength: 200 })
  const num = (value, attrs) => h('input', { type: 'number', min: 0, value: value ?? '', ...attrs })
  const maxApps = num(p?.max_apps ?? 1, { min: 1, max: 100, required: true }), limit = num(p?.max_daily_send_limit ?? 200, { required: true }), accounts = num(p?.max_accounts, { placeholder: t('unlimited') })
  const expires = h('input', { type: 'date', value: p?.expires_at ? p.expires_at.slice(0, 10) : '' })
  const base = switchInput(p?.base_domain_access)
  const features = featurePicker(Object.fromEntries(Object.keys(FEATURES).map((f) => [f, p ? Boolean(p.features[f]) : true])), () => true, {
    dev: setting(tf('Send from @{domain}', { domain: appsCache?.[0]?.base_domain || t('base domain') }), t('Reserve sender addresses at the shared domain'), base) })
  return {
    note, features: features.node,
    limits: h('div', { class: 'fields' }, field(t('Number of apps'), maxApps), field(t('Daily send limit'), limit, t('per app, at most')), field(t('Accounts'), accounts, t('per app, at most')), field(t('Valid until'), expires, t('Empty: no end'))),
    body: () => ({ note: note.value.trim() || null, max_apps: Number(maxApps.value), max_daily_send_limit: Number(limit.value), max_accounts: accounts.value === '' ? null : Number(accounts.value), base_domain_access: base.checked,
      expires_at: expires.value ? new Date(expires.value + 'T23:59:59').toISOString() : null, features: features.read() }),
  }
}
const passBadge = (p) => p.status === 'revoked' ? badge('revoked') : p.status === 'suspended' ? badge('suspended', 'err') : !p.usable ? badge('expired', 'err') : p.email ? badge('active', 'ok') : badge('not used yet', 'info')

async function pagePasses() {
  await apps()
  const { passes } = await api('GET', '/passes')
  const add = () => {
    const f = passFields(null)
    formDialog(t('New invite'), { wide: true, action: t('Create invite'), text: t('You get a code to pass on. It is bound to the email of whoever uses it first.'), body: [field(t('Note'), f.note), f.limits, h('details', {}, h('summary', {}, t('Allowed features')), h('div', { class: 'more' }, f.features))], onsubmit: async () => {
      const r = await api('POST', '/passes', f.body())
      return () => showSecret(t('Invite created'), t('Invite code'), r.code, reload)
    } })
  }
  render(
    pageHead(t('Developer invites'), { text: t('Let a friend set up their own apps here, within the limits you choose.'), actions: passes.length > 0 && btn(t('New invite'), 'primary', add, { icon: 'plus' }) }),
    passes.length
      ? localList([t('For'), t('Status'), t('Apps'), t('Valid until'), t('Last sign-in'), ''], passes.map((p) => tr([mainCell(p.note || p.email || p.code_hint + '…', p.note ? p.email || p.code_hint + '…' : '', '#/passes/' + p.id), passBadge(p), p.apps + ' / ' + p.max_apps, p.expires_at ? when(p.expires_at) : h('span', { class: 'muted' }, t('no end')), p.last_login_at ? when(p.last_login_at) : h('span', { class: 'muted' }, t('never')), rowActions(icon('right'))], '#/passes/' + p.id)))
      : h('div', { class: 'card' }, empty('passes', t('Invite the first developer'), t('They get a code, sign in at /console and manage only their own apps.'), btn(t('New invite'), 'primary', add, { icon: 'plus' }))))
}

async function pagePass(id) {
  await apps()
  const { pass: p, apps: list } = await api('GET', '/passes/' + id)
  const f = passFields(p)
  const name = p.note || p.email || p.code_hint + '…'
  const setStatus = async (status) => { await api('PATCH', '/passes/' + id, { status }); appsCache = null; toast(t('Saved')); reload() }
  const changeEmail = () => {
    const email = h('input', { type: 'email', required: true, maxlength: 320, value: p.email })
    formDialog(t('Change sign-in email'), { action: t('Save'), text: t('Later sign-in links go to the new address; links already sent to the old one stop working. Open sessions and connected assistants are not affected.'), body: field(t('Email'), email), onsubmit: async () => {
      await api('PATCH', '/passes/' + id, { email: email.value.trim() })
      return () => { toast(t('Saved')); reload() }
    } })
  }
  render(
    pageHead(name, { back: [t('Developer invites'), '#/passes'], badge: passBadge(p), text: (p.email || t('No one has used the code yet.')) + ' · ' + t('Created ') + fmtTime(p.created_at) }),
    p.status === 'suspended' && callout('err', t('This invite is suspended'), t('Its apps do not work.'), btn(t('Activate'), 'primary', () => setStatus('active'))),
    h('section', { class: 'card flush' }, sectionHead(t('Its apps')), list.length ? table([t('App'), t('Status'), [t('Daily send limit'), 'num']], list.map((a) => tr([mainCell(a.name, a.mail_domain, '#/apps/' + a.id), statusBadge(a.status), number(a.daily_send_limit)], '#/apps/' + a.id))) : nothing(t('No apps yet.'))),
    p.email && p.status !== 'revoked' && settingsCard(t('Sign-in email'), '', setting(p.email, t('Sign-in links go here. Correct it if it was mistyped.'), btn(t('Change'), '', changeEmail))),
    h('form', { class: 'stack', onsubmit: async () => {
      await api('PATCH', '/passes/' + id, f.body())
      toast(t('Saved. App values above the cap were lowered to it.')); appsCache = null; reload()
    } }, card(t('Limits'), '', field(t('Note'), f.note), f.limits), h('h2', {}, t('Allowed features')), f.features, h('div', { class: 'actions' }, btn(t('Save'), 'primary'))),
    p.status !== 'revoked' && dangerZone(
      p.status === 'active' && setting(t('Suspend invite'), t('Its apps stop working until you activate it again.'), btn(t('Suspend'), 'danger', () => confirmDialog(t('Suspend invite'), tf('The apps of {name} stop working until you activate the invite again.', { name }), t('Suspend'), () => setStatus('suspended')))),
      setting(t('Revoke invite'), t('Ends the invite for good. Its apps are suspended, their data stays.'), btn(t('Revoke'), 'danger', () => confirmDialog(t('Revoke invite'), t('Ends the invite for good. Its apps are suspended, their data stays.'), t('Revoke'), () => setStatus('revoked'))))),
  )
}

// ---------------------------------------------------------------- MCP

async function pageMcp() {
  const url = location.origin + '/mcp'
  const [{ grants }, own] = await Promise.all([api('GET', '/oauth/grants'), isAdmin() ? null : api('GET', '/tokens')])
  const access = (g) => g.account_id ? t('one mailbox') + ' · ' + (g.can_send ? t('may send') : t('drafts only')) : g.app_id ? t('single app') : g.role === 'admin' ? t('administrator') : t('all apps')
  const addKey = () => {
    const name = h('input', { placeholder: t('E.g. claude-code'), required: true })
    formDialog(t('New key'), { action: t('Create key'), body: field(t('Name'), name), onsubmit: async () => {
      const r = await api('POST', '/tokens', { name: name.value.trim() })
      return () => modal(t('Key created'), [callout('warn', t('Copy it now'), t('It is shown only once.')), codeBlock(t('Key'), r.token.token), codeBlock('Claude Code', 'claude mcp add --transport http ' + PRODUCT + ' ' + url + ' --header "Authorization: Bearer ' + r.token.token + '"')], { wide: true, onclose: reload })
    } })
  }
  render(
    pageHead(t('AI access (MCP)'), { text: t('Claude and similar assistants can use this console through MCP. They can do what you can do here, nothing more.') }),
    h('section', { class: 'card stack' }, sectionHead(t('Server address')), codeBlock('URL', url)),
    h('div', { class: 'cols even' },
      card(t('claude.ai, Claude Desktop and mobile'), '', h('ol', { class: 'how' }, h('li', {}, t('Open Settings, then Connectors, and choose “Add custom connector”.')), h('li', {}, t('Enter a name and paste the address above.')), h('li', {}, t('Press Connect, sign in here and choose what it may reach.')))),
      card('Claude Code', '', codeBlock(t('Terminal'), 'claude mcp add --transport http ' + PRODUCT + ' ' + url), h('p', { class: 'muted small' }, tf('Then type /mcp in Claude Code and choose Authenticate for {name}.', { name: PRODUCT })),
        isAdmin() && h('details', {}, h('summary', { class: 'small' }, t('With a key instead of signing in')), h('div', { class: 'stack more' }, h('p', { class: 'muted small' }, t('Use ADMIN_TOKEN as administrator, or an app’s API key for work on that app.')), codeBlock(t('Terminal'), 'claude mcp add --transport http ' + PRODUCT + '-admin ' + url + ' --header "Authorization: Bearer $BIRAMAIL_ADMIN_TOKEN"'))))),
    h('section', { class: 'card flush' }, sectionHead(t('Connected assistants')), grants.length
      ? table([t('Client'), t('Access'), t('Last used'), ''], grants.map((g) => tr([mainCell(g.client_name || g.client_id, g.redirect_host), access(g), when(g.last_used_at), rowActions(btn(t('Disconnect'), 'danger', () => confirmDialog(t('Disconnect'), tf('{name} loses its access at once.', { name: g.client_name || g.client_id }), t('Disconnect'), async () => { await api('DELETE', '/oauth/grants/' + g.id); toast(t('Disconnected')); reload() }), { small: true }))])))
      : nothing(t('Nothing is connected yet.'))),
    own && h('section', { class: 'card flush' }, sectionHead(t('Keys'), t('For clients that cannot sign in.'), btn(t('New key'), '', addKey, { small: true, icon: 'plus' })), own.tokens.length
      ? table([t('Name'), t('Last used'), t('Status'), ''], own.tokens.map((k) => tr([mainCell(k.name, k.prefix + '…'), k.last_used_at ? when(k.last_used_at) : t('never'), k.revoked_at ? badge('revoked') : badge('active', 'ok'), rowActions(!k.revoked_at && iconBtn('ban', t('Revoke key'), () => confirmDialog(t('Revoke key'), tf('Everything that uses {name} stops working at once. This cannot be undone.', { name: k.name }), t('Revoke key'), async () => { await api('DELETE', '/tokens/' + k.id); reload() }), 'danger'))])))
      : nothing(t('No keys yet.'))),
  )
}

// ---------------------------------------------------------------- setup wizard

const WIZARD_STEPS = [t('App'), t('Addresses'), t('Limits and features'), 'Webhook', t('Summary')]
const wizard = { step: 0, data: null, options: null }
const slugify = (s) => s.toLowerCase().replace(/ı/g, 'i').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's').replace(/ö/g, 'o').replace(/ç/g, 'c')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/^[^a-z]+/, '').slice(0, 32)

async function pageSetup() {
  if (!wizard.options) wizard.options = await api('GET', '/setup/options')
  const o = wizard.options, cap = o.ceilings, base = o.base_domain
  const allowed = (f) => !cap || cap.features[f]
  if (!wizard.data) wizard.data = { name: '', slug: '', base_addresses: [], custom_domains: [], features: Object.fromEntries(o.features.map((f) => [f, !['calendars', 'contacts', 'catch_all'].includes(f) && Boolean(allowed(f))])),
    daily_send_limit: o.defaults.daily_send_limit, max_accounts: o.defaults.max_accounts, webhook_url: '', webhook_events: DEFAULT_EVENTS }
  const d = wizard.data
  const go = (n) => { if (n === 3 && !d.features.webhooks) n = n > wizard.step ? 4 : 2; wizard.step = n; pageSetup().then(() => { window.scrollTo(0, 0); $main.querySelector('form input')?.focus({ preventScroll: true }) }) }
  const foot = (label) => h('div', { class: 'wizard-foot' }, btn(t('Cancel'), 'ghost', () => { wizard.data = null; wizard.step = 0; location.hash = '#/apps' }), wizard.step > 0 && btn(t('Back'), '', () => go(wizard.step - 1)), btn(label || t('Next'), 'primary'))
  const page = (title, text, content, onsubmit, label) => h('form', { class: 'stack', onsubmit }, h('section', { class: 'card stack' }, sectionHead(title, text), content), foot(label))
  let body

  if (wizard.step === 0) {
    const name = h('input', { value: d.name, required: true, maxlength: 100, placeholder: t('E.g. Shop') })
    const slug = h('input', { value: d.slug, required: true, placeholder: 'shop', autocomplete: 'off', spellcheck: false })
    const status = h('div', { class: 'small', 'aria-live': 'polite' })
    let edited = Boolean(d.slug)
    const check = debounce(async () => {
      const value = slug.value
      if (!slug.isConnected || !value) { status.replaceChildren(); return }
      const r = await api('GET', '/setup/slug?slug=' + encodeURIComponent(value), undefined, true).catch(() => null)
      if (!r || value !== slug.value) return
      status.replaceChildren(!r.valid ? h('span', { class: 'error' }, r.message || t('Invalid slug')) : r.available ? h('span', {}, h('span', { class: 'ok' }, tf('Free. Addresses look like info@{domain}', { domain: r.mail_domain })), r.dns && r.dns.own_records && !r.dns.receives ? h('span', { class: 'error' }, ' ' + tf('{domain} already has its own DNS record (for example a website), so mail to it will not reach the app until you add MX and SPF for it, or send from a claimed @{base} address.', { domain: r.mail_domain, base })) : null) : h('span', { class: 'error' }, t('This slug is taken')))
    }, 250)
    name.addEventListener('input', () => { if (!edited) { slug.value = slugify(name.value); check() } })
    slug.addEventListener('input', () => { edited = true; check() })
    body = page(t('Name your app'), '', h('div', { class: 'stack narrow' }, field(t('Name'), name), h('div', { class: 'field' }, h('span', {}, t('Short name in the address')), h('div', { class: 'affix' }, slug, h('span', {}, '.' + base)), h('small', {}, t('Cannot be changed later.')), status)), async () => {
      const r = await api('GET', '/setup/slug?slug=' + encodeURIComponent(slug.value))
      if (!r.valid || !r.available) throw new Error(r.valid ? t('This slug is taken') : (r.message || t('Invalid slug')))
      d.name = name.value.trim(); d.slug = slug.value; go(1)
    })
    if (d.slug) check()
  } else if (wizard.step === 1) {
    const addrs = h('input', { value: d.base_addresses.join(', '), placeholder: t('noreply, support') })
    const state = h('div', { class: 'tags', 'aria-live': 'polite' })
    const parse = () => lines(addrs.value.toLowerCase())
    const checkAddrs = debounce(async () => {
      const value = addrs.value
      const res = await Promise.all(parse().map((l) => api('GET', '/setup/address?local_part=' + encodeURIComponent(l), undefined, true).catch(() => ({ address: l, invalid: true }))))
      if (!addrs.isConnected || value !== addrs.value) return
      state.replaceChildren(...res.map((r) => h('span', { class: 'badge ' + (!r.invalid && r.available ? 'ok' : 'err') }, r.address + ' · ' + (r.invalid ? t('invalid') : r.available ? t('available') : t('taken')))))
    }, 300)
    addrs.addEventListener('input', checkAddrs)
    const domains = h('textarea', { rows: 3, placeholder: 'example.com' }, d.custom_domains.join('\n'))
    const canBase = !cap || cap.base_domain_access, canOwn = allowed('custom_domains')
    body = page(t('Addresses (optional)'), tf('The app gets {domain} in any case. You can skip this step and add more later.', { domain: d.slug + '.' + base }), h('div', { class: 'stack narrow' },
      canBase && [field(tf('Sender addresses at @{domain}', { domain: base }), addrs, t('Separate with commas')), state],
      canOwn && field(t('Own domains'), domains, t('One per line. The DNS records are shown at the end.'))), () => {
      d.base_addresses = parse(); d.custom_domains = lines(domains.value.toLowerCase())
      if (d.custom_domains.length) d.features.custom_domains = true
      go(2)
    })
    if (d.base_addresses.length) checkAddrs()
  } else if (wizard.step === 2) {
    const limit = h('input', { type: 'number', min: 0, required: true, max: cap ? cap.max_daily_send_limit : undefined, value: d.daily_send_limit })
    const maxCap = cap ? cap.max_accounts : null
    const max = h('input', { type: 'number', min: 0, max: maxCap ?? undefined, required: maxCap !== null, placeholder: maxCap === null ? t('unlimited') : t('at most ') + maxCap, value: d.max_accounts ?? '' })
    const picker = featurePicker(d.features, allowed)
    body = h('form', { class: 'stack', onsubmit: () => {
      Object.assign(d.features, picker.read())
      d.daily_send_limit = Number(limit.value); d.max_accounts = max.value === '' ? null : Number(max.value)
      go(3)
    } }, card(t('Limits'), '', h('div', { class: 'fields narrow' }, field(t('Daily send limit'), limit, t('Recipients in 24 hours')), field(t('Max accounts'), max))),
    h('div', { class: 'section-head' }, h('div', {}, h('h2', {}, t('Features')), h('p', {}, t('Sending mail is always on. Everything can be changed later.') + (cap ? ' ' + t('Only what your invite allows is listed.') : '')))), picker.node, foot())
  } else if (wizard.step === 3) {
    const url = h('input', { type: 'url', value: d.webhook_url, placeholder: 'https://example.com/hooks/mail' })
    const chosen = new Set(d.webhook_events)
    body = page(t('Webhook (optional)'), t('Your server gets a request when one of these events happens. You can skip this step.'), [field('URL', url), eventPicker(o.webhook_events, chosen)], () => { d.webhook_url = url.value.trim(); d.webhook_events = [...chosen]; go(4) })
  } else {
    const row = (k, v) => [h('dt', {}, k), h('dd', {}, v || '–')]
    body = page(t('Ready to set up'), t('Check once more; everything except the short name can be changed later.'), h('dl', { class: 'kv' },
      row(t('App'), d.name), row(t('Domain'), d.slug + '.' + base), row(t('Sender addresses'), d.base_addresses.map((x) => x + '@' + base).join(', ')), row(t('Own domains'), d.custom_domains.join(', ')), row(t('Daily send limit'), number(d.daily_send_limit)), row(t('Max accounts'), d.max_accounts === null ? t('unlimited') : number(d.max_accounts)), row('Webhook', d.features.webhooks && d.webhook_url),
      row(t('Features'), h('div', { class: 'tags' }, o.features.filter((f) => d.features[f]).map((f) => h('span', { class: 'tag' }, featureName(f)))))), async () => {
      const payload = { slug: d.slug, name: d.name, features: d.features, daily_send_limit: d.daily_send_limit, max_accounts: d.max_accounts }
      if (d.base_addresses.length) payload.base_addresses = d.base_addresses
      if (d.custom_domains.length) payload.custom_domains = d.custom_domains
      if (d.features.webhooks && d.webhook_url) payload.webhook = { url: d.webhook_url, events: d.webhook_events }
      const result = await api('POST', '/setup', payload)
      wizard.data = null; wizard.step = 0; appsCache = null
      renderSetupResult(result)
    }, t('Set up'))
  }
  render(pageHead(t('New app')), h('ol', { class: 'steps' }, WIZARD_STEPS.map((s, i) => h('li', { class: i === wizard.step ? 'active' : i < wizard.step ? 'done' : '', 'aria-current': i === wizard.step ? 'step' : null }, s))), body)
}

function renderSetupResult(r) {
  const g = r.guide
  render(
    pageHead(tf('{name} is ready', { name: r.app.name }), { text: r.app.mail_domain, actions: btn(t('Open the app'), 'primary', null, { href: '#/apps/' + r.app.id }) }),
    callout('warn', t('Save the key now'), t('The API key is shown only now. Save it before leaving this page.')),
    card(t('1. Put this into your .env file'), '', codeBlock('.env', g.env), r.webhook && codeBlock(t('Webhook signing secret (BIRAMAIL_WEBHOOK_SECRET)'), r.webhook.secret)),
    h('section', { class: 'card stack' }, sectionHead(t('2. Send the first mail'), t('The API is Resend compatible.'), btn(t('Developer docs'), 'ghost', null, { href: g.docs_url, external: true, icon: 'external', small: true })), codeTabs([['TypeScript', g.snippets.typescript], ['fetch', g.snippets.fetch], ['cURL', g.snippets.curl]])),
    card(t('Or let an AI assistant do it'), t('Run this in your project folder; Claude Code can then set up the sending code for you.'), codeBlock('Claude Code', g.mcp.claude_code)),
    r.domains.map((x) => h('section', { class: 'card flush' }, sectionHead(tf('DNS records of {domain}', { domain: x.domain.domain }), t('You find them again under Domains.'), btn(t('Check DNS'), '', null, { href: '#/apps/' + r.app.id + '/domains/' + x.domain.id, small: true })), dnsTable(x.records))),
  )
  window.scrollTo(0, 0)
}
`
