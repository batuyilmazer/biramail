# Migrating from Amazon SES

This guide moves an app that sends through Amazon SES (the AWS SDK's `SendEmailCommand`, SES
SMTP, or SNS notifications) to biramail. SES and biramail have different request shapes, so
unlike [Resend](migrating-from-resend.md) this is a small code change, usually one function.

In this guide `https://api.example.com` is your biramail server and `shop.example.com` is your
app's mail domain.

## Overview

| | Amazon SES | biramail |
|---|---|---|
| Credentials | AWS access key + secret, region | one `bm_...` API key per app |
| Send | `SendEmailCommand` (v2) / `SendEmail` (v1) | `POST /v1/emails` |
| Many at once | `SendBulkEmailCommand` | `POST /v1/emails/batch` (100) |
| Raw MIME | `SendRawEmail` / `Content.Raw` | SMTP submission with a mailbox, or rebuild as JSON (see below) |
| Templates | `CreateEmailTemplate` + `Template` | stored templates (`POST /v1/templates`) and `template` in the send body |
| Identities | verify domain/address in SES | the app's `@shop.example.com` works at once; own domains with `POST /v1/domains` |
| Sandbox | yes, until AWS lifts it | no sandbox; per-app daily limit instead |
| Events | SNS topics / configuration sets | signed webhooks (`POST /v1/webhooks`) |
| Suppression list | account level | per app, automatic on hard bounce and complaint |
| Retries / dedup | none | `Idempotency-Key` header, 24 h |

## 1. Create an app and a key

Create the app in the console, with the admin API or through an AI assistant (see the
[Quickstart](quickstart.md#1-create-an-app-and-an-api-key)). A key that only sends is enough for
most SES code: choose **send only** in the console, or `access: "send"` in the MCP
`create_api_key` tool. Put it in the app's environment instead of the AWS variables:

```sh
# before
AWS_ACCESS_KEY_ID=...
AWS_SECRET_ACCESS_KEY=...
AWS_REGION=eu-central-1
SES_FROM=noreply@shop.com

# after
BIRAMAIL_API_KEY=bm_...
BIRAMAIL_BASE_URL=https://api.example.com
MAIL_FROM=noreply@shop.example.com
```

## 2. Replace the send call

### Field mapping (SES v2 `SendEmailCommand`)

| SES | biramail `POST /v1/emails` |
|---|---|
| `FromEmailAddress` (v1: `Source`) | `from` (`"Shop <noreply@shop.example.com>"` works) |
| `Destination.ToAddresses` | `to` (string or array, up to 50) |
| `Destination.CcAddresses` / `BccAddresses` | `cc` / `bcc` |
| `ReplyToAddresses` | `reply_to` |
| `Content.Simple.Subject.Data` (v1: `Message.Subject.Data`) | `subject` |
| `Content.Simple.Body.Html.Data` | `html` |
| `Content.Simple.Body.Text.Data` | `text` |
| `Content.Simple.Headers` | `headers` (object) |
| `EmailTags` (`Name`/`Value`) | `tags` (`name`/`value`) |
| `Content.Template` (`TemplateName`, `TemplateData`) | `template: { name, variables }` |
| `ConfigurationSetName` | not needed: events go to the app's webhooks |
| `MessageId` in the response | `id` in the response |

`Charset` fields go away: biramail always sends UTF-8.

### Before (AWS SDK v3)

```ts
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2'

const ses = new SESv2Client({ region: process.env.AWS_REGION })

export async function sendMail(to: string, subject: string, html: string, text?: string) {
  const out = await ses.send(
    new SendEmailCommand({
      FromEmailAddress: process.env.SES_FROM,
      Destination: { ToAddresses: [to] },
      ReplyToAddresses: ['support@shop.com'],
      Content: {
        Simple: {
          Subject: { Data: subject, Charset: 'UTF-8' },
          Body: { Html: { Data: html, Charset: 'UTF-8' }, Text: { Data: text ?? '', Charset: 'UTF-8' } },
        },
      },
    }),
  )
  return out.MessageId
}
```

### After, with `fetch` (no dependency)

```ts
export async function sendMail(to: string, subject: string, html: string, text?: string) {
  const res = await fetch(`${process.env.BIRAMAIL_BASE_URL}/v1/emails`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.BIRAMAIL_API_KEY}`,
      'Content-Type': 'application/json',
      // Optional: the same key within 24 hours never sends twice (safe retries).
      'Idempotency-Key': crypto.randomUUID(),
    },
    body: JSON.stringify({
      from: process.env.MAIL_FROM,
      to,
      reply_to: 'support@shop.example.com',
      subject,
      html,
      text,
    }),
  })
  const body = await res.json()
  if (!res.ok) throw new Error(`biramail ${res.status}: ${body.error?.code} ${body.error?.message}`)
  return body.id as string
}
```

### After, with the SDK

```ts
import { Biramail } from 'biramail'

