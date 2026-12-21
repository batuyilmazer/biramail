// Static files of the admin panel. Kept as strings so the build needs no asset copying.
// The script builds all DOM with textContent (never innerHTML with data), and the page is
// served with a CSP that allows only these same-origin files.

import { language, t } from '../i18n/index.js'
import { TR } from '../i18n/tr.js'
import { brandName, PRODUCT, SDK_PACKAGE } from '../lib/brand.js'
import { AUDIENCE_JS } from './audience-ui.js'
import { CLASSIC_CSS, CLASSIC_JS } from './classic.js'

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`)

export function loginHtml(opts: { error?: string; info?: string; next?: string } = {}): string {
  const next = opts.next ? `<input type="hidden" name="next" value="${escapeHtml(opts.next)}">` : ''
  const msg = opts.error
    ? `<p class="error">${escapeHtml(opts.error)}</p>`
    : opts.info
      ? `<p class="ok">${escapeHtml(opts.info)}</p>`
      : ''
  return `<!doctype html>
<html lang="${language()}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(brandName())} · ${t('sign in')}</title><link rel="stylesheet" href="/console/app.css"></head>
<body class="login"><div class="login-col">
<h1>${escapeHtml(brandName())}</h1>
${msg}
<form method="post" action="/console/login/email" class="card login-card">
<h2>${t('Sign in with email')}</h2>${next}
<p class="muted">${t('If you used your invite before, a sign-in link is sent to your email.')}</p>
<label>${t('Email')}<input type="email" name="email" autocomplete="email" required></label>
<button type="submit">${t('Send link')}</button>
</form>
<form method="post" action="/console/login/pass" class="card login-card">
<h2>${t('First sign-in with an invite code')}</h2>${next}
<p class="muted">${t('The code is bound to this email; later sign-ins use an email link.')}</p>
<label>${t('Invite code')}<input name="code" autocomplete="off" required placeholder="BIRA-XXXX-XXXX-XXXX-XXXX"></label>
<label>${t('Email')}<input type="email" name="email" autocomplete="email" required></label>
<button type="submit">${t('Sign in')}</button>
</form>
<details class="card login-card"><summary>${t('Administrator sign-in')}</summary>
<form method="post" action="/console/login/admin" class="login-card">${next}
<label>Admin token<input type="password" name="token" autocomplete="current-password" required></label>
<button type="submit">${t('Sign in')}</button>
</form></details>
</div></body></html>`
}

export const panelHtml = () => `<!doctype html>
<html lang="${language()}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(brandName())}</title><link rel="stylesheet" href="/console/app.css"></head>
<body class="shell" data-brand="${escapeHtml(brandName())}" data-lang="${language()}" data-product="${PRODUCT}" data-sdk="${SDK_PACKAGE}">
<aside>
<button id="closeMenu" class="secondary">${t('Close')}</button>
<div class="brand row"><b aria-hidden="true">✉</b>${escapeHtml(brandName())}</div>
<nav id="nav"></nav>
<details><summary></summary><form method="post" action="/console/logout"><button class="link">${t('Sign out')}</button></form></details>
</aside>
<div><header><button id="menu" aria-label="${t('Menu')}">☰</button><div id="crumb"></div></header>
<main id="main"></main></div>
<dialog id="drawer" aria-label="${t('Menu')}"></dialog>
<div id="toast" role="status" hidden></div>
<script src="/console/app.js"></script>
</body></html>`

export const PANEL_CSS = `
:root{--bg:#f6f7f9;--fg:#1d2330;--muted:#6b7280;--line:#e3e6eb;--card:#fff;--accent:#c2410c;--ok:#15803d;--warn:#b45309;--err:#b91c1c;font:14px/1.45 system-ui,-apple-system,Segoe UI,sans-serif}
@media (prefers-color-scheme:dark){:root{--bg:#111418;--fg:#e5e7eb;--muted:#9ca3af;--line:#2a2f37;--card:#181c22}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg)}
header{display:flex;gap:1.5rem;align-items:center;padding:.6rem 1.2rem;background:var(--card);border-bottom:1px solid var(--line);position:sticky;top:0;z-index:2}
header strong{color:var(--accent)}nav{display:flex;gap:1rem;flex-wrap:wrap;flex:1}
nav a{color:var(--muted);text-decoration:none}nav a.active{color:var(--fg);font-weight:600}
main{padding:1.2rem;max-width:1400px;margin:0 auto}
h1{font-size:1.3rem;margin:.2rem 0 1rem}h2{font-size:1.05rem;margin:1.4rem 0 .6rem}
.card{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:1rem}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:.8rem}
.stat .v{font-size:1.6rem;font-weight:600}.stat .k{color:var(--muted);font-size:.85rem}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:8px;overflow:hidden}
th,td{text-align:left;padding:.4rem .6rem;border-bottom:1px solid var(--line);vertical-align:top}
th{font-weight:600;color:var(--muted);font-size:.8rem;text-transform:uppercase;letter-spacing:.03em}
tr.click{cursor:pointer}tr.click:hover{background:color-mix(in srgb,var(--accent) 6%,transparent)}
td.mono,.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.82rem}
td.wrap{max-width:420px;word-break:break-word}
.outbound-table td:is(:nth-child(2),:nth-child(3),:nth-child(4),:nth-child(5),:nth-child(7)){overflow-wrap:anywhere;word-break:normal}
.outbound-table :is(th,td):nth-child(2){min-width:5rem;max-width:10rem}
.outbound-table :is(th,td):nth-child(3),.outbound-table :is(th,td):nth-child(4){min-width:9rem;max-width:15rem}
.outbound-table :is(th,td):nth-child(5){min-width:10rem}
.outbound-table :is(th,td):nth-child(7){min-width:15rem}
.filters{display:flex;gap:.5rem;flex-wrap:wrap;align-items:end;margin-bottom:.8rem}
label{display:flex;flex-direction:column;gap:.2rem;font-size:.8rem;color:var(--muted)}
input,select,button{font:inherit;padding:.35rem .55rem;border:1px solid var(--line);border-radius:6px;background:var(--card);color:var(--fg)}
button{cursor:pointer;background:var(--accent);color:#fff;border-color:var(--accent)}
button.secondary{background:var(--card);color:var(--fg);border-color:var(--line)}
button.danger{background:var(--err);border-color:var(--err)}
button.link{background:none;border:none;color:var(--muted);padding:0}
.badge{display:inline-block;padding:0 .45rem;border-radius:99px;font-size:.78rem;border:1px solid currentColor}
.l-info,.s-delivered,.s-active{color:var(--ok)}.l-warn,.s-queued,.s-paused{color:var(--warn)}
.l-error,.s-bounced,.s-suspended{color:var(--err)}.s-suppressed,.s-canceled,.s-expired{color:var(--muted)}
.muted{color:var(--muted)}label.row{flex-direction:row;color:var(--fg)}.error{color:var(--err)}.row{display:flex;gap:.6rem;flex-wrap:wrap;align-items:center}
pre{margin:.3rem 0 0;white-space:pre-wrap;word-break:break-word;font-size:.8rem}
.more{margin-top:.8rem}
#toast{position:fixed;bottom:1rem;right:1rem;background:var(--fg);color:var(--bg);padding:.6rem 1rem;border-radius:8px;max-width:480px}
.login-card:not(:has(option[value^="mailbox:"]:checked)) .mailbox-send{display:none}
.login{display:grid;place-items:center;min-height:100vh}.login-col{display:flex;flex-direction:column;gap:1rem;width:360px;padding:1rem}.login-card{display:flex;flex-direction:column;gap:.8rem}.login-card h2{margin:0}.ok{color:var(--ok)}
.steps{display:flex;gap:1rem;list-style:none;padding:0;margin:0 0 1rem;flex-wrap:wrap;counter-reset:s}
.steps li{color:var(--muted);counter-increment:s}.steps li::before{content:counter(s) '. '}
.steps li.active{color:var(--fg);font-weight:600}.steps li.done{color:var(--ok)}
.copy{margin:.6rem 0}.copy pre{background:var(--card);border:1px solid var(--line);border-radius:6px;padding:.6rem}
textarea{font:inherit;padding:.35rem .55rem;border:1px solid var(--line);border-radius:6px;background:var(--card);color:var(--fg)}
.secret{padding:.6rem;border:1px dashed var(--warn);border-radius:6px;word-break:break-all}
.tabs{margin:0 0 1rem;border-bottom:1px solid var(--line);padding-bottom:.4rem}.tabs a{color:var(--muted);text-decoration:none}.tabs a.active{color:var(--fg);font-weight:600}
.mail-frame{width:100%;height:640px;border:1px solid var(--line);border-radius:6px;background:#fff;margin-top:.6rem}
.edit{display:flex;flex-direction:column;gap:.6rem}.edit textarea{width:100%}fieldset{border:1px solid var(--line);border-radius:6px;display:flex;flex-direction:column;gap:.5rem}
.form-card{margin-bottom:.8rem}.conds{display:flex;flex-direction:column;gap:.4rem;margin:.4rem 0}.preview{margin-top:.6rem}
${CLASSIC_CSS}
`

export const PANEL_JS = `'use strict'
const $main = document.getElementById('main')
const BRAND = document.body.dataset.brand
const PRODUCT = document.body.dataset.product
const SDK_PACKAGE = document.body.dataset.sdk
const LANG = document.body.dataset.lang
const TR = ${JSON.stringify(TR)}
/** Text in the install's language; English text is the key. */
const t = (s) => (LANG === 'tr' && TR[s]) || s
const LEVELS = ['info', 'warn', 'error']
const CATEGORIES = ['http', 'smtp_in', 'outbound', 'webhook', 'jmap', 'imap', 'system']
const STATUSES = ['queued', 'delivered', 'bounced', 'suppressed', 'canceled', 'expired']
let appsCache = null
let liveTimer = null
/** 'admin' or 'guest' (a pass holder); guests call /console/api and see only their apps. */
let ROLE = 'admin'
let BASE = '/admin'
let ME = null
const isAdmin = () => ROLE === 'admin'
const GB = 1024 ** 3
/** GB text from an input to bytes; empty means the default (null). */
const gbBytes = (v) => (v === '' ? null : Math.round(Number(v) * GB))
const quotaText = (q) => (q ? fmtBytes(q.used_bytes) + ' / ' + fmtBytes(q.limit_bytes) : '')

function h(tag, attrs, ...children) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue
    if(k==='onsubmit')el.addEventListener('submit',async event=>{
      if(el.dataset.busy){event.preventDefault();return}
      el.dataset.busy='1'
      el.setAttribute('aria-busy','true')
      const submit=event.submitter
      if(submit)submit.disabled=true
      el.querySelector('[role=alert]')?.remove()
      try{await v(event)}catch(error){
        if(error.name!=='AbortError')el.append(h('p',{role:'alert',class:'error'},error.message))
      }finally{delete el.dataset.busy;el.removeAttribute('aria-busy');if(submit)submit.disabled=false}
    })
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k === 'class') el.className = v
    else el.setAttribute(k, v === true ? '' : String(v))
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue
    el.append(c instanceof Node ? c : document.createTextNode(String(c)))
  }
  return el
}

function toast(msg) {
  const t = document.getElementById('toast')
  t.textContent = msg
  t.hidden = false
  clearTimeout(toast.timer)
  toast.timer = setTimeout(() => { t.hidden = true }, 2900)
}

async function api(method, path, body, quiet) {
  const version = revision
  const res = await fetch(BASE + path, {
    method,
    credentials: 'same-origin',
    headers: { 'x-biramail-ui': '1', ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (res.status === 401) { location.href = '/console/login'; throw new Error(t('session expired')) }
  if(version!==revision)throw new DOMException('Navigation','AbortError')
  if (res.status === 204) return null
  const data = await res.json().catch(() => ({}))
  if(version!==revision)throw new DOMException('Navigation','AbortError')
  if (!res.ok) {
    const e = data.error || {}
    const msg = (e.message || res.statusText) + (Array.isArray(e.details) ? ': ' + e.details.map((d) => d.path + ' ' + d.message).join(', ') : '')
    if (!quiet) {
      const dialog=document.querySelector('dialog[open]:not(#drawer)')
      if(dialog&&!dialog.querySelector('form')){
        dialog.querySelector('[role=alert]')?.remove()
        dialog.append(h('p',{class:'error',role:'alert'},msg))
      }else toast(t('Error: ') + msg)
    }
    throw new Error(msg)
  }
  return data
}

const fmtTime = (iso) => iso ? new Date(iso).toLocaleString('tr-TR', { hour12: false }) : ''
const fmtBytes = (n) => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1073741824).toFixed(2) + ' GB'
const badge = (text, cls) => h('span', { class: 'badge ' + cls }, t(text))
const qs = (o) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v !== '' && v !== undefined && v !== null) p.set(k, v); const s = p.toString(); return s ? '?' + s : '' }

async function apps() {
  if (!appsCache) appsCache = (await api('GET', '/apps')).apps
  return appsCache
}
const appSlug = (id) => (appsCache || []).find((a) => a.id === id)?.slug || (id ? id.slice(0, 8) : '')

function appSelect(value, onchange) {
  const sel = h('select', { onchange }, h('option', { value: '' }, t('All apps')))
  for (const a of appsCache || []) sel.append(h('option', { value: a.id, selected: a.id === value }, a.slug))
  return sel
}

