// Browser helpers and components every console page is built from (see styles.ts for the rules
// they follow). All DOM is built with textContent, never innerHTML.

export const KIT_JS = String.raw`
const $main = document.getElementById('main')
const BRAND = document.body.dataset.brand
const PRODUCT = document.body.dataset.product
const SDK_PACKAGE = document.body.dataset.sdk
const LANG = document.body.dataset.lang
/** Text in the install's language; English text is the key. */
const t = (s) => (LANG === 'tr' && TR[s]) || s
/** t() with {name} placeholders filled in. */
const tf = (s, vars) => t(s).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m))
const GB = 1024 ** 3
/** GB text from an input to bytes; empty means the default (null). */
const gbBytes = (v) => (v === '' ? null : Math.round(Number(v) * GB))
const LOCALE = LANG === 'tr' ? 'tr-TR' : 'en-GB'

const present = (list) => list.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false && c !== '')

function h(tag, attrs, ...children) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue
    if (k === 'onsubmit') el.addEventListener('submit', (e) => submitting(el, e, v))
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k === 'class') el.className = v
    else el.setAttribute(k, v === true ? '' : String(v))
  }
  el.append(...present(children))
  return el
}

/** Runs a form's handler once at a time and shows its error inside the form. */
async function submitting(form, event, handler) {
  event.preventDefault()
  if (form.dataset.busy) return
  form.dataset.busy = '1'
  form.setAttribute('aria-busy', 'true')
  const submit = event.submitter
  if (submit) submit.disabled = true
  form.querySelector('[role=alert]')?.remove()
  try { await handler(event) } catch (error) {
    if (error.name !== 'AbortError') {
      const alert = h('p', { role: 'alert', class: 'error' }, error.message)
      ;(form.querySelector('.dlg-body') || form).append(alert)
      alert.scrollIntoView({ block: 'nearest' })
    }
  } finally {
    delete form.dataset.busy
    form.removeAttribute('aria-busy')
    if (submit) submit.disabled = false
  }
}

/** Replaces the page. */
const render = (...nodes) => $main.replaceChildren(...present(nodes))

function toast(msg, error) {
  const el = document.getElementById('toast')
  el.textContent = msg
  el.className = error ? 'err' : ''
  // A popover sits in the top layer, so the message is also visible over an open dialog.
  if (el.matches(':popover-open')) el.hidePopover()
  el.showPopover()
  clearTimeout(toast.timer)
  toast.timer = setTimeout(() => { if (el.matches(':popover-open')) el.hidePopover() }, error ? 6000 : 2900)
}

// Leaving a page drops the answers it was still waiting for; that is not an error.
window.addEventListener('unhandledrejection', (e) => { if (e.reason?.name === 'AbortError') e.preventDefault() })

async function request(method, path, body, type) {
  const res = await fetch(BASE + path, {
    method, credentials: 'same-origin',
    headers: { 'x-biramail-ui': '1', ...(type ? { 'content-type': type } : {}) }, body,
  })
  if (res.status === 401) { location.href = '/console/login'; throw new Error(t('session expired')) }
  return res
}
const errorText = (res, data) => {
  const e = data.error || {}
  return (e.message || res.statusText) + (Array.isArray(e.details) ? ': ' + e.details.map((d) => d.path + ' ' + d.message).join(', ') : '')
}

async function api(method, path, body, quiet) {
  const version = revision
  const res = await request(method, path, body ? JSON.stringify(body) : undefined, body ? 'application/json' : '')
  if (version !== revision) throw new DOMException('Navigation', 'AbortError')
  if (res.status === 204) return null
  const data = await res.json().catch(() => ({}))
  if (version !== revision) throw new DOMException('Navigation', 'AbortError')
  if (!res.ok) {
    const msg = errorText(res, data)
    // A form that is being submitted shows the error itself.
    if (!quiet && !document.querySelector('form[data-busy]')) toast(t('Error: ') + msg, true)
    throw new Error(msg)
  }
  return data
}

/** Raw request for non-JSON bodies (CSV import) and downloads. */
async function apiRaw(method, path, body, type) {
  const res = await request(method, path, body, type)
  if (!res.ok) throw new Error(errorText(res, await res.json().catch(() => ({}))))
  return res
}
async function download(path, filename) {
  const blob = await (await apiRaw('GET', path)).blob()
  const a = h('a', { href: URL.createObjectURL(blob), download: filename })
  document.body.append(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
}

// ---------------------------------------------------------------- formatting

const number = (n) => Number(n ?? 0).toLocaleString(LOCALE)
const percent = (part, whole) => (whole ? Math.round((part / whole) * 100) + '%' : '–')
const fmtTime = (iso) => iso ? new Date(iso).toLocaleString(LOCALE, { hour12: false }) : ''
const fmtBytes = (n) => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : n < GB ? (n / 1048576).toFixed(1) + ' MB' : +(n / GB).toFixed(2) + ' GB'
const quotaText = (q) => (q ? fmtBytes(q.used_bytes) + ' / ' + fmtBytes(q.limit_bytes) : '')
/** A short time (today: the hour, otherwise the day); the full time is in the tooltip. */
function when(iso, seconds) {
  if (!iso) return h('span', { class: 'muted' }, '–')
  const d = new Date(iso), now = new Date()
  const clock = { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}), hour12: false }
  const day = { day: 'numeric', month: 'short', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) }
  const text = d.toDateString() === now.toDateString() ? d.toLocaleTimeString(LOCALE, clock) : d.toLocaleString(LOCALE, { ...day, ...clock })
  return h('time', { class: 'nowrap', datetime: iso, title: fmtTime(iso) }, text)
}
const qs = (o) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v !== '' && v !== undefined && v !== null) p.set(k, v); const s = p.toString(); return s ? '?' + s : '' }
const toLocalInput = (iso) => iso ? new Date(new Date(iso).getTime() - new Date(iso).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''
const lines = (v) => v.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean)
function debounce(fn, ms) { let timer; return (...a) => { clearTimeout(timer); timer = setTimeout(() => fn(...a), ms) } }

// ---------------------------------------------------------------- small parts

function icon(key, size) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  const path = document.createElementNS(ns, 'path')
  const attrs = { viewBox: '0 0 24 24', width: size || 17, height: size || 17, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'aria-hidden': 'true' }
  for (const [k, v] of Object.entries(attrs)) svg.setAttribute(k, v)
  path.setAttribute('d', ICONS[key] || ICONS.circle)
  svg.append(path)
  return svg
}
/** Runs a click handler once at a time; api() already showed the error. */
const once = (fn) => async (e) => {
  const el = e.currentTarget
  if (el.getAttribute('aria-busy')) return
  el.setAttribute('aria-busy', 'true')
  try { await fn(e) } catch (error) { if (error.name !== 'AbortError') console.error(error) } finally { el.removeAttribute('aria-busy') }
}
/** kind: primary | danger | warn | ghost | (secondary). */
function btn(label, kind, onclick, opts) {
  const o = opts || {}
  const cls = 'btn ' + (kind || '') + (o.small ? ' small' : '')
  const content = [o.icon && icon(o.icon, 16), label]
  if (o.href) return h('a', { class: cls, href: o.href, target: o.external && '_blank', rel: o.external && 'noopener' }, content)
  return h('button', { class: cls, type: onclick ? 'button' : 'submit', disabled: o.disabled, onclick: onclick && once(onclick) }, content)
}
const iconBtn = (key, label, onclick, kind) => h('button', { type: 'button', class: 'icon-btn ' + (kind || ''), 'aria-label': label, title: label, onclick: once(async (e) => { e.stopPropagation(); await onclick(e) }) }, icon(key))
const iconLink = (key, label, href, external) => h('a', { class: 'icon-btn', href, title: label, 'aria-label': label, target: external && '_blank', rel: external && 'noopener' }, icon(key))
/** The same copy control everywhere: an icon beside the value that turns into a check mark. */
function copyBtn(text, label) {
  const el = iconBtn('copy', label || t('Copy'), async () => {
    try { await navigator.clipboard.writeText(text) } catch { toast(t('Could not copy; select the text instead.'), true); return }
    el.replaceChildren(icon('check')); el.classList.add('done')
    toast(t('Copied'))
    setTimeout(() => { el.replaceChildren(icon('copy')); el.classList.remove('done') }, 1600)
  })
  return el
}
const copyable = (text, label) => h('span', { class: 'copyable' }, h('code', {}, text), copyBtn(text, label))

/** tone: ok | warn | err | info | (neutral). */
const badge = (text, tone) => h('span', { class: 'badge ' + (tone || '') }, t(text))
const TONES = { active: 'ok', delivered: 'ok', succeeded: 'ok', sent: 'ok', subscribed: 'ok', verified: 'ok', queued: 'warn', pending: 'warn', scheduled: 'info', sending: 'info', bounced: 'err', failed: 'err', complained: 'err', suspended: 'err', error: 'err', warn: 'warn', pass: 'ok', fail: 'err' }
const statusBadge = (s, label) => badge(label || s, TONES[s])

function avatar(name) {
  const caps = name.match(/[A-ZÇĞİÖŞÜ]/g) || []
  return h('span', { class: 'avatar', 'aria-hidden': 'true' }, (caps.length > 1 ? caps.join('') : name).slice(0, 2).toLocaleUpperCase(LOCALE))
}

// ---------------------------------------------------------------- page structure

/** Title, one line of explanation and the page's actions (the primary one last). */
function pageHead(title, opts) {
  const o = opts || {}
  return h('div', { class: 'page-head' },
    h('div', {},
      o.back && h('a', { class: 'back', href: o.back[1] }, icon('back', 15), o.back[0]),
      h('div', { class: 'title' }, h('h1', {}, title), o.badge),
      o.text && h('p', {}, o.text)),
    o.actions && present([o.actions]).length > 0 && h('div', { class: 'actions' }, o.actions))
}
const sectionHead = (title, text, ...actions) => h('div', { class: 'section-head' }, h('div', {}, h('h2', {}, title), text && h('p', {}, text)), actions)
const card = (title, text, ...content) => h('section', { class: 'card stack' }, title && sectionHead(title, text), content)

const tabs = (items, current) => h('nav', { class: 'tabs', 'aria-label': t('Sections') }, items.map(([key, label, href]) => h('a', { href, 'aria-current': key === current ? 'page' : null }, label)))

function callout(tone, title, text, ...actions) {
  return h('div', { class: 'callout ' + tone, role: tone === 'info' ? null : 'status' }, icon(tone === 'info' ? 'info' : 'alert', 19),
    h('div', {}, title && h('strong', {}, title), text && h('p', {}, text)), actions)
}
/** What belongs here and how to start; replaces the list it stands for. */
function empty(key, title, text, ...actions) {
  return h('div', { class: 'empty' }, icon(key, 28), h('h2', {}, title), text && h('p', {}, text), present(actions).length > 0 && h('div', { class: 'actions' }, actions))
}
const nothing = (title, text) => h('div', { class: 'empty compact' }, h('strong', {}, title), text && h('p', {}, text))

const metric = (label, value, note, href) => h(href ? 'a' : 'div', { class: 'metric', href }, h('span', { class: 'k' }, label), h('span', { class: 'v' }, value), note && h('small', {}, note))
const metrics = (...items) => h('div', { class: 'card metrics' }, items)
function lead(node) { node.classList.add('lead'); return node }
function meter(label, used, max, format) {
  const f = format || number
  return h('div', { class: 'meter' },
    h('p', {}, label, h('strong', {}, f(used) + ' / ' + (max === null || max === undefined ? t('unlimited') : f(max)))),
    max > 0 && h('progress', { 'aria-label': label, value: Math.min(used, max), max, class: used / max >= 0.9 ? 'high' : '' }))
}

// ---------------------------------------------------------------- lists

/**
 * cols: label or [label, class]; the class goes to the header and its cells.
 * rows: made with tr(cells, opts) or any <tr>.
 */
function table(cols, rows, cls) {
  const classes = cols.map((c) => (Array.isArray(c) ? c[1] : ''))
  const body = h('tbody', {}, rows)
  const labels = cols.map((c) => (Array.isArray(c) ? c[0] : c))
  // The label is shown beside the value on a phone, where the header row is hidden.
  const paint = (row) => { [...row.cells].forEach((cell, i) => {
    if (classes[i]) cell.classList.add(...classes[i].split(' '))
    if (labels[i]) cell.dataset.label = labels[i]
  }) }
  for (const row of body.rows) paint(row)
  const el = h('div', { class: 'scroll' }, h('table', { class: cls }, h('thead', {}, h('tr', {}, cols.map((c, i) => h('th', { class: classes[i], scope: 'col' }, Array.isArray(c) ? c[0] : c)))), body))
  el.add = (...more) => { for (const row of present(more)) { if (!row.classList.contains('detail')) paint(row); body.append(row) } }
  el.body = body
  el.paint = paint
  return el
}
/** A row; with href the whole row opens it (its first cell also holds a real link). */
function tr(cells, href) {
  const row = h('tr', { class: href ? 'click' : '' }, cells.map((c) => (c instanceof HTMLTableCellElement ? c : h('td', {}, c))))
  if (href) row.addEventListener('click', (e) => { if (!e.target.closest('a,button,input,select,label') && !String(getSelection())) location.hash = href })
  return row
}
const mainCell = (title, sub, href) => h('div', { class: 'main-cell' }, href ? h('a', { href }, title) : h('strong', {}, title), sub && h('small', {}, sub))
const rowActions = (...items) => h('td', { class: 'end' }, h('div', {}, items))

function searchBox(value, placeholder, oninput) {
  const input = h('input', { type: 'search', value, placeholder, 'aria-label': placeholder, oninput: debounce(() => oninput(input.value.trim()), 300) })
  return h('div', { class: 'search', role: 'search' }, icon('search', 16), input)
}
function filterSelect(label, value, options, onchange) {
  return h('label', { class: 'filter' }, label, h('select', { 'aria-label': label, onchange: (e) => onchange(e.target.value) }, options.map(([v, text]) => h('option', { value: v, selected: v === value }, text))))
}
/** One choice out of a few, always visible. */
function segmented(label, value, options, onchange) {
  const box = h('div', { class: 'seg', role: 'group', 'aria-label': label }, options.map(([v, text]) => h('button', { type: 'button', 'aria-pressed': String(v === value), onclick: (e) => {
    for (const b of box.children) b.setAttribute('aria-pressed', String(b === e.currentTarget))
    onchange(v)
  } }, text)))
  return box
}
/** Any number of choices; none chosen means all of them. */
function chipFilter(label, chosen, options, onchange) {
  const box = h('div', { class: 'chips', role: 'group', 'aria-label': label })
  const all = h('button', { type: 'button', class: 'chip', onclick: () => { chosen.clear(); paint(); onchange() } }, t('All'))
  const chips = options.map(([v, text]) => h('button', { type: 'button', class: 'chip', value: v, onclick: () => { if (chosen.has(v)) chosen.delete(v); else chosen.add(v); paint(); onchange() } }, text))
  const paint = () => { all.setAttribute('aria-pressed', String(chosen.size === 0)); for (const c of chips) c.setAttribute('aria-pressed', String(chosen.has(c.value))) }
  paint()
  box.append(all, ...chips)
  return box
}
const countText = () => h('span', { class: 'count', 'aria-live': 'polite' })
const toolbar = (...items) => h('div', { class: 'toolbar' }, items)
const records = (n, more) => tf(n === 1 ? '{n} record' : '{n} records', { n: number(n) + (more ? '+' : '') })

/** A list loaded at once and filtered in the browser. status: [[value, label]] of rows' data-status. */
function localList(cols, rows, opts) {
  const o = opts || {}
  const list = table(cols, rows, o.class)
  const count = countText()
  const none = nothing(t('No matching results'), t('Change or clear the filters.'))
  let query = '', status = ''
  const apply = () => {
    let n = 0
    for (const row of list.body.rows) {
      row.hidden = Boolean(status && row.dataset.status !== status) || !row.textContent.toLocaleLowerCase(LOCALE).includes(query)
      if (!row.hidden) n++
    }
    count.textContent = records(n)
    none.hidden = n > 0
    list.hidden = n === 0
  }
  apply()
  return h('div', { class: 'card list' },
    (rows.length > 7 || o.status) && toolbar(
      searchBox('', o.search || t('Search'), (v) => { query = v.toLocaleLowerCase(LOCALE); apply() }),
      o.status && filterSelect(t('Status'), '', [['', t('All')], ...o.status], (v) => { status = v; apply() }), count),
    list, none, o.foot && h('div', { class: 'list-foot' }, o.foot))
}

/**
 * A list the server filters and pages. load(cursor) returns { rows, next }.
 * The filters stay in place (and keep the focus) while only the rows are replaced.
 */
function remoteList(cols, controls, load, opts) {
  const o = opts || {}
  const list = table(cols, [], o.class)
  const count = countText()
  const more = btn(o.more || t('Load more'), '', () => page(), { small: true })
  const foot = h('div', { class: 'list-foot', hidden: true }, more)
  const blank = h('div', { hidden: true })
  let cursor = null, n = 0, run = 0
  const page = async () => {
    const mine = ++run
    list.setAttribute('aria-busy', 'true')
    const r = await load(cursor)
    if (mine !== run) return
    list.removeAttribute('aria-busy')
    list.add(r.rows)
    n += r.count ?? r.rows.length
    cursor = r.next
    foot.hidden = !cursor
    count.textContent = records(n, cursor)
    list.hidden = n === 0
    blank.hidden = n > 0
    if (n === 0) blank.replaceChildren(o.empty ? o.empty() : nothing(t('No matching results'), t('Change or clear the filters.')))
  }
  const el = h('div', { class: 'card list' }, toolbar(controls, count), o.below, list, blank, foot)
  el.refresh = () => { cursor = null; n = 0; run++; list.body.replaceChildren(); return page() }
  el.list = list
  return el
}
/** Keeps the filters in the address (so a reload or a shared link shows the same list). */
const keepQuery = (base, f) => history.replaceState(null, '', base + qs(f))

// ---------------------------------------------------------------- forms

const field = (label, input, hint, cls) => h('label', { class: 'field ' + (cls || '') }, label, input, hint && h('small', {}, hint))
const check = (input, label, hint) => h('label', { class: 'check' }, input, h('span', {}, label, hint && h('small', {}, hint)))
const switchInput = (checked, attrs) => { const el = h('input', { type: 'checkbox', class: 'switch', role: 'switch', ...(attrs || {}) }); el.checked = Boolean(checked); return el }
/** One settings line: what it is at the left, its control at the right. */
const setting = (title, hint, control) => h(control instanceof HTMLButtonElement || control instanceof HTMLAnchorElement ? 'div' : 'label', { class: 'setting' }, h('span', {}, h('b', {}, title), hint && h('small', {}, hint)), control)
const settingsCard = (title, text, ...rows) => h('section', { class: 'card settings' }, sectionHead(title, text), rows)
const dangerZone = (...rows) => h('section', { class: 'card settings danger-zone' }, sectionHead(t('Danger zone')), rows)
const withUnit = (input, unit) => h('span', { class: 'unit' }, input, unit)
const select = (options, value, attrs) => h('select', attrs || {}, options.map(([v, text]) => h('option', { value: v, selected: v === value }, text)))

// ---------------------------------------------------------------- dialogs

/** The frame of every dialog; focus returns to the control that opened it. */
function openDialog(title, build, opts) {
  const o = opts || {}
  const trigger = document.activeElement
  const box = h('dialog', { class: o.wide ? 'wide' : '', 'aria-label': title })
  const close = () => box.close()
  const head = h('div', { class: 'dlg-head' }, h('h2', {}, title), iconBtn('x', t('Close'), close))
  box.append(...present([build(head, close)]))
  box.addEventListener('close', () => {
    box.remove()
    if (trigger?.isConnected && trigger !== document.body) trigger.focus()
    else $main.querySelector('h1')?.focus({ preventScroll: true })
    o.onclose?.()
  })
  document.body.append(box)
  box.showModal()
  return box
}
const modal = (title, content, opts) => openDialog(title, (head) => [head, h('div', { class: 'dlg-body' }, content)], opts)

/** A form in a dialog: onsubmit(close) runs while the button waits; the dialog closes after it. */
function formDialog(title, opts) {
  return openDialog(title, (head, close) => h('form', { onsubmit: async () => { const then = await opts.onsubmit(); close(); then?.() } },
    head,
    h('div', { class: 'dlg-body' }, opts.text && h('p', { class: 'muted' }, opts.text), opts.body),
    h('div', { class: 'dlg-foot' }, btn(t('Cancel'), '', close), btn(opts.action, opts.kind || 'primary'))), opts)
}
/**
 * Asks before an action that hurts: says what happens, names the action on the button and,
 * for things that cannot be undone (typed), wants the name written out.
 */
function confirmDialog(title, text, action, run, opts) {
  const o = opts || {}
  const input = o.typed && h('input', { autocomplete: 'off', spellcheck: false, required: true })
  const box = openDialog(title, (head, close) => h('form', { onsubmit: async () => { await run(); close() } },
    head,
    h('div', { class: 'dlg-body' }, h('p', {}, text), o.body, input && field(tf('Type {name} to confirm', { name: o.typed }), input)),
    h('div', { class: 'dlg-foot' }, btn(t('Cancel'), '', close), btn(action, o.kind || 'danger-solid', null, { disabled: Boolean(input) }))))
  if (input) {
    const go = box.querySelector('.dlg-foot button:last-child')
    input.addEventListener('input', () => { go.disabled = input.value.trim() !== o.typed })
    input.focus()
  } else box.querySelector('.dlg-foot button').focus()
  return box
}

// ---------------------------------------------------------------- code and secrets

const codeBlock = (label, text) => h('div', { class: 'code' }, h('div', {}, h('span', {}, label), copyBtn(text)), h('pre', {}, text))
/** The same call in several languages. samples: [[label, code]] */
function codeTabs(samples) {
  const pre = h('pre')
  const bar = h('div')
  const show = (i) => { pre.textContent = samples[i][1]; bar.lastChild?.classList.contains('icon-btn') && bar.lastChild.remove(); bar.append(copyBtn(samples[i][1])) }
  bar.append(segmented(t('Language'), 0, samples.map((s, i) => [i, s[0]]), show))
  show(0)
  return h('div', { class: 'code' }, bar, pre)
}
/** Shows a value that is never shown again; reload runs when the dialog closes. */
const showSecret = (title, label, value, reload) => modal(title, [
  callout('warn', t('Copy it now'), t('It is shown only once.')),
  codeBlock(label, value)], { onclose: reload })

/** DNS records with a copy button for each name and value. state(record) adds a status column. */
function dnsTable(list, state) {
  const line = (r) => tr([r.type, copyable(r.name, t('Copy name')),
    h('div', {}, dnsValue(r)), state && state(r)].filter((x) => x !== undefined))
  const cols = [t('Type'), t('Name'), t('Value'), ...(state ? [t('Status')] : [])]
  const need = list.filter((r) => !r.optional), extra = list.filter((r) => r.optional)
  return [table(cols, need.map(line), 'dns'),
    extra.length > 0 && h('details', { class: 'more-dns' }, h('summary', { class: 'setting' }, h('span', {}, h('b', {}, tf('{n} optional records', { n: extra.length })), h('small', {}, t('They let mail apps find the server settings by themselves.')))), table(cols, extra.map(line), 'dns'))]
}
function dnsValue(r) {
  const value = (r.priority ? r.priority + ' ' : '') + r.value
  const el = copyable(value, t('Copy value'))
  if (value.length > 140) { el.firstChild.classList.add('clamp'); el.title = value }
  return el
}
`
