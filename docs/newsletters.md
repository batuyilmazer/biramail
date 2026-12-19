# Newsletters and stored templates

biramail can keep your app's subscribers and send them newsletters ("broadcasts"), next to the
transactional mail you already send. The model follows Resend's: **contacts** belong to the app,
**segments** decide who gets a broadcast, and **topics** are the preferences recipients choose
themselves. Everything below needs the app's `audiences` feature (on by default for the
operator's apps; the operator turns it on for guest apps).

All examples use an app API key in `Authorization: Bearer bm_...` and the base URL
`https://api.example.com`.

## Stored templates

Save a template once and send it by name, from the API or in a broadcast:

```sh
curl -X POST https://api.example.com/v1/templates \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{
    "name": "order_shipped",
    "languages": {
      "en": { "subject": "Your order is on its way, {{first_name|friend}}", "markdown": "# On its way\n\nTracking: {{tracking_url}}" },
      "tr": { "subject": "Siparişin yolda, {{first_name|dostum}}", "markdown": "# Yolda\n\nTakip: {{tracking_url}}" }
    }
  }'

curl -X POST https://api.example.com/v1/emails -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -d '{ "from": "Shop <hello@shop.example.com>", "to": "jane@example.org",
        "template": { "name": "order_shipped", "language": "en",
                      "variables": { "first_name": "Jane", "tracking_url": "https://..." } } }'
```

- Content is Markdown (put into the ready layout) or HTML; `{{name}}` and `{{name|fallback}}`
  placeholders work in the subject and body. A missing variable without a fallback is a `422`.
- `POST /v1/templates/preview` renders unsaved content, `POST /v1/templates/:name/preview` a
  saved one. Built-in templates (`welcome`, `verification_code`, `receipt`, ...) are listed by
  `GET /v1/templates` too and can't be changed.

## Contacts

```sh
curl -X POST https://api.example.com/v1/contacts -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -d '{ "email": "jane@example.org", "first_name": "Jane", "properties": { "plan": "pro" } }'
```

- `status` is `subscribed`, `pending` (waiting for double opt-in), `unsubscribed`, `bounced` or
  `complained`. Bounces and complaints from the app's suppression list update it automatically.
- `"double_opt_in": true` sends a confirmation email first; `topics` and `segments` given with it
  apply once the contact confirms.
- `POST /v1/contacts/import` takes JSON (`{ "contacts": [...] }`) or a CSV body
  (`Content-Type: text/csv`, up to 10,000 rows); `GET /v1/contacts/export` returns CSV or JSON.
- `GET /v1/contacts/stats` counts contacts by status.

## Topics and segments

- **Topics** (`/v1/topics`) are what recipients choose in the preference center, such as
  "Weekly digest". `opt_in` topics reach everyone until they leave; `opt_out` topics only those
  who join. A broadcast with a `topic_id` goes only to the topic's subscribers, and its
  unsubscribe link leaves only that topic.
- **Segments** (`/v1/segments`) are the audience: contacts added by hand plus everyone matching
  an optional filter:

```json
{ "name": "Pro in Turkey", "filter": { "match": "all", "conditions": [
  { "field": "properties.plan", "op": "eq", "value": "pro" },
  { "field": "language", "op": "eq", "value": "tr" } ] } }
```

## Signup forms

`POST /v1/forms` creates a hosted signup page (`url`) and plain HTML (`embed_html`) you can paste
into any site. Forms always use double opt-in, refuse bots with a hidden field, and answer the
same whether or not an address is known.

## Broadcasts

```sh
# 1. Draft
curl -X POST https://api.example.com/v1/broadcasts -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -d '{ "name": "December", "from": "Shop <news@shop.example.com>",
        "subject": "Hi {{first_name|there}}, what is new", "markdown": "# December\n\n...",
        "segment_id": "<segment id>", "topic_id": "<topic id>" }'

# 2. Check it
curl -X POST https://api.example.com/v1/broadcasts/<id>/preview -d '{ "email": "jane@example.org" }' ...
curl -X POST https://api.example.com/v1/broadcasts/<id>/test -d '{ "to": "me@example.com" }' ...

# 3. Send now, or later
curl -X POST https://api.example.com/v1/broadcasts/<id>/send -d '{ "scheduled_at": "2027-01-05T09:00:00+03:00" }' ...
```

- Content is `markdown`, `html` or a stored `template`. Per-contact placeholders:
  `{{first_name}}`, `{{last_name}}`, `{{email}}`, `{{properties.plan}}`, `{{unsubscribe_url}}`,
  `{{preferences_url}}`.
- Every mail gets a footer with unsubscribe and preference links and RFC 8058 one-click
  `List-Unsubscribe` headers. Transactional mail is never blocked by a newsletter unsubscribe.
- The audience is fixed when sending starts; people who leave mid-send are skipped.
- Broadcasts use at most the app's **broadcast share** of its daily send limit (50% by default,
  set by the operator per app), and transactional mail always goes first in the queue.
- `GET /v1/broadcasts/:id` returns `recipients` (pending, sent, skipped, failed) and
  `engagement` (delivered, bounced, complained, opened, clicked, unsubscribed).

## Webhooks

| Event | When |
|---|---|
| `contact.created`, `contact.updated`, `contact.deleted` | A contact changed through the API, a form or the preference center (imports announce new contacts only) |
| `contact.subscribed` | Double opt-in confirmed, resubscribed, or joined a topic (`scope`, `topics`) |
| `contact.unsubscribed` | Left all broadcasts or a topic (`scope`, `topics`, and `broadcast_id` when the link of a broadcast was used) |
| `broadcast.sent` | A broadcast finished; `data` is the broadcast with its counts |

## SDK and MCP

The [TypeScript SDK](../sdk/README.md) has `contacts`, `topics`, `segments`, `forms` and
`broadcasts`. The [MCP server](mcp.md) gives assistants `add_contact`, `create_broadcast`,
`preview_broadcast`, `send_test_broadcast`, `send_broadcast` and more; sending is marked
destructive so assistants confirm first.

## Coming from Resend

| Resend | biramail |
|---|---|
| Audiences | One audience per app: the app's contacts |
| `POST /audiences/:id/contacts` | `POST /v1/contacts` |
| Segments, topics | `/v1/segments`, `/v1/topics` |
| Broadcasts (`/broadcasts`, `send`) | `/v1/broadcasts`, `POST /v1/broadcasts/:id/send` |
| `{{{FIRST_NAME}}}`, `{{{RESEND_UNSUBSCRIBE_URL}}}` | `{{first_name}}`, `{{unsubscribe_url}}` (the footer is added for you) |
| React Email (`react:` in the SDK) | Same option in the biramail SDK, rendered locally with `react-dom/server`; see [React and other frameworks](email-frameworks.md) |