function table(headers, rows) {
  return h('table', {}, h('thead', {}, h('tr', {}, headers.map((x) => h('th', {}, x)))), h('tbody', {}, rows))
}

function stat(k, v) { return h('div', { class: 'card stat' }, h('div', { class: 'v' }, v), h('div', { class: 'k' }, k)) }

// ---------------------------------------------------------------- pages

function blocklistCard(b) {
  if (!b || !b.enabled) return h('p', { class: 'muted' }, t('Blocklist monitoring is off (set OUTBOUND_IPS).'))
  const st = b.status
  if (!st) return h('p', { class: 'muted' }, t('First blocklist check has not run yet.'))
  const summary = st.hits.length
    ? badge(t('Listed'), 's-bounced')
    : st.failed ? badge(t('Incomplete'), 's-queued') : badge(t('Clean'), 's-delivered')
  return h('div', {},
    h('p', {}, summary, ' ', t('Last check: ') + fmtTime(st.checked_at), ' · ', st.queries + t(' queries'),
      st.failed ? ' · ' + st.failed + t(' failed') : '', st.spamhaus ? '' : ' · ' + t('Spamhaus off (no DQS key)')),
    h('p', { class: 'mono muted' }, st.ips.concat(st.domains).join(', ')),
    st.hits.length ? table([t('List'), t('Listed'), t('Codes')], st.hits.map((x) =>
      h('tr', {}, h('td', {}, x.list), h('td', { class: 'mono' }, x.target), h('td', { class: 'mono' }, x.codes.join(', '))))) : '')
}

async function pageOverview() {
  const [o, errors, bl, al] = await Promise.all([api('GET', '/overview'), api('GET', '/logs?level=warn&limit=15'), api('GET', '/blocklists', undefined, true).catch(() => null), api('GET', '/alerts', undefined, true).catch(() => null)])
  await apps()
  const out = o.outbound_24h
  $main.replaceChildren(
    h('h1', {}, t('Overview')),
    h('div', { class: 'grid' },
      stat(t('App'), o.apps.total + (o.apps.suspended ? ' (' + o.apps.suspended + t(' suspended)') : '')),
      stat(t('Sending paused'), o.apps.sending_paused),
      stat(t('Account'), o.accounts),
      stat(t('Stored messages'), o.messages.count + ' · ' + fmtBytes(o.messages.bytes)),
      stat(t('Queued'), o.outbound_queued),
      stat(t('Delivered (24h)'), out.delivered || 0),
      stat(t('Bounced (24h)'), out.bounced || 0),
      stat(t('Suppression list'), o.suppressions),
      stat(t('Warnings / errors (24h)'), (o.logs_24h.warn || 0) + ' / ' + (o.logs_24h.error || 0)),
    ),
    h('h2', {}, t('Alerts')),
    al && al.channels.length
      ? h('p', {}, t('Alerts go to: ') + al.channels.join(', ') + ' ', h('button', { class: 'secondary', onclick: async () => {
        await api('POST', '/alerts/test')
        toast(t('Test alert sent'))
      } }, t('Send test alert')))
      : h('p', { class: 'muted' }, t('Alerts are only logged. Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID to get them on Telegram.')),
    h('h2', {}, t('Blocklists')),
    blocklistCard(bl),
    h('h2', {}, t('Latest warnings and errors')),
    errors.events.length ? logTable(errors.events) : h('p', { class: 'muted' }, t('No warnings or errors in recent logs.')),
  )
}

async function pageApps() {
  appsCache = null
  const list = await apps()
  $main.replaceChildren(
    h('div',{class:'row heading'},h('div',{},h('h1',{},t('Apps')),h('p',{class:'muted'},t('Manage all your apps in one place.'))),
      h('a',{class:'primary',href:'#/setup'},'+ '+t('New app'))),
    isAdmin()?'':passSummary(list.length),
    list.length?h('div',{class:'tiles'},list.map(a=>h('a',{class:'card',href:'#/apps/'+a.id},
      h('div',{class:'row'},avatar(a.name),badge(t(a.status),'s-'+a.status),a.sending_paused?badge(t('sending paused'),'s-paused'):''),
      h('strong',{},a.name),h('span',{class:'muted'},a.mail_domain)))):h('p',{},t('No apps yet.')))
}

const FEATURE_LABELS = {
  mailboxes: t('Mailboxes and inbound mail'),
  mail_access: t('JMAP / IMAP / SMTP login'),
  forwarding: t('Forwarding'),
  invites: t('Invite codes'),
  magic_links: 'Magic link',
  templates: t('Templates'),
  webhooks: 'Webhooks',
  custom_domains: t('Custom domains'),
  calendars:t('Calendars'),contacts:t('Personal contacts'),catch_all: 'Catch-all',
  audiences: t('Contacts and broadcasts'),
}

/** The guest's pass limits, shown on their screens. */
function passSummary(appCount) {
  const p = ME && ME.pass
  if (!p) return ''
  const on = Object.keys(FEATURE_LABELS).filter((f) => p.features[f]).map((f) => FEATURE_LABELS[f])
  return h('div', { class: 'card row' },
    h('strong', {}, t('Your invite: ')),
    h('span', {}, appCount + '/' + p.max_apps + t(' apps')),
    h('span', {}, t('daily limit cap ') + p.max_daily_send_limit),
    h('span', {}, t('account cap ') + (p.max_accounts ?? t('none'))),
    p.base_domain_access ? h('span', {}, '@' + (appsCache?.[0]?.base_domain || '') + t(' addresses allowed')) : '',
    p.expires_at ? h('span', {}, t('expires ') + fmtTime(p.expires_at)) : '',
    h('span', { class: 'muted' }, t('features: ') + (on.join(', ') || '-')))
}

/** Features a guest may switch on (all for the admin). */
const allowedFeature = (f) => isAdmin() || Boolean(ME && ME.pass && ME.pass.features[f])

let dirtySettings=''
window.addEventListener('beforeunload',e=>{if(dirtySettings){e.preventDefault();e.returnValue=true}})
function featuresForm(a, reload) {
  const name=h('input',{required:true,maxlength:100,value:a.name})
  const limit=h('input',{type:'number',required:true,min:0,max:isAdmin()?1000000:ME.pass.max_daily_send_limit,value:a.daily_send_limit})
  const share=h('input',{type:'number',required:true,min:0,max:100,value:a.broadcast_share})
  const save=h('button',{disabled:true},t('Save changes'))
  const hash=location.hash
  const boxes = Object.keys(FEATURE_LABELS).map((f) => {
    const box = h('input', { type: 'checkbox', name: f, disabled: !allowedFeature(f) })
    box.checked = a.features[f] !== false
    return box
  })
  const ceiling = !isAdmin() && ME.pass.max_accounts !== null ? ME.pass.max_accounts : null
  const max = h('input', { type: 'number', min: 0, max: ceiling ?? undefined, placeholder: ceiling === null ? t('unlimited') : t('at most ') + ceiling, value: a.max_accounts ?? '' })
  // Quotas in GB; only the admin sets them (decision Y4: default 1 GB per account).
  const gbInput = (bytes, placeholder) => h('input', { type: 'number', min: 0.001, step: 'any', placeholder, value: bytes ? bytes / GB : '' })
  const trackOpens = h('input', { type: 'checkbox', checked: a.tracking?.opens })
  const trackClicks = h('input', { type: 'checkbox', checked: a.tracking?.clicks })
  const quota = gbInput(a.default_quota_bytes, '1')
  const storage = gbInput(a.max_storage_bytes, t('unlimited'))
  return h('form', { class: 'settings',oninput:()=>{dirtySettings=hash;save.disabled=false}, onsubmit: async (e) => {
    e.preventDefault()
    const features = Object.fromEntries(boxes.filter((b) => !b.disabled && b.checked!==(a.features[b.name]!==false)).map((b) => [b.name, b.checked]))
    const patch = {name:name.value.trim(),daily_send_limit:Number(limit.value),features,max_accounts:max.value===''?null:Number(max.value)}
    if(a.features.audiences)patch.broadcast_share=Number(share.value)
    if (isAdmin()) {
      patch.default_quota_bytes = gbBytes(quota.value)
      patch.max_storage_bytes = gbBytes(storage.value)
      patch.tracking = { opens: trackOpens.checked, clicks: trackClicks.checked }
    }
    if(!Object.keys(features).length)delete patch.features
    for(const key of Object.keys(patch))if(JSON.stringify(a[key])===JSON.stringify(patch[key]))delete patch[key]
    if(Object.keys(patch).length){
      await api('PATCH','/apps/'+a.id,patch)
      appsCache=null
      toast(t('Saved'))
    }
    dirtySettings=''
    reload()
  }},
    h('div',{class:'heading row'},h('h1',{},t('Settings')),save),
    h('div',{class:'card'},h('h2',{},t('General')),h('label',{},t('Name'),name),h('p',{},a.mail_domain)),
    h('div',{class:'card'},h('h2',{},t('Usage')),
      h('label',{},t('Daily send limit'),limit),
      h('label',{},t('Max accounts'),max),
      isAdmin()&&h('label',{},t('Account quota (GB)'),quota),
      isAdmin()&&h('label',{},t('Total storage (GB)'),storage),
      a.features.audiences&&h('label',{},t('Broadcast share of the daily limit (%)'),share)),
    h('div',{class:'card'},h('h2',{},t('Features and limits')),
      boxes.filter(b=>!b.disabled).map(b=>h('label',{},FEATURE_LABELS[b.name],b)),
      isAdmin()&&h('label',{},t('open tracking'),trackOpens),
      isAdmin()&&h('label',{},t('click tracking'),trackClicks)))
}

