# MCP server

Every biramail server is also a remote [MCP](https://modelcontextprotocol.io) server at
`https://<api host>/mcp` (Streamable HTTP, stateless). AI assistants can use it to set up apps,
send mail, read logs and manage accounts. MCP adds no new permissions: each tool calls the
service's own HTTP API with the caller's credentials.

## Credentials and tools

| Credential | Scope | Example tools |
| --- | --- | --- |
| `ADMIN_TOKEN` | operator | `setup_app`, `list_apps`, `update_app`, keys, domains, addresses, webhooks, `search_logs`, `overview`, `outbound_queue`, `pause_sending`, `create_pass`, `get_warmup`, `update_warmup`, and every app-key management tool per app (see below) |
| `bmg_...` guest key (made on the console's MCP page) | guest | the operator's app tools, limited to the guest's own apps and pass limits, `my_pass` |
| `bm_...` app API key | one app | `send_email`, `get_email`, `list_templates`, `save_template`, accounts, mail (see below), domains, webhooks, magic links, invite codes, addresses, contacts, topics, segments, broadcasts (`create_broadcast`, `preview_broadcast`, `send_test_broadcast`, `send_broadcast`) |
| `bmo_...` OAuth access token | what the user granted | same as the identity behind it; a mailbox grant gets only that mailbox's mail tools |

Mail tools work on one mailbox (account) of the app: `list_mailboxes`, `list_messages` (filter by
mailbox, full-text search with `q`, cursor paging), `get_message`, `get_thread`, `get_attachment`
(text files as text, others as base64, up to 5 MB), `update_message` (read, star, move),
`delete_message`, `reply_message` and `forward_message` (`mode: draft` only saves to Drafts),
`create_draft` and `send_draft`. The operator and guest connections have no mail tools: reading
mail needs an app key, a one-app grant or a mailbox grant.

Operator and guest connections also get the app-key management tools with an extra `app_id`:
account settings and forwarding (`update_account`), deletes (`delete_account`, `delete_webhook`,
`delete_domain`, `release_address`), templates, contacts, topics, segments, broadcasts and invite
codes. Sending mail and reading mailboxes are left out on purpose.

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
the console and asks whether to grant access to everything or to one app.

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
