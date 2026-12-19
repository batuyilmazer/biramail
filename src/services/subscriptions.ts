import { and, asc, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import {
  type AudienceTokens,
  CONFIRM_TTL_SECONDS,
  type ConfirmPayload,
} from '../audiences/tokens.js'
import type { Db } from '../db/client.js'
import {
  type App,
  apps,
  broadcastRecipients,
  broadcasts,
  type Contact,
  contacts,
  type SignupForm,
  segmentContacts,
  segments,
  signupForms,
  topics,
} from '../db/schema.js'
import { language as installLanguage } from '../i18n/index.js'
import { ApiError, notFound } from '../lib/errors.js'
import { publicUrlSchema } from '../lib/safe-http.js'
import type { OutboundQueue } from '../outbound/queue.js'
import { LANGUAGES, type Language, render } from '../templates/index.js'
import { sendSecret } from '../templates/send.js'
import { recordEmailEvents } from '../webhooks/events.js'
import type { AudienceService } from './audiences.js'
import type { ContactEventContext, ContactService } from './contacts.js'
import { assertOwnAddress } from './domains.js'
import type { EmailService } from './emails.js'

export const MAX_FORMS_PER_APP = 20
/** Confirmation mails one address gets per day (stops using a form to flood someone). */
const MAX_CONFIRMS_PER_ADDRESS = 3
const CONFIRM_WINDOW_MS = 24 * 3_600_000

const formFields = {
  name: z.string().trim().min(1).max(100),
  title: z.string().trim().max(200).nullable().optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  topic_ids: z.array(z.uuid()).max(20).optional(),
  segment_id: z.uuid().nullable().optional(),
  ask_name: z.boolean().optional(),
  language: z.enum(LANGUAGES).nullable().optional(),
  redirect_url: publicUrlSchema.nullable().optional(),
  from: z.email().max(320).nullable().optional(),
  enabled: z.boolean().optional(),
}
export const createFormSchema = z.object(formFields).strict()
export const updateFormSchema = z.object(formFields).partial().strict()

export function serializeForm(f: SignupForm, baseUrl: string) {
  const url = `${baseUrl}/s/${f.id}`
  return {
    object: 'form' as const,
    id: f.id,
    name: f.name,
    title: f.title,
    description: f.description,
    topic_ids: f.topicIds,
    segment_id: f.segmentId,
    ask_name: f.askName,
    language: f.language,
    redirect_url: f.redirectUrl,
    from: f.fromAddress,
    enabled: f.enabled,
    url,
    embed_html: embedHtml(url, f.askName),
    created_at: f.createdAt.toISOString(),
    updated_at: f.updatedAt.toISOString(),
  }
}

const attr = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/** A plain HTML form that posts to the hosted endpoint; works on any site without scripts. */
function embedHtml(url: string, askName: boolean): string {
  return [
    `<form action="${attr(url)}" method="post">`,
    askName
      ? '  <input type="text" name="first_name" placeholder="Name" autocomplete="given-name">'
      : '',
    '  <input type="email" name="email" placeholder="you@example.com" required autocomplete="email">',
    '  <input type="text" name="website" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px" aria-hidden="true">',
    '  <button type="submit">Subscribe</button>',
    '</form>',
  ]
    .filter(Boolean)
    .join('\n')
}

export interface PreferenceView {
  app: App
  contact: Contact
  topics: { id: string; name: string; description: string | null; subscribed: boolean }[]
}

/**
 * Signup forms, double opt-in and the preference center (decisions B2, B3). Every lookup goes
 * by the app of the form or of the signed token.
 */
export class SubscriptionService {
  private readonly confirmsSent = new Map<string, number[]>()

  constructor(
    private readonly db: Db,
    private readonly deps: {
      contacts: ContactService
      audiences: AudienceService
      emails: EmailService
      queue: OutboundQueue
      tokens: AudienceTokens
      baseUrl: string
      now?: () => number
    },
  ) {}

  private now() {
    return this.deps.now?.() ?? Date.now()
  }

  // ---------- forms ----------

  list(app: App) {
    return this.db
      .select()
      .from(signupForms)
      .where(eq(signupForms.appId, app.id))
      .orderBy(asc(signupForms.createdAt))
  }

  async get(app: App, id: string): Promise<SignupForm> {
    if (!z.uuid().safeParse(id).success) throw notFound('Form')
    const [f] = await this.db
      .select()
      .from(signupForms)
      .where(and(eq(signupForms.appId, app.id), eq(signupForms.id, id)))
    if (!f) throw notFound('Form')
    return f
  }

  /** The form and its app, for the public page; null when unknown, disabled or app inactive. */
  async publicForm(id: string): Promise<{ form: SignupForm; app: App } | null> {
    if (!z.uuid().safeParse(id).success) return null
    const [row] = await this.db
      .select({ form: signupForms, app: apps })
      .from(signupForms)
      .innerJoin(apps, eq(apps.id, signupForms.appId))
      .where(eq(signupForms.id, id))
    if (!row?.form.enabled || row.app.status !== 'active') return null
    return row
  }

  private async checkRefs(app: App, input: z.infer<typeof updateFormSchema>) {
    if (input.topic_ids?.length) {
      const own = await this.db
        .select({ id: topics.id })
        .from(topics)
        .where(and(eq(topics.appId, app.id), inArray(topics.id, input.topic_ids)))
      if (own.length !== new Set(input.topic_ids).size) {
        throw new ApiError(422, 'validation_error', 'Unknown topic in topic_ids')
      }
    }
    if (input.segment_id) await this.deps.audiences.getSegment(app, input.segment_id)
    if (input.from) await assertOwnAddress(this.db, app, input.from)
  }

  async create(app: App, input: z.infer<typeof createFormSchema>) {
    const n = await this.db.$count(signupForms, eq(signupForms.appId, app.id))
    if (n >= MAX_FORMS_PER_APP) {
      throw new ApiError(422, 'too_many_forms', `At most ${MAX_FORMS_PER_APP} forms per app`)
    }
    await this.checkRefs(app, input)
    const [f] = await this.db
      .insert(signupForms)
      .values({
        appId: app.id,
        name: input.name,
        title: input.title ?? null,
        description: input.description ?? null,
        topicIds: [...new Set(input.topic_ids ?? [])],
        segmentId: input.segment_id ?? null,
        askName: input.ask_name ?? false,
        language: input.language ?? null,
        redirectUrl: input.redirect_url ?? null,
        fromAddress: input.from?.toLowerCase() ?? null,
        enabled: input.enabled ?? true,
      })
      .returning()
    if (!f) throw new Error('insert returned no row')
    return f
  }

  async update(app: App, id: string, input: z.infer<typeof updateFormSchema>) {
    const current = await this.get(app, id)
    await this.checkRefs(app, input)
    const set: Partial<typeof signupForms.$inferInsert> = {}
    if (input.name !== undefined) set.name = input.name
    if (input.title !== undefined) set.title = input.title
    if (input.description !== undefined) set.description = input.description
    if (input.topic_ids !== undefined) set.topicIds = [...new Set(input.topic_ids)]
    if (input.segment_id !== undefined) set.segmentId = input.segment_id
    if (input.ask_name !== undefined) set.askName = input.ask_name
    if (input.language !== undefined) set.language = input.language
    if (input.redirect_url !== undefined) set.redirectUrl = input.redirect_url
    if (input.from !== undefined) set.fromAddress = input.from?.toLowerCase() ?? null
    if (input.enabled !== undefined) set.enabled = input.enabled
    if (!Object.keys(set).length) return current
    const [f] = await this.db
      .update(signupForms)
      .set(set)
      .where(and(eq(signupForms.appId, app.id), eq(signupForms.id, current.id)))
      .returning()
    if (!f) throw notFound('Form')
    return f
  }

  async delete(app: App, id: string) {
    const current = await this.get(app, id)
    await this.db
      .delete(signupForms)
      .where(and(eq(signupForms.appId, app.id), eq(signupForms.id, current.id)))
  }

  /** The form's topics with their names (oldest first), for the hosted page. */
  async formTopics(form: SignupForm) {
    if (!form.topicIds.length) return []
    return this.db
      .select({ id: topics.id, name: topics.name, description: topics.description })
      .from(topics)
      .where(and(eq(topics.appId, form.appId), inArray(topics.id, form.topicIds)))
      .orderBy(asc(topics.createdAt))
  }

  // ---------- double opt-in ----------

  private canSendConfirm(appId: string, email: string): boolean {
    const key = `${appId}|${email}`
    const cutoff = this.now() - CONFIRM_WINDOW_MS
    const sent = (this.confirmsSent.get(key) ?? []).filter((t) => t > cutoff)
    if (sent.length >= MAX_CONFIRMS_PER_ADDRESS) return false
    sent.push(this.now())
    this.confirmsSent.set(key, sent)
    return true
  }

  /**
   * Mails the double opt-in link with the `subscribe_confirm` template. Returns the email id,
   * or null when the address already got too many confirmations today.
   */
  async sendConfirmation(
    app: App,
    contact: Contact,
    opts: {
      topicIds?: string[]
      segmentId?: string | null
      redirectUrl?: string | null
      language?: Language | null
      from?: string | null
    } = {},
  ): Promise<string | null> {
    if (!this.canSendConfirm(app.id, contact.email)) return null
    const topicIds = [...new Set(opts.topicIds ?? [])]
    const names = topicIds.length
      ? await this.db
          .select({ name: topics.name })
          .from(topics)
          .where(and(eq(topics.appId, app.id), inArray(topics.id, topicIds)))
      : []
    const token = this.deps.tokens.confirm({
      appId: app.id,
      contactId: contact.id,
      topicIds,
      segmentId: opts.segmentId ?? null,
      redirectUrl: opts.redirectUrl ?? null,
    })
    const lang = (contact.language as Language | null) ?? opts.language ?? installLanguage()
    const rendered = render(
      'subscribe_confirm',
      {
        link: `${this.deps.baseUrl}/s/confirm/${token}`,
        ...(names.length
          ? {
              list: names
                .map((n) => n.name)
                .join(', ')
                .slice(0, 200),
            }
          : {}),
        expires_in_minutes: CONFIRM_TTL_SECONDS / 60,
      },
      { language: lang, appName: app.name },
    )
    const message = await sendSecret(this.deps.emails, this.deps.queue, app, {
      from: opts.from ?? undefined,
      to: contact.email,
      rendered,
      category: 'subscribe_confirm',
    })
    return message.id
  }

  /**
   * A signup from the public form. The answer is the same whether or not the address was known,
   * so the form cannot be used to find out who is subscribed.
   */
  async submit(
    form: SignupForm,
    app: App,
    input: { email: string; first_name?: string; topic_ids?: string[] },
  ): Promise<void> {
    const allowed = new Set(form.topicIds)
    const chosen = (input.topic_ids ?? []).filter((id) => allowed.has(id))
    const topicIds = form.topicIds.length <= 1 || !chosen.length ? form.topicIds : chosen
    let contact = await this.deps.contacts.find(app, input.email)
    if (!contact) {
      contact = await this.deps.contacts.create(
        app,
        {
          email: input.email,
          ...(input.first_name ? { first_name: input.first_name } : {}),
          ...(form.language ? { language: form.language as Language } : {}),
        },
        'form',
        { pending: true },
      )
    }
    if (contact.status === 'bounced' || contact.status === 'complained') return
    await this.sendConfirmation(app, contact, {
      topicIds,
      segmentId: form.segmentId,
      redirectUrl: form.redirectUrl,
      language: form.language as Language | null,
      from: form.fromAddress,
    })
  }

  /** Applies a confirmation link. Returns where to send the visitor, or null when invalid. */
  async confirm(
    token: string,
  ): Promise<{ app: App; contact: Contact; payload: ConfirmPayload } | null> {
    const payload = this.deps.tokens.verifyConfirm(token)
    if (!payload) return null
    const found = await this.contactOf(payload.appId, payload.contactId)
    if (!found) return null
    const { app, contact } = found
    if (contact.status === 'bounced' || contact.status === 'complained') return null
    if (contact.status !== 'subscribed') {
      await this.db
        .update(contacts)
        .set({ status: 'subscribed', unsubscribedAt: null })
        .where(and(eq(contacts.appId, app.id), eq(contacts.id, contact.id)))
      const after = await this.deps.contacts.get(app, contact.id)
      await this.deps.contacts.emitChange(app, contact, after)
    }
    const known = payload.topicIds.length
      ? await this.db
          .select({ id: topics.id })
          .from(topics)
          .where(and(eq(topics.appId, app.id), inArray(topics.id, payload.topicIds)))
      : []
    await this.deps.audiences.setContactTopics(
      app,
      contact,
      known.map((t) => ({ id: t.id, subscribed: true })),
    )
    if (payload.segmentId) {
      const [segment] = await this.db
        .select({ id: segments.id })
        .from(segments)
        .where(and(eq(segments.appId, app.id), eq(segments.id, payload.segmentId)))
      if (segment) {
        await this.db
          .insert(segmentContacts)
          .values({ segmentId: segment.id, contactId: contact.id })
          .onConflictDoNothing()
      }
    }
    const fresh = await this.deps.contacts.get(app, contact.id)
    return { app, contact: fresh, payload }
  }

  // ---------- preference center ----------

  private async contactOf(appId: string, contactId: string) {
    const [row] = await this.db
      .select({ app: apps, contact: contacts })
      .from(contacts)
      .innerJoin(apps, eq(apps.id, contacts.appId))
      .where(and(eq(contacts.id, contactId), eq(contacts.appId, appId)))
    return row ?? null
  }

  preferenceToken(app: App, contact: Pick<Contact, 'id'>): string {
    return this.deps.tokens.preferences({ appId: app.id, contactId: contact.id })
  }

  preferenceUrl(app: App, contact: Pick<Contact, 'id'>): string {
    return `${this.deps.baseUrl}/p/${this.preferenceToken(app, contact)}`
  }

  async preferences(token: string): Promise<PreferenceView | null> {
    const p = this.deps.tokens.verifyPreferences(token)
    if (!p) return null
    const found = await this.contactOf(p.appId, p.contactId)
    if (!found) return null
    const all = await this.deps.audiences.contactTopics(found.app, found.contact)
    return {
      ...found,
      topics: all
        .filter((t) => t.visible)
        .map((t) => ({
          id: t.id,
          name: t.name,
          description: t.description,
          subscribed: t.subscribed,
        })),
    }
  }

  /** Saves the visible topics' choices; topics left out of `subscribed` are left. */
  async savePreferences(view: PreferenceView, subscribed: Set<string>) {
    await this.deps.audiences.setContactTopics(
      view.app,
      view.contact,
      view.topics.map((t) => ({ id: t.id, subscribed: subscribed.has(t.id) })),
    )
  }

  /** Leaves every broadcast (decision B3: transactional mail is not affected). */
  async unsubscribeAll(
    view: Pick<PreferenceView, 'app' | 'contact'>,
    ctx: ContactEventContext = {},
  ) {
    await this.deps.contacts.update(view.app, view.contact.id, { unsubscribed: true }, ctx)
  }

  async resubscribe(view: Pick<PreferenceView, 'app' | 'contact'>) {
    if (view.contact.status !== 'unsubscribed') return
    await this.deps.contacts.update(view.app, view.contact.id, { unsubscribed: false })
  }

  /** Name of one of the app's topics (also invisible ones), for the leave page. */
  async topicName(view: PreferenceView, topicId: string | undefined) {
    if (!topicId) return null
    const all = await this.deps.audiences.contactTopics(view.app, view.contact)
    return all.find((t) => t.id === topicId)?.name ?? null
  }

  /** One-click leave of one topic (broadcast List-Unsubscribe), or of everything without one. */
  async oneClick(view: PreferenceView, topicId?: string, broadcastId?: string) {
    const broadcast = broadcastId ? await this.ownBroadcast(view, broadcastId) : null
    const ctx = broadcast ? { broadcastId: broadcast.id } : {}
    if (broadcast?.emailId) {
      await recordEmailEvents(this.db, [
        {
          appId: view.app.id,
          messageId: broadcast.emailId,
          recipient: view.contact.email,
          type: 'unsubscribed',
          detail: topicId ? `topic:${topicId}` : 'all',
        },
      ])
    }
    if (topicId) {
      const own = (await this.deps.audiences.contactTopics(view.app, view.contact)).find(
        (t) => t.id === topicId,
      )
      if (own) {
        await this.deps.audiences.setContactTopics(
          view.app,
          view.contact,
          [{ id: topicId, subscribed: false }],
          ctx,
        )
        return { scope: 'topic' as const, topic: own.name }
      }
    }
    await this.unsubscribeAll(view, ctx)
    return { scope: 'all' as const, topic: null }
  }

  /** The contact's recipient row of one of the app's broadcasts (for unsubscribe stats). */
  private async ownBroadcast(view: Pick<PreferenceView, 'app' | 'contact'>, id: string) {
    if (!z.uuid().safeParse(id).success) return null
    const [row] = await this.db
      .select({ id: broadcasts.id, emailId: broadcastRecipients.emailId })
      .from(broadcastRecipients)
      .innerJoin(broadcasts, eq(broadcasts.id, broadcastRecipients.broadcastId))
      .where(
        and(
          eq(broadcasts.appId, view.app.id),
          eq(broadcasts.id, id),
          eq(broadcastRecipients.contactId, view.contact.id),
        ),
      )
    return row ?? null
  }
}