async function pageApp(a,section,links,params,detail) {
  const id=a.id
  const reload=()=>route()
  if(['logs','outbound','suppressions'].includes(section)){
    params.set('app_id',id)
    return ({logs:pageLogs,outbound:pageOutbound,suppressions:pageSuppressions})[section](params,'#/apps/'+id+'/'+section)
  }
  if(!section){
    const [usage,recent]=await Promise.all([
      api('GET','/apps/'+id+'/usage'),
      api('GET','/logs'+qs({app_id:id,limit:5}),undefined,true).catch(err=>{if(err.name==='AbortError')throw err;return null})
    ])
    $main.replaceChildren(
      h('div',{class:'heading row'},h('div',{},h('h1',{},a.name),h('span',{class:'muted'},a.mail_domain+' · '+t('App summary'))),badge(t(a.status),'s-'+a.status)),
      a.sending_paused?badge(t('sending paused: ')+(a.sending_paused_reason||''),'s-paused'):'',
      ...overviewCards(a,usage,links,recent))
    return
  }
  if(section==='settings'){
  $main.replaceChildren(featuresForm(a,reload),
    h('div', { class: 'row card' },
      badge(a.status, 's-' + a.status),
      a.sending_paused ? badge(t('sending paused: ') + (a.sending_paused_reason || ''), 's-paused') : '',
      a.suspended_by_pass ? badge(t('invite suspended'), 's-suspended') : '',
      !isAdmin() ? '' : h('button', { class: 'secondary', onclick: async () => { if(!confirm(a.name+' · '+(a.status==='active'?t('Suspend'):t('Activate'))+'?'))return; await api('PATCH', '/apps/' + id, { status: a.status === 'active' ? 'suspended' : 'active' }); appsCache = null; reload() } }, a.status === 'active' ? t('Suspend') : t('Activate')),
      !isAdmin() ? '' : a.sending_paused
        ? h('button', { class: 'secondary', onclick: async () => { await api('POST', '/apps/' + id + '/resume'); reload() } }, t('Resume sending'))
        : h('button', { class: 'secondary', onclick: async () => { const reason = prompt(t('Reason for pausing?')); if(reason===null)return; await api('POST', '/apps/' + id + '/pause', { reason }); reload() } }, t('Pause sending')),
      a.base_domain && a.mail_domain !== a.base_domain && (isAdmin() || ME.pass.base_domain_access)
        ? h('button', { class: 'secondary', onclick: async () => { await api('PATCH', '/apps/' + id, { base_domain_access: !a.base_domain_access }); toast(t('Saved')); reload() } },
          a.base_domain_access ? '@' + a.base_domain + t(' access: remove') : '@' + a.base_domain + t(' addresses: allow'))
        : '',
      isAdmin() && a.owner_pass_id ? h('a', { href: '#/passes/' + a.owner_pass_id }, t('Invite')) : '',
    ),
  )
  $main.lastElementChild.addEventListener('click',e=>{
    if(dirtySettings&&e.target.closest('button')&&!confirm(t('Discard unsaved changes?')))e.stopPropagation()
  },true)
  return
  }
  if(section!=='keys'){
    const nodes=await appSections(id,a,section,params)
    if(section==='domains'){
      const {records}=await api('GET','/apps/'+id+'/dns')
      nodes.push(h('h2',{},a.mail_domain+' · '+t('DNS records')),table([t('Type'),t('Name'),t('Value')],records.map(r=>h('tr',{},h('td',{},r.type),h('td',{},r.name+(r.optional?t(' (optional)'):'')),h('td',{class:'wrap'},copyBox('',(r.priority?r.priority+' ':'')+r.value))))))
    }
    $main.replaceChildren(...nodes)
    return
  }
  const {api_keys:keys,presets}=await api('GET','/apps/'+id+'/keys')
  const labels = { ...FEATURE_LABELS, accounts:t('Accounts'),messages:t('Messages'),contacts:t('Audience contacts'),addressbooks:t('Personal contacts'),app:t('App'),emails:t('Emails'),domains:t('Domains'), 'magic-links':FEATURE_LABELS.magic_links,'catch-all':FEATURE_LABELS.catch_all }
  const actions = {read:t('Read'),write:t('Write'),send:t('Send mail'),password:t('Change password')}
  const checks = presets.full.map(value=>h('input',{type:'checkbox',value,checked:true}))
  const profile = h('select',{onchange:()=>{if(presets[profile.value])checks.forEach(box=>box.checked=presets[profile.value].includes(box.value))}},
    h('option',{value:'full'},t('Full access')),h('option',{value:'send'},t('Send only')),h('option',{value:'read'},t('Read only')),h('option',{value:'custom',disabled:true},t('Custom')))
  checks.forEach(box=>box.onchange=()=>profile.value='custom')
  const custom = h('details',{},h('summary',{},t('Customize permissions')),
    [...new Set(checks.map(box=>box.value.split('.')[0]))].map(group=>h('div',{class:'row'},h('strong',{},labels[group]||group),
      checks.filter(box=>box.value.startsWith(group+'.')).map(box=>h('label',{},box,actions[box.value.split('.')[1]])))))
  const keyName = h('input', { placeholder: t('Key name'), required: true })
  const form=h('form', {class:'filters',onsubmit:async e=>{
      e.preventDefault()
      const r = await api('POST', '/apps/' + id + '/keys', { name: keyName.value.trim(), permissions: checks.filter(box=>box.checked).map(box=>box.value) })
      if(!await refreshCreated())return
      showSecret(t('New key'),r.api_key.key)
    }},h('label',{},t('Key name'),keyName),h('label',{},t('Permissions'),profile),custom,h('button',{},t('Create')))
  const status=k=>k.revoked_at?badge(t('revoked ')+fmtTime(k.revoked_at),'s-canceled'):badge(t('active'),'s-active')
  if(detail){
    const k=keys.find(x=>x.id===detail)
    if(!k)throw Error(t('Unavailable'))
    $main.replaceChildren(h('h1',{},k.name),h('div',{class:'card'},status(k),h('p',{class:'mono'},k.prefix),h('p',{},k.permissions.join(', ')),h('p',{},t('Last used')+' '+fmtTime(k.last_used_at)),
      k.revoked_at?'':h('button',{class:'danger',onclick:()=>modal(t('Revoke'),h('div',{},h('p',{},k.name+t(' key will be revoked. Continue?')),h('button',{class:'danger',onclick:async e=>{
        e.target.disabled=true
        try{await api('DELETE','/apps/'+id+'/keys/'+k.id);reload()}finally{e.target.disabled=false}
      }},t('Revoke'))))},t('Revoke'))))
    return
  }
  $main.replaceChildren(...createPanel(t('API keys'),t('New key'),form,
    h('p',{class:'info'},t('Keys are shown only once.')),
    keys.length?table([t('Name'),t('Prefix'),t('Permissions'),t('Last used'),t('Status'),''],keys.map(k=>h('tr',{'data-status':k.revoked_at?'revoked':'active'},
      h('td',{},k.name),h('td',{class:'mono'},k.prefix),h('td',{},t(({full:'Full access',read:'Read only',send:'Send only'})[Object.keys(presets).find(p=>presets[p].length===k.permissions.length&&presets[p].every(x=>k.permissions.includes(x)))]||'Custom')),
      h('td',{},fmtTime(k.last_used_at)||'—'),h('td',{},status(k)),h('td',{},h('a',{href:'#/apps/'+id+'/keys/'+k.id},t('Details')))))):h('p',{},t('No records'))))
}

async function pageAccounts(params) {
  await apps()
  const f = { app_id: params.get('app_id') || '', q: params.get('q') || '' }
  const go = () => { location.hash = '#/accounts' + qs(f) }
  const q = h('input', { value: f.q, placeholder: t('search address') })
  const { accounts } = await api('GET', '/accounts' + qs(f))
  $main.replaceChildren(
    h('h1', {}, t('Accounts')),
    h('form', { class: 'filters', onsubmit: (e) => { e.preventDefault(); f.q = q.value.trim(); go() } },
      h('label', {}, t('App'), appSelect(f.app_id, (e) => { f.app_id = e.target.value; go() })),
      h('label', {}, t('Search'), q), h('button', {}, t('Filter'))),
    table([t('Address'), t('App'), t('Display name'), t('Messages'), t('Forwarding'), t('Created')], accounts.map((a) => h('tr', { class: 'click', onclick: () => { location.hash = '#/apps/' + a.app_id + '/accounts/' + a.id } },
      h('td', { class: 'mono' }, a.address), h('td', {}, a.app_slug), h('td', {}, a.display_name || ''),
      h('td', {}, a.messages),
      h('td', { class: 'mono wrap' }, a.forward_to.length ? a.forward_to.join(', ') + (a.forward_keep_copy ? '' : t(' (no copy)')) : ''),
      h('td', {}, fmtTime(a.created_at))))),
    accounts.length === 0 ? h('p', { class: 'muted' }, t('No accounts.')) : '',
  )
}

async function pageOutbound(params, scoped) {
  await apps()
  const f = { app_id: params.get('app_id') || '', status: params.get('status') || '', q: params.get('q') || '' }
  const go = () => { location.hash = (scoped || '#/outbound') + qs(f) }
  const q = h('input', { value: f.q, placeholder: t('address or subject') })
  const status = h('select', { onchange: (e) => { f.status = e.target.value; go() } }, h('option', { value: '' }, t('All')), STATUSES.map((s) => h('option', { value: s, selected: s === f.status }, s)))
  const body = h('tbody')
  const more = h('button', { class: 'secondary more', hidden: true }, t('More'))
  let before = null
  const load = async () => {
    const r = await api('GET', '/outbound' + qs({ ...f, before }))
    for (const o of r.outbound) {
      body.append(h('tr', {},
        h('td', {}, fmtTime(o.created_at)), h('td', {}, o.app_slug), h('td', { class: 'mono' }, o.from),
        h('td', { class: 'mono' }, o.to), h('td', { class: 'wrap' }, o.subject || ''),
        h('td', {}, badge(o.status, 's-' + o.status), o.attempts ? h('div', { class: 'muted' }, o.attempts + t(' attempts')) : ''),
        h('td', { class: 'mono wrap' }, o.last_response || '', o.status === 'queued' ? h('div', { class: 'muted' }, t('next: ') + fmtTime(o.next_attempt_at)) : '', o.mx ? h('div', { class: 'muted' }, 'MX ' + o.mx) : '')),
        h('td', {}, o.status === 'queued' ? h('div', { class: 'row' },
          h('button', { class: 'secondary', onclick: () => queueAction(o.id, 'retry') }, t('Retry now')),
          h('button', { class: 'secondary', onclick: () => queueAction(o.id, 'cancel') }, t('Cancel delivery'))) : ''))
    }
    before = r.next_before
    more.hidden = !before
  }
  more.onclick = load
  const queueAction = async (id, action) => {
    if (action === 'cancel' && !confirm(t('Cancel delivery to this recipient?'))) return
    await api('POST', '/outbound/' + id + '/' + action)
    toast(action === 'retry' ? t('Will be tried on the next run') : t('Canceled'))
    route()
  }
  const retryAll = async () => {
    const r = await api('POST', '/outbound/retry' + qs({ app_id: f.app_id }))
    toast(r.retried + t(' deferred recipients will be tried now'))
    route()
  }
  $main.replaceChildren(
    h('h1', {}, t('Outbound queue')),
    h('div', { class: 'row' }, h('button', { class: 'secondary', onclick: retryAll }, t('Retry all deferred'))),
    h('form', { class: 'filters', onsubmit: (e) => { e.preventDefault(); f.q = q.value.trim(); go() } },
      !scoped && h('label', {}, t('App'), appSelect(f.app_id, (e) => { f.app_id = e.target.value; go() })),
      h('label', {}, t('Status'), status), h('label', {}, t('Search'), q), h('button', {}, t('Filter'))),
    h('table', { class: 'outbound-table' }, h('thead', {}, h('tr', {}, [t('Time'), t('App'), t('From'), t('To'), t('Subject'), t('Status'), t('Last response'), ''].map((x) => h('th', {}, x)))), body),
    more,
  )
  await load()
}

async function pageSuppressions(params, scoped) {
  await apps()
  const f = { app_id: params.get('app_id') || '', q: params.get('q') || '' }
  const go = () => { location.hash = (scoped || '#/suppressions') + qs(f) }
  const q = h('input', { value: f.q, placeholder: t('search address') })
  const { suppressions } = await api('GET', '/suppressions' + qs(f))
  $main.replaceChildren(
    h('h1', {}, t('Suppression list')),
    h('p', { class: 'muted' }, t('The app does not send to these addresses (hard bounce, complaint, unsubscribe).')),
    h('form', { class: 'filters', onsubmit: (e) => { e.preventDefault(); f.q = q.value.trim(); go() } },
      !scoped && h('label', {}, t('App'), appSelect(f.app_id, (e) => { f.app_id = e.target.value; go() })),
      h('label', {}, t('Search'), q), h('button', {}, t('Filter'))),
    table([t('Address'), t('App'), t('Reason'), t('Detail'), t('Time'), ''], suppressions.map((s) => h('tr', {},
      h('td', { class: 'mono' }, s.address), h('td', {}, s.app_slug), h('td', {}, s.reason),
      h('td', { class: 'mono wrap' }, s.detail || ''), h('td', {}, fmtTime(s.created_at)),
      h('td', {}, h('button', { class: 'danger', onclick: async () => {
        if (!confirm(s.address + t(' will be removed from the suppression list. Continue?'))) return
        await api('DELETE', '/suppressions/' + s.app_id + '/' + encodeURIComponent(s.address))
        pageSuppressions(params,scoped)
      } }, t('Remove')))))),
    suppressions.length === 0 ? h('p', { class: 'muted' }, t('The list is empty.')) : '',
  )
}

// IP warm-up: the schedule and seed volume, today's budget and seed inbox placement.
const VOLUME_MODES = { fixed: 'Fixed count per day', percent: '% of the room real traffic leaves', fill: 'Fill the remainder (flexible)' }
const pct = (x) => (x === null || x === undefined ? '' : (x * 100).toFixed(1) + '%')

async function pageWarmup() {
  const w = await api('GET', '/warmup')
  const s = w.settings
  const b = w.budget
  const start = h('input', { type: 'date', value: s.start_date || '' })
  const schedule = h('textarea', { rows: 2, cols: 60, class: 'mono' }, s.schedule.map((x) => x[0] + ':' + x[1]).join(', '))
  const mode = h('select', {}, Object.entries(VOLUME_MODES).map(([k, v]) => h('option', { value: k, selected: k === s.volume_mode }, t(v))))
  const value = h('input', { type: 'number', min: 0, value: s.volume_value })
  const valueLabel = h('label', {}, '', value)
  const showValue = () => {
    valueLabel.hidden = mode.value === 'fill'
    valueLabel.firstChild.textContent = mode.value === 'percent' ? t('Percent') : t('Mails per day')
    value.max = mode.value === 'percent' ? 100 : ''
  }
  mode.onchange = showValue
  showValue()
  const perSeed = h('input', { type: 'number', min: 1, max: 1000, value: s.per_seed_cap })
  const taper = h('input', { type: 'checkbox', checked: s.taper_enabled })
  const save = async (patch, msg) => { await api('PATCH', '/warmup', patch); toast(msg || t('Saved')); pageWarmup() }
  const stateBadge = !s.seeding_enabled
    ? badge(t('seed mails off'), 's-suspended')
    : s.tapered_at ? badge(t('tapered (half volume) since ') + fmtTime(s.tapered_at), 's-paused') : badge(t('seed mails on'), 's-active')
  const pauses = w.pauses === null
    ? h('p', { class: 'muted' }, t('This process does not deliver mail, so it has no pause list.'))
    : w.pauses.length === 0
      ? h('p', { class: 'muted' }, t('No receiver is paused.'))
      : table([t('Receiver'), t('Paused until'), t('Back-off')], w.pauses.map((p) => h('tr', {},
        h('td', { class: 'mono' }, p.key), h('td', {}, fmtTime(p.until)), h('td', {}, Math.round(p.backoff_ms / 60000) + ' ' + t('min')))))
  $main.replaceChildren(
    h('h1', {}, t('IP warm-up')),
    h('p', { class: 'muted' }, t('The daily cap grows by the schedule. Seed mails (warm-up add-on) only use the room real traffic leaves under the cap; real mail always goes first. The budget is recomputed every hour.')),
    h('div', { class: 'row card' }, stateBadge,
      h('button', { class: s.seeding_enabled ? 'danger' : 'secondary', onclick: async () => {
        if (s.seeding_enabled && !confirm(t('Seed mails stop completely until you switch them on again. Continue?'))) return
        await save({ seeding_enabled: !s.seeding_enabled })
      } }, s.seeding_enabled ? t('Switch seed mails off') : t('Switch seed mails on'))),
    h('div', { class: 'grid' },
      stat(t('Warm-up day'), s.day === null ? t('not started') : s.day + ' / ' + s.schedule_end_day),
      stat(t('Daily cap today'), b.cap),
      stat(t('Real mail (24h + queued)'), b.real),
      stat(t('Seed mails (24h)'), w.attempts_24h.warmup),
      stat(t('Seed budget today'), b.today + (b.target !== b.today ? ' (' + t('target ') + b.target + ')' : '')),
      stat(t('Seed mails left today'), b.remaining),
      stat(t('Seed inboxes'), w.seeds === null ? '–' : w.seeds),
    ),
    b.reason ? h('p', { class: 'muted' }, t('Note: ') + t(b.reason)) : '',
    h('form', { class: 'card more', onsubmit: async (e) => {
      e.preventDefault()
      await save({
        start_date: start.value || null,
        schedule: schedule.value,
        volume_mode: mode.value,
        ...(mode.value === 'fill' ? {} : { volume_value: Number(value.value || 0) }),
        per_seed_cap: Number(perSeed.value),
        taper_enabled: taper.checked,
      })
    } },
      h('h2', {}, t('Settings')),
      h('div', { class: 'row' },
        h('label', {}, t('Day 1 (empty: no caps)'), start),
        h('label', {}, t('Schedule (day:cap, …)'), schedule)),
      h('div', { class: 'row more' },
        h('label', {}, t('Seed volume'), mode), valueLabel,
        h('label', {}, t('Per seed inbox per day, at most'), perSeed)),
      h('label', { class: 'row more' }, taper, t('Taper: after the schedule, when seed spam placement stays under 5% for 14 days, halve the volume and keep it running')),
      h('div', { class: 'more' }, h('button', {}, t('Save')))),
    h('h2', {}, t('Seed inbox placement')),
    w.placement.length === 0
      ? h('p', { class: 'muted' }, t('No reports from the warm-up add-on yet.'))
      : table([t('Day'), t('Seed inboxes'), t('Inbox'), t('Spam'), t('Missing'), t('Replied'), t('Spam rate')], w.placement.map((d) => h('tr', {},
        h('td', {}, d.day), h('td', {}, d.seeds), h('td', {}, d.inbox), h('td', {}, d.spam), h('td', {}, d.missing), h('td', {}, d.replied),
        h('td', {}, d.spam_rate !== null && d.spam_rate >= 0.05 ? badge(pct(d.spam_rate), 's-bounced') : pct(d.spam_rate))))),
    h('h2', {}, t('Paused receivers')),
    h('p', { class: 'muted' }, t('After a rate-limit reply (421 / 4.7.x) a provider waits 15 min, doubling up to 4 h; a block waits 4 h at once.')),
    pauses,
  )
}

