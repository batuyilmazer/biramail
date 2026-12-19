import { z } from 'zod'
import { language } from '../i18n/index.js'

/**
 * Ready-made transactional emails. Each template has a schema for its variables and English and
 * Turkish copy (default: DEFAULT_LANGUAGE); `render` returns subject, HTML and plain text. Variables are HTML-escaped, so app
 * data can never inject markup.
 */

export type Language = 'tr' | 'en'
export const LANGUAGES = ['tr', 'en'] as const

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c] ?? c)

const url = z
  .url()
  .max(2000)
  .refine((v) => /^https?:\/\//i.test(v), 'must be an http(s) URL')
const shortText = z.string().trim().min(1).max(200)
const minutes = z.number().int().min(1).max(10_080)

/** Pieces a template is built from; the layout turns them into HTML and text. */
interface Content {
  subject: string
  heading: string
  paragraphs: string[]
  /** A large monospace code (verification codes, invite codes). */
  code?: string
  button?: { label: string; url: string }
  /** Label / value rows (sign-in details, receipt lines); `total` is printed bold under them. */
  details?: [string, string][]
  total?: [string, string]
  /** Article list of a newsletter: title, optional summary and link. */
  items?: { title: string; text?: string; url?: string }[]
  /** Small print under the main content. */
  note?: string
}

interface Template<S extends z.ZodType> {
  description: string
  variables: S
  content: (v: z.infer<S>, lang: Language, appName: string) => Content
}

const define = <S extends z.ZodType>(t: Template<S>) => t

const validFor = (lang: Language, m?: number) =>
  m === undefined ? '' : lang === 'tr' ? ` ${m} dakika geçerli.` : ` It is valid for ${m} minutes.`

export const TEMPLATES = {
  verify_email: define({
    description: 'Confirm an email address with a link',
    variables: z.object({ link: url, expires_in_minutes: minutes.optional() }),
    content: (v, lang, app) =>
      lang === 'tr'
        ? {
            subject: `${app}: e-posta adresini doğrula`,
            heading: 'E-posta adresini doğrula',
            paragraphs: [`${app} hesabını tamamlamak için adresini doğrula.`],
            button: { label: 'Adresimi doğrula', url: v.link },
            note: `Bu isteği sen yapmadıysan bu maili yok sayabilirsin.${validFor(lang, v.expires_in_minutes)}`,
          }
        : {
            subject: `${app}: verify your email address`,
            heading: 'Verify your email address',
            paragraphs: [`Confirm your address to finish setting up your ${app} account.`],
            button: { label: 'Verify my address', url: v.link },
            note: `If you did not ask for this, you can ignore this email.${validFor(lang, v.expires_in_minutes)}`,
          },
  }),
  verification_code: define({
    description: 'A short numeric code to type in (2FA, sign-in, confirmation)',
    variables: z.object({
      code: z.string().regex(/^[0-9A-Za-z]{4,10}$/, '4-10 letters or digits'),
      expires_in_minutes: minutes.optional(),
    }),
    content: (v, lang, app) =>
      lang === 'tr'
        ? {
            subject: `${app} doğrulama kodun: ${v.code}`,
            heading: 'Doğrulama kodun',
            paragraphs: ['Aşağıdaki kodu ekrana gir:'],
            code: v.code,
            note: `Kodu kimseyle paylaşma.${validFor(lang, v.expires_in_minutes)}`,
          }
        : {
            subject: `Your ${app} verification code: ${v.code}`,
            heading: 'Your verification code',
            paragraphs: ['Enter this code on the screen:'],
            code: v.code,
            note: `Do not share this code with anyone.${validFor(lang, v.expires_in_minutes)}`,
          },
  }),
  password_reset: define({
    description: 'A link to choose a new password',
    variables: z.object({ link: url, expires_in_minutes: minutes.optional() }),
    content: (v, lang, app) =>
      lang === 'tr'
        ? {
            subject: `${app}: şifre sıfırlama`,
            heading: 'Şifreni sıfırla',
            paragraphs: [`${app} hesabın için şifre sıfırlama isteği aldık.`],
            button: { label: 'Yeni şifre belirle', url: v.link },
            note: `Bu isteği sen yapmadıysan şifren değişmez, bu maili yok sayabilirsin.${validFor(lang, v.expires_in_minutes)}`,
          }
        : {
            subject: `${app}: reset your password`,
            heading: 'Reset your password',
            paragraphs: [`We received a request to reset the password of your ${app} account.`],
            button: { label: 'Choose a new password', url: v.link },
            note: `If you did not ask for this, your password stays the same.${validFor(lang, v.expires_in_minutes)}`,
          },
  }),
  magic_link: define({
    description: 'A one-time sign-in link (used by /v1/magic-links)',
    variables: z.object({ link: url, expires_in_minutes: minutes.optional() }),
    content: (v, lang, app) =>
      lang === 'tr'
        ? {
            subject: `${app}: giriş linkin`,
            heading: 'Giriş yap',
            paragraphs: [`${app} hesabına girmek için aşağıdaki butona tıkla.`],
            button: { label: 'Giriş yap', url: v.link },
            note: `Link yalnızca bir kez kullanılabilir.${validFor(lang, v.expires_in_minutes)} Bu isteği sen yapmadıysan bu maili yok sayabilirsin.`,
          }
        : {
            subject: `${app}: your sign-in link`,
            heading: 'Sign in',
            paragraphs: [`Click the button below to sign in to ${app}.`],
            button: { label: 'Sign in', url: v.link },
            note: `The link can be used once.${validFor(lang, v.expires_in_minutes)} If you did not ask for it, you can ignore this email.`,
          },
  }),
  invite: define({
    description: 'An invite code, optionally with a sign-up link (used by /v1/invites)',
    variables: z.object({
      code: z.string().max(64),
      signup_url: url.optional(),
      inviter: shortText.optional(),
    }),
    content: (v, lang, app) =>
      lang === 'tr'
        ? {
            subject: v.inviter ? `${v.inviter} seni ${app}'e davet etti` : `${app} davetin`,
            heading: `${app}'e davetlisin`,
            paragraphs: [
              v.inviter
                ? `${v.inviter} seni ${app}'e davet etti. Hesabını açarken bu kodu kullan:`
                : `Hesabını açarken bu davet kodunu kullan:`,
            ],
            code: v.code,
            ...(v.signup_url ? { button: { label: 'Hesap aç', url: v.signup_url } } : {}),
          }
        : {
            subject: v.inviter ? `${v.inviter} invited you to ${app}` : `Your ${app} invite`,
            heading: `You are invited to ${app}`,
            paragraphs: [
              v.inviter
                ? `${v.inviter} invited you to ${app}. Use this code when you sign up:`
                : 'Use this invite code when you sign up:',
            ],
            code: v.code,
            ...(v.signup_url ? { button: { label: 'Sign up', url: v.signup_url } } : {}),
          },
  }),
  notice: define({
    description: 'An important notice with an optional button',
    variables: z.object({
      title: shortText,
      message: z.string().trim().min(1).max(5000),
      action_url: url.optional(),
      action_label: shortText.optional(),
    }),
    content: (v, lang) => ({
      subject: v.title,
      heading: v.title,
      paragraphs: v.message.split(/\n{2,}/),
      ...(v.action_url
        ? {
            button: {
              label: v.action_label ?? (lang === 'tr' ? 'Görüntüle' : 'View'),
              url: v.action_url,
            },
          }
        : {}),
    }),
  }),
  welcome: define({
    description: 'Welcome a new user, with an optional button to get started',
    variables: z.object({
      name: shortText.optional(),
      action_url: url.optional(),
      action_label: shortText.optional(),
    }),
    content: (v, lang, app) =>
      lang === 'tr'
        ? {
            subject: `${app}'e hoş geldin`,
            heading: v.name ? `Hoş geldin, ${v.name}` : 'Hoş geldin',
            paragraphs: [`${app} hesabın hazır. Aramıza katıldığın için teşekkürler.`],
            ...(v.action_url
              ? { button: { label: v.action_label ?? 'Başla', url: v.action_url } }
              : {}),
          }
        : {
            subject: `Welcome to ${app}`,
            heading: v.name ? `Welcome, ${v.name}` : 'Welcome',
            paragraphs: [`Your ${app} account is ready. Thanks for joining.`],
            ...(v.action_url
              ? { button: { label: v.action_label ?? 'Get started', url: v.action_url } }
              : {}),
          },
  }),
  subscribe_confirm: define({
    description: 'Confirm a newsletter subscription (double opt-in) with a link',
    variables: z.object({
      link: url,
      list: shortText.optional(),
      expires_in_minutes: minutes.optional(),
    }),
    content: (v, lang, app) => {
      const list = v.list ?? app
      return lang === 'tr'
        ? {
            subject: `${list}: aboneliğini onayla`,
            heading: 'Aboneliğini onayla',
            paragraphs: [`${list} bültenine abone olmak için aşağıdaki butona tıkla.`],
            button: { label: 'Aboneliğimi onayla', url: v.link },
            note: `Bu isteği sen yapmadıysan bu maili yok sayabilirsin; onaylamazsan abone olmazsın.${validFor(lang, v.expires_in_minutes)}`,
          }
        : {
            subject: `${list}: confirm your subscription`,
            heading: 'Confirm your subscription',
            paragraphs: [`Click the button below to subscribe to ${list}.`],
            button: { label: 'Confirm my subscription', url: v.link },
            note: `If you did not ask for this, ignore this email: you will not be subscribed.${validFor(lang, v.expires_in_minutes)}`,
          }
    },
  }),
  newsletter: define({
    description: 'A simple newsletter: title, intro and a list of articles with links',
    variables: z.object({
      title: shortText,
      intro: z.string().trim().min(1).max(5000).optional(),
      items: z
        .array(
          z.object({
            title: shortText,
            text: z.string().trim().max(2000).optional(),
            url: url.optional(),
          }),
        )
        .max(30)
        .default([]),
      action_url: url.optional(),
      action_label: shortText.optional(),
    }),
    content: (v, lang) => ({
      subject: v.title,
      heading: v.title,
      paragraphs: v.intro ? v.intro.split(/\n{2,}/) : [],
      items: v.items,
      ...(v.action_url
        ? {
            button: {
              label: v.action_label ?? (lang === 'tr' ? 'Devamını oku' : 'Read more'),
              url: v.action_url,
            },
          }
        : {}),
    }),
  }),
  login_alert: define({
    description: 'Tell a user about a new sign-in to their account',
    variables: z.object({
      time: shortText,
      ip: shortText.optional(),
      location: shortText.optional(),
      device: shortText.optional(),
      action_url: url.optional(),
    }),
    content: (v, lang, app) => {
      const tr = lang === 'tr'
      const rows: [string, string | undefined][] = [
        [tr ? 'Zaman' : 'Time', v.time],
        [tr ? 'Cihaz' : 'Device', v.device],
        [tr ? 'Konum' : 'Location', v.location],
        [tr ? 'IP adresi' : 'IP address', v.ip],
      ]
      return {
        subject: tr ? `${app} hesabına yeni giriş` : `New sign-in to your ${app} account`,
        heading: tr ? 'Yeni giriş' : 'New sign-in',
        paragraphs: [
          tr
            ? `${app} hesabına yeni bir giriş yapıldı:`
            : `There was a new sign-in to your ${app} account:`,
        ],
        details: rows.filter((r): r is [string, string] => r[1] !== undefined),
        ...(v.action_url
          ? { button: { label: tr ? 'Hesabımı koru' : 'Secure my account', url: v.action_url } }
          : {}),
        note: tr
          ? 'Bu sen değilsen şifreni hemen değiştir.'
          : 'If this was not you, change your password right away.',
      }
    },
  }),
  receipt: define({
    description: 'A receipt or order confirmation with line items and a total',
    variables: z.object({
      order_id: shortText,
      items: z
        .array(
          z.object({
            name: shortText,
            quantity: z.number().int().min(1).max(100_000).optional(),
            amount: shortText,
          }),
        )
        .min(1)
        .max(100),
      total: shortText,
      date: shortText.optional(),
      action_url: url.optional(),
    }),
    content: (v, lang, app) => {
      const tr = lang === 'tr'
      return {
        subject: tr ? `${app} siparişin: ${v.order_id}` : `Your ${app} receipt: ${v.order_id}`,
        heading: tr ? 'Teşekkürler!' : 'Thank you!',
        paragraphs: [
          tr
            ? `Sipariş no: ${v.order_id}${v.date ? ` · ${v.date}` : ''}`
            : `Order: ${v.order_id}${v.date ? ` · ${v.date}` : ''}`,
        ],
        details: v.items.map((i): [string, string] => [
          i.quantity && i.quantity > 1 ? `${i.name} × ${i.quantity}` : i.name,
          i.amount,
        ]),
        total: [tr ? 'Toplam' : 'Total', v.total],
        ...(v.action_url
          ? { button: { label: tr ? 'Siparişi görüntüle' : 'View order', url: v.action_url } }
          : {}),
      }
    },
  }),
} as const

export type TemplateName = keyof typeof TEMPLATES
export const TEMPLATE_NAMES = Object.keys(TEMPLATES) as TemplateName[]

export class TemplateError extends Error {
  constructor(
    message: string,
    readonly issues: { path: string; message: string }[],
  ) {
    super(message)
  }
}

const P_STYLE = 'margin:0 0 16px;font-size:15px;line-height:22px;color:#1f2328'
const SMALL_STYLE = 'margin:16px 0 0;font-size:12px;line-height:18px;color:#59636e'

/**
 * The ready layout: a centred white card with the app's name on top. `inner` is trusted HTML;
 * `footer` (unsubscribe links, address) is printed small under the card.
 */
export function wrapLayout(inner: string, appName: string, footer?: string): string {
  return [
    '<!DOCTYPE html><html><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1"></head>',
    '<body style="margin:0;padding:24px 12px;background:#f4f5f7;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:8px;padding:32px">',
    `<tr><td style="font-size:13px;color:#59636e;padding-bottom:16px">${escapeHtml(appName)}</td></tr>`,
    `<tr><td>${inner}</td></tr></table>`,
    footer
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px"><tr><td style="padding:16px 8px;font-size:12px;line-height:18px;color:#59636e;text-align:center">${footer}</td></tr></table>`
      : '',
    '</td></tr></table></body></html>',
  ].join('')
}

/** Plain HTML with inline styles; works in Gmail, Outlook and Apple Mail without remote assets. */
function layout(c: Content, appName: string): { html: string; text: string } {
  const p = (s: string) => `<p style="${P_STYLE}">${escapeHtml(s).replace(/\n/g, '<br>')}</p>`
  const cell = 'padding:8px 0;border-bottom:1px solid #eaeef2;font-size:14px;line-height:20px'
  const rows = (c.details ?? []).map(
    ([k, v]) =>
      `<tr><td style="${cell};color:#59636e">${escapeHtml(k)}</td><td style="${cell};color:#1f2328;text-align:right">${escapeHtml(v)}</td></tr>`,
  )
  if (c.total) {
    rows.push(
      `<tr><td style="padding:12px 0 0;font-size:15px;font-weight:600;color:#1f2328">${escapeHtml(c.total[0])}</td><td style="padding:12px 0 0;font-size:15px;font-weight:600;color:#1f2328;text-align:right">${escapeHtml(c.total[1])}</td></tr>`,
    )
  }
  const items = (c.items ?? []).map((i) => {
    const title = i.url
      ? `<a href="${escapeHtml(i.url)}" style="color:#0969da;text-decoration:none">${escapeHtml(i.title)}</a>`
      : escapeHtml(i.title)
    return (
      `<tr><td style="padding:12px 0;border-bottom:1px solid #eaeef2"><p style="margin:0 0 4px;font-size:16px;line-height:24px;font-weight:600;color:#1f2328">${title}</p>` +
      (i.text
        ? `<p style="margin:0;font-size:14px;line-height:21px;color:#1f2328">${escapeHtml(i.text).replace(/\n/g, '<br>')}</p>`
        : '') +
      '</td></tr>'
    )
  })
  const inner = [
    `<h1 style="margin:0 0 16px;font-size:20px;line-height:28px;color:#1f2328">${escapeHtml(c.heading)}</h1>`,
    ...c.paragraphs.map(p),
    rows.length
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px">${rows.join('')}</table>`
      : '',
    items.length
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px">${items.join('')}</table>`
      : '',
    c.code
      ? `<p style="margin:8px 0 24px;font-family:SFMono-Regular,Menlo,Consolas,monospace;font-size:28px;letter-spacing:4px;font-weight:600;color:#1f2328">${escapeHtml(c.code)}</p>`
      : '',
    c.button
      ? `<p style="margin:8px 0 24px"><a href="${escapeHtml(c.button.url)}" style="display:inline-block;background:#1f2328;color:#ffffff;text-decoration:none;font-size:15px;padding:12px 20px;border-radius:6px">${escapeHtml(c.button.label)}</a></p>` +
        `<p style="margin:0 0 16px;font-size:12px;line-height:18px;color:#59636e;word-break:break-all">${escapeHtml(c.button.url)}</p>`
      : '',
    c.note ? `<p style="${SMALL_STYLE}">${escapeHtml(c.note)}</p>` : '',
  ].join('')
  const text = [
    c.heading,
    '',
    ...c.paragraphs.flatMap((s) => [s, '']),
    ...(c.details?.length ? [...c.details.map(([k, v]) => `${k}: ${v}`), ''] : []),
    ...(c.total ? [`${c.total[0]}: ${c.total[1]}`, ''] : []),
    ...(c.items ?? []).flatMap((i) => [
      i.title,
      ...(i.text ? [i.text] : []),
      ...(i.url ? [i.url] : []),
      '',
    ]),
    ...(c.code ? [c.code, ''] : []),
    ...(c.button ? [`${c.button.label}: ${c.button.url}`, ''] : []),
    ...(c.note ? [c.note, ''] : []),
    `-- ${appName}`,
    '',
  ].join('\n')
  return { html: wrapLayout(inner, appName), text }
}

export interface Rendered {
  subject: string
  html: string
  text: string
}

/** Renders a template; throws TemplateError for unknown names or bad variables. */
export function render(
  name: string,
  variables: unknown,
  opts: { language?: Language; appName: string },
): Rendered {
  const template = (TEMPLATES as Record<string, Template<z.ZodType>>)[name]
  if (!template) {
    throw new TemplateError(`Unknown template ${name}`, [
      { path: 'template.name', message: `One of: ${TEMPLATE_NAMES.join(', ')}` },
    ])
  }
  const parsed = template.variables.safeParse(variables ?? {})
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => ({
      path: ['template', 'variables', ...i.path.map(String)].join('.'),
      message: i.message,
    }))
    throw new TemplateError(`Invalid variables for template ${name}`, issues)
  }
  const content = template.content(parsed.data, opts.language ?? language(), opts.appName)
  return { subject: content.subject, ...layout(content, opts.appName) }
}

/** Template names with their variables, for `GET /v1/templates`. */
export function describeTemplates() {
  return TEMPLATE_NAMES.map((name) => {
    const t = TEMPLATES[name] as Template<z.ZodType>
    const schema = z.toJSONSchema(t.variables) as {
      properties?: Record<string, unknown>
      required?: string[]
    }
    return {
      name,
      type: 'builtin' as const,
      description: t.description,
      languages: LANGUAGES,
      variables: Object.keys(schema.properties ?? {}).map((v) => ({
        name: v,
        required: schema.required?.includes(v) ?? false,
      })),
    }
  })
}
