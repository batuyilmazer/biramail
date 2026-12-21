// The console's frame: side navigation, app switcher, breadcrumb and the hash router.

export const SHELL_JS = String.raw`
const side = document.querySelector('aside'), drawer = document.querySelector('#drawer'), $nav = document.querySelector('#nav')
document.querySelector('#menu').onclick = () => { drawer.append(side); drawer.showModal() }
document.querySelector('#closeMenu').onclick = () => drawer.close()
drawer.addEventListener('close', () => { closeAppSwitcher(); document.body.prepend(side); document.querySelector('#menu').focus() })
drawer.addEventListener('click', (e) => { if (e.target === drawer || e.target.closest('a')) drawer.close() })
matchMedia('(max-width:760px)').onchange = () => drawer.close()

function closeAppSwitcher(restoreFocus) {
  const trigger = side.querySelector('.switch-trigger[aria-expanded="true"]')
  if (!trigger) return
  trigger.setAttribute('aria-expanded', 'false')
  side.querySelector('#app-switch-menu').hidden = true
  if (restoreFocus) trigger.focus()
}
for (const type of ['click', 'focusin']) document.addEventListener(type, (e) => { if (!e.target.closest('.app-switcher')) closeAppSwitcher() })

function appSwitcher(a) {
  const menu = h('div', { id: 'app-switch-menu', class: 'switch-menu', hidden: true },
    h('div', { class: 'switch-options' }, appsCache.map((app) => h('a', { href: '#/apps/' + app.id, 'aria-current': app.id === a.id ? 'true' : null },
      avatar(app.name), h('span', { class: 'switch-name' }, app.name), app.id === a.id && icon('check')))),
    h('a', { href: '#/apps', class: 'manage-apps' }, icon('apps'), t('All apps')))
  const trigger = h('button', { type: 'button', class: 'switch-trigger', 'aria-label': t('Switch app') + ' · ' + a.name, 'aria-expanded': 'false', 'aria-controls': menu.id, onclick: () => {
    menu.hidden = !menu.hidden
    trigger.setAttribute('aria-expanded', String(!menu.hidden))
    if (!menu.hidden) menu.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' })
  } }, avatar(a.name), h('span', { class: 'switch-name' }, a.name), icon('chevron'))
  menu.addEventListener('click', (e) => { if (e.target.closest('a')) closeAppSwitcher(true) })
  return h('div', { class: 'app-switcher', onkeydown: (e) => {
    if (e.key === 'Escape' && !menu.hidden) { e.preventDefault(); e.stopPropagation(); closeAppSwitcher(true) }
  } }, trigger, menu)
}

/** The menu: [group, [[key, label, shown], ...]]. Keys are the first part of the address. */
function menuOf(a) {
  if (!a) return [
    ['', [['apps', t('Apps'), true], ['', t('System status'), isAdmin()]]],
    [t('Email'), [['accounts', t('Accounts'), isAdmin()], ['outbound', t('Outbound queue'), isAdmin()], ['suppressions', t('Suppression list'), isAdmin()], ['warmup', t('IP warm-up'), isAdmin()]]],
    [t('Monitoring'), [['logs', t('Logs'), true], ['reports', t('DMARC and TLS reports'), isAdmin()]]],
    [t('Management'), [['passes', t('Developer invites'), isAdmin()], ['mcp', t('AI access (MCP)'), true]]],
  ]
  const on = (f) => a.features[f] !== false
  return [
    ['', [['', t('Overview'), true]]],
    [t('Email'), [['accounts', t('Accounts'), on('mailboxes')], ['domains', t('Domains'), true], ['addresses', t('Sender addresses'), a.base_domain_access && a.base_domain && a.base_domain !== a.mail_domain]]],
    [t('Campaigns'), [['broadcasts', t('Broadcasts'), on('audiences')], ['audience', t('Audience'), on('audiences')]]],
    [t('Developer'), [['keys', t('API keys'), true], ['webhooks', t('Webhooks'), on('webhooks')], ['templates', t('Templates'), on('templates')], ['mcp', t('AI access (MCP)'), true]]],
    [t('Monitoring'), [['outbound', t('Outbound queue'), isAdmin()], ['suppressions', t('Suppression list'), isAdmin()], ['logs', t('Logs'), true]]],
    [t('Management'), [['settings', t('Settings'), true]]],
  ]
}

/** Draws the menu and the breadcrumb; returns the labels of the reachable sections by key. */
function navigation(a, key, detail) {
  const root = a ? '#/apps/' + a.id : '#'
  const labels = new Map()
  // The menu keeps its scroll position: it moves only when the current entry is out of view.
  const scroll = $nav.scrollTop
  const links = []
  for (const [name, items] of menuOf(a)) {
    const shown = items.filter((x) => x[2])
    if (!shown.length) continue
    if (name) links.push(h('h3', {}, name))
    for (const [k, label] of shown) {
      labels.set(k, label)
      links.push(h('a', { href: root + (k ? '/' + k : a ? '' : '/'), 'aria-current': k === key ? 'page' : null }, icon(k || 'home'), label))
    }
  }
  $nav.replaceChildren(...links)
  $nav.scrollTop = scroll
  $nav.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' })
  document.querySelector('#switch').replaceChildren(a ? appSwitcher(a) : '')
  document.querySelector('#who').textContent = isAdmin() ? t('Administrator') : ME.pass.email || t('Developer')

  const trail = a || key === 'setup' ? [[t('Apps'), '#/apps']] : []
  if (a) trail.push([a.name, root])
  if (key === 'setup') trail.push([t('New app'), '#/setup'])
  else trail.push([labels.get(key) || '', root + (key ? '/' + key : a ? '' : '/')])
  if (detail) trail.push([detail, ''])
  document.querySelector('#crumb').replaceChildren(...trail.map(([name, href], i) => i === trail.length - 1 ? h('strong', {}, name) : h('a', { href }, name)))
  return labels
}

let revision = 0
let dirtySettings = ''
window.addEventListener('beforeunload', (e) => { if (dirtySettings) e.preventDefault() })

const ADMIN_PAGES = ['', 'accounts', 'outbound', 'suppressions', 'passes', 'warmup', 'reports']

/** The page of an address: '/apps/<id>/<section>/<item>' or '/<section>/<item>'. */
async function openPage(a, parts, params) {
  if (!a) {
    const [key, item, sub] = parts
    if (key === 'apps') return pageApps()
    if (key === 'setup') return pageSetup()
    if (key === 'mcp') return pageMcp()
    if (key === 'accounts') return pageAllAccounts(params)
    if (key === 'outbound') return pageOutbound(params)
    if (key === 'suppressions') return pageSuppressions(params)
    if (key === 'logs') return pageLogs(params)
    if (key === 'warmup') return pageWarmup()
    if (key === 'reports') return item === 'dmarc' && sub ? pageDmarcReport(sub) : pageReports(params)
    if (key === 'passes') return item ? pagePass(item) : pagePasses()
    return pageStatus()
  }
  const [, , key, item, sub, subItem] = parts
  if (!key) return pageApp(a)
  if (key === 'accounts') return !item ? pageAccounts(a, params) : sub === 'messages' && subItem ? pageMessage(a, item, subItem) : pageAccount(a, item, params)
  if (key === 'domains') return item ? pageDomain(a, item) : pageDomains(a)
  if (key === 'addresses') return pageAddresses(a)
  if (key === 'broadcasts') return item ? pageBroadcast(a, item) : pageBroadcasts(a)
  if (key === 'audience') return pageAudience(a, params)
  if (key === 'keys') return pageKeys(a)
  if (key === 'webhooks') return item ? pageWebhook(a, item) : pageWebhooks(a)
  if (key === 'templates') return item ? pageTemplate(a, decodeURIComponent(item)) : pageTemplates(a)
  if (key === 'mcp') return pageMcp()
  if (key === 'outbound') return pageOutbound(params, a)
  if (key === 'suppressions') return pageSuppressions(params, a)
  if (key === 'logs') return pageLogs(params, a)
  if (key === 'settings') return pageSettings(a)
}

/** stay: a reload of the same page after a change; keeps the scroll position and the focus. */
async function route(stay) {
  if (dirtySettings && dirtySettings !== location.hash) {
    const target = location.hash
    history.replaceState(null, '', dirtySettings)
    confirmDialog(t('Discard unsaved changes?'), t('What you changed on this page is not saved yet.'), t('Discard'), async () => { dirtySettings = ''; location.hash = target })
    return
  }
  dirtySettings = ''
  leaving?.(); leaving = null
  clearInterval(liveTimer); liveTimer = null
  const [path, query] = (location.hash.slice(1) || '/').split('?')
  const params = new URLSearchParams(query || '')
  const parts = path.split('/').filter(Boolean)
  // Addresses from before broadcasts and templates had their own pages.
  if (parts[2] === 'audience' && ['broadcasts', 'templates'].includes(params.get('tab'))) { location.replace('#/apps/' + parts[1] + '/' + params.get('tab')); return }
  const version = ++revision
  for (const box of document.querySelectorAll('dialog[open]')) if (box !== drawer) box.close()
  $main.setAttribute('aria-busy', 'true')
  const scroll = window.scrollY
  const appId = parts[0] === 'apps' && parts[1]
  if (!isAdmin() && !appId && ADMIN_PAGES.includes(parts[0] || '')) { location.replace('#/apps'); return }
  try {
    if (appId) await apps()
    if (version !== revision) return
    if (appId && !appsCache.some((x) => x.id === appId)) { navigation(null, 'apps'); throw new Error(t('This app does not exist or you have no access to it.')) }
    const a = appId ? (await api('GET', '/apps/' + appId, undefined, true)).app : null
    const key = a ? parts[2] || '' : parts[0] || ''
    const labels = navigation(a, key)
    if (key !== 'setup' && !labels.has(key)) throw new Error(t('This page does not exist or the feature is off for this app.'))
    await openPage(a, parts, params)
    if (version !== revision) return
    $main.querySelector('.tabs [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const title = $main.querySelector('h1')
    if (title) {
      document.title = title.textContent + ' · ' + BRAND
      title.tabIndex = -1
      if (a ? parts[3] : parts[1]) navigation(a, key, title.textContent)
      if (stay === true) window.scrollTo(0, scroll)
      else { window.scrollTo(0, 0); if (!drawer.open) title.focus({ preventScroll: true }) }
    }
  } catch (err) {
    if (version !== revision || err.name === 'AbortError') return
    render(empty('alert', t('Could not load this page'), err.message, btn(t('Retry'), '', () => route()), btn(t('All apps'), 'ghost', null, { href: '#/apps' })))
  } finally {
    if (version === revision) $main.removeAttribute('aria-busy')
  }
}
const reload = () => route(true)

async function init() {
  const res = await fetch('/console/whoami', { credentials: 'same-origin' })
  if (!res.ok) { location.href = '/console/login'; return }
  ROLE = (await res.json()).role
  if (!isAdmin()) {
    BASE = '/console/api'
    ME = await api('GET', '/me')
  }
  window.addEventListener('hashchange', () => route())
  route()
}
init()
`