function logRow(e) {
  const fields = Object.keys(e.fields || {}).length ? JSON.stringify(e.fields, null, 1) : ''
  const short = fields.replace(/\\s+/g, ' ').slice(0, 160)
  const detail = h('pre', { class: 'mono', hidden: true }, fields)
  return h('tr', { class: 'click', onclick: () => { detail.hidden = !detail.hidden } },
    h('td', { class: 'mono' }, fmtTime(e.time)),
    h('td', {}, badge(e.level, 'l-' + e.level)),
    h('td', {}, e.category),
    h('td', {}, e.app_id ? appSlug(e.app_id) : ''),
    h('td', { class: 'wrap' }, e.message, h('div', { class: 'muted mono' }, short), detail))
}

function logTable(events, tbody) {
  const body = tbody || h('tbody')
  for (const e of events) body.append(logRow(e))
  return tbody ? body : h('table', {}, h('thead', {}, h('tr', {}, [t('Time'), t('Level'), t('Category'), t('App'), t('Event')].map((x) => h('th', {}, x)))), body)
}

async function pageLogs(params, scoped) {
  await apps()
  const f = {
    level: params.get('level') || '', category: params.get('category') || '', app_id: params.get('app_id') || '',
    account_id: params.get('account_id') || '', q: params.get('q') || '', since: params.get('since') || '', until: params.get('until') || '',
  }
  const go = () => { location.hash = (scoped || '#/logs') + qs(f) }
  const q = h('input', { value: f.q, placeholder: t('text, address, IP…') })
  const level = h('select', { onchange: (e) => { f.level = e.target.value; go() } }, h('option', { value: '' }, t('All')), LEVELS.map((l) => h('option', { value: l, selected: l === f.level }, l + '+')))
  const chosen = new Set(f.category ? f.category.split(',') : [])
  const cats = h('div', { class: 'row' }, CATEGORIES.map((c) => h('label', { class: 'row' }, h('input', { type: 'checkbox', checked: chosen.has(c), onchange: (e) => {
    if (e.target.checked) chosen.add(c); else chosen.delete(c)
    f.category = [...chosen].join(','); go()
  } }), c)))
  const toLocal = (iso) => iso ? new Date(new Date(iso).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''
  const since = h('input', { type: 'datetime-local', value: toLocal(f.since) })
  const until = h('input', { type: 'datetime-local', value: toLocal(f.until) })
  const live = h('input', { type: 'checkbox' })
  const body = h('tbody')
  const more = h('button', { class: 'secondary more', hidden: true }, t('Older'))
  let before = null
  let newest = 0
  const load = async () => {
    const r = await api('GET', '/logs' + qs({ ...f, before }))
    if (!before && r.events[0]) newest = r.events[0].id
    logTable(r.events, body)
    before = r.next_before
    more.hidden = !before
    if (!body.children.length) body.append(h('tr', {}, h('td', { colspan: 5, class: 'muted' }, t('No entries.'))))
  }
  const tail = async () => {
    if (!document.body.contains(body)) { clearInterval(liveTimer); liveTimer = null; return }
    const r = await api('GET', '/logs' + qs({ ...f, until: '', before: '', after: newest, limit: 200 }))
    for (const e of r.events) { body.prepend(logRow(e)); newest = e.id }
  }
  live.onchange = () => {
    clearInterval(liveTimer); liveTimer = null
    if (live.checked) liveTimer = setInterval(() => tail().catch(() => {}), 3000)
  }
  more.onclick = load
  $main.replaceChildren(
    h('h1', {}, t('Logs')),
    h('form', { class: 'filters', onsubmit: (e) => {
      e.preventDefault()
      f.q = q.value.trim()
      f.since = since.value ? new Date(since.value).toISOString() : ''
      f.until = until.value ? new Date(until.value).toISOString() : ''
      go()
    } },
      h('label', {}, t('Level'), level),
      !scoped && h('label', {}, t('App'), appSelect(f.app_id, (e) => { f.app_id = e.target.value; go() })),
      h('label', {}, t('Search'), q), h('label', {}, t('Start'), since), h('label', {}, t('End'), until),
      h('button', {}, t('Filter')),
      h('label', { class: 'row' }, live, t('Live')),
    ),
    h('div', { class: 'filters' }, h('span', { class: 'muted' }, t('Category:')), cats),
    f.account_id ? h('p', { class: 'muted' }, t('Account: ') + f.account_id) : '',
    h('table', {}, h('thead', {}, h('tr', {}, [t('Time'), t('Level'), t('Category'), t('App'), t('Event')].map((x) => h('th', {}, x)))), body),
    more,
  )
  await load()
}

// ---------------------------------------------------------------- per-app (acts as the app)

const appApi = (appId, method, path, body) => api(method, '/apps/' + appId + '/v1' + path, body)
const WEBHOOK_EVENTS = ['email.sent', 'email.scheduled', 'email.delivered', 'email.delivery_delayed', 'email.bounced', 'email.suppressed', 'email.canceled', 'email.expired', 'email.complained', 'email.opened', 'email.clicked', 'email.received', 'account.quota_warning', 'contact.created', 'contact.updated', 'contact.deleted', 'contact.subscribed', 'contact.unsubscribed', 'broadcast.sent']
const addrList = (list) => (list || []).map((a) => a.name ? a.name + ' <' + a.email + '>' : a.email).join(', ')
async function refreshCreated(){
  const expected=revision+1
  await route()
  return revision===expected
}
const showSecret=(label,value)=>modal(label,copyBox(t('Shown once'),value))

async function appSections(id, a, section,params) {
  // Sections of disabled features are left out: their routes answer 403.
  const on = (f) => a.features[f] !== false
  const empty = (k) => Promise.resolve({ [k]: [] })
  const [{ accounts,next_cursor }, { domains }, { webhooks }] = await Promise.all([
    section==='accounts' && on('mailboxes') ? appApi(id, 'GET', '/accounts'+qs({limit:200,cursor:params.get('cursor')})) : empty('accounts'),
    ['accounts','domains'].includes(section) && on('custom_domains') ? appApi(id, 'GET', '/domains') : empty('domains'),
    section==='webhooks' && on('webhooks') ? appApi(id, 'GET', '/webhooks') : empty('webhooks'),
  ])
  const reload = () => route()

  // Accounts
  const local = h('input', { placeholder: t('local part'), required: true })
  const domainSel = h('select', {}, h('option', { value: a.mail_domain }, a.mail_domain),
    a.base_domain_access && a.base_domain !== a.mail_domain ? h('option', { value: a.base_domain }, a.base_domain) : '',
    domains.filter((d) => d.status === 'verified').map((d) => h('option', { value: d.domain }, d.domain)))
  const dname = h('input', { placeholder: t('display name') })
  const pw = h('input', { type: 'password', placeholder: t('password (empty: generate)'), minlength: 12, autocomplete: 'new-password' })
  const accountsSection = [
    h('h2', {}, t('Accounts')),
    h('form', { class: 'filters', onsubmit: async (e) => {
      e.preventDefault()
      const body = { local_part: local.value.trim(), domain: domainSel.value }
      if (dname.value.trim()) body.display_name = dname.value.trim()
      if (pw.value) body.password = pw.value
      const r = await appApi(id, 'POST', '/accounts', body)
      if(!await refreshCreated())return
      if (r.password) showSecret(r.account.address + t(' password'), r.password)
      else toast(r.account.address + t(' created'))
    } }, h('label', {}, t('New account'), local), h('label', {}, '@', domainSel), h('label', {}, t('Display name'), dname), h('label', {}, t('Password'), pw), h('button', {}, t('Create'))),
    accounts.length
      ? table([t('Address'), t('Display name'), t('Forwarding'), t('Usage'), t('Created')], accounts.map((x) => h('tr', { class: 'click', onclick: () => { location.hash = '#/apps/' + id + '/accounts/' + x.id } },
        h('td', { class: 'mono' }, h('a',{href:'#/apps/'+id+'/accounts/'+x.id},x.address)), h('td', {}, x.display_name || ''),
        h('td', { class: 'mono wrap' }, x.forwarding.to.join(', ')), h('td', {}, quotaText(x.quota)), h('td', {}, fmtTime(x.created_at)))))
      : h('p', { class: 'muted' }, t('No accounts.')),
  ]

  // Custom domains
  const newDomain = h('input', { placeholder: 'example.com', required: true })
  const domainsSection = [
    h('h2', {}, t('Custom domains')),
    h('form', { class: 'filters', onsubmit: async (e) => {
      e.preventDefault()
      const r = await appApi(id, 'POST', '/domains', { domain: newDomain.value.trim() })
      location.hash = '#/apps/' + id + '/domains/' + r.domain.id
    } }, h('label', {}, t('New domain'), newDomain), h('button', {}, t('Add'))),
    domains.length
      ? table([t('Domain'), t('Status'), t('Added'), ''], domains.map((d) => h('tr', { class: 'click', onclick: () => { location.hash = '#/apps/' + id + '/domains/' + d.id } },
        h('td', { class: 'mono' }, d.domain), h('td', {}, badge(d.status === 'verified' ? t('verified') : t('pending'), d.status === 'verified' ? 's-active' : 's-queued')),
        h('td', {}, fmtTime(d.created_at)), h('td', {}, h('a',{href:'#/apps/'+id+'/domains/'+d.id},t('DNS records'))))))
      : h('p', { class: 'muted' }, t('No custom domains.')),
  ]

  // Webhooks
  const url = h('input', { type: 'url', placeholder: 'https://…', required: true, size: 40 })
  const chosen = new Set(['email.delivered', 'email.bounced', 'email.received'])
  const evs = h('div', { class: 'row' }, WEBHOOK_EVENTS.map((ev) => h('label', { class: 'row' }, h('input', { type: 'checkbox', checked: chosen.has(ev), onchange: (e) => { if (e.target.checked) chosen.add(ev); else chosen.delete(ev) } }), ev)))
  const webhooksSection = [
    h('h2', {}, t('Webhooks')),
    h('form', { class: 'filters', onsubmit: async (e) => {
      e.preventDefault()
      const r = await appApi(id, 'POST', '/webhooks', { url: url.value.trim(), events: [...chosen] })
      if(!await refreshCreated())return
      showSecret(t('Signing secret'), r.secret)
    } }, h('label', {}, t('New webhook'), url), h('button', {}, t('Add'))),
    h('div', { class: 'filters' }, evs),
    webhooks.length
      ? table(['URL', t('Events'), t('Status'), ''], webhooks.map((w) => h('tr', {},
        h('td', { class: 'mono wrap' }, h('a', { href: '#/apps/' + id + '/webhooks/' + w.id }, w.url)),
        h('td', { class: 'wrap' }, w.events.join(', ')),
        h('td', {}, w.enabled ? badge(t('on'), 's-active') : badge(t('off'), 's-canceled')),
        h('td', { class: 'row' },
          h('button', { class: 'secondary', onclick: async () => { await appApi(id, 'PATCH', '/webhooks/' + w.id, { enabled: !w.enabled }); reload() } }, w.enabled ? t('Turn off') : t('Turn on')),
          h('button', { class: 'danger', onclick: async () => { if (!confirm(w.url + t(' will be deleted. Continue?'))) return; await appApi(id, 'DELETE', '/webhooks/' + w.id); reload() } }, t('Delete'))))))
      : h('p', { class: 'muted' }, t('No webhooks.')),
  ]
  // Send addresses on the shared base domain
  const baseAccess = a.base_domain_access && a.base_domain && a.base_domain !== a.mail_domain
  const { addresses } = section==='addresses' && baseAccess ? await appApi(id, 'GET', '/addresses') : { addresses: [] }
  const newAddr = h('input', { placeholder: 'noreply', required: true })
  const addressesSection = [
    h('h2', {}, '@' + a.base_domain + t(' send addresses')),
    h('form', { class: 'filters', onsubmit: async (e) => {
      e.preventDefault()
      await appApi(id, 'POST', '/addresses', { local_part: newAddr.value.trim() })
      reload()
    } }, h('label', {}, t('Claim an address'), newAddr), h('span', { class: 'muted' }, '@' + a.base_domain), h('button', {}, t('Claim'))),
    addresses.length
      ? table([t('Address'), t('Claimed'), ''], addresses.map((x) => h('tr', {},
        h('td', { class: 'mono' }, x.address), h('td', {}, fmtTime(x.created_at)),
        h('td', {}, h('button', { class: 'danger', onclick: async () => { if (!confirm(x.address + t(' will be released. Continue?'))) return; await appApi(id, 'DELETE', '/addresses/' + x.id); reload() } }, t('Release'))))))
      : h('p', { class: 'muted' }, t('No claimed addresses. This app’s @') + a.base_domain + t(' accounts also count as send addresses.')),
  ]
  const [title,form,...rows]=({accounts:accountsSection,domains:domainsSection,addresses:addressesSection,webhooks:webhooksSection})[section]
  if(section==='accounts'&&next_cursor)rows.push(h('a',{href:'#/apps/'+id+'/accounts'+qs({cursor:next_cursor})},t('More')))
  if(section==='webhooks')form.lastChild.before(rows.shift())
  if(section==='domains'&&!on('custom_domains'))return [h('h1',{},t('Domains'))]
  return createPanel(section==='domains'?t('Domains'):title.textContent,form.firstChild.firstChild.textContent,form,...rows)
}

async function pageDomain(appId, domainId) {
  await apps()
  const { domain: d, records } = await appApi(appId, 'GET', '/domains/' + domainId)
  const checks = h('div')
  const mark = (ok) => ok ? badge('tamam', 's-active') : badge(t('none'), 's-bounced')
  $main.replaceChildren(
    h('h1', {}, d.domain + ' ', badge(d.status === 'verified' ? t('verified') : t('pending'), d.status === 'verified' ? 's-active' : 's-queued')),
    h('p', { class: 'muted' }, t('Add these records to the domain’s DNS, then press “Check DNS”. The TXT record is enough for verification; the others are for deliverability.')),
    table([t('Type'), t('Name'), t('Value')], records.map((r) => h('tr', {},
      h('td', {}, r.type), h('td', { class: 'mono' }, r.name + (r.optional ? t(' (optional)') : '')), h('td', { class: 'mono wrap' }, (r.priority ? r.priority + ' ' : '') + r.value)))),
    h('div', { class: 'row more' },
      h('button', { onclick: async () => {
        checks.replaceChildren(h('p', { class: 'muted' }, t('Checking DNS…')))
        const r = await appApi(appId, 'POST', '/domains/' + domainId + '/verify').catch((e) => { checks.replaceChildren(); throw e })
        checks.replaceChildren(table([t('Verification'), 'MX', 'SPF', 'DKIM', 'DMARC'], [h('tr', {},
          h('td', {}, mark(r.checks.verification)), h('td', {}, mark(r.checks.mx)), h('td', {}, mark(r.checks.spf)),
          h('td', {}, mark(r.checks.dkim)), h('td', {}, mark(r.checks.dmarc)))]))
        if (r.domain.status === 'verified' && d.status !== 'verified') toast(d.domain + t(' verified'))
      } }, t('Check DNS')),
      h('button', { class: 'danger', onclick: async () => {
        if (!confirm(d.domain + t(' will be removed. Continue?'))) return
        await appApi(appId, 'DELETE', '/domains/' + domainId)
        location.hash = '#/apps/' + appId + '/domains'
      } }, t('Remove'))),
    checks,
  )
}

/** Admin only: the account's own quota in GB; empty follows the app default. */
function quotaForm(appId, a, reload) {
  const input = h('input', { type: 'number', min: 0.001, step: 'any', placeholder: t('default'), value: a.quota.quota_bytes ? a.quota.quota_bytes / GB : '' })
  return h('form', { class: 'filters card', onsubmit: async (e) => {
    e.preventDefault()
    await api('PUT', '/apps/' + appId + '/accounts/' + a.id + '/quota', { quota_bytes: gbBytes(input.value) })
    toast(t('Quota saved')); reload()
  } }, h('label', {}, t('Account quota (GB)'), input), h('button', {}, t('Save')))
}

/** Out-of-office reply and filter rules (JSON) of an account. */
async function automationCards(appId, accId) {
  const [{ vacation: v }, { rules }] = await Promise.all([
    appApi(appId, 'GET', '/accounts/' + accId + '/vacation'), appApi(appId, 'GET', '/accounts/' + accId + '/rules'),
  ])
  const day = (iso) => (iso ? iso.slice(0, 10) : '')
  const on = h('input', { type: 'checkbox', checked: v.enabled })
  const subject = h('input', { value: v.subject || '', placeholder: t('Auto: <subject>'), size: 30 })
  const from = h('input', { type: 'date', value: day(v.from_date) })
  const to = h('input', { type: 'date', value: day(v.to_date) })
  const text = h('textarea', { rows: 3, cols: 60, placeholder: t('I am away right now and will reply when I am back.') })
  text.value = v.text_body || ''
  const vacation = h('form', { class: 'card', onsubmit: async (e) => {
    e.preventDefault()
    await appApi(appId, 'PUT', '/accounts/' + accId + '/vacation', {
      enabled: on.checked, subject: subject.value.trim() || null, text_body: text.value || null,
      from_date: from.value ? from.value + 'T00:00:00Z' : null, to_date: to.value ? to.value + 'T00:00:00Z' : null,
    })
    toast(t('Auto-reply saved'))
  } }, h('h2', {}, t('Auto-reply (vacation)')),
    h('div', { class: 'row' }, h('label', { class: 'row' }, on, t('on')), h('label', {}, t('Subject'), subject), h('label', {}, t('Start'), from), h('label', {}, t('End'), to)),
    h('label', {}, t('Text'), text), h('button', {}, t('Save')))
  const json = h('textarea', { rows: 8, cols: 80, class: 'mono', spellcheck: false })
  json.value = JSON.stringify(rules, null, 2)
  const rulesCard = h('form', { class: 'card', onsubmit: async (e) => {
    e.preventDefault()
    let parsed
    try { parsed = JSON.parse(json.value || '[]') } catch { return toast(t('Invalid JSON')) }
    const r = await appApi(appId, 'PUT', '/accounts/' + accId + '/rules', { rules: parsed })
    json.value = JSON.stringify(r.rules, null, 2)
    toast(t('Rules saved'))
  } }, h('h2', {}, t('Filter rules')),
    h('p', { class: 'muted' }, t('Applied in order. Example: [{"conditions":[{"field":"subject","op":"contains","value":"invoice"}],"actions":[{"type":"move","mailbox":"Invoices"}]}]')),
    json, h('div', {}, h('button', {}, t('Save'))))
  return [vacation, rulesCard]
}

async function pageAccount(appId, accId, params, accountFeatures) {
  const features=accountFeatures
  const tabs=['General',features.forwarding&&'Forwarding','Automation','Messages',(features.calendars||features.contacts||features.mail_access)&&'Access'].filter(Boolean)
  const tab=params.has('mailbox')?'Messages':tabs.find(x=>x.toLowerCase()===params.get('tab'))||'General'
  const base='#/apps/'+appId+'/accounts/'+accId
  const [{ account: a }, { mailboxes }] = await Promise.all([
    appApi(appId, 'GET', '/accounts/' + accId), tab==='Messages'?appApi(appId, 'GET', '/accounts/' + accId + '/mailboxes'):{mailboxes:[]},
  ])
  const box = params.get('mailbox') || (mailboxes.find((m) => m.role === 'inbox') || mailboxes[0] || {}).id
  const reload = () => pageAccount(appId, accId, params, accountFeatures)
  const calBox=h('input',{type:'checkbox',checked:a.calendars})
  const cardBox=h('input',{type:'checkbox',checked:a.contacts})
  const dname = h('input', { value: a.display_name || '' })
  const pw = h('input', { type: 'password', minlength: 12, autocomplete: 'new-password', placeholder: t('new password (at least 12)') })
  const fwd = h('input', { value: a.forwarding.to.join(', '), placeholder: t('address1, address2'), size: 40 })
  const keep = h('input', { type: 'checkbox', checked: a.forwarding.keep_copy })
  const delay = h('input', { type: 'number', min: 0, max: 300, value: a.send_delay_seconds ?? 0, style: 'width:5em' })
  const body = h('tbody')
  const more = h('button', { class: 'secondary more', hidden: true }, t('More'))
  let cursor = null
  const load = async () => {
    const r = await appApi(appId, 'GET', '/accounts/' + accId + '/messages' + qs({ mailbox: box, q: params.get('q') || '', limit: 50, cursor }))
    for (const m of r.messages) {
      const unread = !(m.keywords || []).includes('$seen')
      body.append(h('tr', { class: 'click', onclick: () => { location.hash = '#/apps/' + appId + '/accounts/' + accId + '/messages/' + m.id } },
        h('td', {}, fmtTime(m.received_at)), h('td', { class: 'mono wrap' }, addrList(m.from)),
        h('td', { class: 'wrap' }, unread ? h('strong', {}, m.subject || t('(no subject)')) : (m.subject || t('(no subject)')), h('div', { class: 'muted' }, m.preview || '')),
        h('td', {}, fmtBytes(m.size), m.has_attachment ? ' 📎' : '')))
    }
    if (!body.children.length) body.append(h('tr', {}, h('td', { colspan: 4, class: 'muted' }, t('No messages.'))))
    cursor = r.next_cursor
    more.hidden = !cursor
  }
  more.onclick = load
  $main.replaceChildren(
    h('h1', {}, a.address),
    h('div',{class:'tabs row'},tabs.map(x=>h('a',{href:base+'?tab='+x.toLowerCase(),class:x===tab?'active':'','aria-current':x===tab?'page':null},t(x)))),
    ...(tab==='Automation'?await automationCards(appId,accId):[]),
    tab==='Access'&&features.mail_access?h('p',{},FEATURE_LABELS.mail_access):'',
    (tab==='General'||tab==='Forwarding'||tab==='Access'&&(features.calendars||features.contacts))&&
    h('form', { class: 'filters card', onsubmit: async (e) => {
      e.preventDefault()
      const patch={}
      if(tab==='General'){
        patch.display_name=dname.value.trim()||null
        if(pw.value)patch.password=pw.value
      }else if(tab==='Forwarding'){
        const to=fwd.value.split(',').map(x=>x.trim()).filter(Boolean)
        patch.forwarding=to.length?{to,keep_copy:keep.checked}:null
        patch.send_delay_seconds=Number(delay.value||0)
      }else{
        if(features.calendars)patch.calendars=calBox.checked
        if(features.contacts)patch.contacts=cardBox.checked
      }
      await appApi(appId, 'PATCH', '/accounts/' + accId, patch)
      toast(t('Saved'))
      reload()
    } },
      tab==='General'&&h('label', {}, t('Display name'), dname), tab==='General'&&h('label', {}, t('Password'), pw),
      tab==='Forwarding'&&h('label', {}, t('Forward to'), fwd), tab==='Forwarding'&&h('label', { class: 'row' }, keep, t('keep a copy')),
      tab==='Access'&&features.calendars&&h('label', {},calBox,t('Calendars')),tab==='Access'&&features.contacts&&h('label', {},cardBox,t('Personal contacts')),
      tab==='Forwarding'&&h('label', {}, t('Undo send (seconds)'), delay),
      h('button', {}, t('Save')),
      tab==='General'&&h('button', { type: 'button', class: 'danger', onclick: async () => {
        if (!confirm(a.address + t(' and all its mail will be deleted. This cannot be undone. Continue?'))) return
        await appApi(appId, 'DELETE', '/accounts/' + accId)
        location.hash = '#/apps/' + appId + '/accounts'
      } }, t('Delete account'))),
    tab==='General'&&h('p', {}, t('Usage: ') + quotaText(a.quota) + (a.quota.quota_bytes === null ? t(' (app default)') : '')),
    ...(tab==='General'&&isAdmin() ? [quotaForm(appId, a, reload)] : []),
    ...(tab==='Messages'?[
    h('h2', {}, t('Folders')),
    h('div', { class: 'row' }, mailboxes.map((m) => {
      const label = m.name + ' (' + m.total + (m.unread ? ', ' + m.unread + t(' unread') : '') + ')'
      return m.id === box ? h('strong', {}, label) : h('a', { href: '#/apps/' + appId + '/accounts/' + accId + '?mailbox=' + m.id }, label)
    })),
    h('form', { class: 'filters', onsubmit: (e) => {
      e.preventDefault()
      const v = e.target.elements.q.value.trim()
      location.hash = '#/apps/' + appId + '/accounts/' + accId + qs({ mailbox: box, q: v })
    } }, h('label', {}, t('Search'), h('input', { name: 'q', value: params.get('q') || '', placeholder: t('subject, address or text') })), h('button', {}, t('Filter'))),
    h('table', {}, h('thead', {}, h('tr', {}, [t('Time'), t('From'), t('Subject'), t('Size')].map((x) => h('th', {}, x)))), body),
    more]:[]),
    h('p', {}, h('a', { href: '#/apps/'+appId+'/logs?account_id=' + accId }, t('Logs of this account'))),
  )
  if (box) await load()
}

async function pageMessage(appId, accId, msgId) {
  await apps()
  const { message: m } = await appApi(appId, 'GET', '/accounts/' + accId + '/messages/' + msgId)
  const download = async () => {
    const res = await fetch(BASE + '/apps/' + appId + '/v1/accounts/' + accId + '/messages/' + msgId + '/raw', { credentials: 'same-origin', headers: { 'x-biramail-ui': '1' } })
    if (!res.ok) { toast(t('Download failed: ') + res.status); return }
    const url = URL.createObjectURL(await res.blob())
    const link = h('a', { href: url, download: msgId + '.eml' })
    document.body.append(link); link.click(); link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 10000)
  }
  const row = (k, v) => v ? h('tr', {}, h('th', {}, k), h('td', { class: 'mono wrap' }, v)) : ''
  $main.replaceChildren(
    h('p', {}, h('a', { href: '#/apps/' + appId + '/accounts/' + accId + '?tab=messages' }, t('← back to the account'))),
    h('h1', {}, m.subject || t('(no subject)')),
    h('table', {}, h('tbody', {},
      row(t('From'), addrList(m.from)), row(t('To'), addrList(m.to)), row('Cc', addrList(m.cc)), row('Bcc', addrList(m.bcc)),
      row(t('Reply-To'), addrList(m.reply_to)), row(t('Date'), fmtTime(m.sent_at || m.received_at)), row(t('Received'), fmtTime(m.received_at)),
      row('Message-ID', m.message_id), row(t('Labels'), (m.keywords || []).join(' ')), row(t('Size'), fmtBytes(m.size)))),
    h('div', { class: 'row more' }, h('button', { class: 'secondary', onclick: download }, t('Download raw message (.eml)')),
      h('button', { class: 'danger', onclick: async () => {
        if (!confirm(t('Delete this message?'))) return
        await appApi(appId, 'DELETE', '/accounts/' + accId + '/messages/' + msgId)
        location.hash = '#/apps/' + appId + '/accounts/' + accId
      } }, t('Delete'))),
    m.attachments.length ? h('div', {}, h('h2', {}, t('Attachments')), table([t('File'), t('Type'), t('Size')], m.attachments.map((x) => h('tr', {},
      h('td', {}, x.filename || t('(unnamed)')), h('td', { class: 'mono' }, x.content_type), h('td', {}, fmtBytes(x.size)))))) : '',
    h('h2', {}, t('Content')),
    h('div', { class: 'card' }, h('pre', {}, m.text || (m.html ? t('(HTML body only; not shown for safety. Download the raw message.)') : t('(empty)')))),
  )
}

