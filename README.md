# biramail

A self-hosted, multi-tenant mail server with a Resend-compatible API.

biramail gives each of your apps its own isolated mail tenant: an API key, a sub-domain
(`shop.example.com`), mailboxes, custom domains and webhooks. Apps send transactional mail through
an HTTP API that speaks Resend's shapes. People read their mail in any client over IMAP, POP3 or
JMAP, and AI assistants can work in a mailbox over MCP. biramail runs the whole engine itself
(inbound MX, outbound queue with DKIM and direct delivery, storage, protocols) and does not wrap
another mail server.

One command installs it on a Linux server:

```sh
curl -fsSL https://raw.githubusercontent.com/batuyilmazer/biramail/main/install.sh | sudo sh
```

## Features

- **Apps as tenants.** Each app is isolated: its own API keys, accounts, domains, limits and
  logs. Apps get `<slug>.<your domain>` with no extra DNS, and can add custom domains (TXT
  verification, per-domain DKIM).
- **Send API.** `POST /v1/emails` with Resend's request and error shapes, batch send,
  idempotency keys, scheduled send and cancel, delivery TTL, open and click tracking, ready-made
  templates (verification code, magic link, notice). The official `resend` SDK works by pointing
  it at biramail. API keys can be full, read-only, send-only or limited to exact permissions.
- **Outbound delivery.** Queue with retries, per-domain DKIM, direct MX delivery, bounce and
  complaint handling, suppression list, IP warm-up and per-provider pacing, outbound spam guard,
  List-Unsubscribe.
- **Inbound mail.** SMTP MX with SPF, DKIM and DMARC checks, Rspamd spam filtering, per-IP
  limits, forwarding with SRS, plus addressing, catch-all, auto-replies and rules.
- **Signed webhooks** for delivery, bounce, complaint, open, click and inbound events.
- **Mail clients.** IMAP (with IDLE, QUOTA and more), POP3, SMTP submission and JMAP (RFC 8620 and
  8621, push). Autoconfig, Autodiscover, Apple profiles and MTA-STS are served for you.
- **Calendars and contacts.** Personal CalDAV and CardDAV sync per mailbox, off by default
  ([docs/dav.md](docs/dav.md)).
- **App building blocks.** Magic links and invite codes for your apps' own users.
- **Admin console** at `/console`: apps, accounts, domains, webhooks, logs, outbound queue and
  developer passes for friends who build on your server.
- **MCP server** at `/mcp`, with OAuth. AI assistants can set up and manage apps, or connect to a
  single mailbox to search, read and draft replies. Sending from a connected mailbox is off until
  you allow it, and has a daily limit. For a guest, one connection does it all: set up apps, open
  mailboxes, read and send their mail. Apps can also open mailboxes for their own AI agents
  ([docs/mcp.md](docs/mcp.md)).
- **Newsletters.** Contacts, segments, topics, signup forms and broadcasts in Resend's model, plus
  stored templates ([docs/newsletters.md](docs/newsletters.md)).
- **Protection against abuse.** Limits on password guessing, webhook calls kept off private
  networks, and automatic pausing of apps whose bounce or complaint rate gets too high.
- **English and Turkish** UI and templates (`DEFAULT_LANGUAGE`).

## How it compares

biramail sits between two kinds of product: self-hosted mail servers (mailboxes for people) and
developer email APIs (sending for apps). This table is our honest reading of each project's own
docs as of December 2026. Prices are from each vendor's pricing page. If something here is wrong
or out of date, please open an issue.

