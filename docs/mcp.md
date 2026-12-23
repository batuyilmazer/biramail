# MCP server

Every biramail server is also a remote [MCP](https://modelcontextprotocol.io) server at
`https://<api host>/mcp` (Streamable HTTP, stateless). AI assistants can use it to set up apps,
send mail, read logs and manage accounts. MCP adds no new permissions: each tool calls the
service's own HTTP API with the caller's credentials.

## Credentials and tools

| Credential | Scope | Example tools |
| --- | --- | --- |
| `ADMIN_TOKEN` | operator | `setup_app`, `list_apps`, `update_app` (also `status`: turn a suspended app back on), `get_app_usage`, keys, domains, addresses, webhooks, `search_logs`, `log_stats`, `overview`, `outbound_queue`, `retry_outbound`, `cancel_outbound`, `list_suppressions`, `delete_suppression`, `check_blocklists`, `dmarc_reports`, `tls_reports`, `list_all_accounts`, `set_account_quota`, `pause_sending`, passes, `get_warmup`, `update_warmup`, and every app-key management tool per app (see below) |
| `bmg_...` guest key (made on the console's MCP page) | guest | the operator's app tools, limited to the guest's own apps and pass limits, `my_pass`, and the mail tools, `send_email`, `get_email` and `list_emails` per app (see [One connection for a guest](#one-connection-for-a-guest)) |
| `bm_...` app API key | one app | `send_email`, `send_batch`, `get_email`, `reschedule_email`, `cancel_email`, templates (`get_template`, `preview_template`, `save_template`), accounts, auto-reply (`set_vacation`), rules (`get_rules`, `set_rules`), catch-all, mail (see below), domains, webhooks (update, rotate secret, deliveries, retry), magic links, invite codes, addresses, contacts (import, export, topics), topics, segments (members), signup forms, broadcasts |
| `bmo_...` OAuth access token | what the user granted | same as the identity behind it; a mailbox grant gets only that mailbox's mail tools |

Mail tools work on one mailbox (account) of the app: `list_mailboxes`, `list_messages` (filter by
mailbox, full-text search with `q`, cursor paging), `get_message`, `get_thread`, `get_attachment`
(text files as text, others as base64, up to 5 MB), `update_message` (read, star, move),
`delete_message`, `reply_message` and `forward_message` (`mode: draft` only saves to Drafts),
`create_draft` and `send_draft`. The operator connection has no mail tools, so other people's
mailboxes stay closed to it: reading mail there needs an app key, a one-app grant or a mailbox grant.

Operator and guest connections also get the app-key management tools with an extra `app_id`:
account settings and forwarding (`update_account`), deletes (`delete_account`, `delete_webhook`,
`delete_domain`, `release_address`), templates, contacts, topics, segments, broadcasts and invite
codes, auto-reply and rules, catch-all, signup forms, webhook deliveries. For the operator, sending
mail and reading mailboxes are left out on purpose.

### One connection for a guest

A developer invite and one MCP connection cover everything a guest needs. The assistant adds
`https://<api host>/mcp`; the browser opens once, the guest types the invite code and their own
email address (not one on the server's base domain), and allows "All my apps". From then on the assistant can, in the same connection:

1. set up an app: `setup_app` (with `deliver: "chat"` when it writes the API key into the project
   itself, for the [SDK](quickstart.md));
2. open mailboxes: `create_account` (`kind: "agent"` for one only the AI uses);
3. read and answer mail: `list_messages`, `get_message`, `reply_message` and the other mail tools;
4. send: `send_email`.

All of these take the `app_id`, reach only the guest's own apps, and count against the app's daily
send limit. A suspended app cannot send or change anything. Tools of features the invite does not
allow are not listed. Batches, scheduled email changes and magic links are calls for app code
(API key), so they are not in the guest's list either; that keeps it under the 100 tools per server
that some clients accept.

### API keys

`create_api_key` (and `setup_app`) choose what the key may do: `access: "send"` (only
`POST /v1/emails`), `"read"` (read-only) or `"full"` (default), or an exact `permissions` list
(`list_api_keys` shows the presets).

A new key does not appear in the chat by default (`deliver: "link"`): the result has
`api_key.reveal_url`, a console link that works once, for 10 minutes, and only for the person
signed in to the console as the operator or the guest who made it. Code and `.env` lines in the
result say `BIRAMAIL_KEY_FROM_LINK` where the key goes. The link is kept in memory, so a restart
drops it; revoke and make the key again then. Ask for `deliver: "chat"` only when the assistant
must put the key into code or a server itself.

### DNS checks

`get_dns_records` also reads live DNS (`live`): whether an MX of the app's `<slug>.<base>` domain
points to the server, whether SPF is there, and whether the name has its own A/AAAA/CNAME record,
which the base domain's wildcard does not cover. `check_slug` returns the same check (`dns`)
before an app is created. See the [Quickstart](quickstart.md#when-the-wildcard-does-not-cover-your-app).

### Mailbox grants (AI assistants)

On the consent page anyone with a mailbox can connect it to an AI: sign in with the mailbox's
address and mail password (admins and guests can also pick a mailbox of their apps). The client
then sees only that mailbox: `get_mailbox` and the mail tools above, without `account_id`.

The consent page has an "AI may send" checkbox, off by default. Off: `reply_message` and
`forward_message` only save drafts, and there is no `send_draft` or `send_message`, so a person
sends from their mail client. On: the AI also gets `send_draft` and `send_message`; every send
counts against the grant's daily limit (50 per UTC day, error `ai_send_limit`), on top of the
normal outbound limits. Grants are listed on the console's MCP page (admin: all of them).

Briefings are made by the AI client, not by the server: for example a Claude scheduled task every
morning calls `list_messages` with `since` (the last briefing) or `unread: true`, summarises the
mail and tags what needs action with `update_message` `add_labels` (labels are IMAP/JMAP keywords,
so mail clients show them too). `list_messages` `label` lists a triage queue.

### Agent mailboxes

An app can open mailboxes for its own AI agents: `create_account` (or `POST /v1/accounts`) with
`kind: "agent"`, for example `support@shop.example.com`. Agent mailboxes have no password and no
IMAP, JMAP or SMTP login; the agent works in them with the mail tools (app key or one-app grant),
and a webhook on `email.received` tells it when mail arrives. The app's account and sending limits
apply.

Destructive tools (delete, cancel, `send_broadcast`) carry `destructiveHint`. The resource `biramail://guide` is
a short developer guide, and the prompt `add_email_to_project` walks an assistant through adding
email to a codebase.

## Connecting

With a key, for example in Claude Code:

```sh
claude mcp add --transport http biramail https://api.example.com/mcp \
  --header "Authorization: Bearer <key>"
```

Without a key, through OAuth: add `https://api.example.com/mcp` as a custom connector in your
client (claude.ai, Claude Desktop or mobile, or `claude mcp add --transport http biramail
https://api.example.com/mcp` and then Authenticate in `/mcp`). The server signs you in through
the console and asks whether to grant access to everything, to one app or to one mailbox.

## OAuth details

biramail is its own OAuth 2.1 authorization server.

- Discovery: an unauthenticated request to `/mcp` returns `401` with
  `WWW-Authenticate: Bearer resource_metadata=...`; metadata is served at
  `/.well-known/oauth-protected-resource[/mcp]` (RFC 9728) and
  `/.well-known/oauth-authorization-server` (RFC 8414).
- Client registration: dynamic registration (`POST /oauth/register`, public clients only, 30 per
  hour per IP) or a Client ID Metadata Document (an https `client_id`, fetched and cached for 24
  hours). Loopback redirect URIs match on any port.
- `POST /oauth/token` supports `authorization_code` (S256 PKCE required, codes live 5 minutes and
  are single use; reuse revokes the grant) and `refresh_token` (rotated on every use). Access
  tokens last 1 hour, refresh tokens 30 days. `POST /oauth/revoke` follows RFC 7009.
- Grants are listed on the console's MCP page and can be revoked there.

## Installing biramail with an AI agent

That is a different flow, through the `biramail` CLI rather than this server: see
[install-with-ai.md](install-with-ai.md).