async function pageWebhook(appId, whId) {
  await apps()
  const [{ webhook: w }, { deliveries }] = await Promise.all([
    appApi(appId, 'GET', '/webhooks/' + whId), appApi(appId, 'GET', '/webhooks/' + whId + '/deliveries?limit=100'),
  ])
  $main.replaceChildren(
    h('h1', {}, t('Webhook deliveries')),
    h('p', { class: 'mono' }, w.url, ' ', w.enabled ? badge(t('on'), 's-active') : badge(t('off'), 's-canceled')),
    h('div', { class: 'row' }, h('button', { class: 'secondary', onclick: async () => {
      if (!confirm(t('Rotate the signing secret? The old one stops working at once.'))) return
      const r = await appApi(appId, 'POST', '/webhooks/' + whId + '/rotate-secret')
      showSecret(t('New signing secret'), r.secret)
    } }, t('Rotate signing secret'))),
    h('div', { id: 'secret' }),
    deliveries.length
      ? table([t('Time'), t('Event'), t('Status'), t('Attempt'), t('Last response'), ''], deliveries.map((d) => {
        const payload = h('pre', { class: 'mono', hidden: true }, JSON.stringify(d.payload, null, 1))
        return h('tr', { class: 'click', onclick: () => { payload.hidden = !payload.hidden } },
          h('td', {}, fmtTime(d.created_at)), h('td', {}, d.event_type),
          h('td', {}, badge(d.status, d.status === 'delivered' ? 's-delivered' : d.status === 'failed' ? 's-bounced' : 's-queued'),
            d.next_attempt_at ? h('div', { class: 'muted' }, t('next: ') + fmtTime(d.next_attempt_at)) : ''),
          h('td', {}, d.attempts),
          h('td', { class: 'mono wrap' }, (d.last_status_code ? 'HTTP ' + d.last_status_code + ' ' : '') + (d.last_error || ''), payload),
          h('td', {}, h('button', { class: 'secondary', onclick: async (e) => {
            e.stopPropagation()
            await appApi(appId, 'POST', '/webhooks/' + whId + '/deliveries/' + d.id + '/retry')
            toast(t('Queued for redelivery'))
            route()
          } }, t('Redeliver'))))
      }))
      : h('p', { class: 'muted' }, t('No deliveries yet.')),
  )
}