| | biramail | [Stalwart](https://stalw.art) | [Mailcow](https://mailcow.email) | [Postal](https://github.com/postalserver/postal) | [Resend](https://resend.com) |
| --- | --- | --- | --- | --- | --- |
| Self-hosted | ✅ | ✅ | ✅ | ✅ | ❌ (their cloud) |
| Price | ✅ (free) | ✅ (free Community edition; Enterprise is paid per mailbox) | ✅ (free; paid support optional) | ✅ (free) | ❌ (paid; free tier 3,000 mails a month and 100 a day, Pro from $20 a month, newsletters from $40 a month) |
| Mailboxes over IMAP / POP3 | ✅ | ✅ | ✅ | ❌ | ❌ |
| JMAP | ✅ | ✅ | ❌ | ❌ | ❌ |
| Calendars and contacts (CalDAV / CardDAV) | ✅ (personal; no sharing or meeting invitations yet) | ✅ | ✅ (SOGo) | ❌ | ❌ |
| Exchange / ActiveSync clients | ❌ | ✅ | ✅ (ActiveSync via SOGo) | ❌ | ❌ |
| Sieve filters | ❌ (JSON rules instead) | ✅ | ✅ | ❌ | ❌ |
| Plus addressing, catch-all and forwarding | ✅ (forwarding with SRS and ARC) | ✅ | ✅ | ✅ (routes to addresses, HTTP or SMTP) | ❌ (inbound webhook only; forwarding is your code) |
| Auto-reply (vacation messages) | ✅ (JMAP VacationResponse and rules) | ✅ (Sieve) | ✅ (SOGo / Sieve) | ❌ | ❌ |
| HTTP send API for apps | ✅ (Resend-compatible, batch, scheduled send and cancel, delivery TTL) | ❌ (SMTP and JMAP) | ❌ (SMTP) | ✅ (its own API) | ✅ |
| Delivery webhooks (delivered, bounce, complaint) | ✅ (signed) | ✅ (event webhooks) | ❌ | ✅ | ✅ |
| Open and click tracking | ✅ | ❌ | ❌ | ✅ | ✅ |
| Inbound mail to your app (webhook) | ✅ | ✅ (via MTA hooks) | ❌ | ✅ | ✅ |
| Magic links and invite codes for your apps' users | ✅ (one call mails a single-use link, one call verifies it) | ❌ | ❌ | ❌ | ❌ |
| Email templates | ✅ (ready-made verification code, magic link and notice, plus stored templates) | ❌ | ❌ | ❌ | ✅ (stored templates) |
| Newsletters / audiences | ✅ | ❌ | ❌ | ❌ | ✅ |
| Isolated tenants with their own API keys | ✅ (apps) | ✅ (Enterprise only) | ❌ (domains, no API tenants) | ✅ (organizations) | ✅ (teams, domain-scoped keys) |
| Permissions for other developers | ✅ (developer passes: friends sign in, set up their own apps in a wizard and get only the domains, features and limits you allow; revoking a pass pauses their apps) | ✅ (roles and permissions) | ✅ (domain admins) | ✅ (organization users) | ✅ (team members, sending-only API keys) |
| MCP server for AI assistants | ✅ (manage apps, read and draft mail, agent mailboxes) | ❌ | ❌ | ❌ | ✅ |
| Spam filtering | ✅ (Rspamd) | ✅ (built-in statistical; AI in Enterprise) | ✅ (Rspamd) | ✅ (SpamAssassin, optional) | ✅ (managed) |
| One-command install and setup checks | ✅ (installer, `biramail doctor` checks DNS, ports, TLS and blocklists and says how to fix them) | ✅ (install script, DNS records in the admin) | ✅ (install script, DNS check page) | ✅ (install script, DNS checks) | ✅ (nothing to install, domain DNS checks) |
| Backups | ✅ (`biramail backup` and `restore`; encrypted off-site copies to Cloudflare R2) | ❌ (back up the storage backend yourself) | ✅ (backup script) | ❌ (back up the database yourself) | ✅ (managed) |
| Operator alerts | ✅ (Telegram: blocklist hits, auto-paused apps, volume spikes, failed backups) | ✅ (Enterprise only: metric alerts by webhook or email) | ✅ (watchdog emails) | ❌ | ❌ |
| Clustering / high availability | ❌ (one server) | ✅ | ❌ | ✅ (multiple workers) | ✅ (managed) |
| Sending reputation handled for you | ❌ (your own IP; built-in warm-up, per-provider pacing and outbound spam guard) | ❌ (your own IP) | ❌ (your own IP) | ❌ (your own IP) | ✅ (shared IPs, dedicated IP $30 a month) |

**Pick biramail** if you want one self-hosted install that gives your apps a Resend-style API
and also gives people real mailboxes, on a domain you control.

**Pick something else** if you need shared calendars or meeting invitations, Outlook/Exchange
support, Sieve or a cluster (Stalwart; Mailcow for a classic stack with webmail), if you only send
from apps and want a battle-tested self-hosted sender (Postal), or if you would rather not run a
mail server and manage IP reputation yourself (Resend, Postmark, Amazon SES). Self-hosted
newsletters without the rest: [Listmonk](https://listmonk.app) on top of any SMTP server.

## Install

You need a Linux server with 2 GB of RAM, a domain whose DNS you control, outbound port 25 and
reverse DNS for the server's IP. The installer checks these, installs Docker if you want, and
asks for your domain:

```sh
curl -fsSL https://raw.githubusercontent.com/batuyilmazer/biramail/main/install.sh | sudo sh
biramail dns        # the DNS records to add (or --cloudflare-token to create them)
biramail up
biramail doctor     # checks DNS, ports, TLS and blocklists, and says how to fix problems
```

Non-interactive, for scripts and AI agents:

```sh
curl -fsSL .../install.sh | sudo sh -s -- --domain example.com --yes --json
```

HTTPS comes from a bundled Caddy by default; `--proxy traefik` uses an existing Traefik instead.
Details: [install/README.md](install/README.md). Installing with an AI agent:
[docs/install-with-ai.md](docs/install-with-ai.md).

## Use it from an app

Create an app in the console (or with `biramail` over MCP), install the SDK with
`npm install biramail`, then:

```ts
import { Biramail } from 'biramail'

const mail = new Biramail(process.env.BIRAMAIL_API_KEY, { baseUrl: 'https://api.example.com' })

await mail.emails.send({
  from: 'Shop <hello@shop.example.com>',
  to: 'customer@example.org',
  subject: 'Your order shipped',
  html: '<p>It is on the way.</p>',
})
```

Or with plain HTTP:

```sh
curl https://api.example.com/v1/emails \
  -H "Authorization: Bearer $BIRAMAIL_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"from":"hello@shop.example.com","to":"customer@example.org","subject":"Hi","text":"Hello"}'
```

## Documentation

| Guide | |
| --- | --- |
| [Quickstart](docs/quickstart.md) | Create an app, send, check delivery, receive webhooks |
| [Migrating from Resend](docs/migrating-from-resend.md) | Drop-in replacement: SDK, webhooks, differences |
| [Migrating from Amazon SES](docs/migrating-from-ses.md) | Field mapping, errors, webhooks instead of SNS |
| [Newsletters and templates](docs/newsletters.md) | Contacts, topics, segments, signup forms, broadcasts |
| [React and other frameworks](docs/email-frameworks.md) | Write emails as React, Vue, Svelte and other components |
| [Calendars and contacts](docs/dav.md) | CalDAV, CardDAV and API key permissions |
| [MCP server](docs/mcp.md) | Connecting AI assistants, mailbox access, tools, OAuth |
| [SDK](sdk/README.md) | TypeScript client |
| [OpenAPI spec](docs/openapi.yaml) | Reference of the app API (`/v1`) and setup endpoints |
| [Self-hosting](install/README.md) | Install folder, `biramail` command, proxy modes, backups, upgrades |
| [Install with AI](docs/install-with-ai.md) | Ready prompt and JSON contract for AI agents |
| [IP warm-up add-on](https://github.com/batuyilmazer/biramail-warmup) | Optional seed mails that build a new IP's reputation |
| [Turkish reference](docs/tr/reference.md) | The full feature reference, in Turkish |

All service settings are environment variables, documented in [.env.example](.env.example).

## Development

You need Node 26 and PostgreSQL 19 (16 still works).

```sh
cp .env.example .env    # set DATABASE_URL, ADMIN_TOKEN and MAIL_BASE_DOMAIN
npm ci
npm run dev             # applies migrations on startup
npm run lint && npm run typecheck && npm test   # tests need PostgreSQL in TEST_DATABASE_URL
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Security issues: [SECURITY.md](SECURITY.md).

## Contributors

<table>
  <tr>
    <td align="center">
      <a href="https://github.com/batuyilmazer"><img src="https://github.com/batuyilmazer.png?size=160" width="80" alt=""><br><b>batuyilmazer</b></a><br>
      Creator and maintainer
    </td>
    <td align="center">
      <a href="https://github.com/AzrielTheHellrazor"><img src="https://github.com/AzrielTheHellrazor.png?size=160" width="80" alt=""><br><b>AzrielTheHellrazor</b></a><br>
      <a href="https://github.com/batuyilmazer/biramail/pulls?q=is%3Apr+author%3AAzrielTheHellrazor">Code</a>, security report
    </td>
  </tr>
</table>

Want to join them? Start with [CONTRIBUTING.md](CONTRIBUTING.md) and the
[open issues](https://github.com/batuyilmazer/biramail/issues).

## License

The service is licensed under the [GNU Affero General Public License v3.0](LICENSE)
(AGPL-3.0-only). If you modify it and offer it to others over a network, you must offer them the
source of your modified version. The SDK in [`sdk/`](sdk/) is [MIT](sdk/LICENSE) licensed, so apps
that use it can pick any license.
