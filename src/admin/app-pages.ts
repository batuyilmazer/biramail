// Console pages of one app: overview, accounts and mail, domains, keys, webhooks, settings.

export const APP_PAGES_JS = String.raw`
const appApi = (appId, method, path, body, quiet) => api(method, '/apps/' + appId + '/v1' + path, body, quiet)
const appPath = (a, ...rest) => ['#/apps', a.id, ...rest].join('/')

// ---------------------------------------------------------------- features

const FEATURES = {
  mailboxes: [t('Mailboxes and inbound mail'), t('Accounts that receive and store mail')],
  mail_access: [t('JMAP / IMAP / SMTP login'), t('Sign in from Apple Mail, Thunderbird, Outlook and similar apps')],
  forwarding: [t('Forwarding'), t('Accounts can pass their mail on to other addresses')],
  catch_all: ['Catch-all', t('One account gets mail sent to addresses that do not exist')],
  calendars: [t('Calendars'), t('CalDAV calendars for accounts')],
  contacts: [t('Address books'), t('CardDAV address books for accounts')],
  custom_domains: [t('Custom domains'), t('Send and receive with the app’s own domains')],
  webhooks: [t('Webhooks'), t('Mail events are posted to your server')],
  templates: [t('Templates'), t('Ready and stored email templates')],
  magic_links: ['Magic link', t('Passwordless sign-in for your own users')],
  invites: [t('Invite codes'), t('People open their own account with a code')],
  audiences: [t('Contacts and broadcasts'), t('Audience, segments, signup forms and newsletters')],
}
const FEATURE_GROUPS = [
  ['mail', t('Mailboxes'), ['mailboxes', 'mail_access', 'forwarding', 'catch_all', 'calendars', 'contacts']],
  ['dev', t('Developer'), ['custom_domains', 'webhooks', 'templates', 'magic_links', 'invites']],
  ['campaigns', t('Campaigns'), ['audiences']],
]
const featureName = (f) => (FEATURES[f] || [f])[0]
/** Features a guest may switch on (all for the admin). */
const allowedFeature = (f) => isAdmin() || Boolean(ME && ME.pass && ME.pass.features[f])

/** Switches in groups. extra: more lines by group key. Not allowed features are left out. */
function featurePicker(values, allowed, extra) {
  const boxes = {}
  const node = h('div', { class: 'groups' }, FEATURE_GROUPS.map(([key, title, list]) => {
    const rows = list.filter((f) => f in values && allowed(f)).map((f) => {
      boxes[f] = switchInput(values[f], { name: f })
      return setting(FEATURES[f][0], FEATURES[f][1], boxes[f])
    })
    const all = [...rows, ...present([extra?.[key]])]
    return all.length > 0 && settingsCard(title, '', ...all)
  }).filter(Boolean))
  return { node, read: () => Object.fromEntries(Object.entries(boxes).map(([f, b]) => [f, b.checked])) }
}

const EVENT_GROUPS = [['email.', t('Email')], ['account.', t('Accounts')], ['contact.', t('Contacts')], ['broadcast.', t('Broadcasts')]]
/** Webhook events by subject, with one box for the whole group. */
function eventPicker(all, chosen) {
  return h('div', { class: 'stack' }, EVENT_GROUPS.map(([prefix, title]) => {
    const events = all.filter((e) => e.startsWith(prefix))
    if (!events.length) return ''
    const boxes = events.map((ev) => { const b = h('input', { type: 'checkbox', value: ev, onchange: (e) => { if (e.target.checked) chosen.add(ev); else chosen.delete(ev); sync() } }); b.checked = chosen.has(ev); return b })
    const whole = h('input', { type: 'checkbox', onchange: () => { for (const b of boxes) { b.checked = whole.checked; if (whole.checked) chosen.add(b.value); else chosen.delete(b.value) } } })
    const sync = () => { const n = boxes.filter((b) => b.checked).length; whole.checked = n === boxes.length; whole.indeterminate = n > 0 && n < boxes.length }
    sync()
    return h('fieldset', { class: 'picker' }, h('legend', {}, check(whole, title)), h('div', { class: 'fields' }, boxes.map((b) => check(b, h('code', {}, b.value)))))
  }))
}

// ---------------------------------------------------------------- overview

const pausedCallout = (a) => a.sending_paused && callout('warn', t('Sending is paused'), a.sending_paused_reason || t('Queued mail waits until sending resumes.'),
  isAdmin() && btn(t('Resume sending'), 'primary', async () => { await api('POST', '/apps/' + a.id + '/resume'); toast(t('Sending resumed')); reload() }, { icon: 'play' }))
const suspendedCallout = (a) => a.status !== 'active' && callout('err', t('This app is suspended'), a.suspended_by_pass ? t('Its invite is suspended.') : t('Its API keys and accounts do not work.'),
  isAdmin() && btn(t('Activate'), 'primary', async () => { await api('PATCH', '/apps/' + a.id, { status: 'active' }); appsCache = null; toast(t('App activated')); reload() }, { icon: 'power' }))

async function pageApp(a) {
  const on = (f) => a.features[f] !== false
  const quiet = (p) => p.catch((err) => { if (err.name === 'AbortError') throw err; return null })
  const [usage, recent, domains, hooks] = await Promise.all([
    api('GET', '/apps/' + a.id + '/usage'),
    quiet(api('GET', '/logs' + qs({ app_id: a.id, limit: 6 }), undefined, true)),
    on('custom_domains') ? quiet(appApi(a.id, 'GET', '/domains', undefined, true)) : null,
    on('webhooks') ? quiet(appApi(a.id, 'GET', '/webhooks', undefined, true)) : null,
  ])
  const todo = [
    [usage.active_keys > 0, t('Create an API key'), t('Your code sends mail with it'), appPath(a, 'keys')],
    [usage.sent > 0 || usage.delivered > 0, t('Send the first mail'), t('Through the API or from an account'), appPath(a, 'keys')],
    on('mailboxes') && [usage.accounts > 0, t('Open an account'), t('To receive and read mail'), appPath(a, 'accounts')],
    domains && [domains.domains.some((d) => d.status === 'verified'), t('Verify your own domain'), t('Optional; mail goes out from your domain'), appPath(a, 'domains')],
    hooks && [hooks.webhooks.length > 0, t('Add a webhook'), t('Optional; get delivery events on your server'), appPath(a, 'webhooks')],
  ].filter(Boolean)
  const done = todo.filter((x) => x[0]).length
  // The steps are for an app that is not in use yet; the optional ones alone do not keep them here.
  const fresh = !usage.active_keys || (!usage.accounts && !usage.sent && !usage.delivered)
  const usageCard = h('section', { class: 'card stack' }, sectionHead(t('Usage'), '', btn(t('Change limits'), 'ghost', null, { href: appPath(a, 'settings'), small: true })),
    meter(t('Daily send limit'), usage.sent, a.daily_send_limit),
    on('mailboxes') && meter(t('Storage'), usage.used_bytes, a.max_storage_bytes, fmtBytes),
    on('mailboxes') && meter(t('Accounts'), usage.accounts, a.max_accounts))
  render(
    pageHead(a.name, { text: copyable(a.mail_domain), badge: statusBadge(a.status) }),
    suspendedCallout(a), pausedCallout(a),
    a.daily_send_limit > 0 && usage.sent >= a.daily_send_limit * 0.9 && callout('warn', t('The daily send limit is almost used up'), t('Mail above the limit is refused.'), btn(t('Change limits'), '', null, { href: appPath(a, 'settings') })),
    metrics(lead(metric(t('Delivered (24h)'), number(usage.delivered), t('Recipients'), appPath(a, 'logs'))),
      lead(metric(t('Left to send today'), number(Math.max(0, a.daily_send_limit - usage.sent)), tf('of {n}', { n: number(a.daily_send_limit) }), appPath(a, 'settings'))),
      on('mailboxes') && metric(t('Accounts'), number(usage.accounts), '', appPath(a, 'accounts')),
      metric(t('Active API keys'), number(usage.active_keys), '', appPath(a, 'keys'))),
    fresh
      ? h('div', { class: 'cols' },
        h('section', { class: 'card flush' }, sectionHead(t('Set up the app'), tf('{done} of {all} done', { done, all: todo.length })),
          h('ol', { class: 'todo' }, todo.map(([ok, title, text, href]) => h('li', { class: ok ? 'done' : '' },
            h('span', { class: 'step-no ' + (ok ? 'done' : '') }, ok && icon('check', 13)), h('div', {}, h('strong', {}, title), h('small', {}, text)),
            !ok && btn(t('Open'), '', null, { href, small: true }))))), usageCard)
      : usageCard,
    h('section', { class: 'card flush' }, sectionHead(t('Recent activity'), '', btn(t('All logs'), 'ghost', null, { href: appPath(a, 'logs'), small: true })),
      recent?.events.length ? logTable(recent.events, true) : nothing(recent ? t('Nothing happened yet.') : t('Could not load the logs.'))),
  )
}

// ---------------------------------------------------------------- accounts

const accountCols = (cross) => [t('Account'), ...(cross ? [t('App'), [t('Messages'), 'num']] : [t('Usage')]), t('Forwards to'), t('Created')]

async function pageAccounts(a, params) {
  const [{ accounts, next_cursor: next }, { domains }] = await Promise.all([
    appApi(a.id, 'GET', '/accounts' + qs({ limit: 200, cursor: params.get('cursor') })),
    a.features.custom_domains !== false ? appApi(a.id, 'GET', '/domains') : { domains: [] },
  ])
  const add = () => {
    const local = h('input', { placeholder: 'ayse', required: true, autocomplete: 'off', spellcheck: false })
    const at = [a.mail_domain, ...(a.base_domain_access && a.base_domain !== a.mail_domain ? [a.base_domain] : []), ...domains.filter((d) => d.status === 'verified').map((d) => d.domain)]
    const domain = select(at.map((d) => [d, '@' + d]), a.mail_domain, { 'aria-label': t('Domain') })
    const name = h('input', { placeholder: 'Ayşe Yılmaz' })
    const pw = h('input', { type: 'password', minlength: 12, autocomplete: 'new-password' })
    formDialog(t('New account'), { action: t('Create account'), body: [
      h('div', { class: 'field' }, h('span', {}, t('Address')), h('div', { class: 'affix' }, local, domain)),
      field(t('Display name'), name, t('Recipients see it next to the address.')),
      field(t('Password'), pw, t('At least 12 characters. Leave it empty to get a strong one.'))], onsubmit: async () => {
      const body = { local_part: local.value.trim(), domain: domain.value }
      if (name.value.trim()) body.display_name = name.value.trim()
      if (pw.value) body.password = pw.value
      const r = await appApi(a.id, 'POST', '/accounts', body)
      return () => { if (r.password) showSecret(r.account.address, t('Password'), r.password, reload); else { toast(t('Account created')); reload() } }
    } })
  }
  render(
    pageHead(t('Accounts'), { text: t('Mailboxes of this app: they send, receive and store mail.'), actions: accounts.length > 0 && btn(t('New account'), 'primary', add, { icon: 'plus' }) }),
    accounts.length
      ? localList(accountCols(), accounts.map((x) => tr([mainCell(x.address, x.display_name, appPath(a, 'accounts', x.id)), quotaText(x.quota), x.forwarding.to.join(', ') || h('span', { class: 'muted' }, '–'), when(x.created_at)], appPath(a, 'accounts', x.id))),
        { search: t('Search accounts'), foot: next && btn(t('Next page'), '', null, { href: appPath(a, 'accounts') + qs({ cursor: next }), small: true }) })
      : h('div', { class: 'card' }, empty('accounts', t('Open the first account'), t('An account gets an address, a password and storage. You can use it from any mail app.'), btn(t('New account'), 'primary', add, { icon: 'plus' }))))
}

const ACCOUNT_TABS = [['general', t('General')], ['forwarding', t('Forwarding')], ['automation', t('Automatic reply and rules')], ['messages', t('Messages')], ['access', t('Calendars and contacts')]]

async function pageAccount(a, accId, params) {
  const f = a.features
  const base = appPath(a, 'accounts', accId)
  const shown = ACCOUNT_TABS.filter(([k]) => k === 'forwarding' ? f.forwarding : k === 'access' ? f.calendars || f.contacts : true)
  const tab = params.has('mailbox') ? 'messages' : shown.find((x) => x[0] === params.get('tab'))?.[0] || 'general'
  const { account: x } = await appApi(a.id, 'GET', '/accounts/' + accId)
  const patch = async (body) => { await appApi(a.id, 'PATCH', '/accounts/' + accId, body); toast(t('Saved')); reload() }
  const content = await { general: accountGeneral, forwarding: accountForwarding, automation: accountAutomation, messages: accountMessages, access: accountAccess }[tab](a, x, patch, params)
  render(
    pageHead(x.address, { text: x.display_name, back: [t('Accounts'), appPath(a, 'accounts')], actions: btn(t('Logs'), 'ghost', null, { href: appPath(a, 'logs') + '?account_id=' + accId, icon: 'logs' }) }),
    tabs(shown.map(([k, label]) => [k, label, base + '?tab=' + k]), tab), content)
}

function accountGeneral(a, x, patch) {
  const name = h('input', { value: x.display_name || '' })
  const quota = h('input', { type: 'number', min: 0.001, step: 'any', placeholder: t('app default'), value: x.quota.quota_bytes ? x.quota.quota_bytes / GB : '' })
  const password = () => {
    const pw = h('input', { type: 'password', minlength: 12, required: true, autocomplete: 'new-password' })
    formDialog(t('Change password'), { text: t('Mail apps signed in with the old password have to sign in again.'), action: t('Change password'), body: field(t('New password'), pw, t('At least 12 characters')), onsubmit: async () => {
      await appApi(a.id, 'PATCH', '/accounts/' + x.id, { password: pw.value })
      return () => toast(t('Password changed'))
    } })
  }
  return [
    h('form', { class: 'card stack', onsubmit: async () => {
      if (isAdmin()) await api('PUT', '/apps/' + a.id + '/accounts/' + x.id + '/quota', { quota_bytes: gbBytes(quota.value) })
      await patch({ display_name: name.value.trim() || null })
    } }, sectionHead(t('Profile and storage')),
      h('div', { class: 'fields' }, field(t('Display name'), name), isAdmin() && field(t('Account quota (GB)'), quota, t('Empty: the app default'))),
      meter(t('Usage'), x.quota.used_bytes, x.quota.limit_bytes, fmtBytes),
      h('div', { class: 'actions' }, btn(t('Save'), 'primary'))),
    settingsCard(t('Sign-in'), '', setting(t('Password'), t('Used by mail apps and webmail'), btn(t('Change password'), '', password))),
    dangerZone(setting(t('Delete account'), t('Deletes the address and all of its mail. This cannot be undone.'), btn(t('Delete account'), 'danger', () => confirmDialog(t('Delete account'), tf('{name} and all of its mail will be deleted for good.', { name: x.address }), t('Delete account'), async () => {
      await appApi(a.id, 'DELETE', '/accounts/' + x.id)
      toast(t('Account deleted')); location.hash = appPath(a, 'accounts')
    }, { typed: x.address })))),
  ]
}

function accountForwarding(a, x, patch) {
  const to = h('textarea', { rows: 3, placeholder: 'ayse@example.com' }, x.forwarding.to.join('\n'))
  const keep = switchInput(x.forwarding.keep_copy)
  const delay = h('input', { type: 'number', min: 0, max: 300, value: x.send_delay_seconds ?? 0 })
  return h('form', { class: 'stack', onsubmit: async () => {
    const list = lines(to.value)
    await patch({ forwarding: list.length ? { to: list, keep_copy: keep.checked } : null, send_delay_seconds: Number(delay.value || 0) })
  } },
    card(t('Forward incoming mail'), t('Every mail this account gets is also sent to these addresses.'), field(t('Forward to'), to, t('One address per line; empty turns forwarding off.')), check(keep, t('Keep a copy in this mailbox'))),
    settingsCard(t('Outgoing mail'), '', setting(t('Undo send'), t('Mail waits this long before it leaves, so it can be taken back. 0 turns it off.'), withUnit(delay, t('seconds')))),
    h('div', { class: 'actions' }, btn(t('Save'), 'primary')))
}

function accountAccess(a, x, patch) {
  const cal = switchInput(x.calendars), book = switchInput(x.contacts)
  return h('form', { class: 'stack', onsubmit: () => patch({ ...(a.features.calendars ? { calendars: cal.checked } : {}), ...(a.features.contacts ? { contacts: book.checked } : {}) }) },
    settingsCard(t('Calendars and contacts'), t('Calendar and contact apps sign in with the account’s address and password.'),
      a.features.calendars && setting(t('Calendars'), 'CalDAV', cal), a.features.contacts && setting(t('Address books'), 'CardDAV', book)),
    h('div', { class: 'actions' }, btn(t('Save'), 'primary')))
}

// Filter rules: conditions -> actions, edited in a form; JSON stays available for the rest.
const RULE_FIELDS = [['from', t('From')], ['to', t('To')], ['cc', 'Cc'], ['subject', t('Subject')], ['list_id', 'List-Id'], ['header', t('Header…'), 'X-Header'], ['size', t('Size (MB)')]]
const RULE_TEXT_OPS = [['contains', t('contains')], ['not_contains', t('does not contain')], ['equals', t('is')], ['not_equals', t('is not')], ['starts_with', t('starts with')], ['ends_with', t('ends with')], ['exists', t('exists')]]
const RULE_SIZE_OPS = [['gt', t('greater than')], ['lt', t('less than')]]
const RULE_ACTIONS = [['move', t('Move to folder'), t('Folder name')], ['mark_read', t('Mark as read')], ['flag', t('Star it')], ['add_keyword', t('Add label'), t('Label')], ['forward', t('Forward to'), 'ayse@example.com'], ['junk', t('Move to spam')], ['discard', t('Discard it')]]
const labelOf = (list, v) => (list.find((x) => x[0] === v) || [v, v])[1]

/** One line of a condition list: field, operator, value. spec.ops(field) and spec.input(field) adapt to the field. */
function conditionRow(spec, init) {
  const c = init || {}
  const known = spec.fields.find((x) => x[0] === c.field)
  const extraOf = (f) => spec.fields.find((x) => x[0] === f)?.[2]
  const fieldSel = select(spec.fields, known ? c.field : c.field ? spec.fallback : spec.fields[0][0], { 'aria-label': t('Field') })
  const extra = h('input', { 'aria-label': t('Name'), value: c.extra || '' })
  const opBox = h('div'), valueBox = h('div')
  let op, value
  const paint = (keep) => {
    const f = fieldSel.value
    extra.hidden = !extraOf(f)
    extra.placeholder = extraOf(f) || ''
    extra.required = !extra.hidden
    op = select(spec.ops(f), keep ? c.op : op?.value, { 'aria-label': t('Condition'), onchange: () => { valueBox.hidden = spec.bare.includes(op.value) } })
    value = spec.input(f, keep ? c.value : '')
    value.setAttribute('aria-label', t('Value'))
    opBox.replaceChildren(op); valueBox.replaceChildren(value)
    valueBox.hidden = spec.bare.includes(op.value)
  }
  fieldSel.onchange = () => paint(false)
  const row = h('div', { class: 'condition' }, h('div', { class: 'with-prop' }, fieldSel, extra), opBox, valueBox, iconBtn('x', t('Remove condition'), () => row.remove()))
  paint(true)
  row.read = () => ({ field: fieldSel.value, extra: extra.value.trim(), op: op.value, ...(spec.bare.includes(op.value) ? {} : { value: value.value }) })
  return row
}
function conditionList(spec, initial) {
  const box = h('div', {}, initial.map((c) => conditionRow(spec, c)))
  return { node: h('div', {}, box, btn(t('Add condition'), '', () => box.append(conditionRow(spec)), { icon: 'plus', small: true })), read: () => [...box.children].map((r) => r.read()) }
}
const RULE_SPEC = { fields: RULE_FIELDS, bare: ['exists'], ops: (f) => (f === 'size' ? RULE_SIZE_OPS : RULE_TEXT_OPS),
  input: (f, v) => h('input', f === 'size' ? { type: 'number', min: 0, step: 'any', required: true, value: v ? v / 1048576 : '' } : { value: v ?? '' }) }

const actionText = (x) => labelOf(RULE_ACTIONS, x.type) + (x.mailbox || x.keyword || x.to ? ' “' + (x.mailbox || x.keyword || x.to.join(', ')) + '”' : '')
const ruleText = (r) => (r.conditions.length
  ? r.conditions.map((c) => (c.field === 'header' ? c.header : labelOf(RULE_FIELDS, c.field)) + ' ' + labelOf([...RULE_TEXT_OPS, ...RULE_SIZE_OPS], c.op) + (c.op === 'exists' ? '' : ' “' + (c.field === 'size' ? c.value / 1048576 : c.value) + '”')).join(' ' + (r.match === 'any' ? t('or') : t('and')) + ' ')
  : t('Every mail')) + ' → ' + r.actions.map(actionText).join(', ')

function ruleDialog(rule, save) {
  const name = h('input', { value: rule?.name || '', placeholder: t('E.g. Invoices') })
  const match = select([['all', t('all conditions')], ['any', t('any condition')]], rule?.match || 'all', { 'aria-label': t('Match') })
  const conds = conditionList(RULE_SPEC, (rule?.conditions || [{}]).map((c) => ({ ...c, extra: c.header })))
  const actions = h('div')
  const addAction = (x) => {
    const type = select(RULE_ACTIONS, x?.type || 'move', { 'aria-label': t('Action') })
    const value = h('input', { value: x?.mailbox || x?.keyword || (x?.to || []).join(', '), 'aria-label': t('Value') })
    const paint = () => { const hint = RULE_ACTIONS.find((r) => r[0] === type.value)[2]; value.hidden = !hint; value.required = Boolean(hint); value.placeholder = hint || '' }
    type.onchange = paint; paint()
    const row = h('div', { class: 'condition two' }, type, value, iconBtn('x', t('Remove action'), () => row.remove()))
    row.read = () => ({ type: type.value, ...(type.value === 'move' ? { mailbox: value.value.trim() } : type.value === 'add_keyword' ? { keyword: value.value.trim() } : type.value === 'forward' ? { to: lines(value.value) } : {}) })
    actions.append(row)
  }
  for (const x of rule?.actions || [null]) addAction(x)
  const stop = h('input', { type: 'checkbox', checked: rule?.stop })
  formDialog(rule ? t('Edit rule') : t('New rule'), { wide: true, action: t('Save rule'), body: [
    field(t('Name'), name),
    h('div', { class: 'field' }, h('div', { class: 'row' }, t('When a mail matches'), h('div', {}, match)), conds.node, h('small', {}, t('Without conditions the rule applies to every mail.'))),
    h('div', { class: 'field' }, h('span', {}, t('Then')), actions, h('div', {}, btn(t('Add action'), '', () => addAction(), { icon: 'plus', small: true }))),
    check(stop, t('Skip the rules below this one'))], onsubmit: async () => {
    await save({ ...(rule || { enabled: true }), name: name.value.trim() || undefined, match: match.value, stop: stop.checked,
      conditions: conds.read().map((c) => ({ field: c.field, ...(c.field === 'header' ? { header: c.extra } : {}), op: c.op, ...(c.op === 'exists' ? {} : { value: c.field === 'size' ? Math.round(Number(c.value) * 1048576) : c.value }) })),
      actions: [...actions.children].map((r) => r.read()) })
  } })
}

async function accountAutomation(a, x) {
  const path = '/accounts/' + x.id
  const [{ vacation: v }, { rules }] = await Promise.all([appApi(a.id, 'GET', path + '/vacation'), appApi(a.id, 'GET', path + '/rules')])
  const day = (iso) => (iso ? iso.slice(0, 10) : '')
  const on = switchInput(v.enabled)
  const subject = h('input', { value: v.subject || '', placeholder: t('Auto: <subject>') })
  const from = h('input', { type: 'date', value: day(v.from_date) }), to = h('input', { type: 'date', value: day(v.to_date) })
  const text = h('textarea', { rows: 4, placeholder: t('I am away right now and will reply when I am back.') }, v.text_body || '')
  const details = h('div', { class: 'stack' }, h('div', { class: 'fields' }, field(t('First day'), from), field(t('Last day'), to), field(t('Subject'), subject, '', 'wide'), field(t('Message'), text, '', 'wide')))
  const showDetails = () => { details.hidden = !on.checked }
  on.onchange = showDetails; showDetails()
  const saveRules = async (list, msg) => { await appApi(a.id, 'PUT', path + '/rules', { rules: list }); toast(msg || t('Rules saved')); reload() }
  const replace = (i, r) => rules.map((old, n) => (n === i ? r : old))
  const add = () => ruleDialog(null, (r) => saveRules([...rules, r]))
  const json = () => {
    const box = h('textarea', { rows: 16, class: 'mono', spellcheck: false }, JSON.stringify(rules, null, 2))
    formDialog(t('Edit rules as JSON'), { wide: true, action: t('Save'), body: field(t('Rules'), box, t('Applied from top to bottom.')), onsubmit: async () => {
      let parsed
      try { parsed = JSON.parse(box.value || '[]') } catch { throw new Error(t('Invalid JSON')) }
      await saveRules(parsed)
    } })
  }
  return [
    h('form', { class: 'card stack', onsubmit: async () => {
      await appApi(a.id, 'PUT', path + '/vacation', { enabled: on.checked, subject: subject.value.trim() || null, text_body: text.value || null,
        from_date: from.value ? from.value + 'T00:00:00Z' : null, to_date: to.value ? to.value + 'T00:00:00Z' : null })
      toast(t('Auto-reply saved'))
    } }, sectionHead(t('Automatic reply'), t('Answers each sender once while you are away.'), on), details, h('div', { class: 'actions' }, btn(t('Save'), 'primary'))),
    h('section', { class: 'card flush' },
      sectionHead(t('Filter rules'), t('Sort incoming mail by itself; applied from top to bottom.'), h('div', { class: 'actions' }, btn('JSON', 'ghost', json, { small: true, icon: 'code' }), btn(t('New rule'), '', add, { small: true, icon: 'plus' }))),
      rules.length ? table([t('Rule'), [t('On'), ''], ''], rules.map((r, i) => tr([
        mainCell(r.name || tf('Rule {n}', { n: i + 1 }), ruleText(r)),
        switchInput(r.enabled, { 'aria-label': t('On'), onchange: () => saveRules(replace(i, { ...r, enabled: !r.enabled })).catch(() => reload()) }),
        rowActions(i > 0 && iconBtn('up', t('Move up'), () => { const list = [...rules]; list.splice(i - 1, 0, list.splice(i, 1)[0]); return saveRules(list) }),
          iconBtn('edit', t('Edit'), () => ruleDialog(r, (next) => saveRules(replace(i, next)))),
          iconBtn('trash', t('Delete'), () => confirmDialog(t('Delete rule'), ruleText(r), t('Delete'), () => saveRules(rules.filter((_, n) => n !== i), t('Rule deleted'))), 'danger'))])))
        : nothing(t('No rules yet.'), t('For example: move mails with “invoice” in the subject to a folder.'))),
  ]
}

const addrList = (list) => (list || []).map((x) => x.name ? x.name + ' <' + x.email + '>' : x.email).join(', ')
const FOLDERS = { inbox: t('Inbox'), drafts: t('Drafts'), sent: t('Sent'), junk: t('Spam'), trash: t('Trash'), archive: t('Archive') }

async function accountMessages(a, x, patch, params) {
  const path = '/accounts/' + x.id
  const { mailboxes } = await appApi(a.id, 'GET', path + '/mailboxes')
  const f = { mailbox: params.get('mailbox') || (mailboxes.find((m) => m.role === 'inbox') || mailboxes[0] || {}).id, q: params.get('q') || '' }
  const base = appPath(a, 'accounts', x.id)
  const change = () => { keepQuery(base, f); return list.refresh() }
  const list = remoteList([t('From'), t('Subject'), [t('Size'), 'num'], t('Received')], [
    searchBox(f.q, t('Subject, address or text'), (v) => { f.q = v; change() }),
    filterSelect(t('Folder'), f.mailbox, mailboxes.map((m) => [m.id, (FOLDERS[m.role] || m.name) + ' (' + m.total + (m.unread ? ', ' + tf('{n} unread', { n: m.unread }) : '') + ')']), (v) => { f.mailbox = v; change() }),
  ], async (cursor) => {
    const r = await appApi(a.id, 'GET', path + '/messages' + qs({ ...f, limit: 50, cursor }))
    return { next: r.next_cursor, rows: r.messages.map((m) => {
      const href = base + '/messages/' + m.id
      const unread = !(m.keywords || []).includes('$seen')
      return tr([h('span', { class: 'clip' }, m.from?.[0]?.name || addrList(m.from)),
        h('div', { class: 'main-cell' }, h('a', { href, class: unread ? '' : 'muted' }, m.subject || t('(no subject)'), unread && h('span', { class: 'sr' }, ' ' + t('unread'))), m.preview && h('small', { class: 'clip wide' }, m.preview)),
        [m.has_attachment && h('span', { title: t('Attachments') }, '📎 '), fmtBytes(m.size)], when(m.received_at)], href)
    }) }
  }, { empty: () => nothing(f.q ? t('No matching results') : t('This folder is empty.')) })
  if (f.mailbox) await list.refresh()
  return list
}

async function pageMessage(a, accId, msgId) {
  const { message: m } = await appApi(a.id, 'GET', '/accounts/' + accId + '/messages/' + msgId)
  const back = appPath(a, 'accounts', accId) + '?tab=messages'
  const save = () => download('/apps/' + a.id + '/v1/accounts/' + accId + '/messages/' + msgId + '/raw', msgId + '.eml').catch((e) => toast(t('Download failed: ') + e.message, true))
  const line = (k, v) => v ? [h('dt', {}, k), h('dd', {}, v)] : []
  render(
    pageHead(m.subject || t('(no subject)'), { back: [t('Messages'), back], actions: [
      btn(t('Delete'), 'danger', () => confirmDialog(t('Delete this message?'), m.subject || t('(no subject)'), t('Delete'), async () => { await appApi(a.id, 'DELETE', '/accounts/' + accId + '/messages/' + msgId); toast(t('Message deleted')); location.hash = back }), { icon: 'trash' }),
      btn(t('Download .eml'), '', save, { icon: 'download' })] }),
    h('section', { class: 'card stack' }, h('dl', { class: 'kv' }, line(t('From'), addrList(m.from)), line(t('To'), addrList(m.to)), line('Cc', addrList(m.cc)), line('Bcc', addrList(m.bcc)), line(t('Reply-To'), addrList(m.reply_to)), line(t('Date'), fmtTime(m.sent_at || m.received_at))),
      h('details', {}, h('summary', { class: 'muted small' }, t('Technical details')), h('dl', { class: 'kv more' }, line(t('Received'), fmtTime(m.received_at)), line('Message-ID', m.message_id), line(t('Labels'), (m.keywords || []).join(' ')), line(t('Size'), fmtBytes(m.size))))),
    h('section', { class: 'card' }, h('pre', { class: 'mail-text' }, m.text || (m.html ? t('(HTML body only; not shown for safety. Download the raw message.)') : t('(empty)')))),
    m.attachments.length > 0 && h('section', { class: 'card flush' }, sectionHead(t('Attachments')), table([t('File'), t('Type'), [t('Size'), 'num']], m.attachments.map((x) => tr([h('strong', {}, x.filename || t('(unnamed)')), h('code', {}, x.content_type), fmtBytes(x.size)])))),
  )
}

// ---------------------------------------------------------------- domains and sender addresses

async function pageDomains(a) {
  const custom = a.features.custom_domains !== false
  const [{ records: dns }, { domains }] = await Promise.all([api('GET', '/apps/' + a.id + '/dns'), custom ? appApi(a.id, 'GET', '/domains') : { domains: [] }])
  const add = () => {
    const name = h('input', { placeholder: 'example.com', required: true, autocomplete: 'off', spellcheck: false })
    formDialog(t('Add your own domain'), { action: t('Add domain'), text: t('Next you see the DNS records to create.'), body: field(t('Domain'), name), onsubmit: async () => {
      const r = await appApi(a.id, 'POST', '/domains', { domain: name.value.trim().toLowerCase() })
      return () => { location.hash = appPath(a, 'domains', r.domain.id) }
    } })
  }
  render(
    pageHead(t('Domains'), { text: t('The domains this app sends from and receives mail at.'), actions: custom && domains.length > 0 && btn(t('Add domain'), 'primary', add, { icon: 'plus' }) }),
    custom && (domains.length
      ? localList([t('Domain'), t('Status'), t('Added'), ''], domains.map((d) => tr([mainCell(d.domain, '', appPath(a, 'domains', d.id)),
        d.status === 'verified' ? badge('verified', 'ok') : badge('DNS records missing', 'warn'), when(d.created_at), rowActions(icon('right'))], appPath(a, 'domains', d.id))))
      : h('div', { class: 'card' }, empty('domains', t('Send from your own domain'), tf('The app already works with {domain}. Add your own domain to use its name in addresses.', { domain: a.mail_domain }), btn(t('Add domain'), 'primary', add, { icon: 'plus' })))),
    dns.live && !dns.live.receives && callout('warn', t('Mail to this domain does not reach the app yet'), dns.live.own_records
      ? tf('{domain} has its own DNS record (for example a website), so the wildcard MX/SPF does not cover it. Sending works, but replies and bounces do not reach the app. Add MX {mx} and TXT "v=spf1 mx ~all" for {domain}, or send from a claimed @{base} address.', { domain: a.mail_domain, mx: (dns.records.find((r) => r.type === 'MX') || {}).value || '', base: a.base_domain || '' })
      : t('No MX record points to this server yet. Publish the wildcard records below.')),
    h('section', { class: 'card flush' }, sectionHead(a.mail_domain, t('The app’s built-in domain. These are the DNS records it needs.')), dnsTable(dns)),
  )
}

/** Which result of a DNS check a record belongs to. */
const dnsCheckOf = (r) => r.optional ? '' : r.type === 'MX' ? 'mx' : r.name.startsWith('_dmarc.') ? 'dmarc' : r.name.includes('._domainkey.') ? 'dkim' : r.value.startsWith('v=spf1') ? 'spf' : r.type === 'TXT' && !/^_(smtp|mta)/.test(r.name) ? 'verification' : ''

async function pageDomain(a, domainId) {
  const { domain: d, records: dns } = await appApi(a.id, 'GET', '/domains/' + domainId)
  const verified = d.status === 'verified'
  const slot = h('section', { class: 'card flush' })
  const result = h('div', { 'aria-live': 'polite' })
  const draw = (checks) => slot.replaceChildren(sectionHead(t('DNS records'), t('Create them where the domain’s DNS is managed. The first record proves that the domain is yours; the others make sure mail arrives.')),
    ...present(dnsTable(dns, checks && ((r) => { const k = dnsCheckOf(r); return k ? (checks[k] ? badge('found', 'ok') : badge('missing', 'err')) : '' }))))
  draw(null)
  const run = async () => {
    const r = await appApi(a.id, 'POST', '/domains/' + domainId + '/verify')
    draw(r.checks)
    const missing = Object.values(r.checks).filter((ok) => !ok).length
    result.replaceChildren(missing ? callout('warn', r.domain.status === 'verified' ? t('The domain works, some records are missing') : t('Not verified yet'), t('New DNS records can take up to an hour to be visible. Check again later.')) : callout('info', t('All records are in place'), ''))
    if (r.domain.status === 'verified' && !verified) { toast(t('Domain verified')); reload() }
  }
  render(
    pageHead(d.domain, { back: [t('Domains'), appPath(a, 'domains')], badge: verified ? badge('verified', 'ok') : badge('waiting for DNS', 'warn'), actions: btn(t('Check DNS'), 'primary', run, { icon: 'refresh' }) }),
    result, slot,
    dangerZone(setting(t('Remove domain'), t('Addresses at this domain stop sending and receiving.'), btn(t('Remove domain'), 'danger', () => confirmDialog(t('Remove domain'), tf('{name} will be removed from this app.', { name: d.domain }), t('Remove domain'), async () => {
      await appApi(a.id, 'DELETE', '/domains/' + domainId)
      toast(t('Domain removed')); location.hash = appPath(a, 'domains')
    }, { typed: d.domain })))),
  )
}

async function pageAddresses(a) {
  const { addresses } = await appApi(a.id, 'GET', '/addresses')
  const add = () => {
    const name = h('input', { placeholder: 'noreply', required: true, autocomplete: 'off', spellcheck: false })
    formDialog(t('Reserve an address'), { action: t('Reserve'), text: t('Only this app can send from it afterwards.'), body: h('div', { class: 'field' }, h('span', {}, t('Address')), h('div', { class: 'affix' }, name, h('span', {}, '@' + a.base_domain))), onsubmit: async () => {
      await appApi(a.id, 'POST', '/addresses', { local_part: name.value.trim() })
      return () => { toast(t('Address reserved')); reload() }
    } })
  }
  render(
    pageHead(t('Sender addresses'), { text: tf('Addresses at the shared domain @{domain} that only this app may send from. Accounts at that domain count as well.', { domain: a.base_domain }), actions: addresses.length > 0 && btn(t('Reserve an address'), 'primary', add, { icon: 'plus' }) }),
    addresses.length
      ? localList([t('Address'), t('Reserved'), ''], addresses.map((x) => tr([copyable(x.address), when(x.created_at), rowActions(iconBtn('trash', t('Release'), () => confirmDialog(t('Release address'), tf('This app can no longer send from {name}, and other apps can take it.', { name: x.address }), t('Release'), async () => { await appApi(a.id, 'DELETE', '/addresses/' + x.id); toast(t('Address released')); reload() }), 'danger'))])))
      : h('div', { class: 'card' }, empty('addresses', t('No address reserved yet'), tf('For example noreply@{domain}', { domain: a.base_domain }), btn(t('Reserve an address'), 'primary', add, { icon: 'plus' }))))
}

// ---------------------------------------------------------------- API keys

const ACTION_LABELS = { read: t('Read'), write: t('Write'), send: t('Send mail'), password: t('Change password') }
const SCOPE_LABELS = { accounts: t('Accounts'), messages: t('Messages'), contacts: t('Contacts'), addressbooks: t('Address books'), calendars: t('Calendars'), app: t('App'), emails: t('Emails'), domains: t('Domains'), 'magic-links': 'Magic link', 'catch-all': 'Catch-all', invites: t('Invite codes'), templates: t('Templates'), webhooks: 'Webhooks', forwarding: t('Forwarding'), audiences: t('Contacts and broadcasts') }
const presetName = { full: t('Full access'), send: t('Send only'), read: t('Read only') }

async function pageKeys(a) {
  const { api_keys: keys, presets } = await api('GET', '/apps/' + a.id + '/keys')
  const kind = (k) => presetName[Object.keys(presets).find((p) => presets[p].length === k.permissions.length && presets[p].every((x) => k.permissions.includes(x)))] || t('Custom')
  const add = () => {
    const name = h('input', { placeholder: t('E.g. production'), required: true, maxlength: 100 })
    const boxes = presets.full.map((value) => h('input', { type: 'checkbox', value, checked: true }))
    const custom = h('div', { class: 'stack', hidden: true }, [...new Set(boxes.map((b) => b.value.split('.')[0]))].map((group) => h('div', { class: 'scope' }, h('strong', {}, SCOPE_LABELS[group] || group),
      h('div', { class: 'row' }, boxes.filter((b) => b.value.startsWith(group + '.')).map((b) => check(b, ACTION_LABELS[b.value.split('.')[1]] || b.value.split('.')[1]))))))
    const choose = (p) => { custom.hidden = p !== 'custom'; if (presets[p]) for (const b of boxes) b.checked = presets[p].includes(b.value) }
    const radio = (value, title, hint) => h('label', { class: 'choice' }, h('input', { type: 'radio', name: 'preset', value, checked: value === 'send', onchange: () => choose(value) }), h('span', {}, title, h('small', {}, hint)))
    choose('send')
    formDialog(t('New API key'), { wide: true, action: t('Create key'), body: [
      field(t('Name'), name, t('Where the key is used, so you can recognise it later.')),
      h('div', { class: 'field' }, h('span', {}, t('Permissions')), radio('send', presetName.send, t('Enough for an app that only sends mail')), radio('read', presetName.read, t('Reads everything, changes nothing')), radio('full', presetName.full, t('Everything the app can do')), radio('custom', t('Custom'), t('Choose each permission'))),
      custom], onsubmit: async () => {
      const r = await api('POST', '/apps/' + a.id + '/keys', { name: name.value.trim(), permissions: boxes.filter((b) => b.checked).map((b) => b.value) })
      return () => showSecret(t('API key created'), name.value.trim(), r.api_key.key, reload)
    } })
  }
  const revoke = (k) => confirmDialog(t('Revoke key'), tf('Everything that uses {name} stops working at once. This cannot be undone.', { name: k.name }), t('Revoke key'), async () => { await api('DELETE', '/apps/' + a.id + '/keys/' + k.id); toast(t('Key revoked')); reload() })
  const details = (k) => modal(k.name, h('dl', { class: 'kv' }, h('dt', {}, t('Prefix')), h('dd', {}, h('code', {}, k.prefix + '…')), h('dt', {}, t('Created')), h('dd', {}, fmtTime(k.created_at)), h('dt', {}, t('Last used')), h('dd', {}, fmtTime(k.last_used_at) || t('never')), h('dt', {}, t('Permissions')), h('dd', { class: 'tags' }, k.permissions.map((p) => h('code', { class: 'tag' }, p)))))
  const live = keys.filter((k) => !k.revoked_at), gone = keys.filter((k) => k.revoked_at)
  render(
    pageHead(t('API keys'), { text: t('Your code signs in with a key. The key itself is shown only when you create it.'), actions: keys.length > 0 && btn(t('New API key'), 'primary', add, { icon: 'plus' }) }),
    keys.length
      ? localList([t('Name'), t('Permissions'), t('Last used'), t('Status'), ''], [...live, ...gone].map((k) => {
        const row = tr([mainCell(k.name, k.prefix + '…'), h('button', { class: 'link', type: 'button', onclick: () => details(k) }, kind(k)), k.last_used_at ? when(k.last_used_at) : h('span', { class: 'muted' }, t('never')), k.revoked_at ? badge('revoked') : badge('active', 'ok'),
          rowActions(iconBtn('info', t('Details'), () => details(k)), !k.revoked_at && iconBtn('ban', t('Revoke key'), () => revoke(k), 'danger'))])
        row.dataset.status = k.revoked_at ? 'revoked' : 'active'
        return row
      }), { status: gone.length > 0 && [['active', t('active')], ['revoked', t('revoked')]], search: t('Search keys') })
      : h('div', { class: 'card' }, empty('keys', t('Create the first key'), t('With a key your code can send mail through the API right away.'), btn(t('New API key'), 'primary', add, { icon: 'plus' }))),
    card(t('Send the first mail'), t('Replace the values and run it.'), codeTabs([
      ['cURL', curl('POST', '/v1/emails', { from: a.name + ' <noreply@' + a.mail_domain + '>', to: 'ayse@example.com', subject: 'Hello', html: '<p>It works.</p>' })],
      ['TypeScript', sdkCode("await mail.emails.send({\n  from: '" + a.name + ' <noreply@' + a.mail_domain + ">',\n  to: 'ayse@example.com',\n  subject: 'Hello',\n  html: '<p>It works.</p>',\n})")]])),
  )
}

const curl = (method, path, body) => 'curl' + (method === 'GET' ? '' : ' -X ' + method) + ' "$BIRAMAIL_BASE_URL' + path + '" \\\n  -H "Authorization: Bearer $BIRAMAIL_API_KEY"' + (body ? ' \\\n  -H "Content-Type: application/json" \\\n  -d \'' + JSON.stringify(body, null, 2).replace(/'/g, "'\\''") + "'" : '')
const sdkCode = (code) => "import { Biramail } from '" + SDK_PACKAGE + "'\n\nconst mail = new Biramail(process.env.BIRAMAIL_API_KEY, {\n  baseUrl: process.env.BIRAMAIL_BASE_URL,\n})\n\n" + code
/** "Use with the API": the page's own action as code, one click away. */
const apiButton = (title, samples) => btn(t('API'), 'ghost', () => modal(title, [h('p', { class: 'muted' }, t('The same thing from your code. Create a key under API keys.')), ...samples.map(([label, list]) => h('div', { class: 'field' }, h('span', {}, label), codeTabs(list)))], { wide: true }), { icon: 'code' })

// ---------------------------------------------------------------- webhooks

const WEBHOOK_EVENTS = ['email.sent', 'email.scheduled', 'email.delivered', 'email.delivery_delayed', 'email.bounced', 'email.suppressed', 'email.canceled', 'email.expired', 'email.complained', 'email.opened', 'email.clicked', 'email.received', 'account.quota_warning', 'contact.created', 'contact.updated', 'contact.deleted', 'contact.subscribed', 'contact.unsubscribed', 'broadcast.sent']
const DEFAULT_EVENTS = ['email.delivered', 'email.bounced', 'email.received']

function webhookDialog(a, w, done) {
  const url = h('input', { type: 'url', placeholder: 'https://example.com/hooks/mail', required: true, value: w?.url || '' })
  const chosen = new Set(w?.events || DEFAULT_EVENTS)
  formDialog(w ? t('Edit webhook') : t('New webhook'), { wide: true, action: w ? t('Save') : t('Add webhook'), body: [field('URL', url, t('We send a signed POST request to this address.')), h('div', { class: 'field' }, h('span', {}, t('Events')), eventPicker(WEBHOOK_EVENTS, chosen))], onsubmit: async () => {
    if (!chosen.size) throw new Error(t('Choose at least one event.'))
    const body = { url: url.value.trim(), events: [...chosen] }
    const r = await appApi(a.id, w ? 'PATCH' : 'POST', '/webhooks' + (w ? '/' + w.id : ''), body)
    return () => done(r)
  } })
}
const eventTags = (events) => h('div', { class: 'tags' }, events.slice(0, 4).map((e) => h('code', { class: 'tag' }, e)), events.length > 4 && h('span', { class: 'tag', title: events.slice(4).join(', ') }, '+' + (events.length - 4)))

async function pageWebhooks(a) {
  const { webhooks } = await appApi(a.id, 'GET', '/webhooks')
  const add = () => webhookDialog(a, null, (r) => showSecret(t('Webhook added'), t('Signing secret (check requests with it)'), r.secret, reload))
  render(
    pageHead(t('Webhooks'), { text: t('When something happens to a mail, your server gets a request.'), actions: webhooks.length > 0 && btn(t('New webhook'), 'primary', add, { icon: 'plus' }) }),
    webhooks.length
      ? localList(['URL', t('Events'), t('Status'), ''], webhooks.map((w) => tr([mainCell(w.url, '', appPath(a, 'webhooks', w.id)), eventTags(w.events), w.enabled ? badge('on', 'ok') : badge('off'), rowActions(icon('right'))], appPath(a, 'webhooks', w.id))))
      : h('div', { class: 'card' }, empty('webhooks', t('Add the first webhook'), t('Learn about delivered, bounced and received mail without asking the API again and again.'), btn(t('New webhook'), 'primary', add, { icon: 'plus' }))))
}

const DELIVERY_LABEL = { succeeded: 'delivered', pending: 'waiting', failed: 'failed' }

async function pageWebhook(a, id) {
  const path = '/webhooks/' + id
  const [{ webhook: w }, { deliveries }] = await Promise.all([appApi(a.id, 'GET', path), appApi(a.id, 'GET', path + '/deliveries?limit=100')])
  const rotate = () => confirmDialog(t('Rotate signing secret'), t('The old secret stops working at once. Update your server with the new one.'), t('Rotate'), async () => {
    const r = await appApi(a.id, 'POST', path + '/rotate-secret')
    setTimeout(() => showSecret(t('New signing secret'), t('Signing secret (check requests with it)'), r.secret))
  }, { kind: 'primary' })
  render(
    pageHead(w.url, { back: [t('Webhooks'), appPath(a, 'webhooks')], badge: w.enabled ? badge('on', 'ok') : badge('off'), text: eventTags(w.events), actions: [
      btn(w.enabled ? t('Turn off') : t('Turn on'), w.enabled ? '' : 'primary', async () => { await appApi(a.id, 'PATCH', path, { enabled: !w.enabled }); reload() }, { icon: w.enabled ? 'pause' : 'play' }),
      btn(t('Edit'), '', () => webhookDialog(a, w, () => { toast(t('Saved')); reload() }), { icon: 'edit' })] }),
    h('section', { class: 'card flush' }, sectionHead(t('Deliveries'), t('The last 100 requests. Open a line to see what was sent.')),
      deliveries.length ? table(['', t('Event'), t('Status'), t('Response'), [t('Attempts'), 'num'], t('Time'), ''], deliveries.map((d) => expandable([h('code', {}, d.event_type), statusBadge(d.status, DELIVERY_LABEL[d.status]),
        h('span', { class: 'clip' }, (d.last_status_code ? 'HTTP ' + d.last_status_code + ' ' : '') + (d.last_error || '') || '–'), d.attempts, when(d.created_at, true),
        rowActions(iconBtn('refresh', t('Send again'), async () => { await appApi(a.id, 'POST', path + '/deliveries/' + d.id + '/retry'); toast(t('Queued for redelivery')); reload() }))],
      () => [d.next_attempt_at && h('p', { class: 'muted' }, t('Next attempt: '), when(d.next_attempt_at)), d.last_error && h('p', { class: 'error' }, d.last_error), codeBlock('payload', JSON.stringify(d.payload, null, 2))])), 'log')
        : nothing(t('No deliveries yet.'), t('They appear here when one of the chosen events happens.'))),
    settingsCard(t('Security'), '', setting(t('Signing secret'), t('Proves that a request comes from here.'), btn(t('Rotate'), '', rotate))),
    dangerZone(setting(t('Delete webhook'), t('Its delivery history is deleted as well.'), btn(t('Delete webhook'), 'danger', () => confirmDialog(t('Delete webhook'), w.url, t('Delete webhook'), async () => { await appApi(a.id, 'DELETE', path); toast(t('Webhook deleted')); location.hash = appPath(a, 'webhooks') })))),
  )
}

// ---------------------------------------------------------------- settings

async function pageSettings(a) {
  const pass = !isAdmin() && ME.pass
  const num = (value, attrs) => h('input', { type: 'number', min: 0, value: value ?? '', ...attrs })
  const name = h('input', { required: true, maxlength: 100, value: a.name })
  const limit = num(a.daily_send_limit, { required: true, max: pass ? pass.max_daily_send_limit : 1000000 })
  const cap = pass ? pass.max_accounts : null
  const max = num(a.max_accounts, { max: cap, placeholder: cap === null ? t('unlimited') : t('at most ') + cap })
  const quota = num(a.default_quota_bytes && a.default_quota_bytes / GB, { min: 0.001, step: 'any', placeholder: '1' })
  const storage = num(a.max_storage_bytes && a.max_storage_bytes / GB, { min: 0.001, step: 'any', placeholder: t('unlimited') })
  const share = num(a.broadcast_share, { required: true, max: 100 })
  const opens = switchInput(a.tracking?.opens), clicks = switchInput(a.tracking?.clicks)
  const canShare = a.base_domain && a.mail_domain !== a.base_domain && (isAdmin() || pass.base_domain_access)
  const shared = switchInput(a.base_domain_access)
  const features = featurePicker(a.features, allowedFeature, {
    dev: canShare && setting(tf('Send from @{domain}', { domain: a.base_domain }), t('Reserve sender addresses at the shared domain'), shared),
    campaigns: [
      a.features.audiences && setting(t('Broadcast share of the daily limit'), t('Broadcasts never use more than this; transactional mail always goes first.'), withUnit(share, '%')),
      isAdmin() && setting(t('Open tracking'), t('Adds an invisible image to HTML mail'), opens),
      isAdmin() && setting(t('Click tracking'), t('Links go through this server first'), clicks)],
  })
  const bar = h('div', { class: 'savebar', hidden: true }, h('span', {}, t('You have unsaved changes')), h('div', { class: 'actions' }, btn(t('Discard'), '', () => { dirtySettings = ''; reload() }), btn(t('Save changes'), 'primary')))
  const changed = () => { dirtySettings = location.hash; bar.hidden = false }
  const save = async () => {
    const now = features.read()
    const diff = Object.fromEntries(Object.entries(now).filter(([k, v]) => v !== (a.features[k] !== false)))
    const patch = { name: name.value.trim(), daily_send_limit: Number(limit.value), max_accounts: max.value === '' ? null : Number(max.value) }
    if (Object.keys(diff).length) patch.features = diff
    if (a.features.audiences) patch.broadcast_share = Number(share.value)
    if (canShare) patch.base_domain_access = shared.checked
    if (isAdmin()) {
      patch.default_quota_bytes = gbBytes(quota.value)
      patch.max_storage_bytes = gbBytes(storage.value)
      patch.tracking = { opens: opens.checked, clicks: clicks.checked }
    }
    for (const key of Object.keys(patch)) if (JSON.stringify(a[key]) === JSON.stringify(patch[key])) delete patch[key]
    if (Object.keys(patch).length) { await api('PATCH', '/apps/' + a.id, patch); appsCache = null; toast(t('Saved')) }
    dirtySettings = ''
    reload()
  }
  const pause = () => {
    const reason = h('input', { maxlength: 500, placeholder: t('E.g. unusual traffic') })
    formDialog(t('Pause sending'), { kind: 'primary', action: t('Pause sending'), text: t('Queued mail waits and new mail is refused until you resume. Receiving goes on.'), body: field(t('Reason (optional)'), reason), onsubmit: async () => {
      await api('POST', '/apps/' + a.id + '/pause', reason.value.trim() ? { reason: reason.value.trim() } : {})
      return () => { toast(t('Sending paused')); reload() }
    } })
  }
  const suspend = () => confirmDialog(t('Suspend app'), tf('The API keys and accounts of {name} stop working at once. Its data stays, and you can activate it again.', { name: a.name }), t('Suspend app'), async () => { await api('PATCH', '/apps/' + a.id, { status: 'suspended' }); appsCache = null; toast(t('App suspended')); reload() }, { typed: a.name })
  render(
    pageHead(t('Settings'), { text: a.name + ' · ' + a.mail_domain, badge: statusBadge(a.status), actions: isAdmin() && a.owner_pass_id && btn(t('Its invite'), 'ghost', null, { href: '#/passes/' + a.owner_pass_id, icon: 'passes' }) }),
    suspendedCallout(a), pausedCallout(a),
    h('form', { class: 'stack', oninput: changed, onsubmit: save },
      h('div', { class: 'two' },
        settingsCard(t('General'), '', setting(t('Name'), t('Shown in this panel and to subscribers'), name), setting(t('Daily send limit'), t('Recipients in 24 hours'), limit)),
        a.features.mailboxes !== false && settingsCard(t('Account limits'), '', setting(t('Max accounts'), '', max),
          isAdmin() && setting(t('Storage per account'), '', withUnit(quota, 'GB')), isAdmin() && setting(t('Total storage'), '', withUnit(storage, 'GB')))),
      h('div', { class: 'section-head' }, h('div', {}, h('h2', {}, t('Features')), h('p', {}, t('Turned off features disappear from the menu, and their API answers with 403. Data is kept.')))),
      features.node, bar),
    isAdmin() && a.status === 'active' && dangerZone(
      !a.sending_paused && setting(t('Pause sending'), t('Queued mail waits, new mail is refused. Receiving goes on.'), btn(t('Pause sending'), 'warn', pause, { icon: 'pause' })),
      setting(t('Suspend app'), t('API keys and accounts stop working at once.'), btn(t('Suspend app'), 'danger', suspend, { icon: 'power' }))),
  )
}
`