// ---------------------------------------------------------------- DMARC and TLS reports

const resultBadge = (v) => badge(v, v === 'pass' ? 's-delivered' : 's-bounced')

async function pageReports(params) {
  const f = { days: params.get('days') || '30', domain: params.get('domain') || '' }
  const go = () => { location.hash = '#/reports' + qs(f) }
  const [d, tls] = await Promise.all([
    api('GET', '/reports/dmarc' + qs(f)),
    api('GET', '/reports/tls' + qs({ days: f.days })),
  ])
  const days = h('select', { onchange: (e) => { f.days = e.target.value; go() } },
    ['7', '30', '90', '365'].map((v) => h('option', { value: v, selected: v === f.days }, v + t(' days'))))
  const domain = h('select', { onchange: (e) => { f.domain = e.target.value; go() } },
    h('option', { value: '' }, t('All')),
    d.domains.map((x) => h('option', { value: x.domain, selected: x.domain === f.domain }, x.domain)))
  const rate = (p, n) => (p + n ? ((p / (p + n)) * 100).toFixed(1) + '%' : '')
  $main.replaceChildren(
    h('h1', {}, t('Reports')),
    h('form', { class: 'filters', onsubmit: (e) => e.preventDefault() },
      h('label', {}, t('Period'), days), h('label', {}, t('Domain'), domain)),
    h('h2', {}, 'DMARC'),
    h('p', { class: 'muted' }, t('Aggregate reports that Gmail, Outlook, Yahoo and others send about mail from your domains. Add this to the DMARC record to receive them:'), ' ', h('code', {}, 'rua=' + (d.rua || ''))),
    d.domains.length
      ? table([t('Domain'), t('Reports'), t('Passed'), t('Failed'), t('Pass rate')], d.domains.map((x) =>
        h('tr', {}, h('td', { class: 'mono' }, x.domain), h('td', {}, x.reports), h('td', {}, x.pass), h('td', {}, x.fail), h('td', {}, rate(x.pass, x.fail)))))
      : h('p', { class: 'muted' }, t('No DMARC reports in this period.')),
    d.sources.length ? h('h3', {}, t('Sending sources')) : '',
    d.sources.length
      ? table([t('Source IP'), t('From domain'), 'DKIM', 'SPF', t('Disposition'), t('Messages'), t('Reporters')], d.sources.map((x) =>
        h('tr', {}, h('td', { class: 'mono' }, x.source_ip), h('td', { class: 'mono' }, x.header_from), h('td', {}, resultBadge(x.dkim)), h('td', {}, resultBadge(x.spf)),
          h('td', {}, x.disposition), h('td', {}, x.count), h('td', { class: 'wrap' }, (x.reporters || []).join(', ')))))
      : '',
    d.reports.length ? h('h3', {}, t('Received reports')) : '',
    d.reports.length
      ? table([t('Period'), t('Reporter'), t('Domain'), t('Policy'), t('Passed'), t('Failed')], d.reports.map((r) =>
        h('tr', { class: 'click', onclick: () => { location.hash = '#/reports/dmarc/' + r.id } },
          h('td', {}, fmtTime(r.begin_at) + ' – ' + fmtTime(r.end_at)), h('td', {}, r.organization), h('td', { class: 'mono' }, r.domain),
          h('td', {}, 'p=' + (r.policy.p || '')), h('td', {}, r.pass), h('td', {}, r.fail))))
      : '',
    h('h2', {}, t('TLS reports')),
    tls.reports.length
      ? table([t('Received'), t('Reporter'), t('Period'), t('Successful sessions'), t('Failed sessions'), t('Via'), t('Failures')], tls.reports.map((r) =>
        h('tr', {}, h('td', {}, fmtTime(r.receivedAt)), h('td', {}, r.organization), h('td', {}, fmtTime(r.beginAt) + ' – ' + fmtTime(r.endAt)),
          h('td', {}, r.successCount), h('td', {}, r.failureCount ? badge(String(r.failureCount), 's-bounced') : '0'), h('td', {}, r.via),
          h('td', { class: 'mono wrap' }, r.policies.flatMap((p) => (p.failures || []).map((x) => x.type + (x.mx ? ' @' + x.mx : '') + ' ×' + x.count)).join(', ')))))
      : h('p', { class: 'muted' }, t('No TLS reports in this period.')),
  )
}

async function pageDmarcReport(id) {
  const { report: r } = await api('GET', '/reports/dmarc/' + id)
  $main.replaceChildren(
    h('p', {}, h('a', { href: '#/reports' }, '← ' + t('Reports'))),
    h('h1', {}, r.organization + ' · ' + r.domain),
    h('p', { class: 'muted' }, fmtTime(r.beginAt) + ' – ' + fmtTime(r.endAt) + ' · ' + t('Report ID: ') + r.reportId),
    h('p', { class: 'mono' }, Object.entries(r.policy).map(([k, v]) => k + '=' + v).join('; ')),
    table([t('Source IP'), t('From domain'), 'DKIM', 'SPF', t('Disposition'), t('Messages')], r.records.map((x) =>
      h('tr', {}, h('td', { class: 'mono' }, x.sourceIp), h('td', { class: 'mono' }, x.headerFrom), h('td', {}, resultBadge(x.dkim)),
        h('td', {}, resultBadge(x.spf)), h('td', {}, x.disposition), h('td', {}, x.count)))),
  )
}

// ---------------------------------------------------------------- setup wizard

const WIZARD_STEPS = [t('App'), t('Addresses and domains'), t('Limits and features'), 'Webhook', t('Summary')]
const wizard = { step: 0, data: null, options: null, result: null }

function copyBox(label, text) {
  return h('div', { class: 'copy' },
    h('div', { class: 'row' }, h('strong', {}, label),
      h('button', { class: 'secondary', type: 'button', onclick: async () => { await navigator.clipboard.writeText(text); toast(t('Copied')) } }, t('Copy'))),
    h('pre', { class: 'mono' }, text))
}

const slugify = (s) => s.toLowerCase().replace(/ı/g, 'i').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's').replace(/ö/g, 'o').replace(/ç/g, 'c')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/^[^a-z]+/, '').slice(0, 32)

