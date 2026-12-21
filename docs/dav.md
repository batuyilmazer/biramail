# Personal calendars and address books

## Enable access

Under **Apps → Limits and features**, enable Calendars or Personal contacts. Both
default to off. Mailboxes must be enabled. DAV logins also require mail access.
An account inherits each switch unless its own checkbox is cleared. Disabling access
preserves data. Deleting the mail account deletes its collections. Each enabled
home creates its default Calendar or Contacts collection on first access.

For automation, PATCH `/admin/apps/{id}` with
`{"features":{"calendars":true,"contacts":true}}`. PATCH `/v1/accounts/{id}` with
`{"contacts":false}` to opt one account out. Set it back to true to inherit.

## API keys

Quick creation in the admin panel and the setup wizard issue a full key. Copy it
when shown. The standalone POST /admin/apps endpoint still creates only the app.
GET `/admin/apps/{id}/keys` returns permissions on each key and a presets map
(full, send, read). POST to the same URL with a name and an optional permissions
array. Omitting it grants full access. An empty array grants nothing.

```json
{"name":"calendar export","permissions":["calendars.read"]}
```

Pre-migration keys retain their mail scopes. Issue a replacement key with explicit
DAV scopes, update the integration and revoke the old key when ready. Keys are
app-wide. Keep them on the server. Personal DAV clients use mailbox credentials.
The accounts.write and accounts.password permissions are both required to create
an account, including when the server generates the password. A password-only
patch requires accounts.password. PATCH returns only the account ID if the key lacks
accounts.read. Vacation and filter rules use accounts.read/write. Mailbox listings
and messages use messages.read/write. Anyone resetting a password can sign in as
that account. Invitations can also provision new accounts through public signup.

## Connect a client

Serve the API over HTTPS with a trusted certificate. Forward Authorization, Depth,
conditional headers and DAV methods to the service. The discovery endpoints
`/.well-known/caldav` and `/.well-known/carddav` redirect to `/dav/`. Use the full
mailbox address and its password. Never supply an app key as a password.

- Apple Calendar and Contacts — add an Other CalDAV or CardDAV account, choose
  manual setup and enter the API hostname. For advanced setup use SSL, port 443
  and server path `/dav/`.
- Thunderbird — create a network calendar or CardDAV address book using
  `https://api.example.com/dav/`. Select the desired collections after discovery.
- Android — use a DAV client such as DAVx⁵ with the same base URL and credentials.
  Direct synchronization to Google accounts is outside this release.

Check that edits and deletions propagate in both directions. These instructions
are a setup guide, not a certification of client compatibility.

## HTTP API

The base path is `/v1/accounts/{accountId}/calendars` or
`/v1/accounts/{accountId}/contacts`. The latter is independent of the audience
API at /v1/contacts. Scopes are calendars.read/write and addressbooks.read/write.

- GET the base path for collections. POST `{"name":"Work"}` and retain its slug.
- GET `/{slug}` for item metadata. PATCH with a name to rename it. DELETE removes
  a non-default collection and all its contents.
- GET `/{slug}/{path}` for content, UID and ETag. PUT a JSON object whose content
  field contains one complete iCalendar 2.0 VEVENT series or vCard 3.0/4.0.
  REST also accepts raw UTF-8 with Content-Type text/calendar or text/vcard.
  Request the same media type with Accept on GET. DAV uses raw UTF-8 text. Use If-None-Match * to create
  and If-Match with the returned ETag to update or DELETE. A stale write returns
  412. A UID conflict returns 409. See the [SDK examples](../sdk/README.md).

DAV discovery returns account-specific homes. Keep sync tokens per collection.
An empty token starts a sync. Apply 404 entries as deletions and restart with
an empty token if the server rejects a token. When a 207 response includes a
507 status for the collection, apply that page and repeat with the returned token. The default slug is `default`.
Use ASCII names up to 240 characters with letters, digits, underscores, plus,
hyphen, @ and non-leading dots. Requests are limited to 2 MiB, XML to 256,000
characters, multiget to 500 paths, collections to 1,000 live records and 32 MiB
of content. Queries stop at 20,000 recurrence iterations per series. Complex
parameter filters, scheduling, sharing, VTODO and timezone conversion of returned
content are outside this implementation.
