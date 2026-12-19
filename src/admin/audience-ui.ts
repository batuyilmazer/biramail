// Panel pages for contacts, topics, segments, signup forms, broadcasts and stored templates.
// Appended to PANEL_JS, so it uses that script's helpers (h, t, api, appApi, table, badge, ...).
// Mail previews render in a sandboxed frame (/console/preview) that has its own CSP.

export const AUDIENCE_JS = `
// ---------------------------------------------------------------- audiences

const CONTACT_STATUSES = ['subscribed', 'pending', 'unsubscribed', 'bounced', 'complained']
const CONTACT_BADGE = { subscribed: 's-active', pending: 's-queued', unsubscribed: 's-canceled', bounced: 's-bounced', complained: 's-bounced' }
const BROADCAST_BADGE = { draft: 's-canceled', scheduled: 's-queued', sending: 's-queued', sent: 's-active', canceled: 's-canceled' }
const SEGMENT_FIELDS = ['email', 'first_name', 'last_name', 'language', 'status', 'source', 'created_at', 'properties.']
const SEGMENT_OPS = ['eq', 'neq', 'contains', 'starts_with', 'exists', 'not_exists', 'gt', 'gte', 'lt', 'lte']
const AUDIENCE_TABS = [
  ['contacts', 'Contacts', 'audiences'], ['topics', 'Topics', 'audiences'], ['segments', 'Segments', 'audiences'],
  ['forms', 'Signup forms', 'audiences'], ['broadcasts', 'Broadcasts', 'audiences'], ['templates', 'Templates', 'templates'],
]

/** Raw request for non-JSON bodies (CSV import) and downloads. */
async function apiRaw(method, path, body, type) {
  const res = await fetch(BASE + path, {
    method, credentials: 'same-origin',
    headers: { 'x-biramail-ui': '1', ...(type ? { 'content-type': type } : {}) }, body,
  })
  if (!res.ok) {
    const e = (await res.json().catch(() => ({}))).error || {}
    toast(t('Error: ') + (e.message || res.statusText))
    throw new Error(e.message || res.statusText)
  }
  return res
}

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

function previewBox(r) {
  return h('div', { class: 'card preview' },
    h('div', { class: 'row' }, h('strong', {}, t('Subject: ')), r.subject || ''),
    mailFrame(r.html),
    r.text ? h('details', {}, h('summary', {}, t('Plain text')), h('pre', {}, r.text)) : '')
}

/** A stand-in value for a built-in template's variable, so the preview renders. */
const sampleValue = (name) => /url|link/.test(name) ? 'https://example.com' : /code/.test(name) ? '123456' : /label/.test(name) ? 'Başla' : /items|details/.test(name) ? [] : 'Ayşe'
const lines = (v) => v.split(/[\\n,;]+/).map((x) => x.trim()).filter(Boolean)

async function download(path, filename) {
  const blob = await (await apiRaw('GET', path)).blob()
  const a = h('a', { href: URL.createObjectURL(blob), download: filename })
  document.body.append(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
}

async function pageAudience(id, params) {
  await apps()
  const { app: a } = await api('GET', '/apps/' + id)
  const on = (f) => a.features[f] !== false
  const tabs = AUDIENCE_TABS.filter((x) => on(x[2]))
  const tab = tabs.find((x) => x[0] === params.get('tab'))?.[0] || tabs[0]?.[0]
  const go = () => pageAudience(id, params)
  const body = h('div')
  $main.replaceChildren(
    h('h1', {}, h('a', { href: '#/apps/' + id }, a.name), ' · ', t('Contacts and broadcasts')),
    h('div', { class: 'row tabs' }, tabs.map(([k, label]) => h('a', { href: '#/apps/' + id + '/audience?tab=' + k, class: k === tab ? 'active' : '' }, t(label)))),
    body,
  )
  if (!tab) { body.append(h('p', { class: 'muted' }, t('Contacts and templates are turned off for this app.'))); return }
  const render = { contacts: audContacts, topics: audTopics, segments: audSegments, forms: audForms, broadcasts: audBroadcasts, templates: audTemplates }[tab]
  body.append(...(await render(id, a, params, go)))
}

async function audContacts(id, a, params, reload) {
  const q = { limit: 50, search: params.get('search') || '', status: params.get('status') || '', cursor: params.get('cursor') || '' }
  const [stats, list] = await Promise.all([appApi(id, 'GET', '/contacts/stats'), appApi(id, 'GET', '/contacts' + qs(q))])
  const nav = (extra) => { const p = new URLSearchParams(params); for (const [k, v] of Object.entries(extra)) { if (v) p.set(k, v); else p.delete(k) } location.hash = '#/apps/' + id + '/audience?' + p }
  const search = h('input', { value: q.search, placeholder: t('email or name') })
  const status = h('select', {}, h('option', { value: '' }, t('All')), CONTACT_STATUSES.map((s) => h('option', { value: s, selected: s === q.status }, t(s))))
  const email = h('input', { type: 'email', placeholder: 'ayse@example.com', required: true })
  const first = h('input', { placeholder: t('first name') })
  const doi = h('input', { type: 'checkbox' })
  const csv = h('input', { type: 'file', accept: '.csv,text/csv' })
  const importResult = h('div')
  return [
    h('div', { class: 'grid' },
      stat(t('Total'), stats.total), stat(t('subscribed'), stats.subscribed), stat(t('pending'), stats.pending),
      stat(t('unsubscribed'), stats.unsubscribed), stat(t('bounced') + ' / ' + t('complained'), stats.bounced + stats.complained),
      stat(t('New in 30 days'), stats.last_30_days.created), stat(t('Left in 30 days'), stats.last_30_days.unsubscribed)),
    h('h2', {}, t('Add contact')),
    h('form', { class: 'filters', onsubmit: async (e) => {
      e.preventDefault()
      const body = { email: email.value.trim() }
      if (first.value.trim()) body.first_name = first.value.trim()
      if (doi.checked) body.double_opt_in = true
      await appApi(id, 'POST', '/contacts', body)
      toast(doi.checked ? t('Confirmation email sent') : t('Contact added'))
      reload()
    } }, h('label', {}, t('Email'), email), h('label', {}, t('First name'), first),
      h('label', { class: 'row' }, doi, t('Ask for confirmation (double opt-in)')), h('button', {}, t('Add'))),
    h('div', { class: 'filters' },
      h('label', {}, t('Import CSV (email, first_name, last_name, language, other columns become properties)'), csv),
      h('button', { class: 'secondary', onclick: async () => {
        const file = csv.files?.[0]
        if (!file) return toast(t('Choose a CSV file'))
        const r = await (await apiRaw('POST', '/apps/' + id + '/v1/contacts/import', await file.text(), 'text/csv')).json()
        importResult.replaceChildren(h('p', {}, t('Created: ') + r.created + ' · ' + t('Updated: ') + r.updated + ' · ' + t('Skipped: ') + r.skipped + (r.errors.length ? ' · ' + t('Errors: ') + r.errors.map((x) => '#' + x.row + ' ' + x.message).join('; ') : '')))
        toast(t('Import done'))
      } }, t('Import')),
      h('button', { class: 'secondary', onclick: () => download('/apps/' + id + '/v1/contacts/export?format=csv', 'contacts.csv') }, t('Export CSV'))),
    importResult,
    h('h2', {}, t('Contacts')),
    h('form', { class: 'filters', onsubmit: (e) => { e.preventDefault(); nav({ search: search.value.trim(), status: status.value, cursor: '' }) } },
      h('label', {}, t('Search'), search), h('label', {}, t('Status'), status), h('button', {}, t('Filter'))),
    list.data.length
      ? table([t('Email'), t('Name'), t('Status'), t('Source'), t('Added'), ''], list.data.map((c) => h('tr', {},
        h('td', { class: 'mono' }, c.email), h('td', {}, [c.first_name, c.last_name].filter(Boolean).join(' ')),
        h('td', {}, badge(t(c.status), CONTACT_BADGE[c.status] || '')), h('td', {}, c.source), h('td', {}, fmtTime(c.created_at)),
        h('td', { class: 'row' },
          c.status === 'subscribed' || c.status === 'unsubscribed'
            ? h('button', { class: 'secondary', onclick: async () => { await appApi(id, 'PATCH', '/contacts/' + c.id, { unsubscribed: c.status === 'subscribed' }); reload() } }, c.status === 'subscribed' ? t('Unsubscribe') : t('Subscribe again'))
            : '',
          h('button', { class: 'danger', onclick: async () => { if (!confirm(c.email + t(' will be deleted. Continue?'))) return; await appApi(id, 'DELETE', '/contacts/' + c.id); reload() } }, t('Delete'))))))
      : h('p', { class: 'muted' }, t('No contacts.')),
    list.next_cursor ? h('button', { class: 'secondary more', onclick: () => nav({ cursor: list.next_cursor }) }, t('Next page')) : '',
  ]
}

async function audTopics(id, a, params, reload) {
  const { data } = await appApi(id, 'GET', '/topics')
  const name = h('input', { required: true, placeholder: t('Weekly newsletter') })
  const desc = h('input', { placeholder: t('description') })
  const def = h('select', {}, h('option', { value: 'opt_in' }, t('Everyone gets it until they leave')), h('option', { value: 'opt_out' }, t('Only those who join')))
  return [
    h('p', { class: 'muted' }, t('Topics are what recipients choose in the preference center. A broadcast with a topic goes only to its subscribers.')),
    h('form', { class: 'filters', onsubmit: async (e) => {
      e.preventDefault()
      await appApi(id, 'POST', '/topics', { name: name.value.trim(), description: desc.value.trim() || undefined, default_subscription: def.value })
      reload()
    } }, h('label', {}, t('Name'), name), h('label', {}, t('Description'), desc), h('label', {}, t('Default'), def), h('button', {}, t('Add'))),
    data.length
      ? table([t('Name'), t('Description'), t('Default'), t('Visible'), ''], data.map((x) => h('tr', {},
        h('td', {}, x.name), h('td', {}, x.description || ''),
        h('td', {}, x.default_subscription === 'opt_in' ? t('Everyone gets it until they leave') : t('Only those who join')),
        h('td', {}, h('button', { class: 'link', onclick: async () => { await appApi(id, 'PATCH', '/topics/' + x.id, { visible: !x.visible }); reload() } }, x.visible ? t('yes') : t('no'))),
        h('td', {}, h('button', { class: 'danger', onclick: async () => { if (!confirm(x.name + t(' will be deleted. Continue?'))) return; await appApi(id, 'DELETE', '/topics/' + x.id); reload() } }, t('Delete'))))))
      : h('p', { class: 'muted' }, t('No topics.')),
  ]
}

function conditionRow() {
  const field = h('select', {}, SEGMENT_FIELDS.map((f) => h('option', { value: f }, f === 'properties.' ? t('property…') : f)))
  const prop = h('input', { placeholder: 'plan', size: 10, hidden: true })
  field.addEventListener('change', () => { prop.hidden = field.value !== 'properties.' })
  const op = h('select', {}, SEGMENT_OPS.map((o) => h('option', { value: o }, o)))
  const value = h('input', { placeholder: t('value'), size: 14 })
  const row = h('div', { class: 'row' }, field, prop, op, value, h('button', { type: 'button', class: 'link', onclick: () => row.remove() }, '✕'))
  row.read = () => {
    const f = field.value === 'properties.' ? 'properties.' + prop.value.trim() : field.value
    const c = { field: f, op: op.value }
    if (!['exists', 'not_exists'].includes(op.value)) { const n = Number(value.value); c.value = value.value !== '' && !Number.isNaN(n) && f !== 'email' ? n : value.value }
    return c
  }
  return row
}

async function audSegments(id, a, params, reload) {
  const { data } = await appApi(id, 'GET', '/segments')
  const name = h('input', { required: true, placeholder: t('Pro customers') })
  const match = h('select', {}, h('option', { value: 'all' }, t('all conditions')), h('option', { value: 'any' }, t('any condition')))
  const conds = h('div', { class: 'conds' })
  return [
    h('p', { class: 'muted' }, t('A segment decides who gets a broadcast: contacts added by hand plus everyone matching its filter.')),
    h('form', { class: 'card', onsubmit: async (e) => {
      e.preventDefault()
      const conditions = [...conds.children].map((r) => r.read())
      await appApi(id, 'POST', '/segments', { name: name.value.trim(), ...(conditions.length ? { filter: { match: match.value, conditions } } : {}) })
      reload()
    } },
      h('div', { class: 'filters' }, h('label', {}, t('Name'), name), h('label', {}, t('Match'), match)),
      conds,
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'secondary', onclick: () => conds.append(conditionRow()) }, t('Add condition')), h('button', {}, t('Create')))),
    h('h2', {}, t('Segments')),
    data.length
      ? table([t('Name'), t('Contacts'), t('Filter'), ''], data.map((s) => h('tr', {},
        h('td', {}, s.name), h('td', {}, s.contact_count ?? ''),
        h('td', { class: 'mono wrap' }, s.filter ? s.filter.conditions.map((c) => c.field + ' ' + c.op + (c.value !== undefined ? ' ' + c.value : '')).join(s.filter.match === 'any' ? ' | ' : ' & ') : t('only added by hand')),
        h('td', {}, h('button', { class: 'danger', onclick: async () => { if (!confirm(s.name + t(' will be deleted. Continue?'))) return; await appApi(id, 'DELETE', '/segments/' + s.id); reload() } }, t('Delete'))))))
      : h('p', { class: 'muted' }, t('No segments.')),
  ]
}

async function audForms(id, a, params, reload) {
  const [{ data }, { data: topics }, { data: segments }] = await Promise.all([appApi(id, 'GET', '/forms'), appApi(id, 'GET', '/topics'), appApi(id, 'GET', '/segments')])
  const name = h('input', { required: true, placeholder: t('Website footer') })
  const title = h('input', { placeholder: t('title (default: Subscribe to app)') })
  const askName = h('input', { type: 'checkbox' })
  const chosen = new Set()
  const topicBoxes = topics.map((tp) => h('label', { class: 'row' }, h('input', { type: 'checkbox', onchange: (e) => { if (e.target.checked) chosen.add(tp.id); else chosen.delete(tp.id) } }), tp.name))
  const seg = h('select', {}, h('option', { value: '' }, t('none')), segments.map((s) => h('option', { value: s.id }, s.name)))
  const lang = h('select', {}, h('option', { value: '' }, t('install default')), h('option', { value: 'tr' }, 'Türkçe'), h('option', { value: 'en' }, 'English'))
  return [
    h('p', { class: 'muted' }, t('Signup forms always use double opt-in: people get a confirmation email first.')),
    h('form', { class: 'card', onsubmit: async (e) => {
      e.preventDefault()
      const body = { name: name.value.trim(), ask_name: askName.checked, topic_ids: [...chosen] }
      if (title.value.trim()) body.title = title.value.trim()
      if (seg.value) body.segment_id = seg.value
      if (lang.value) body.language = lang.value
      await appApi(id, 'POST', '/forms', body)
      reload()
    } },
      h('div', { class: 'filters' }, h('label', {}, t('Name'), name), h('label', {}, t('Title'), title), h('label', {}, t('Segment'), seg), h('label', {}, t('Language'), lang), h('label', { class: 'row' }, askName, t('Ask for a name'))),
      topics.length ? h('div', { class: 'filters' }, h('span', { class: 'muted' }, t('Topics: ')), topicBoxes) : '',
      h('button', {}, t('Create'))),
    h('h2', {}, t('Signup forms')),
    data.length
      ? data.map((f) => h('div', { class: 'card form-card' },
        h('div', { class: 'row' }, h('strong', {}, f.name), f.enabled ? badge(t('on'), 's-active') : badge(t('off'), 's-canceled'),
          h('a', { href: f.url, target: '_blank', rel: 'noopener' }, f.url),
          h('button', { class: 'secondary', onclick: async () => { await appApi(id, 'PATCH', '/forms/' + f.id, { enabled: !f.enabled }); reload() } }, f.enabled ? t('Turn off') : t('Turn on')),
          h('button', { class: 'danger', onclick: async () => { if (!confirm(f.name + t(' will be deleted. Continue?'))) return; await appApi(id, 'DELETE', '/forms/' + f.id); reload() } }, t('Delete'))),
        copyBox(t('HTML for your site'), f.embed_html)))
      : h('p', { class: 'muted' }, t('No signup forms.')),
  ]
}

async function audBroadcasts(id, a, params, reload) {
  const { data } = await appApi(id, 'GET', '/broadcasts')
  const name = h('input', { required: true, placeholder: t('December news') })
  const from = h('input', { required: true, value: a.name + ' <news@' + a.mail_domain + '>', size: 36 })
  const subject = h('input', { required: true, placeholder: t('subject') })
  return [
    h('p', { class: 'muted' }, t('Broadcasts use at most this share of the daily send limit: ') + a.broadcast_share + '%. ' + t('Transactional mail always goes first.')),
    h('form', { class: 'filters', onsubmit: async (e) => {
      e.preventDefault()
      const r = await appApi(id, 'POST', '/broadcasts', { name: name.value.trim(), from: from.value.trim(), subject: subject.value.trim(), markdown: t('Hello {{first_name|there}},') + '\\n\\n' })
      location.hash = '#/apps/' + id + '/broadcasts/' + r.broadcast.id
    } }, h('label', {}, t('Name'), name), h('label', {}, t('From'), from), h('label', {}, t('Subject'), subject), h('button', {}, t('New broadcast'))),
    data.length
      ? table([t('Name'), t('Status'), t('Subject'), t('Recipients'), t('Scheduled'), t('Finished')], data.map((b) => h('tr', { class: 'click', onclick: () => { location.hash = '#/apps/' + id + '/broadcasts/' + b.id } },
        h('td', {}, b.name), h('td', {}, badge(t(b.status), BROADCAST_BADGE[b.status] || '')), h('td', {}, b.subject || (b.template ? t('template: ') + b.template : '')),
        h('td', {}, b.recipient_count || ''), h('td', {}, fmtTime(b.scheduled_at)), h('td', {}, fmtTime(b.completed_at)))))
      : h('p', { class: 'muted' }, t('No broadcasts.')),
  ]
}

async function pageBroadcast(id, bid) {
  await apps()
  const [{ app: a }, { broadcast: b }, { data: topics }, { data: segments }, { templates }] = await Promise.all([
    api('GET', '/apps/' + id), appApi(id, 'GET', '/broadcasts/' + bid), appApi(id, 'GET', '/topics'), appApi(id, 'GET', '/segments'),
    appApi(id, 'GET', '/templates').catch(() => ({ templates: [] })),
  ])
  const reload = () => pageBroadcast(id, bid)
  const editable = b.status === 'draft' || b.status === 'scheduled'
  const kind = b.template ? 'template' : b.html !== undefined ? 'html' : 'markdown'
  const f = {
    name: h('input', { value: b.name, required: true }),
    from: h('input', { value: b.from, required: true, size: 36 }),
    reply_to: h('input', { value: (b.reply_to || []).join(', '), placeholder: 'destek@example.com' }),
    subject: h('input', { value: b.subject || '', size: 50, placeholder: t('empty: the template’s subject') }),
    preview_text: h('input', { value: b.preview_text || '', size: 50 }),
    kind: h('select', {}, [['markdown', 'Markdown'], ['html', 'HTML'], ['template', t('Stored template')]].map(([v, l]) => h('option', { value: v, selected: v === kind }, l))),
    content: h('textarea', { rows: 16, cols: 90, class: 'mono' }, b.markdown || b.html || ''),
    template: h('select', {}, templates.filter((x) => x.type === 'custom').map((x) => h('option', { value: x.name, selected: x.name === b.template }, x.name))),
    segment: h('select', {}, h('option', { value: '' }, t('all contacts')), segments.map((s) => h('option', { value: s.id, selected: s.id === b.segment_id }, s.name + (s.contact_count !== undefined ? ' (' + s.contact_count + ')' : '')))),
    topic: h('select', {}, h('option', { value: '' }, t('no topic')), topics.map((tp) => h('option', { value: tp.id, selected: tp.id === b.topic_id }, tp.name))),
  }
  const showKind = () => { f.content.hidden = f.kind.value === 'template'; f.template.hidden = f.kind.value !== 'template' }
  f.kind.addEventListener('change', showKind); showKind()
  if (!editable) for (const el of Object.values(f)) el.disabled = true
  const body = () => {
    const out = { name: f.name.value.trim(), from: f.from.value.trim(), reply_to: lines(f.reply_to.value), subject: f.subject.value.trim() || null,
      preview_text: f.preview_text.value.trim() || null, segment_id: f.segment.value || null, topic_id: f.topic.value || null }
    if (f.kind.value === 'template') out.template = f.template.value
    else out[f.kind.value] = f.content.value
    return out
  }
  const save = async () => { await appApi(id, 'PATCH', '/broadcasts/' + bid, body()); toast(t('Saved')) }
  const preview = h('div')
  const previewFor = h('input', { type: 'email', placeholder: t('contact email (optional)') })
  const testTo = h('input', { placeholder: 'ben@example.com', size: 30 })
  const when = h('input', { type: 'datetime-local' })
  const s = b.recipients || {}, en = b.engagement || {}
  const pct = (n) => (s.sent ? ' (' + Math.round((n / s.sent) * 100) + '%)' : '')
  $main.replaceChildren(
    h('h1', {}, h('a', { href: '#/apps/' + id + '/audience?tab=broadcasts' }, a.name), ' · ', b.name, ' ', badge(t(b.status), BROADCAST_BADGE[b.status] || '')),
    b.status !== 'draft' ? h('div', { class: 'grid' },
      stat(t('Recipients'), b.recipient_count), stat(t('sent'), s.sent ?? 0), stat(t('waiting'), s.pending ?? 0), stat(t('skipped'), (s.skipped ?? 0) + (s.failed ?? 0)),
      stat(t('delivered'), (en.delivered ?? 0) + pct(en.delivered ?? 0)), stat(t('opened'), (en.opened ?? 0) + pct(en.opened ?? 0)),
      stat(t('clicked'), (en.clicked ?? 0) + pct(en.clicked ?? 0)), stat(t('bounced'), en.bounced ?? 0), stat(t('unsubscribed'), en.unsubscribed ?? 0)) : '',
    h('div', { class: 'row card' },
      b.scheduled_at ? h('span', {}, t('Scheduled: ') + fmtTime(b.scheduled_at)) : '',
      b.completed_at ? h('span', {}, t('Finished: ') + fmtTime(b.completed_at)) : '',
      editable ? h('button', { onclick: async () => { await save(); if (!confirm(t('Send this broadcast now?'))) return; await appApi(id, 'POST', '/broadcasts/' + bid + '/send', {}); toast(t('Sending starts within a minute')); reload() } }, t('Send now')) : '',
      editable ? h('label', {}, t('or at'), when) : '',
      editable ? h('button', { class: 'secondary', onclick: async () => { if (!when.value) return toast(t('Pick a time')); await save(); await appApi(id, 'POST', '/broadcasts/' + bid + '/send', { scheduled_at: new Date(when.value).toISOString() }); reload() } }, t('Schedule')) : '',
      b.status === 'scheduled' || b.status === 'sending' ? h('button', { class: 'danger', onclick: async () => { if (!confirm(t('Cancel this broadcast? Recipients not reached yet are skipped.'))) return; await appApi(id, 'POST', '/broadcasts/' + bid + '/cancel'); reload() } }, t('Cancel broadcast')) : '',
      b.status !== 'sending' ? h('button', { class: 'danger', onclick: async () => { if (!confirm(b.name + t(' will be deleted. Continue?'))) return; await appApi(id, 'DELETE', '/broadcasts/' + bid); location.hash = '#/apps/' + id + '/audience?tab=broadcasts' } }, t('Delete')) : ''),
    h('form', { class: 'card edit', onsubmit: async (e) => { e.preventDefault(); await save(); reload() } },
      h('div', { class: 'filters' }, h('label', {}, t('Name'), f.name), h('label', {}, t('From'), f.from), h('label', {}, t('Reply-To'), f.reply_to)),
      h('div', { class: 'filters' }, h('label', {}, t('Subject'), f.subject), h('label', {}, t('Preview text'), f.preview_text)),
      h('div', { class: 'filters' }, h('label', {}, t('Segment'), f.segment), h('label', {}, t('Topic'), f.topic), h('label', {}, t('Content'), f.kind), f.template),
      f.content,
      h('p', { class: 'muted' }, t('Variables: {{first_name}}, {{last_name}}, {{email}}, {{properties.plan}}, {{unsubscribe_url}}, {{preferences_url}}; a fallback goes after a bar: {{first_name|there}}. The unsubscribe footer is added for you.')),
      editable ? h('button', {}, t('Save')) : ''),
    h('h2', {}, t('Preview and test')),
    h('div', { class: 'filters' },
      h('label', {}, t('As contact'), previewFor),
      h('button', { class: 'secondary', onclick: async () => { if (editable) await save(); preview.replaceChildren(previewBox(await appApi(id, 'POST', '/broadcasts/' + bid + '/preview', previewFor.value.trim() ? { email: previewFor.value.trim() } : {}))) } }, t('Preview')),
      h('label', {}, t('Test addresses (max 5)'), testTo),
      h('button', { class: 'secondary', onclick: async () => { const to = lines(testTo.value); if (!to.length) return toast(t('Enter an address')); if (editable) await save(); await appApi(id, 'POST', '/broadcasts/' + bid + '/test', { to }); toast(t('Test sent')) } }, t('Send test'))),
    preview,
  )
}

async function audTemplates(id, a, params, reload) {
  const { templates } = await appApi(id, 'GET', '/templates')
  const builtin = templates.filter((x) => x.type === 'builtin')
  const own = templates.filter((x) => x.type === 'custom')
  return [
    h('p', { class: 'muted' }, t('Stored templates can be sent with the API ({"template": "name", "variables": {...}}) and used in broadcasts.')),
    h('a', { href: '#/apps/' + id + '/templates/new' }, h('button', {}, t('New template'))),
    h('h2', {}, t('Your templates')),
    own.length
      ? table([t('Name'), t('Description'), t('Languages'), t('Variables'), t('Updated')], own.map((x) => h('tr', { class: 'click', onclick: () => { location.hash = '#/apps/' + id + '/templates/' + encodeURIComponent(x.name) } },
        h('td', { class: 'mono' }, x.name), h('td', {}, x.description || ''), h('td', {}, x.languages.join(', ')), h('td', { class: 'mono wrap' }, x.variables.join(', ')), h('td', {}, fmtTime(x.updated_at)))))
      : h('p', { class: 'muted' }, t('No stored templates yet.')),
    h('h2', {}, t('Built-in templates')),
    table([t('Name'), t('Description'), t('Variables')], builtin.map((x) => h('tr', { class: 'click', onclick: () => { location.hash = '#/apps/' + id + '/templates/' + encodeURIComponent(x.name) } },
      h('td', { class: 'mono' }, x.name), h('td', {}, x.description || ''), h('td', { class: 'mono wrap' }, (x.variables || []).map((v) => v.name + (v.required ? '*' : '')).join(', '))))),
  ]
}

async function pageTemplate(id, name) {
  await apps()
  const [{ app: a }, { templates }] = await Promise.all([api('GET', '/apps/' + id), appApi(id, 'GET', '/templates')])
  const isNew = name === 'new'
  const tpl = isNew ? null : templates.find((x) => x.name === name)
  if (!isNew && !tpl) throw new Error(t('Template not found'))
  const back = h('a', { href: '#/apps/' + id + '/audience?tab=templates' }, a.name)
  const preview = h('div')
  const lang = h('select', {}, h('option', { value: 'tr' }, 'Türkçe'), h('option', { value: 'en' }, 'English'))
  if (tpl && tpl.type === 'builtin') {
    const vars = h('textarea', { rows: 6, cols: 70, class: 'mono' }, JSON.stringify(Object.fromEntries((tpl.variables || []).map((v) => [v.name, sampleValue(v.name)])), null, 2))
    $main.replaceChildren(
      h('h1', {}, back, ' · ', tpl.name, ' ', badge(t('built-in'), 's-canceled')),
      h('p', { class: 'muted' }, tpl.description || ''),
      h('div', { class: 'filters' }, h('label', {}, t('Variables (JSON)'), vars), h('label', {}, t('Language'), lang),
        h('button', { class: 'secondary', onclick: async () => { let v; try { v = JSON.parse(vars.value || '{}') } catch { return toast(t('Variables are not valid JSON')) } preview.replaceChildren(previewBox(await appApi(id, 'POST', '/templates/' + tpl.name + '/preview', { variables: v, language: lang.value }))) } }, t('Preview'))),
      preview)
    return
  }
  const content = tpl?.content || {}
  const langs = ['tr', 'en']
  const fields = Object.fromEntries(langs.map((l) => {
    const v = content[l] || {}
    const kind = h('select', {}, [['markdown', 'Markdown'], ['html', 'HTML']].map(([k, label]) => h('option', { value: k, selected: (v.html !== undefined ? 'html' : 'markdown') === k }, label)))
    return [l, { subject: h('input', { value: v.subject || '', size: 60 }), kind, body: h('textarea', { rows: 14, cols: 90, class: 'mono' }, v.markdown || v.html || '') }]
  }))
  const nameIn = h('input', { value: tpl?.name || '', required: true, placeholder: 'order_shipped' })
  const desc = h('input', { value: tpl?.description || '', size: 50 })
  const def = h('select', {}, langs.map((l) => h('option', { value: l, selected: l === (tpl?.default_language || 'tr') }, l)))
  const vars = h('textarea', { rows: 4, cols: 70, class: 'mono', placeholder: '{"first_name": "Ayşe"}' })
  const variants = () => {
    const out = {}
    for (const l of langs) {
      const x = fields[l]
      if (!x.subject.value.trim() && !x.body.value.trim()) continue
      out[l] = { subject: x.subject.value.trim(), [x.kind.value]: x.body.value }
    }
    return out
  }
  const body = () => ({ name: nameIn.value.trim(), description: desc.value.trim() || (isNew ? undefined : null), language: def.value, languages: variants() })
  $main.replaceChildren(
    h('h1', {}, back, ' · ', isNew ? t('New template') : tpl.name),
    h('form', { class: 'card edit', onsubmit: async (e) => {
      e.preventDefault()
      if (isNew) await appApi(id, 'POST', '/templates', body())
      else await appApi(id, 'PATCH', '/templates/' + encodeURIComponent(tpl.name), body())
      toast(t('Saved'))
      location.hash = '#/apps/' + id + '/templates/' + encodeURIComponent(nameIn.value.trim())
      if (!isNew && nameIn.value.trim() === tpl.name) pageTemplate(id, tpl.name)
    } },
      h('div', { class: 'filters' }, h('label', {}, t('Name'), nameIn), h('label', {}, t('Description'), desc), h('label', {}, t('Default language'), def)),
      langs.map((l) => h('fieldset', {}, h('legend', {}, l === 'tr' ? 'Türkçe' : 'English'),
        h('div', { class: 'filters' }, h('label', {}, t('Subject'), fields[l].subject), h('label', {}, t('Content'), fields[l].kind)), fields[l].body)),
      h('p', { class: 'muted' }, t('Use {{name}} for variables and {{name|fallback}} for a default. Leave a language empty to skip it.')),
      h('div', { class: 'row' }, h('button', {}, t('Save')),
        isNew ? '' : h('button', { type: 'button', class: 'danger', onclick: async () => { if (!confirm(tpl.name + t(' will be deleted. Continue?'))) return; await appApi(id, 'DELETE', '/templates/' + encodeURIComponent(tpl.name)); location.hash = '#/apps/' + id + '/audience?tab=templates' } }, t('Delete')))),
    h('h2', {}, t('Preview')),
    h('div', { class: 'filters' }, h('label', {}, t('Variables (JSON)'), vars), h('label', {}, t('Language'), lang),
      h('button', { class: 'secondary', onclick: async () => {
        let v; try { v = JSON.parse(vars.value || '{}') } catch { return toast(t('Variables are not valid JSON')) }
        const b = body()
        // Placeholders without a value or fallback show as [name] instead of failing the preview.
        for (const m of JSON.stringify(b.languages).matchAll(/\\{\\{\\s*([a-zA-Z0-9_]+)\\s*\\}\\}/g)) if (v[m[1]] === undefined) v[m[1]] = '[' + m[1] + ']'
        preview.replaceChildren(previewBox(await appApi(id, 'POST', '/templates/preview', { language: b.language, languages: b.languages, variables: v, preview_language: lang.value })))
      } }, t('Preview'))),
    preview,
  )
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