async function pageSetup() {
  if (!wizard.options) wizard.options = await api('GET', '/setup/options')
  if (!wizard.data) {
    const cap = wizard.options.ceilings
    wizard.data = { name: '', slug: '', base_addresses: [], custom_domains: [], features: Object.fromEntries(wizard.options.features.map((f) => [f, !['calendars','contacts'].includes(f) && (!cap || cap.features[f])])),
      daily_send_limit: wizard.options.defaults.daily_send_limit, max_accounts: wizard.options.defaults.max_accounts, webhook_url: '', webhook_events: ['email.delivered', 'email.bounced', 'email.received'] }
  }
  if (wizard.result) {
    const result=wizard.result
    wizard.result=null
    return renderSetupResult(result)
  }
  const d = wizard.data
  const base = wizard.options.base_domain
  const cap = wizard.options.ceilings
  const steps = h('ol', { class: 'steps' }, WIZARD_STEPS.map((s, i) => h('li', { class: i === wizard.step ? 'active' : i < wizard.step ? 'done' : '' }, s)))
  const body = h('div', { class: 'card' })
  const go = (n) => { wizard.step = n; pageSetup() }
  const nav = (next, label) => h('div', { class: 'row more' },
    wizard.step > 0 ? h('button', { type: 'button', class: 'secondary', onclick: () => go(wizard.step - 1) }, t('Back')) : '',
    h('button', { type: 'submit' }, label || t('Next')),
    h('button', { type: 'button', class: 'link', onclick: () => { wizard.data = null; wizard.step = 0; location.hash = '#/apps' } }, t('Cancel')))

  if (wizard.step === 0) {
    const name = h('input', { value: d.name, required: true, placeholder: t('E.g. Shop') })
    const slug = h('input', { value: d.slug, required: true, placeholder: 'shop' })
    const status = h('div', { class: 'muted' })
    let edited = Boolean(d.slug)
    let timer = null
    const check = () => { clearTimeout(timer); timer = setTimeout(async () => {
      if(!slug.isConnected)return
      if (!slug.value) { status.textContent = ''; return }
      const value=slug.value
      const r = await api('GET', '/setup/slug?slug=' + encodeURIComponent(value)).catch(()=>null)
      if(!r||value!==slug.value||!slug.isConnected)return
      status.replaceChildren(!r.valid ? h('span', { class: 'error' }, r.message || t('Invalid slug'))
        : r.available ? h('span', {}, t('Available. Primary address: '), h('span', { class: 'mono' }, '…@' + r.mail_domain))
        : h('span', { class: 'error' }, t('This slug is taken')))
    }, 250) }
    name.addEventListener('input', () => { if (!edited) { slug.value = slugify(name.value); check() } })
    slug.addEventListener('input', () => { edited = true; check() })
    body.append(h('form', { onsubmit: async (e) => {
      e.preventDefault()
      const r = await api('GET', '/setup/slug?slug=' + encodeURIComponent(slug.value))
      if (!r.valid || !r.available) { toast(r.valid ? t('This slug is taken') : (r.message || t('Invalid slug'))); return }
      d.name = name.value.trim(); d.slug = slug.value; go(1)
    } }, h('h2', {}, t('App details')),
      h('div', { class: 'row' }, h('label', {}, t('Name'), name), h('label', {}, t('Slug (cannot change)'), slug)), status, nav()))
    if (d.slug) check()
  } else if (wizard.step === 1) {
    const addrs = h('input', { value: d.base_addresses.join(', '), placeholder: t('noreply, support'), size: 40 })
    const addrStatus = h('div', { class: 'muted' })
    let timer = null
    const parseList = (v) => v.split(/[\\s,]+/).map((x) => x.trim().toLowerCase()).filter(Boolean)
    const checkAddrs = () => { clearTimeout(timer); timer = setTimeout(async () => {
      if(!addrs.isConnected)return
      const value=addrs.value
      const list = parseList(value)
      const res = await Promise.all(list.map((l) => api('GET', '/setup/address?local_part=' + encodeURIComponent(l), undefined, true).catch(() => ({ address: l, invalid: true }))))
      if(!addrs.isConnected||value!==addrs.value)return
      addrStatus.replaceChildren(...res.map((r) => h('div', {}, h('span', { class: 'mono' }, r.address + ' '),
        r.invalid ? badge(t('invalid'), 's-bounced') : r.available ? badge(t('available'), 's-active') : badge(t('taken'), 's-bounced'))))
    }, 300) }
    addrs.addEventListener('input', checkAddrs)
    const domains = h('textarea', { rows: 3, cols: 40, placeholder: t('example.com (one domain per line)') })
    domains.value = d.custom_domains.join('\\n')
    body.append(h('form', { onsubmit: (e) => {
      e.preventDefault()
      d.base_addresses = parseList(addrs.value)
      d.custom_domains = domains.value.split(/\\s+/).map((x) => x.trim().toLowerCase()).filter(Boolean)
      if (d.custom_domains.length) d.features.custom_domains = true
      go(2)
    } }, h('h2', {}, t('Extra addresses and domains (optional)')),
      h('p', { class: 'muted' }, t('The app always gets the '), h('span', { class: 'mono' }, d.slug + '.' + base), t(' domain.')),
      !cap || cap.base_domain_access ? h('label', {}, '@' + base + t(' send addresses (comma separated)'), addrs) : '',
      !cap || cap.base_domain_access ? addrStatus : '',
      !cap || cap.features.custom_domains ? h('label', { class: 'more' }, t('Own domains'), domains) : '',
      !cap || cap.features.custom_domains ? h('p', { class: 'muted' }, t('DNS records for own domains are shown after setup; setup finishes even before they are verified.')) : '',
      nav()))
    if (d.base_addresses.length) checkAddrs()
  } else if (wizard.step === 2) {
    const boxes = wizard.options.features.map((f) => { const b = h('input', { type: 'checkbox', name: f, disabled: cap && !cap.features[f] }); b.checked = d.features[f] !== false; return b })
    const limit = h('input', { type: 'number', min: 0, max: cap ? cap.max_daily_send_limit : undefined, value: d.daily_send_limit })
    const maxCap = cap ? cap.max_accounts : null
    const max = h('input', { type: 'number', min: 0, max: maxCap ?? undefined, required: maxCap !== null, placeholder: maxCap === null ? t('unlimited') : t('at most ') + maxCap, value: d.max_accounts ?? '' })
    body.append(h('form', { onsubmit: (e) => {
      e.preventDefault()
      for (const b of boxes) d.features[b.name] = b.checked
      d.daily_send_limit = Number(limit.value); d.max_accounts = max.value === '' ? null : Number(max.value)
      go(d.features.webhooks ? 3 : 4)
    } }, h('h2', {}, t('Limits and features')),
      h('div', { class: 'row' }, ...boxes.map((b) => h('label', { class: 'row' }, b, ' ' + (FEATURE_LABELS[b.name] || b.name)))),
      h('div', { class: 'row more' }, h('label', {}, t('Daily send limit'), limit), h('label', {}, t('Max accounts'), max)),
      h('p', { class: 'muted' }, t('Sending is always on.') + (cap ? t(' Grey options are not included in your invite; limits are your invite’s caps.') : '')), nav()))
  } else if (wizard.step === 3) {
    const url = h('input', { type: 'url', value: d.webhook_url, placeholder: t('https://… (optional)'), size: 50 })
    const chosen = new Set(d.webhook_events)
    const evs = h('div', { class: 'row' }, wizard.options.webhook_events.map((ev) => h('label', { class: 'row' }, h('input', { type: 'checkbox', checked: chosen.has(ev), onchange: (e) => { if (e.target.checked) chosen.add(ev); else chosen.delete(ev) } }), ev)))
    body.append(h('form', { onsubmit: (e) => { e.preventDefault(); d.webhook_url = url.value.trim(); d.webhook_events = [...chosen]; go(4) } },
      h('h2', {}, t('Webhook (optional)')), h('label', {}, 'URL', url), h('div', { class: 'more' }, evs), nav()))
  } else {
    const on = wizard.options.features.filter((f) => d.features[f])
    const row = (k, v) => h('tr', {}, h('th', {}, k), h('td', {}, v))
    body.append(h('form', { onsubmit: async (e) => {
      e.preventDefault()
      const payload = { slug: d.slug, name: d.name, features: d.features, daily_send_limit: d.daily_send_limit, max_accounts: d.max_accounts }
      if (d.base_addresses.length) payload.base_addresses = d.base_addresses
      if (d.custom_domains.length) payload.custom_domains = d.custom_domains
      if (d.features.webhooks && d.webhook_url) payload.webhook = { url: d.webhook_url, events: d.webhook_events }
      wizard.result = await api('POST', '/setup', payload)
      wizard.data = null; wizard.step = 0; appsCache = null
      pageSetup()
    } }, h('h2', {}, t('Summary')),
      table(['', ''], [
        row(t('App'), d.name + ' (' + d.slug + ')'),
        row(t('Primary domain'), d.slug + '.' + base),
        row('@' + base + t(' addresses'), d.base_addresses.join(', ') || '-'),
        row(t('Own domains'), d.custom_domains.join(', ') || '-'),
        row(t('Features'), on.map((f) => FEATURE_LABELS[f] || f).join(', ') || '-'),
        row(t('Daily limit'), d.daily_send_limit),
        row(t('Max accounts'), d.max_accounts ?? t('unlimited')),
        row('Webhook', d.features.webhooks && d.webhook_url ? d.webhook_url : '-'),
      ]), nav(null, t('Set up'))))
  }
  $main.replaceChildren(h('h1', {}, t('Set up a new app')), steps, body)
}

function renderSetupResult(r) {
  const g = r.guide
  const done = () => { wizard.result = null; location.hash = '#/apps/' + r.app.id }
  $main.replaceChildren(
    h('h1', {}, r.app.name + t(' is ready '), h('span', { class: 'muted mono' }, r.app.mail_domain)),
    h('div', { class: 'secret' }, t('The API key is shown only now. Save it before leaving this page.')),
    h('h2', {}, t('API key and .env')),
    copyBox('.env', g.env),
    r.webhook ? copyBox(t('Webhook signing secret (BIRAMAIL_WEBHOOK_SECRET)'), r.webhook.secret) : '',
    h('h2', {}, t('Add it to your code')),
    h('p', { class: 'muted' }, t('The API is Resend compatible. The examples send from '), h('span', { class: 'mono' }, g.from), t('. Details: '), h('a', { href: g.docs_url, target: '_blank', rel: 'noopener' }, 'Dev Guide'), '.'),
    copyBox('TypeScript SDK (' + SDK_PACKAGE + ')', g.snippets.typescript),
    copyBox('fetch', g.snippets.fetch),
    copyBox('curl', g.snippets.curl),
    h('h2', {}, t('Set up with AI (MCP)')),
    h('p', { class: 'muted' }, t('MCP URL: '), h('span', { class: 'mono' }, g.mcp.url), t('. For Claude Code:')),
    copyBox('Claude Code', g.mcp.claude_code),
    r.domains.length ? h('h2', {}, t('DNS records of your own domains')) : '',
    ...r.domains.map((x) => h('div', { class: 'more' },
      h('strong', {}, x.domain.domain + ' '), h('a', { href: '#/apps/' + r.app.id + '/domains/' + x.domain.id, onclick: () => { wizard.result = null } }, t('verify →')),
      table([t('Type'), t('Name'), t('Value')], x.records.map((rec) => h('tr', {}, h('td', {}, rec.type), h('td', { class: 'mono' }, rec.name + (rec.optional ? t(' (optional)') : '')), h('td', { class: 'mono wrap' }, (rec.priority ? rec.priority + ' ' : '') + rec.value)))))),
    h('div', { class: 'row more' }, h('button', { onclick: done }, t('Saved it, go to the app'))),
  )
}

// ---------------------------------------------------------------- developer passes (admin)

function passFields(p) {
  const f = {
    note: h('input', { value: p?.note || '', placeholder: t('Who is it for?'), size: 30 }),
    max_apps: h('input', { type: 'number', min: 1, max: 100, value: p?.max_apps ?? 1 }),
    max_daily_send_limit: h('input', { type: 'number', min: 0, value: p?.max_daily_send_limit ?? 200 }),
    max_accounts: h('input', { type: 'number', min: 0, placeholder: t('unlimited'), value: p?.max_accounts ?? '' }),
    base: h('input', { type: 'checkbox' }),
    expires: h('input', { type: 'date', value: p?.expires_at ? p.expires_at.slice(0, 10) : '' }),
    boxes: Object.keys(FEATURE_LABELS).map((k) => { const b = h('input', { type: 'checkbox', name: k }); b.checked = p ? Boolean(p.features[k]) : true; return b }),
  }
  f.base.checked = Boolean(p?.base_domain_access)
  f.body = () => ({
    note: f.note.value.trim() || null,
    max_apps: Number(f.max_apps.value),
    max_daily_send_limit: Number(f.max_daily_send_limit.value),
    max_accounts: f.max_accounts.value === '' ? null : Number(f.max_accounts.value),
    base_domain_access: f.base.checked,
    expires_at: f.expires.value ? new Date(f.expires.value + 'T23:59:59').toISOString() : null,
    features: Object.fromEntries(f.boxes.map((b) => [b.name, b.checked])),
  })
  f.view = () => [
    h('div', { class: 'row' }, h('label', {}, t('Note'), f.note), h('label', {}, t('Max apps'), f.max_apps),
      h('label', {}, t('Daily limit cap'), f.max_daily_send_limit), h('label', {}, t('Account cap (per app)'), f.max_accounts),
      h('label', {}, t('Expires'), f.expires)),
    h('div', { class: 'row more' }, h('label', { class: 'row' }, f.base, ' @' + (appsCache?.[0]?.base_domain || t('base domain')) + t(' addresses'))),
    h('div', { class: 'row more' }, h('span', { class: 'muted' }, t('Allowed features:')), ...f.boxes.map((b) => h('label', { class: 'row' }, b, ' ' + FEATURE_LABELS[b.name]))),
  ]
  return f
}

const passStatus = (p) => p.status === 'revoked' ? badge(t('revoked'), 's-canceled')
  : p.status === 'suspended' ? badge(t('suspended'), 's-suspended')
  : !p.usable ? badge(t('expired'), 's-suspended') : badge(t('active'), 's-active')

