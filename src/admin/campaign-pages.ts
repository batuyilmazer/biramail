// Console pages for campaigns (broadcasts, contacts, segments, topics, signup forms) and
// stored templates. Mail previews render in a sandboxed frame (/console/preview) with its own CSP.

export const CAMPAIGN_PAGES_JS = String.raw`
const CONTACT_STATUSES = ['subscribed', 'pending', 'unsubscribed', 'bounced', 'complained']
const BROADCAST_STATUSES = [['', t('All')], ['draft', t('Drafts')], ['scheduled', t('Scheduled')], ['sending', t('Sending')], ['sent', t('Sent')], ['canceled', t('Canceled')]]

/** Shows rendered mail HTML in a sandboxed frame; scripts in the mail never run. */
function mailFrame(html) {
  const frame = h('iframe', { class: 'mail-frame', sandbox: 'allow-scripts', src: '/console/preview', title: t('Preview') })
  const onMessage = (e) => {
    if (e.source !== frame.contentWindow || e.data !== 'ready') return
    window.removeEventListener('message', onMessage)
    frame.contentWindow.postMessage(String(html || ''), '*')
  }
  window.addEventListener('message', onMessage)
  return frame
}
/** The preview column: how the mail looks in an inbox. load() returns { subject, html, text }. */
function previewPane(from, load, controls) {
  const head = h('div', { class: 'mail-head' }), body = h('div'), foot = h('div', { class: 'preview-foot' })
  const el = h('section', { class: 'card flush' }, sectionHead(t('Preview'), '', controls), head, body, foot)
  let run = 0
  el.refresh = async () => {
    const mine = ++run
    try {
      const r = await load()
      if (mine !== run) return
      head.hidden = false
      head.replaceChildren(h('strong', {}, r.subject || t('(no subject)')), h('small', { class: 'muted' }, from()))
      body.replaceChildren(mailFrame(r.html))
      foot.hidden = !r.text
      foot.replaceChildren(h('details', {}, h('summary', {}, t('Plain text version')), h('pre', {}, r.text || '')))
    } catch (err) {
      if (mine !== run || err.name === 'AbortError') return
      head.hidden = foot.hidden = true
      body.replaceChildren(nothing(t('No preview yet'), err.message))
    }
  }
  return el
}
/** Buttons that write a variable at the cursor. */
const insertBar = (target, names) => h('div', { class: 'insert' }, t('Insert:'), names.map((n) => btn('{{' + n + '}}', '', () => {
  target.setRangeText('{{' + n + '}}', target.selectionStart, target.selectionEnd, 'end')
  target.focus(); target.dispatchEvent(new Event('input', { bubbles: true }))
}, { small: true })))

// ---------------------------------------------------------------- broadcasts

async function pageBroadcasts(a) {
  const [{ data }, stats] = await Promise.all([appApi(a.id, 'GET', '/broadcasts'), appApi(a.id, 'GET', '/contacts/stats')])
  const add = () => broadcastDialog(a)
  const samples = [[t('Create and send'), [
    ['cURL', curl('POST', '/v1/broadcasts', { name: 'December news', from: a.name + ' <news@' + a.mail_domain + '>', subject: 'Hello {{first_name|there}}', markdown: '# News\n\nWhat is new this month.' }) + '\n\n' + curl('POST', '/v1/broadcasts/<id>/send', {})],
    ['TypeScript', sdkCode("const { broadcast } = await mail.broadcasts.create({\n  name: 'December news',\n  from: '" + a.name + ' <news@' + a.mail_domain + ">',\n  subject: 'Hello {{first_name|there}}',\n  markdown: '# News\\n\\nWhat is new this month.',\n})\nawait mail.broadcasts.send(broadcast.id)")]]]]
  const actions = [apiButton(t('Broadcasts with the API'), samples), btn(t('New broadcast'), 'primary', add, { icon: 'plus' })]
  if (!data.length) {
    const step = (done, n, title, text, action) => h('li', { class: done ? 'done' : '' }, h('span', { class: 'step-no plain ' + (done ? 'done' : '') }, done ? icon('check', 13) : n), h('div', {}, h('strong', {}, title), h('small', {}, text)), action)
    return render(pageHead(t('Broadcasts'), { text: t('One mail to many subscribers: newsletters, announcements, campaigns.'), actions: actions[0] }),
      h('section', { class: 'card flush' }, sectionHead(t('Send your first broadcast'), t('Three steps, the middle one is optional.')),
        h('ol', { class: 'todo' },
          step(stats.subscribed > 0, 1, t('Add people'), stats.subscribed > 0 ? tf('{n} subscribers', { n: number(stats.subscribed) }) : t('One by one, from a CSV file, with a signup form or the API'), btn(t('Contacts'), stats.subscribed > 0 ? '' : 'primary', null, { href: appPath(a, 'audience') + '?tab=contacts', small: true })),
          step(false, 2, t('Choose a part of them (optional)'), t('A segment such as “pro customers”; without one everybody gets the mail'), btn(t('Segments'), '', null, { href: appPath(a, 'audience') + '?tab=segments', small: true })),
          step(false, 3, t('Write, check and send'), t('See the preview, send yourself a test, then send now or later'), btn(t('New broadcast'), stats.subscribed > 0 ? 'primary' : '', add, { small: true })))))
  }
  const date = (b) => b.status === 'scheduled' ? [t('Goes out '), when(b.scheduled_at)] : b.completed_at ? when(b.completed_at) : [h('span', { class: 'muted' }, t('Edited ')), when(b.updated_at)]
  const used = BROADCAST_STATUSES.filter(([s]) => !s || data.some((b) => b.status === s))
  let status = ''
  const rows = data.map((b) => { const row = tr([mainCell(b.name, b.subject === b.name ? '' : b.subject || (b.template ? t('template: ') + b.template : ''), appPath(a, 'broadcasts', b.id)), statusBadge(b.status), b.recipient_count ? number(b.recipient_count) : h('span', { class: 'muted' }, '–'), h('span', {}, date(b)), rowActions(icon('right'))], appPath(a, 'broadcasts', b.id)); row.dataset.status = b.status; return row })
  render(pageHead(t('Broadcasts'), { text: t('One mail to many subscribers: newsletters, announcements, campaigns.'), actions }),
    h('div', { class: 'card list' },
      used.length > 2 && toolbar(segmented(t('Status'), '', used, (v) => { status = v; for (const r of rows) r.hidden = Boolean(status && r.dataset.status !== status) })),
      table([t('Broadcast'), t('Status'), [t('Recipients'), 'num'], t('Date'), ''], rows)))
}

function broadcastDialog(a) {
  const subject = h('input', { required: true, placeholder: t('E.g. What is new in December') })
  const from = h('input', { required: true, value: a.name + ' <news@' + a.mail_domain + '>' })
  formDialog(t('New broadcast'), { action: t('Start writing'), text: t('This creates a draft. Nothing is sent yet.'), body: [field(t('Subject'), subject, t('You can change it later.')), field(t('From'), from)], onsubmit: async () => {
    const r = await appApi(a.id, 'POST', '/broadcasts', { name: subject.value.trim().slice(0, 200), from: from.value.trim(), subject: subject.value.trim(), markdown: t('Hello {{first_name|there}},') + '\n\n' })
    return () => { location.hash = appPath(a, 'broadcasts', r.broadcast.id) }
  } })
}

async function pageBroadcast(a, id) {
  const path = '/broadcasts/' + id
  const [{ broadcast: b }, { data: topics }, { data: segments }, { templates }] = await Promise.all([
    appApi(a.id, 'GET', path), appApi(a.id, 'GET', '/topics'), appApi(a.id, 'GET', '/segments'),
    a.features.templates !== false ? appApi(a.id, 'GET', '/templates') : { templates: [] },
  ])
  const remove = () => confirmDialog(t('Delete broadcast'), tf('{name} and its statistics will be deleted.', { name: b.name }), t('Delete broadcast'), async () => { await appApi(a.id, 'DELETE', path); toast(t('Broadcast deleted')); leaving = null; dirtySettings = ''; location.hash = appPath(a, 'broadcasts') })
  const duplicate = async () => {
    const copy = { name: tf('{name} (copy)', { name: b.name }).slice(0, 200), from: b.from, reply_to: b.reply_to, preview_text: b.preview_text, segment_id: b.segment_id, topic_id: b.topic_id }
    if (b.subject) copy.subject = b.subject
    for (const k of ['markdown', 'html', 'template']) if (b[k]) copy[k] = b[k]
    const r = await appApi(a.id, 'POST', '/broadcasts', copy)
    toast(t('Copied as a draft')); location.hash = appPath(a, 'broadcasts', r.broadcast.id)
  }
  const names = { segment: segments.find((s) => s.id === b.segment_id)?.name || t('Everyone'), topic: topics.find((x) => x.id === b.topic_id)?.name }
  if (b.status === 'draft' || b.status === 'scheduled') return broadcastEditor(a, b, { path, topics, segments, templates, remove })
  return broadcastReport(a, b, { path, names, remove, duplicate })
}

/** A sent or running broadcast: results first, then what was sent. */
async function broadcastReport(a, b, { path, names, remove, duplicate }) {
  const s = b.recipients || {}, en = b.engagement || {}
  const preview = previewPane(() => b.from, () => appApi(a.id, 'POST', path + '/preview', {}, true))
  const rate = (label, n) => lead(metric(label, percent(n ?? 0, s.sent), tf('{n} people', { n: number(n) })))
  const off = (x) => x === false
  const line = (k, v) => v ? [h('dt', {}, k), h('dd', {}, v)] : []
  render(
    pageHead(b.name, { back: [t('Broadcasts'), appPath(a, 'broadcasts')], badge: statusBadge(b.status), text: b.subject, actions: [
      b.status !== 'sending' && btn(t('Delete'), 'ghost', remove, { icon: 'trash' }), btn(t('Duplicate'), '', duplicate, { icon: 'copy' }),
      b.status === 'sending' && btn(t('Stop sending'), 'danger', () => confirmDialog(t('Stop sending'), t('People who have not been reached yet will not get it. Mail already on its way is still delivered.'), t('Stop sending'), async () => { await appApi(a.id, 'POST', path + '/cancel'); reload() }), { icon: 'ban' })] }),
    b.status === 'sending' && h('section', { class: 'card' }, meter(t('Sent so far'), (s.sent ?? 0) + (s.skipped ?? 0) + (s.failed ?? 0), b.recipient_count)),
    metrics(lead(metric(t('Recipients'), number(b.recipient_count), b.completed_at ? fmtTime(b.completed_at) : '')), rate(t('Delivered'), en.delivered),
      off(b.tracking?.opens) ? lead(metric(t('Opened'), '–', t('Tracking is off'))) : rate(t('Opened'), en.opened), off(b.tracking?.clicks) ? lead(metric(t('Clicked'), '–', t('Tracking is off'))) : rate(t('Clicked'), en.clicked)),
    h('div', { class: 'cols even' }, preview,
      h('div', { class: 'stack' },
        h('section', { class: 'card stack' }, sectionHead(t('Not reached or left')), h('dl', { class: 'kv spread' }, line(t('Bounced'), number(en.bounced)), line(t('Left the list'), number(en.unsubscribed)), line(t('Marked as spam'), number(en.complained)), line(t('Skipped'), number((s.skipped ?? 0) + (s.failed ?? 0))), line(t('Waiting'), number(s.pending)))),
        h('section', { class: 'card stack' }, sectionHead(t('Details')), h('dl', { class: 'kv' }, line(t('From'), b.from), line(t('Audience'), names.segment), line(t('Topic'), names.topic), line(t('Started'), fmtTime(b.started_at)), line(t('Finished'), fmtTime(b.completed_at || b.canceled_at)), line('ID', copyable(b.id)))))))
  await preview.refresh()
}

/** Called when the page is left, so the last keystrokes of a draft are saved. */
let leaving = null

async function broadcastEditor(a, b, { path, topics, segments, templates, remove }) {
  const scheduled = b.status === 'scheduled'
  const own = templates.filter((x) => x.type === 'custom')
  let kind = b.template ? 'template' : b.html !== undefined ? 'html' : 'markdown'
  const f = {
    name: h('input', { value: b.name, required: true, maxlength: 200 }),
    from: h('input', { value: b.from, required: true }),
    reply: h('input', { value: (b.reply_to || []).join(', '), placeholder: 'destek@example.com' }),
    subject: h('input', { value: b.subject || '' }),
    preview: h('input', { value: b.preview_text || '', maxlength: 300 }),
    text: h('textarea', { rows: 16, class: 'mono', 'aria-label': t('Content') }, b.markdown || b.html || ''),
    template: select(own.map((x) => [x.name, x.name]), b.template, { 'aria-label': t('Template') }),
    segment: select([['', t('Everyone')], ...segments.map((s) => [s.id, s.name + (s.contact_count === undefined ? '' : ' (' + number(s.contact_count) + ')')])], b.segment_id || ''),
    topic: select([['', t('No topic')], ...topics.map((x) => [x.id, x.name])], b.topic_id || ''),
  }
  const insert = insertBar(f.text, ['first_name|' + t('there'), 'last_name', 'email', 'unsubscribe_url'])
  const showKind = () => { f.text.hidden = insert.hidden = kind === 'template'; f.template.hidden = kind !== 'template' }
  showKind()
  const reach = h('p', { class: 'reach' }, ' ')
  const state = h('span', { class: 'muted small', role: 'status' }, scheduled ? '' : t('Draft saved'))
  const asContact = h('input', { type: 'email', placeholder: t('Show as contact…'), 'aria-label': t('Show as contact…') })
  let audience = null
  const showAudience = async () => {
    audience = await appApi(a.id, 'GET', path + '/audience', undefined, true)
    reach.replaceChildren(icon('accounts', 16), h('span', {}, h('strong', {}, tf('{n} people', { n: number(audience.count) })), ' ', t('will get this mail.')))
  }
  const preview = previewPane(() => f.from.value, () => appApi(a.id, 'POST', path + '/preview', asContact.value.trim() ? { email: asContact.value.trim() } : {}, true), h('div', { class: 'as-contact' }, asContact))
  asContact.onchange = () => preview.refresh()

  const body = () => ({ name: f.name.value.trim(), from: f.from.value.trim(), reply_to: lines(f.reply.value), subject: f.subject.value.trim() || null, preview_text: f.preview.value.trim() || null,
    segment_id: f.segment.value || null, topic_id: f.topic.value || null, ...(kind === 'template' ? { template: f.template.value } : { [kind]: f.text.value }) })
  let changed = false
  const save = async () => {
    changed = false
    state.className = 'muted small'; state.textContent = t('Saving…')
    try { await appApi(a.id, 'PATCH', path, body(), true) } catch (err) {
      if (err.name !== 'AbortError') { changed = true; state.className = 'error small'; state.textContent = t('Not saved: ') + err.message }
      throw err
    }
    if (!changed) { state.textContent = scheduled ? t('Saved') : t('Draft saved'); bar.hidden = true; dirtySettings = '' }
    await Promise.all([showAudience(), preview.refresh()])
  }
  // Drafts save themselves; a scheduled broadcast could go out half-written, so it asks.
  const auto = debounce(() => { if (changed && f.text.isConnected) save().catch(() => {}) }, 900)
  const edited = () => { changed = true; if (scheduled) { bar.hidden = false; dirtySettings = location.hash } else { state.className = 'muted small'; state.textContent = t('Editing…'); auto() } }
  const bar = h('div', { class: 'savebar', hidden: true }, h('span', {}, t('This broadcast is scheduled; changes apply once you save them.')), h('div', { class: 'actions' }, btn(t('Discard'), '', () => { dirtySettings = ''; reload() }), btn(t('Save changes'), 'primary', () => save().then(() => toast(t('Saved'))))))
  if (!scheduled) leaving = () => { if (changed) appApi(a.id, 'PATCH', path, body(), true).catch(() => {}) }
  const settled = async () => { if (changed) await save() }

  const test = () => {
    const to = h('input', { required: true, placeholder: 'ben@example.com' })
    formDialog(t('Send a test'), { action: t('Send test'), text: t('The subject starts with [Test]. Subscribers get nothing.'), body: field(t('Addresses'), to, t('Up to 5, separated by commas')), onsubmit: async () => {
      await settled()
      await appApi(a.id, 'POST', path + '/test', { to: lines(to.value) })
      return () => toast(t('Test sent'))
    } })
  }
  const review = async () => {
    try { await settled(); await showAudience() } catch (err) { toast(t('Not saved: ') + err.message, true); return }
    const now = h('input', { type: 'radio', name: 'when', value: 'now', checked: !b.scheduled_at })
    const later = h('input', { type: 'radio', name: 'when', value: 'later', checked: Boolean(b.scheduled_at) })
    const at = h('input', { type: 'datetime-local', value: toLocalInput(b.scheduled_at || new Date(Date.now() + 3600000).toISOString()), 'aria-label': t('Time') })
    const n = audience.count
    const days = audience.daily_share > 0 ? Math.ceil(n / audience.daily_share) : 0
    const sync = () => { at.hidden = !later.checked; go().textContent = later.checked ? t('Schedule') : tf('Send to {n} people', { n: number(n) }) }
    const line = (k, v) => v ? [h('dt', {}, k), h('dd', {}, v)] : []
    const box = formDialog(t('Check and send'), { action: t('Send'), body: [
      h('dl', { class: 'kv' }, line(t('To'), [f.segment.selectedOptions[0].textContent.replace(/ \(\d.*\)$/, ''), f.topic.value && ' · ' + f.topic.selectedOptions[0].textContent].filter(Boolean).join('')), line(t('Recipients'), tf('{n} people', { n: number(n) })), line(t('From'), f.from.value), line(t('Subject'), f.subject.value || t('from the template'))),
      n === 0 && callout('err', t('Nobody would get this mail'), t('Choose another audience or add subscribers first.')),
      n > 0 && audience.daily_share === 0 && callout('err', t('Broadcasts have no share of the daily limit'), t('Raise the broadcast share under Settings.')),
      days > 1 && callout('warn', tf('Sending takes about {n} days', { n: days }), tf('Broadcasts may use {n} mails a day of the app’s limit.', { n: number(audience.daily_share) })),
      h('label', { class: 'choice' }, now, h('span', {}, t('Send now'), h('small', { class: 'muted' }, t('Sending starts within a minute')))),
      h('label', { class: 'choice' }, later, h('span', {}, t('Send later'), h('small', { class: 'muted' }, t('At most 30 days ahead')), at))], onsubmit: async () => {
      if (later.checked && !at.value) throw new Error(t('Pick a time'))
      await appApi(a.id, 'POST', path + '/send', later.checked ? { scheduled_at: new Date(at.value).toISOString() } : {})
      const planned = later.checked
      return () => { toast(planned ? t('Broadcast scheduled') : t('Sending starts within a minute')); reload() }
    } })
    const go = () => box.querySelector('.dlg-foot button:last-child')
    go().disabled = n === 0 || audience.daily_share === 0
    now.onchange = later.onchange = sync; sync()
  }
  const unschedule = () => confirmDialog(t('Cancel broadcast'), t('It will not be sent. You can duplicate it to start again.'), t('Cancel broadcast'), async () => { await appApi(a.id, 'POST', path + '/cancel'); toast(t('Broadcast canceled')); reload() })
  const step = (n, title, text, ...content) => h('section', { class: 'card stack' }, h('div', { class: 'numbered' }, h('span', { class: 'step-no plain' }, n), h('div', {}, h('h2', {}, title), text && h('p', { class: 'muted small' }, text))), content)

  render(
    pageHead(b.name, { back: [t('Broadcasts'), appPath(a, 'broadcasts')], badge: statusBadge(b.status), text: state, actions: [
      iconBtn('trash', t('Delete broadcast'), remove, 'danger'), btn(t('Send test'), '', test),
      scheduled ? btn(t('Cancel broadcast'), 'danger', unschedule) : '',
      btn(scheduled ? t('Change time') : t('Check and send'), 'primary', review, { icon: scheduled ? 'clock' : 'outbound' })] }),
    scheduled && callout('info', t('Goes out ') + fmtTime(b.scheduled_at), t('Until then you can still change it.')),
    h('div', { class: 'composer' },
      h('div', { class: 'stack', oninput: edited },
        step(1, t('Who gets it'), '', h('div', { class: 'fields' }, field(t('Audience'), f.segment, segments.length ? '' : t('Create segments under Audience to choose a part.')), field(t('Topic'), f.topic, t('With a topic, only people who follow it get the mail.'))), reach),
        step(2, t('Sender and subject'), '', h('div', { class: 'fields' }, field(t('Subject'), f.subject, kind === 'template' ? t('Empty: the template’s subject') : '', 'wide'), field(t('Preview text'), f.preview, t('Shown after the subject in the inbox'), 'wide'), field(t('From'), f.from), field(t('Reply-To'), f.reply, t('Empty: replies go to the sender'))),
          h('details', {}, h('summary', { class: 'muted small' }, t('Internal name')), h('div', { class: 'more' }, field(t('Name'), f.name, t('Only you see it.'))))),
        step(3, t('Content'), t('An unsubscribe link is added at the end of every mail.'), segmented(t('Format'), kind, [['markdown', 'Markdown'], ['html', 'HTML'], ...(own.length || kind === 'template' ? [['template', t('Template')]] : [])], (v) => { kind = v; showKind(); edited() }), insert, f.text, f.template)),
      h('div', { class: 'side' }, preview)),
    bar)
  await Promise.all([preview.refresh(), showAudience().catch(() => {})])
}

// ---------------------------------------------------------------- audience

const AUDIENCE_TABS = [['contacts', t('Contacts')], ['segments', t('Segments')], ['topics', t('Topics')], ['forms', t('Signup forms')]]

async function pageAudience(a, params) {
  const tab = AUDIENCE_TABS.find((x) => x[0] === params.get('tab'))?.[0] || 'contacts'
  const page = await { contacts: audienceContacts, segments: audienceSegments, topics: audienceTopics, forms: audienceForms }[tab](a, params)
  render(
    pageHead(t('Audience'), { text: { contacts: t('The people your broadcasts go to.'), segments: t('Parts of your audience, by rule or by hand. A broadcast can go to one of them.'), topics: t('What people can follow or leave. They choose it on their preferences page.'), forms: t('Pages and embeddable forms people subscribe with. Everyone confirms by email first.') }[tab], actions: page.actions }),
    tabs(AUDIENCE_TABS.map(([k, label]) => [k, label, appPath(a, 'audience') + '?tab=' + k]), tab), page.content)
}

const contactName = (c) => [c.first_name, c.last_name].filter(Boolean).join(' ')
const SOURCES = { api: 'API', import: t('CSV file'), form: t('Signup form') }

async function audienceContacts(a, params) {
  const [stats, { data: segments }, { data: topics }] = await Promise.all([appApi(a.id, 'GET', '/contacts/stats'), appApi(a.id, 'GET', '/segments'), appApi(a.id, 'GET', '/topics')])
  const f = { tab: 'contacts', search: params.get('search') || '', status: params.get('status') || '', segment: params.get('segment') || '' }
  const add = () => contactDialog(a, { segments, topics })
  const importCsv = () => {
    const file = h('input', { type: 'file', accept: '.csv,text/csv', required: true })
    const result = h('div')
    formDialog(t('Import contacts'), { action: t('Import'), text: t('People already in the list are updated, not added twice.'), body: [field(t('CSV file'), file),
      h('div', { class: 'field' }, h('span', {}, t('Columns')), h('p', { class: 'muted small' }, t('email is required; first_name, last_name, language and unsubscribed are optional. Every other column becomes a property you can use in segments and mails.')), codeBlock(t('Example'), 'email,first_name,plan\nayse@example.com,Ayşe,pro')), result], onsubmit: async () => {
      const r = await (await apiRaw('POST', '/apps/' + a.id + '/v1/contacts/import', await file.files[0].text(), 'text/csv')).json()
      return () => {
        reload()
        const text = tf('{created} added, {updated} updated, {skipped} skipped.', r)
        if (r.errors.length) setTimeout(() => modal(t('Import finished with errors'), [h('p', {}, text), h('pre', {}, r.errors.map((x) => tf('Row {n}', { n: x.row }) + ': ' + x.message).join('\n'))]), 600)
        else toast(text)
      }
    } })
  }
  const samples = [[t('Add a contact'), [
    ['cURL', curl('POST', '/v1/contacts', { email: 'ayse@example.com', first_name: 'Ayşe', properties: { plan: 'pro' } })],
    ['TypeScript', sdkCode("await mail.contacts.create({\n  email: 'ayse@example.com',\n  firstName: 'Ayşe',\n  properties: { plan: 'pro' },\n})")]]],
  [t('Someone left'), [
    ['cURL', curl('PATCH', '/v1/contacts/ayse@example.com', { unsubscribed: true })],
    ['TypeScript', sdkCode("await mail.contacts.update('ayse@example.com', { unsubscribed: true })")]]]]
  const api = apiButton(t('Contacts with the API'), samples)
  if (!stats.total) return { actions: api, content: h('div', { class: 'card' }, empty('audience', t('Add the first people'), t('Import a CSV file, add someone by hand, or let your app add people with the API.'), btn(t('Import CSV'), 'primary', importCsv, { icon: 'upload' }), btn(t('Add contact'), '', add, { icon: 'plus' }), btn(t('Create a signup form'), 'ghost', null, { href: appPath(a, 'audience') + '?tab=forms' }))) }

  const base = appPath(a, 'audience')
  const change = () => { keepQuery(base, f); searchField.hidden = Boolean(f.segment); return list.refresh() }
  const searchField = searchBox(f.search, t('Email or name'), (v) => { f.search = v; change() })
  searchField.hidden = Boolean(f.segment)
  const list = remoteList([t('Contact'), t('Status'), t('Source'), t('Added'), ''], [searchField,
    filterSelect(t('Status'), f.status, [['', t('All')], ...CONTACT_STATUSES.map((s) => [s, t(s)])], (v) => { f.status = v; change() }),
    segments.length > 0 && filterSelect(t('Segment'), f.segment, [['', t('All')], ...segments.map((s) => [s.id, s.name])], (v) => { f.segment = v; change() })],
  async (cursor) => {
    const r = await appApi(a.id, 'GET', f.segment ? '/segments/' + f.segment + '/contacts' + qs({ limit: 50, status: f.status, cursor }) : '/contacts' + qs({ limit: 50, search: f.search, status: f.status, cursor }))
    return { next: r.next_cursor, rows: r.data.map((c) => {
      const open = () => contactDialog(a, { segments, topics }, c)
      const row = tr([h('div', { class: 'main-cell' }, h('button', { type: 'button', class: 'plain-link', onclick: open }, c.email), contactName(c) && h('small', {}, contactName(c))), statusBadge(c.status), SOURCES[c.source] || c.source, when(c.created_at),
        rowActions(iconBtn('edit', t('Edit'), open), iconBtn('trash', t('Delete'), () => confirmDialog(t('Delete contact'), tf('{name} and their preferences will be deleted. To only stop the mails, unsubscribe them instead.', { name: c.email }), t('Delete'), async () => { await appApi(a.id, 'DELETE', '/contacts/' + c.id); toast(t('Contact deleted')); reload() }), 'danger'))])
      row.classList.add('click')
      row.addEventListener('click', (e) => { if (!e.target.closest('button,a')) open() })
      return row
    }) }
  })
  await list.refresh()
  const recent = stats.last_30_days
  return { actions: [api, btn(t('Export CSV'), '', () => download('/apps/' + a.id + '/v1/contacts/export?format=csv', 'contacts.csv').catch((e) => toast(e.message, true)), { icon: 'download' }), btn(t('Import CSV'), '', importCsv, { icon: 'upload' }), btn(t('Add contact'), 'primary', add, { icon: 'plus' })],
    content: [metrics(lead(metric(t('Subscribers'), number(stats.subscribed), tf('of {n}', { n: number(stats.total) }))), lead(metric(t('Last 30 days'), '+' + number(recent.created), tf('{n} left', { n: number(recent.unsubscribed) }))), metric(t('Waiting to confirm'), number(stats.pending)), metric(t('Left the list'), number(stats.unsubscribed)), metric(t('Unreachable or complained'), number(stats.bounced + stats.complained))), list] }
}

async function contactDialog(a, { segments, topics }, c) {
  const email = h('input', { type: 'email', placeholder: 'ayse@example.com', required: true, disabled: Boolean(c), value: c?.email || '' })
  const first = h('input', { value: c?.first_name || '' }), last = h('input', { value: c?.last_name || '' })
  const canSwitch = !c || ['subscribed', 'unsubscribed'].includes(c.status)
  const subscribed = switchInput(c ? c.status === 'subscribed' : true, { disabled: !canSwitch })
  const confirmFirst = h('input', { type: 'checkbox' })
  const segment = select([['', t('none')], ...segments.map((s) => [s.id, s.name])], '')
  const follows = c && topics.length ? (await appApi(a.id, 'GET', '/contacts/' + c.id + '/topics')).data : []
  const topicBoxes = follows.map((x) => { const b = h('input', { type: 'checkbox', value: x.id }); b.checked = x.subscribed; return [b, x] })
  const props = h('div')
  const addProp = (k, v) => {
    const key = h('input', { value: k || '', placeholder: 'plan', 'aria-label': t('Property'), pattern: '[A-Za-z0-9_]+' }), value = h('input', { value: v ?? '', placeholder: 'pro', 'aria-label': t('Value') })
    const row = h('div', { class: 'condition two' }, key, value, iconBtn('x', t('Remove'), () => row.remove()))
    row.read = () => [key.value.trim(), value.value]
    props.append(row)
  }
  const old = c?.properties || {}
  for (const [k, v] of Object.entries(old)) addProp(k, typeof v === 'object' ? JSON.stringify(v) : v)
  const readProps = () => {
    const now = Object.fromEntries([...props.children].map((r) => r.read()).filter(([k]) => k))
    const diff = {}
    for (const [k, v] of Object.entries(now)) if (!(k in old) || (typeof old[k] === 'object' ? JSON.stringify(old[k]) : String(old[k])) !== v) diff[k] = v
    for (const k of Object.keys(old)) if (!(k in now)) diff[k] = null
    return diff
  }
  formDialog(c ? t('Edit contact') : t('Add contact'), { action: c ? t('Save') : t('Add contact'), body: [
    field(t('Email'), email),
    h('div', { class: 'fields' }, field(t('First name'), first), field(t('Last name'), last)),
    c ? h('div', { class: 'choice-line' }, setting(t('Gets broadcasts'), canSwitch ? '' : t(c.status), subscribed)) : check(confirmFirst, t('Ask them to confirm by email'), t('They count as subscribers only after they press the link.')),
    !c && segments.some((s) => !s.filter) && field(t('Segment'), segment),
    topicBoxes.length > 0 && h('div', { class: 'field' }, h('span', {}, t('Topics')), topicBoxes.map(([b, x]) => check(b, x.name))),
    h('div', { class: 'field' }, h('span', {}, t('Properties')), h('small', {}, t('Free details for segments and mails, for example plan = pro.')), props, h('div', {}, btn(t('Add property'), '', () => addProp(), { icon: 'plus', small: true })))], onsubmit: async () => {
    const properties = readProps()
    const body = { first_name: first.value.trim() || (c ? null : undefined), last_name: last.value.trim() || (c ? null : undefined), ...(Object.keys(properties).length ? { properties } : {}) }
    if (c) {
      if (canSwitch && subscribed.checked !== (c.status === 'subscribed')) body.unsubscribed = !subscribed.checked
      await appApi(a.id, 'PATCH', '/contacts/' + c.id, body)
      const moved = topicBoxes.filter(([b, x]) => b.checked !== x.subscribed).map(([b, x]) => ({ id: x.id, subscribed: b.checked }))
      if (moved.length) await appApi(a.id, 'PATCH', '/contacts/' + c.id + '/topics', { topics: moved })
    } else await appApi(a.id, 'POST', '/contacts', { email: email.value.trim(), ...body, ...(confirmFirst.checked ? { double_opt_in: true } : {}), ...(segment.value ? { segments: [segment.value] } : {}) })
    return () => { toast(c ? t('Saved') : confirmFirst.checked ? t('Confirmation email sent') : t('Contact added')); reload() }
  } })
}

// Segment filters in words. Values travel as text; the server compares numbers as numbers.
const SEGMENT_FIELDS = [['email', t('Email')], ['first_name', t('First name')], ['last_name', t('Last name')], ['language', t('Language')], ['status', t('Status')], ['source', t('Source')], ['created_at', t('Added on')], ['properties.', t('Property…'), 'plan']]
const TEXT_OPS = [['eq', t('is')], ['neq', t('is not')], ['contains', t('contains')], ['starts_with', t('starts with')], ['exists', t('is filled in')], ['not_exists', t('is empty')]]
const NUMBER_OPS = [['gt', t('greater than')], ['gte', t('at least')], ['lt', t('less than')], ['lte', t('at most')]]
const DATE_OPS = [['gte', t('on or after')], ['lt', t('before')]]
const SEGMENT_SPEC = { fields: SEGMENT_FIELDS, fallback: 'properties.', bare: ['exists', 'not_exists'],
  ops: (f) => f === 'created_at' ? DATE_OPS : f === 'properties.' ? [...TEXT_OPS, ...NUMBER_OPS] : ['status', 'language', 'source'].includes(f) ? TEXT_OPS.slice(0, 2) : TEXT_OPS,
  input: (f, v) => f === 'created_at' ? h('input', { type: 'date', required: true, value: String(v || '').slice(0, 10) })
    : f === 'status' ? select(CONTACT_STATUSES.map((s) => [s, t(s)]), v)
    : f === 'language' ? select([['tr', 'Türkçe'], ['en', 'English']], v)
    : f === 'source' ? select(Object.entries(SOURCES), v) : h('input', { value: v ?? '' }) }
const conditionText = (c) => {
  const f = c.field.startsWith('properties.') ? c.field.slice(11) : labelOf(SEGMENT_FIELDS, c.field)
  const op = labelOf([...(c.field === 'created_at' ? [['gt', t('after')], ...DATE_OPS, ['lte', t('until')]] : []), ...TEXT_OPS, ...NUMBER_OPS], c.op)
  return f + ' ' + op + (c.value === undefined ? '' : ' “' + (['status'].includes(c.field) ? t(String(c.value)) : c.value) + '”')
}
const filterText = (filter) => filter.conditions.map(conditionText).join(' ' + (filter.match === 'any' ? t('or') : t('and')) + ' ')

function segmentDialog(a, s) {
  const name = h('input', { required: true, placeholder: t('Pro customers'), value: s?.name || '' })
  const match = select([['all', t('all conditions')], ['any', t('any condition')]], s?.filter?.match || 'all', { 'aria-label': t('Match') })
  const conds = conditionList(SEGMENT_SPEC, s && !s.filter ? [] : (s?.filter?.conditions || [{ field: 'properties.' }]).map((c) => c.field.startsWith('properties.') ? { ...c, field: 'properties.', extra: c.field.slice(11) } : c))
  const rule = h('div', { class: 'field' }, h('div', { class: 'row' }, t('Everyone who matches'), h('div', {}, match)), conds.node)
  const byRule = h('input', { type: 'radio', name: 'kind', checked: !s || Boolean(s.filter), onchange: () => { rule.hidden = false } })
  const byHand = h('input', { type: 'radio', name: 'kind', checked: Boolean(s && !s.filter), onchange: () => { rule.hidden = true } })
  rule.hidden = byHand.checked
  const hint = (x) => h('small', { class: 'muted' }, x)
  formDialog(s ? t('Edit segment') : t('New segment'), { wide: true, action: s ? t('Save') : t('Create segment'), body: [field(t('Name'), name),
    h('div', { class: 'fields' }, h('label', { class: 'choice' }, byRule, h('span', {}, t('By rule'), hint(t('People join and leave by themselves')))), h('label', { class: 'choice' }, byHand, h('span', {}, t('By hand'), hint(t('Only the people you add'))))), rule], onsubmit: async () => {
    let filter = null
    if (byRule.checked) {
      const conditions = conds.read().map((c) => ({ field: c.field === 'properties.' ? 'properties.' + c.extra : c.field, op: c.op, ...('value' in c ? { value: c.value } : {}) }))
      if (!conditions.length) throw new Error(t('Add at least one condition.'))
      filter = { match: match.value, conditions }
    }
    const r = await appApi(a.id, s ? 'PATCH' : 'POST', '/segments' + (s ? '/' + s.id : ''), { name: name.value.trim(), filter })
    return () => { toast(tf('{name}: {n} people', { name: r.segment.name, n: number(r.segment.contact_count) })); reload() }
  } })
}

async function audienceSegments(a) {
  const { data } = await appApi(a.id, 'GET', '/segments')
  const add = () => segmentDialog(a)
  const addPeople = (s) => {
    const list = h('textarea', { rows: 6, required: true, placeholder: 'ayse@example.com' })
    formDialog(tf('Add people to {name}', { name: s.name }), { action: t('Add'), text: t('They must be in your contacts already.'), body: field(t('Email addresses'), list, t('One per line')), onsubmit: async () => {
      await appApi(a.id, 'POST', '/segments/' + s.id + '/contacts', { contacts: lines(list.value) })
      return () => { toast(t('Added')); reload() }
    } })
  }
  const samples = [[t('Create a segment'), [
    ['cURL', curl('POST', '/v1/segments', { name: 'Pro customers', filter: { match: 'all', conditions: [{ field: 'properties.plan', op: 'eq', value: 'pro' }] } })],
    ['TypeScript', sdkCode("await mail.segments.create({\n  name: 'Pro customers',\n  filter: { match: 'all', conditions: [{ field: 'properties.plan', op: 'eq', value: 'pro' }] },\n})")]]]]
  const people = (s) => appPath(a, 'audience') + '?tab=contacts&segment=' + s.id
  return { actions: [apiButton(t('Segments with the API'), samples), data.length > 0 && btn(t('New segment'), 'primary', add, { icon: 'plus' })],
    content: data.length
      ? localList([t('Segment'), [t('People'), 'num'], t('Created'), ''], data.map((s) => tr([mainCell(s.name, s.filter ? filterText(s.filter) : t('People added by hand'), people(s)), number(s.contact_count), when(s.created_at),
        rowActions(iconBtn('plus', t('Add people'), () => addPeople(s)), iconBtn('copy', t('Copy ID'), async () => { await navigator.clipboard.writeText(s.id); toast(t('Copied')) }), iconBtn('edit', t('Edit'), () => segmentDialog(a, s)),
          iconBtn('trash', t('Delete'), () => confirmDialog(t('Delete segment'), tf('{name} will be deleted. The people stay in your contacts.', { name: s.name }), t('Delete'), async () => { await appApi(a.id, 'DELETE', '/segments/' + s.id); toast(t('Segment deleted')); reload() }), 'danger'))], people(s))))
      : h('div', { class: 'card' }, empty('segments', t('Group your audience'), t('For example everyone whose plan is “pro”. New contacts that match join by themselves.'), btn(t('New segment'), 'primary', add, { icon: 'plus' }))) }
}

async function audienceTopics(a) {
  const { data } = await appApi(a.id, 'GET', '/topics')
  const dialog = (x) => {
    const name = h('input', { required: true, placeholder: t('Weekly newsletter'), value: x?.name || '' }), desc = h('input', { value: x?.description || '', placeholder: t('What people get and how often') })
    const visible = h('input', { type: 'checkbox', checked: x ? x.visible : true })
    const start = (value, title, text) => h('label', { class: 'choice' }, h('input', { type: 'radio', name: 'start', value, checked: (x?.default_subscription || 'opt_in') === value }), h('span', {}, title, h('small', { class: 'muted' }, text)))
    const box = formDialog(x ? t('Edit topic') : t('New topic'), { action: x ? t('Save') : t('Create topic'), body: [field(t('Name'), name), field(t('Description'), desc), h('div', { class: 'field' }, h('span', {}, t('Who follows it at first?')), start('opt_in', t('Everyone'), t('until they leave')), start('opt_out', t('Nobody'), t('people join it themselves'))), check(visible, t('Show on the preferences page'))], onsubmit: async () => {
      await appApi(a.id, x ? 'PATCH' : 'POST', '/topics' + (x ? '/' + x.id : ''), { name: name.value.trim(), description: desc.value.trim() || null, default_subscription: box.querySelector('[name=start]:checked').value, visible: visible.checked })
      return () => { toast(t('Saved')); reload() }
    } })
  }
  const samples = [[t('Create a topic'), [
    ['cURL', curl('POST', '/v1/topics', { name: 'Product updates', default_subscription: 'opt_in' })],
    ['TypeScript', sdkCode("await mail.topics.create({ name: 'Product updates', default_subscription: 'opt_in' })")]]]]
  return { actions: [apiButton(t('Topics with the API'), samples), data.length > 0 && btn(t('New topic'), 'primary', () => dialog(), { icon: 'plus' })],
    content: data.length
      ? localList([t('Topic'), t('Followers at first'), t('Preferences page'), ''], data.map((x) => tr([mainCell(x.name, x.description), x.default_subscription === 'opt_in' ? t('Everyone') : t('Nobody'), x.visible ? badge('visible', 'ok') : badge('hidden'),
        rowActions(iconBtn('copy', t('Copy ID'), async () => { await navigator.clipboard.writeText(x.id); toast(t('Copied')) }), iconBtn('edit', t('Edit'), () => dialog(x)), iconBtn('trash', t('Delete'), () => confirmDialog(t('Delete topic'), tf('{name} and who follows it will be deleted.', { name: x.name }), t('Delete'), async () => { await appApi(a.id, 'DELETE', '/topics/' + x.id); toast(t('Topic deleted')); reload() }), 'danger'))])))
      : h('div', { class: 'card' }, empty('topics', t('Let people choose what they get'), t('With topics such as “Weekly newsletter” and “Product updates”, someone can leave one without leaving everything.'), btn(t('New topic'), 'primary', () => dialog(), { icon: 'plus' }))) }
}

async function audienceForms(a) {
  const [{ data }, { data: topics }, { data: segments }] = await Promise.all([appApi(a.id, 'GET', '/forms'), appApi(a.id, 'GET', '/topics'), appApi(a.id, 'GET', '/segments')])
  const dialog = (x) => {
    const name = h('input', { required: true, placeholder: t('Website footer'), value: x?.name || '' }), title = h('input', { value: x?.title || '', placeholder: tf('Subscribe to {app}', { app: a.name }) })
    const askName = h('input', { type: 'checkbox', checked: x?.ask_name })
    const boxes = topics.map((tp) => { const b = h('input', { type: 'checkbox', value: tp.id }); b.checked = (x?.topic_ids || []).includes(tp.id); return check(b, tp.name) })
    const seg = select([['', t('none')], ...segments.map((s) => [s.id, s.name])], x?.segment_id || '')
    const lang = select([['', t('install default')], ['tr', 'Türkçe'], ['en', 'English']], x?.language || '')
    formDialog(x ? t('Edit signup form') : t('New signup form'), { action: x ? t('Save') : t('Create form'), body: [field(t('Name'), name, t('Only you see it.')), field(t('Title'), title, t('Shown above the form')), check(askName, t('Ask for a name')),
      topics.length > 0 && h('div', { class: 'field' }, h('span', {}, t('Topics they follow')), boxes), h('div', { class: 'fields' }, segments.length > 0 && field(t('Add to segment'), seg), field(t('Language'), lang))], onsubmit: async () => {
      await appApi(a.id, x ? 'PATCH' : 'POST', '/forms' + (x ? '/' + x.id : ''), { name: name.value.trim(), title: title.value.trim() || (x ? null : undefined), ask_name: askName.checked, topic_ids: boxes.map((l) => l.querySelector('input')).filter((b) => b.checked).map((b) => b.value), segment_id: seg.value || null, language: lang.value || null })
      return () => { toast(t('Saved')); reload() }
    } })
  }
  const embed = (x) => modal(x.name, [h('div', { class: 'field' }, h('span', {}, t('Link to the page')), codeBlock('URL', x.url)), h('div', { class: 'field' }, h('span', {}, t('Form for your own site')), codeBlock('HTML', x.embed_html))], { wide: true })
  return { actions: data.length > 0 && btn(t('New signup form'), 'primary', () => dialog(), { icon: 'plus' }),
    content: data.length
      ? localList([t('Signup form'), t('Status'), t('Created'), ''], data.map((x) => tr([mainCell(x.name, x.title), x.enabled ? badge('on', 'ok') : badge('off'), when(x.created_at),
        rowActions(btn(t('Embed'), '', () => embed(x), { small: true, icon: 'code' }), iconLink('external', t('Open the page'), x.url, true), iconBtn(x.enabled ? 'pause' : 'play', x.enabled ? t('Turn off') : t('Turn on'), async () => { await appApi(a.id, 'PATCH', '/forms/' + x.id, { enabled: !x.enabled }); reload() }), iconBtn('edit', t('Edit'), () => dialog(x)),
          iconBtn('trash', t('Delete'), () => confirmDialog(t('Delete signup form'), tf('{name} stops working on every site that uses it.', { name: x.name }), t('Delete'), async () => { await appApi(a.id, 'DELETE', '/forms/' + x.id); toast(t('Signup form deleted')); reload() }), 'danger'))])))
      : h('div', { class: 'card' }, empty('forms', t('Collect subscribers on your site'), t('You get a ready page and HTML to paste into your site. No code or script needed.'), btn(t('New signup form'), 'primary', () => dialog(), { icon: 'plus' }))) }
}

// ---------------------------------------------------------------- templates

/** A stand-in value for a built-in template's variable, so the preview renders. */
const sampleValue = (name) => /minutes/.test(name) ? 15 : /url|link/.test(name) ? 'https://example.com' : /code/.test(name) ? '123456' : /label/.test(name) ? t('Start') : /items|details/.test(name) ? [] : /total/.test(name) ? '249,90 TL' : /order/.test(name) ? '1042' : /title/.test(name) ? t('An example title') : /message|intro/.test(name) ? t('An example text.') : /time|date/.test(name) ? fmtTime(new Date().toISOString()) : 'Ayşe'
const variableName = (v) => typeof v === 'string' ? v : v.name

async function pageTemplates(a) {
  const { templates } = await appApi(a.id, 'GET', '/templates')
  const own = templates.filter((x) => x.type === 'custom'), builtin = templates.filter((x) => x.type === 'builtin')
  const href = (x) => appPath(a, 'templates', encodeURIComponent(x.name))
  const vars = (x) => h('div', { class: 'tags' }, (x.variables || []).map((v) => h('code', { class: 'tag', title: v.required ? t('required') : '' }, variableName(v) + (v.required ? '*' : ''))))
  const create = (kind) => btn(t('New template'), kind, null, { href: appPath(a, 'templates', 'new'), icon: 'plus' })
  const samples = [[t('Send a template'), [
    ['cURL', curl('POST', '/v1/emails', { from: 'noreply@' + a.mail_domain, to: 'ayse@example.com', template: 'verification_code', variables: { code: '123456' } })],
    ['TypeScript', sdkCode("await mail.emails.send({\n  from: 'noreply@" + a.mail_domain + "',\n  to: 'ayse@example.com',\n  template: 'verification_code',\n  variables: { code: '123456' },\n})")]]]]
  render(
    pageHead(t('Templates'), { text: t('Mail your code sends by name, with its own values filled in. Broadcasts can use yours as well.'), actions: [apiButton(t('Templates with the API'), samples), create('primary')] }),
    h('section', { class: 'card flush' }, sectionHead(t('Your templates')), own.length
      ? table([t('Template'), t('Variables'), t('Languages'), t('Updated')], own.map((x) => tr([mainCell(x.name, x.description, href(x)), vars(x), x.languages.join(', ').toUpperCase(), when(x.updated_at)], href(x))))
      : nothing(t('No template of your own yet.'), t('Start from scratch or use the ready ones below.'))),
    h('section', { class: 'card flush' }, sectionHead(t('Ready templates'), t('In Turkish and English; use them as they are. * marks required variables.')), table([t('Template'), t('Variables')], builtin.map((x) => tr([mainCell(x.name, t(x.description || ''), href(x)), vars(x)], href(x))))))
}

async function pageTemplate(a, name) {
  const { templates } = await appApi(a.id, 'GET', '/templates')
  const isNew = name === 'new'
  const tpl = isNew ? null : templates.find((x) => x.name === name)
  if (!isNew && !tpl) throw new Error(t('Template not found'))
  const back = [t('Templates'), appPath(a, 'templates')]
  let language = tpl?.default_language || LANG
  const values = h('textarea', { rows: 6, class: 'mono', spellcheck: false, 'aria-label': t('Example values (JSON)') })
  const parse = () => { try { return JSON.parse(values.value || '{}') } catch { throw new Error(t('Variables are not valid JSON')) } }
  const valuesCard = h('section', { class: 'card stack' }, sectionHead(t('Example values'), t('Only for the preview; your code sends the real ones.')), values)

  if (tpl && tpl.type === 'builtin') {
    values.value = JSON.stringify(Object.fromEntries((tpl.variables || []).map((v) => [v.name, sampleValue(v.name)])), null, 2)
    const preview = previewPane(() => 'noreply@' + a.mail_domain, () => appApi(a.id, 'POST', '/templates/' + tpl.name + '/preview', { variables: parse(), language }, true),
      segmented(t('Language'), language, [['tr', 'TR'], ['en', 'EN']], (v) => { language = v; preview.refresh() }))
    values.addEventListener('input', debounce(() => preview.refresh(), 500))
    const variables = Object.fromEntries((tpl.variables || []).map((v) => [v.name, sampleValue(v.name)]))
    render(pageHead(tpl.name, { back, badge: badge('built-in', 'info'), text: t(tpl.description || '') }),
      h('div', { class: 'composer' }, h('div', { class: 'stack' }, valuesCard, card(t('Send it from your code'), '', codeTabs([['cURL', curl('POST', '/v1/emails', { from: 'noreply@' + a.mail_domain, to: 'ayse@example.com', template: tpl.name, variables })]]))), h('div', { class: 'side' }, preview)))
    return preview.refresh()
  }

  const fields = Object.fromEntries(['tr', 'en'].map((l) => {
    const v = tpl?.content?.[l] || {}
    return [l, { kind: v.html !== undefined ? 'html' : 'markdown', subject: h('input', { value: v.subject || '' }), body: h('textarea', { rows: 16, class: 'mono', 'aria-label': t('Content') }, v.markdown || v.html || '') }]
  }))
  const nameIn = h('input', { value: tpl?.name || '', required: true, placeholder: 'order_shipped', spellcheck: false, autocomplete: 'off' })
  const desc = h('input', { value: tpl?.description || '' })
  const def = select([['tr', 'Türkçe'], ['en', 'English']], language)
  values.value = JSON.stringify(Object.fromEntries((tpl?.variables || []).map((v) => [variableName(v), sampleValue(variableName(v))])), null, 2)
  const variants = () => Object.fromEntries(Object.entries(fields).filter(([, x]) => x.subject.value.trim() || x.body.value.trim()).map(([l, x]) => [l, { subject: x.subject.value.trim(), [x.kind]: x.body.value }]))
  const body = () => ({ name: nameIn.value.trim(), description: desc.value.trim() || (isNew ? undefined : null), language: def.value, languages: variants() })
  const preview = previewPane(() => 'noreply@' + a.mail_domain, async () => {
    const b = body(), v = parse()
    if (!Object.keys(b.languages).length) throw new Error(t('Write a subject and some text to see it here.'))
    // Placeholders without a value or fallback show as [name] instead of failing the preview.
    for (const m of JSON.stringify(b.languages).matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)) if (v[m[1]] === undefined) v[m[1]] = '[' + m[1] + ']'
    return appApi(a.id, 'POST', '/templates/preview', { language: b.languages[b.language] ? b.language : Object.keys(b.languages)[0], languages: b.languages, variables: v, preview_language: b.languages[language] ? language : undefined }, true)
  })
  const refresh = debounce(() => { if (values.isConnected) preview.refresh() }, 600)
  const editor = h('div', { class: 'stack' })
  const showLanguage = () => {
    const x = fields[language]
    editor.replaceChildren(field(t('Subject'), x.subject), segmented(t('Format'), x.kind, [['markdown', 'Markdown'], ['html', 'HTML']], (v) => { x.kind = v; edited() }), x.body, h('small', { class: 'muted' }, t('Write {{name}} for a value and {{name|fallback}} for a value with a default.')))
  }
  const edited = () => { dirtySettings = location.hash; refresh() }
  showLanguage()
  const remove = () => confirmDialog(t('Delete template'), tf('Mail that is sent with {name} fails afterwards.', { name: tpl.name }), t('Delete template'), async () => { await appApi(a.id, 'DELETE', '/templates/' + encodeURIComponent(tpl.name)); dirtySettings = ''; toast(t('Template deleted')); location.hash = back[1] })
  render(h('form', { class: 'stack', onsubmit: async () => {
    const b = body()
    if (isNew) await appApi(a.id, 'POST', '/templates', b)
    else await appApi(a.id, 'PATCH', '/templates/' + encodeURIComponent(tpl.name), b)
    dirtySettings = ''
    toast(t('Saved'))
    const next = appPath(a, 'templates', encodeURIComponent(b.name))
    if (location.hash === next) reload(); else location.hash = next
  } },
    pageHead(isNew ? t('New template') : tpl.name, { back, text: isNew ? '' : tpl.description, actions: [!isNew && iconBtn('trash', t('Delete template'), remove, 'danger'), btn(isNew ? t('Create template') : t('Save'), 'primary')] }),
    h('div', { class: 'composer' }, h('div', { class: 'stack' },
      h('section', { class: 'card stack', oninput: edited }, h('div', { class: 'fields' }, field(t('Name'), nameIn, t('Your code uses this name.')), field(t('Default language'), def), field(t('Description'), desc, '', 'wide'))),
      h('section', { class: 'card stack', oninput: edited }, sectionHead(t('Content'), t('A language you leave empty is skipped.'), segmented(t('Language'), language, [['tr', 'Türkçe'], ['en', 'English']], (v) => { language = v; showLanguage(); preview.refresh() })), editor)),
    h('div', { class: 'side stack' }, preview, valuesCard))))
  values.addEventListener('input', refresh)
  return preview.refresh()
}
`

/** The preview frame: loaded sandboxed, it writes the mail HTML it is sent into itself. */
export const PREVIEW_HTML = `<!doctype html><html><head><meta charset="utf-8"><script src="/console/preview.js"></script></head><body></body></html>`
export const PREVIEW_JS = `'use strict'
addEventListener('message', (e) => {
  if (e.source !== parent || typeof e.data !== 'string') return
  document.open(); document.write(e.data); document.close()
})
parent.postMessage('ready', '*')
`
/** Mail HTML needs inline styles and remote images; scripts other than ours never run. */
export const PREVIEW_CSP =
  "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src https: data:; font-src https: data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'"