const mail = new Biramail(process.env.BIRAMAIL_API_KEY!, { baseUrl: process.env.BIRAMAIL_BASE_URL })

export async function sendMail(to: string, subject: string, html: string, text?: string) {
  const { data, error } = await mail.emails.send({ from: process.env.MAIL_FROM!, to, subject, html, text })
  if (error) throw new Error(`${error.code}: ${error.message}`)
  return data!.id
}
```

The SDK never throws for API errors; it returns `{ data, error }`.

### Errors

SES throws exceptions such as `MessageRejected`, `MailFromDomainNotVerifiedException` or
`TooManyRequestsException`. biramail answers with an HTTP status and
`{ error: { code, message, details } }`:

| Situation | SES | biramail |
|---|---|---|
| Bad input | `BadRequestException` | `422 validation_error` (`details` lists the fields) |
| Sender not allowed | `MailFromDomainNotVerifiedException` | `422 invalid_sender` (send from the app's domain, a verified own domain or a claimed address) |
| Sending limit | `TooManyRequestsException`, `LimitExceededException` | `429` (`daily_limit_reached` for the app's 24 hour limit, or the request rate) |
| Suppressed recipient | silently dropped or `MessageRejected` | accepted; the recipient gets status `suppressed` and an `email.suppressed` event |

### Attachments and raw MIME

`SendRawEmail` (or v2 `Content.Raw`) callers usually build MIME only to add attachments. Send the
parts as JSON instead: `attachments: [{ filename, content, content_type }]`, with `content` in
base64 (up to 20 files). If you must send a finished MIME message, open a mailbox for the sender
(`POST /v1/accounts`) and send it over SMTP submission (port 587 or 465) with that mailbox's
address and password; most mail libraries (Nodemailer, Python `smtplib`) can do that with a
config change.

### SES SMTP interface

Apps that talk to `email-smtp.<region>.amazonaws.com` with SMTP credentials can keep their SMTP
code: point it at your server's submission port and log in with a mailbox of the app, sending
from that mailbox's address.

### Templates

SES templates (`{{name}}` placeholders) map to biramail stored templates, which use the same
placeholder style (with optional fallbacks, `{{name|there}}`):

```sh
curl -X POST https://api.example.com/v1/templates \
  -H "Authorization: Bearer $BIRAMAIL_API_KEY" -H "Content-Type: application/json" \
  -d '{ "name": "welcome", "subject": "Welcome, {{name}}", "html": "<p>Hi {{name}}</p>" }'
```

Then send with `"template": { "name": "welcome", "variables": { "name": "Jane" } }` in place of
`Content.Template` and `TemplateData`. Built-in templates for verification codes, magic links and
receipts are listed by `GET /v1/templates`.

## 3. Move bounce and complaint handling

SES publishes `Bounce`, `Complaint` and `Delivery` notifications to SNS. biramail posts signed
webhooks straight to your endpoint:

| SES notification | biramail event |
|---|---|
| `Send` | `email.sent` |
| `Delivery` | `email.delivered` |
| `DeliveryDelay` | `email.delivery_delayed` |
| `Bounce` (`Permanent`) | `email.bounced` |
| `Complaint` | `email.complained` |
| `Reject` | `email.suppressed` or a `4xx` answer to the send call |
| `Open` / `Click` | `email.opened` / `email.clicked` (tracking is off by default) |

Create the endpoint with `POST /v1/webhooks` (or in the console), save the secret it returns and
check each delivery with `verifyWebhook` from the SDK (Standard Webhooks signatures; the
`svix-*` headers are sent too). You no longer need the SNS subscription confirmation step.
Hard-bounced and complaining addresses are suppressed for the app automatically, so code that
kept its own SES suppression list can usually be removed.

## 4. Choose the sending domain

- **Fastest:** send from the app's own domain (`@shop.example.com`). It works right away, with no
  DNS changes on your side, as long as the server's wildcard records cover the name (see
  [the exception](quickstart.md#when-the-wildcard-does-not-cover-your-app)).
- **A shared address:** with the operator's permission an app can claim
  `<name>@example.com` (`POST /v1/addresses`) and send from it.
- **Your own domain** (the one you verified in SES): `POST /v1/domains { "domain": "shop.com" }`
  returns the records to publish (verification TXT, MX, SPF, DKIM, DMARC), then
  `POST /v1/domains/:id/verify`. Keep the SES DKIM CNAMEs until traffic has moved, then remove
  them and `amazonses.com` from your SPF record.

## Migration checklist

1. Create the app and a send-only key; replace the AWS variables.
2. Replace the send function (above) and remove `@aws-sdk/client-ses*` from the dependencies.
3. Create a webhook for bounces and complaints; remove the SNS topics and subscriptions.
4. Send a test to yourself and check it with `GET /v1/emails/:id` (per-recipient status).
5. Move templates if you used SES templates.
6. When nothing goes through SES any more, delete the IAM user or key that sent mail.