async function pagePasses() {
  await apps()
  const { passes } = await api('GET', '/passes')
  const f = passFields(null)
  $main.replaceChildren(
    h('h1', {}, t('Developer invites')),
    h('p', { class: 'muted' }, t('Whoever gets an invite code sets up their own apps at /console within these limits. The code is bound to their email at first sign-in.')),
    h('form', { class: 'card', onsubmit: async (e) => {
      e.preventDefault()
      const r = await api('POST', '/passes', f.body())
      if(!await refreshCreated())return
      showSecret(t('Invite code (shown once)'), r.code)
    } }, h('h2', {}, t('New invite')), ...f.view(), h('div', { class: 'row more' }, h('button', {}, t('Create')))),
    h('h2', {}, t('Invites')),
    passes.length
      ? table([t('Code'), t('Note'), t('Email'), t('Status'), t('App'), t('End'), t('Last sign-in')], passes.map((p) => h('tr', { class: 'click', onclick: () => { location.hash = '#/passes/' + p.id } },
        h('td', { class: 'mono' }, p.code_hint + '…'), h('td', {}, p.note || ''), h('td', { class: 'mono' }, p.email || h('span', { class: 'muted' }, t('not used'))),
        h('td', {}, passStatus(p)), h('td', {}, p.apps + '/' + p.max_apps), h('td', {}, fmtTime(p.expires_at)), h('td', {}, fmtTime(p.last_login_at)))))
      : h('p', { class: 'muted' }, t('No invites yet.')),
  )
}

async function pagePass(id) {
  await apps()
  const { pass: p, apps: list } = await api('GET', '/passes/' + id)
  const f = passFields(p)
  const reload = () => pagePass(id)
  const setStatus = async (status, ask) => { if (ask && !confirm(ask)) return; await api('PATCH', '/passes/' + id, { status }); appsCache = null; reload() }
  $main.replaceChildren(
    h('p', {}, h('a', { href: '#/passes' }, t('← Invites'))),
    h('h1', {}, (p.note || p.code_hint + '…') + ' ', passStatus(p)),
    h('div', { class: 'row card' },
      h('span', {}, t('Email: '), h('span', { class: 'mono' }, p.email || t('not bound yet'))),
      h('span', { class: 'muted' }, t('Created ') + fmtTime(p.created_at)),
      p.status === 'active'
        ? h('button', { class: 'secondary', onclick: () => setStatus('suspended', t('Suspend this invite? Its apps are suspended too.')) }, t('Suspend'))
        : p.status === 'suspended' ? h('button', { class: 'secondary', onclick: () => setStatus('active') }, t('Activate')) : '',
      p.status !== 'revoked' ? h('button', { class: 'danger', onclick: () => setStatus('revoked', t('Revoke this invite? Its apps are suspended, their data stays.')) }, t('Revoke')) : '',
    ),
    h('form', { class: 'card more', onsubmit: async (e) => {
      e.preventDefault()
      await api('PATCH', '/passes/' + id, f.body())
      toast(t('Saved. App values above the cap were lowered to it.')); appsCache = null; reload()
    } }, h('h2', {}, t('Limits')), ...f.view(), h('div', { class: 'row more' }, h('button', {}, t('Save')))),
    h('h2', {}, t('Its apps')),
    list.length
      ? table(['Slug', t('Name'), t('Domain'), t('Status'), t('Daily limit')], list.map((a) => h('tr', { class: 'click', onclick: () => { location.hash = '#/apps/' + a.id } },
        h('td', {}, a.slug), h('td', {}, a.name), h('td', { class: 'mono' }, a.mail_domain),
        h('td', {}, badge(a.status, 's-' + a.status)), h('td', {}, a.daily_send_limit))))
      : h('p', { class: 'muted' }, t('No apps yet.')),
  )
}

// ---------------------------------------------------------------- MCP

async function pageMcp() {
  const url = location.origin + '/mcp'
  const parts = [
    h('h1', {}, t('MCP (AI clients)')),
    h('p', { class: 'muted' }, t('Claude and similar clients connect to this URL. The tools can do what this panel can do, nothing more.')),
    copyBox(t('MCP URL'), url),
    h('h2', {}, t('claude.ai, Claude Desktop and mobile')),
    h('p', {}, t('Settings > Connectors > Add custom connector: name ') + BRAND + t(', URL the MCP URL above. Connecting opens this panel’s sign-in; sign in and choose the access (everything or one app). No key needed.')),
    h('h2', {}, 'Claude Code'),
    h('p', { class: 'muted' }, t('Connects with the same OAuth sign-in (after the command, choose Authenticate for ') + PRODUCT + t(' in /mcp). To connect with a key instead, use the option below.')),
    copyBox('Claude Code (OAuth)', 'claude mcp add --transport http ' + PRODUCT + ' ' + url),
  ]
  if (isAdmin()) {
    parts.push(
      h('p', {}, t('With a key: ADMIN_TOKEN as administrator, or an app’s API key for work on that app’s code.')),
      copyBox(t('Claude Code (key)'), 'claude mcp add --transport http ' + PRODUCT + '-admin ' + url + ' --header "Authorization: Bearer $BIRAMAIL_ADMIN_TOKEN"'),
    )
  } else {
    const { tokens } = await api('GET', '/tokens')
    const name = h('input', { placeholder: t('E.g. claude-code'), required: true })
    parts.push(
      h('h2', {}, t('Keys')),
      h('form', { class: 'filters', onsubmit: async (e) => {
        e.preventDefault()
        const r = await api('POST', '/tokens', { name: name.value.trim() })
        await pageMcp()
        document.getElementById('mcp-new').replaceChildren(
          h('div', { class: 'secret' }, t('The key is shown only now.')),
          copyBox(t('Claude Code (key)'), 'claude mcp add --transport http ' + PRODUCT + ' ' + url + ' --header "Authorization: Bearer ' + r.token.token + '"'))
      } }, h('label', {}, t('New key'), name), h('button', {}, t('Create'))),
      h('div', { id: 'mcp-new' }),
      tokens.length
        ? table([t('Name'), t('Prefix'), t('Last used'), t('Status'), ''], tokens.map((k) => h('tr', {},
          h('td', {}, k.name), h('td', { class: 'mono' }, k.prefix), h('td', {}, fmtTime(k.last_used_at)),
          h('td', {}, k.revoked_at ? badge(t('revoked'), 's-canceled') : badge(t('active'), 's-active')),
          h('td', {}, k.revoked_at ? '' : h('button', { class: 'danger', onclick: async () => { if (!confirm(k.name + t(' will be revoked. Continue?'))) return; await api('DELETE', '/tokens/' + k.id); pageMcp() } }, t('Revoke'))))))
        : h('p', { class: 'muted' }, t('No keys yet.')),
    )
  }
  const { grants } = await api('GET', '/oauth/grants')
  parts.push(
    h('h2', {}, t('Connected clients (OAuth)')),
    grants.length
      ? table([t('Client'), t('Redirect URL'), t('Access'), t('Last used'), ''], grants.map((g) => h('tr', {},
        h('td', {}, g.client_name || g.client_id), h('td', { class: 'mono' }, g.redirect_host || ''),
        h('td', {}, g.account_id ? t('one mailbox') + ' · ' + (g.can_send ? t('may send') : t('drafts only')) : g.app_id ? t('single app') : g.role === 'admin' ? t('administrator') : t('all apps')),
        h('td', {}, fmtTime(g.last_used_at)),
        h('td', {}, h('button', { class: 'danger', onclick: async () => { if (!confirm(t('Disconnect this client?'))) return; await api('DELETE', '/oauth/grants/' + g.id); pageMcp() } }, t('Disconnect'))))))
      : h('p', { class: 'muted' }, t('No connected clients yet.')),
  )
  $main.replaceChildren(...parts)
}

// ---------------------------------------------------------------- router

${AUDIENCE_JS}
${CLASSIC_JS}
let revision=0
async function route() {
  if(dirtySettings&&dirtySettings!==location.hash&&!confirm(t('Discard unsaved changes?'))){
    history.replaceState(null,'',dirtySettings)
    side.querySelector('select').value=dirtySettings.split('/')[2]
    return
  }
  dirtySettings=''
  clearInterval(liveTimer); liveTimer = null
  const [path, query] = (location.hash.slice(1) || '/').split('?')
  const params = new URLSearchParams(query || '')
  const parts = path.split('/').filter(Boolean)
  const version=++revision
  for(const box of document.querySelectorAll('dialog[open]'))box.close()
  $main.replaceChildren(h('p', { class: 'muted' }, t('Loading…')))
  const adminOnly = ['', 'accounts', 'outbound', 'suppressions', 'passes', 'warmup', 'reports']
  if (!isAdmin() && adminOnly.includes(parts[0] || '') && !(parts[0] === 'apps')) { location.hash = '#/apps'; return }
  try {
    const appId=parts[0]==='apps'&&parts[1]
    if(appId)await apps()
    if(version!==revision)return
    if(appId&&!appsCache.some(x=>x.id===appId)){
      navigation(null,['apps'],params)
      throw Error(t('Unavailable'))
    }
    const a=appId?(await api('GET','/apps/'+appId)).app:null
    const links=navigation(a,parts,params)
    const key=parts[2]
    if(a&&['templates','broadcasts'].includes(key)&&(!parts[3]||!a.features[key==='templates'?'templates':'audiences']))throw Error(t('Unavailable'))
    if(a&&['mcp','apps'].includes(key))throw Error(t('Unavailable'))
    if(a&&key&&!links.has(key))throw Error(t('Unavailable'))
    if(a&&key==='audience'&&params.has('tab')&&!AUDIENCE_TABS.some(([tab,,f])=>tab===params.get('tab')&&a.features[f]!==false))throw Error(t('Unavailable'))
    if(a&&key==='domains'&&parts[3]&&a.features.custom_domains===false)throw Error(t('Unavailable'))
    if (parts[0] === 'mcp') await pageMcp()
    else if (parts[0] === 'passes' && parts[1]) await pagePass(parts[1])
    else if (parts[0] === 'passes') await pagePasses()
    else if (parts[0] === 'apps' && parts[2] === 'accounts' && parts[4] === 'messages' && parts[5]) await pageMessage(parts[1], parts[3], parts[5])
    else if (parts[0] === 'apps' && parts[2] === 'accounts' && parts[3]) await pageAccount(parts[1], parts[3], params,a.features)
    else if (parts[0] === 'apps' && parts[2] === 'domains' && parts[3]) await pageDomain(parts[1], parts[3])
    else if (parts[0] === 'apps' && parts[2] === 'webhooks' && parts[3]) await pageWebhook(parts[1], parts[3])
    else if (parts[0] === 'apps' && parts[2] === 'audience') await pageAudience(parts[1], params)
    else if (parts[0] === 'apps' && parts[2] === 'broadcasts' && parts[3]) await pageBroadcast(parts[1], parts[3])
    else if (parts[0] === 'apps' && parts[2] === 'templates' && parts[3]) await pageTemplate(parts[1], decodeURIComponent(parts[3]))
    else if (parts[0] === 'apps' && parts[1]) await pageApp(a,key,links,params,parts[3])
    else if (parts[0] === 'setup') await pageSetup()
    else if (parts[0] === 'apps') await pageApps()
    else if (parts[0] === 'accounts') await pageAccounts(params)
    else if (parts[0] === 'outbound') await pageOutbound(params)
    else if (parts[0] === 'suppressions') await pageSuppressions(params)
    else if (parts[0] === 'warmup') await pageWarmup()
    else if (parts[0] === 'reports' && parts[1] === 'dmarc' && parts[2]) await pageDmarcReport(parts[2])
    else if (parts[0] === 'reports') await pageReports(params)
    else if (parts[0] === 'logs') await pageLogs(params)
    else await pageOverview()
    if(version!==revision)return
    const title=$main.querySelector('h1')
    if(title){
      document.title=title.textContent+' · '+BRAND
      title.tabIndex=-1
      window.scrollTo(0,0)
      title.focus({preventScroll:true})
      if(a&&parts[3]){
        const last=document.querySelector('#crumb strong')
        if(links.has(key))last.replaceWith(links.get(key).cloneNode(true))
        document.querySelector('#crumb').append(h('strong',{},title.textContent))
      }
    }
  } catch (err) {
    if(version!==revision)return
    $main.replaceChildren(h('p', { class: 'error' }, t('Could not load: ') + err.message),h('button',{onclick:route},t('Retry')),h('a',{href:'#/apps'},t('All apps')))
  }
}
async function init() {
  const res = await fetch('/console/whoami', { credentials: 'same-origin' })
  if (!res.ok) { location.href = '/console/login'; return }
  ROLE = (await res.json()).role
  if (!isAdmin()) {
    BASE = '/console/api'
    ME = await api('GET', '/me')

  }
  window.addEventListener('hashchange', route)
  route()
}
new MutationObserver(()=>{
  for(const table of $main.querySelectorAll('table')){
    if(table.parentElement.classList.contains('scroll'))continue
    const wrap=h('div',{class:'scroll',tabindex:0})
    table.replaceWith(wrap)
    wrap.append(table)
  }
  for(const row of $main.querySelectorAll('tr.click:not([tabindex])')){
    row.tabIndex=0
    row.onkeydown=e=>{if(e.target===row&&e.key==='Enter')row.click()}
  }
}).observe($main,{childList:true,subtree:true})
init()
`
