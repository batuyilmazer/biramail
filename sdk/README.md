# biramail

TypeScript client for a [biramail](https://github.com/batuyilmazer/biramail) server, the
self-hosted multi-tenant mail service. Sending works like the Resend SDK: in most apps,
replacing `new Resend(key)` with `new Biramail(key, { baseUrl })` is all it takes.

```sh
npm install biramail
```

```ts
import { Biramail, v, verifyWebhook } from 'biramail'

const mail = new Biramail(process.env.BIRAMAIL_API_KEY!, {
  baseUrl: process.env.BIRAMAIL_BASE_URL, // e.g. https://api.example.com
})

const { data, error } = await mail.emails.send(
  { from: 'Shop <hello@shop.example.com>', to: 'jane@example.org', subject: 'Hello', html: '<p>Hello</p>' },
  { idempotencyKey: `welcome-${userId}` },
)

await mail.batch.send([{ from, to, subject, text }])
await mail.emails.get(id)          // status, last_event, per-recipient result
await mail.emails.cancel(id)       // scheduled emails
await mail.accounts.create({ localPart: 'ali' })
await mail.webhooks.create({ url: 'https://app.example.com/hook', events: ['email.delivered', 'email.bounced'] })

// Newsletters (feature `audiences`)
await mail.contacts.create({ email: 'jane@example.org', firstName: 'Jane', doubleOptIn: true })
const { data: b } = await mail.broadcasts.create({ name: 'December', from, subject: 'News', markdown: '# Hello {{first_name|there}}' })
await mail.broadcasts.send(b!.broadcast.id, { scheduledAt: new Date('2027-01-05T09:00:00Z') })
await mail.templates.create({ name: 'order_shipped', subject: 'On its way', markdown: '...' })

// React emails, rendered locally with react-dom/server (install react and react-dom)
await mail.emails.send({ from, to, subject: 'Welcome', react: <Welcome name="Jane" /> })
await mail.templates.push({ name: 'welcome', subject: 'Hi {{first_name}}', react: <Welcome name={v('first_name')} /> })

// Stored mail of an account (feature `mailboxes`)
const box = mail.mailbox(accountId)
const { data: inbox } = await box.list({ mailbox: 'inbox', unread: true, q: 'invoice' })
const { data: msg } = await box.get(inbox!.messages[0]!.id) // text, html, attachments
await box.update(msg!.message.id, { keywords: ['$seen', '$flagged'] })
await box.reply(msg!.message.id, { text: 'Thanks!', mode: 'draft' }) // or mode: 'send'
await box.forward(msg!.message.id, { to: ['ops@example.org'], text: 'FYI' })
const file = await box.attachment(msg!.message.id, 0) // Uint8Array
await mail.vacation.set(accountId, { enabled: true, subject: 'Away', textBody: 'Back Monday' })
await mail.rules.set(accountId, [{ conditions: [{ field: 'subject', op: 'contains', value: 'invoice' }], actions: [{ type: 'move', mailbox: 'Invoices' }] }])
await mail.webhooks.deliveries(webhookId) // recent deliveries, retryDelivery() to resend

// In your webhook receiver (with the raw body):
const event = verifyWebhook(rawBody, req.headers, process.env.BIRAMAIL_WEBHOOK_SECRET!)
```

`baseUrl` (or `BIRAMAIL_BASE_URL`) is required: it is the API URL of your own server.

No call throws for API errors: the result is always `{ data, error }`. `verifyWebhook` throws on
an invalid signature.

The old names `BiraMail` and `@birapizza/mail` still work in existing code; `BiraMail` is an alias
of `Biramail`.

Build from source: `npm run build:sdk` in the repository root (output in `sdk/dist`).

## Releasing

Bump `version` in `sdk/package.json` in the same PR that changes the SDK. When a release
reaches `main`, the `Publish SDK` workflow publishes that version to npm with provenance
through npm trusted publishing (no token in the repository). A release PR that changes the SDK
without a version bump fails CI. A tag `sdk-v<version>` publishes by hand.

## License

MIT, see [LICENSE](LICENSE). The service itself is AGPL-3.0-only.

## Personal calendars and contacts

Use a mail account ID and a key with `calendars.read` / `calendars.write` or
`addressbooks.read` / `addressbooks.write`. Enable the feature on the app first.

```ts
const books = mail.addressBooks(accountId)
const { data, error } = await books.put('default', 'ada.vcf',
  'BEGIN:VCARD\r\nVERSION:4.0\r\nUID:ada-1\r\nFN:Ada\r\nEND:VCARD\r\n',
  { ifNoneMatch: '*' })
if (data) {
  await books.put('default', data.path, data.content.replace('FN:Ada', 'FN:Ada Lovelace'),
    { ifMatch: data.etag })
}
const calendar = mail.calendars(accountId)
const result = await calendar.items('default')
```

Both clients expose `list()`, `create(name)`, `rename(slug, name)`, `remove(slug)`,
`items(slug)`, `get(slug, path)`, `put(slug, path, content, options?)` and
`delete(slug, path, ifMatch?)`. Keep the original UID on update. Fetch again on HTTP 412
and reconcile edits before retrying. Use `mail.accounts.update(accountId, { calendars: false })`
to disable calendars for that account. The contacts switch works independently.
