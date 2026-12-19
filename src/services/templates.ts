import { and, asc, eq, inArray, or } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../db/client.js'
import { type App, type AppTemplate, appTemplates, type TemplateVariant } from '../db/schema.js'
import { ApiError, conflict, notFound } from '../lib/errors.js'
import { LANGUAGES, TEMPLATE_NAMES } from '../templates/index.js'
import {
  defaultTemplateLanguage,
  TEMPLATE_NAME,
  templateNameSchema,
  templateVariables,
  variantSchema,
} from '../templates/stored.js'

export const MAX_TEMPLATES_PER_APP = 200

const variants = z
  .partialRecord(z.enum(LANGUAGES), variantSchema)
  .refine((v) => Object.keys(v).length > 0, 'at least one language')

/**
 * Body of `POST /v1/templates`. Content goes in `languages: { en: {...}, tr: {...} }`, or for a
 * one-language template directly as `subject` + `markdown`/`html` (+ `text`), stored under
 * `language` (default: the install's language).
 */
export const createTemplateSchema = z
  .object({
    name: templateNameSchema,
    description: z.string().trim().max(500).optional(),
    language: z.enum(LANGUAGES).optional(),
    subject: z.string().optional(),
    markdown: z.string().optional(),
    html: z.string().optional(),
    text: z.string().optional(),
    languages: variants.optional(),
  })
  .strict()

export const updateTemplateSchema = createTemplateSchema
  .omit({ name: true })
  .extend({
    name: templateNameSchema.optional(),
    description: z.string().max(500).nullable().optional(),
  })
  .strict()

type CreateInput = z.infer<typeof createTemplateSchema>
type UpdateInput = z.infer<typeof updateTemplateSchema>

/** Turns the two body shapes into `{ defaultLanguage, variants }`. */
function contentOf(input: Omit<UpdateInput, 'name' | 'description'>, current?: AppTemplate) {
  const flat = ['subject', 'markdown', 'html', 'text'].some(
    (k) => input[k as keyof typeof input] !== undefined,
  )
  if (flat && input.languages) {
    throw new ApiError(422, 'validation_error', 'Give either languages or subject/markdown/html')
  }
  const lang = input.language ?? current?.defaultLanguage ?? defaultTemplateLanguage()
  if (flat) {
    const merged: Record<string, string | undefined> = { ...current?.variants[lang] }
    if (input.markdown !== undefined) merged.html = undefined
    if (input.html !== undefined) merged.markdown = undefined
    for (const k of ['subject', 'markdown', 'html', 'text'] as const) {
      if (input[k] !== undefined) merged[k] = input[k]
    }
    const parsed = variantSchema.safeParse(
      Object.fromEntries(Object.entries(merged).filter(([, v]) => v !== undefined)),
    )
    if (!parsed.success) {
      throw new ApiError(
        422,
        'validation_error',
        'Invalid template content',
        parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      )
    }
    const clean: TemplateVariant = parsed.data
    return { defaultLanguage: lang, variants: { ...current?.variants, [lang]: clean } }
  }
  if (input.languages) {
    const v = input.languages as Record<string, TemplateVariant>
    const def =
      input.language ??
      (current && v[current.defaultLanguage] ? current.defaultLanguage : undefined)
    return { defaultLanguage: def && v[def] ? def : (Object.keys(v)[0] as string), variants: v }
  }
  if (input.language && current) {
    if (!current.variants[input.language]) {
      throw new ApiError(422, 'validation_error', `The template has no ${input.language} content`)
    }
    return { defaultLanguage: input.language, variants: current.variants }
  }
  return undefined
}

export function serializeTemplate(t: AppTemplate) {
  return {
    id: t.id,
    name: t.name,
    type: 'custom' as const,
    description: t.description,
    default_language: t.defaultLanguage,
    languages: Object.keys(t.variants).sort(),
    variables: templateVariables(t.variants),
    content: t.variants,
    created_at: t.createdAt.toISOString(),
    updated_at: t.updatedAt.toISOString(),
  }
}

const isUniqueViolation = (err: unknown) =>
  typeof err === 'object' &&
  err !== null &&
  ((err as { code?: string }).code === '23505' ||
    (err as { cause?: { code?: string } }).cause?.code === '23505')

/** Stored templates of an app; every query is scoped to the calling app. */
export class TemplateService {
  constructor(private readonly db: Db) {}

  list(app: App) {
    return this.db
      .select()
      .from(appTemplates)
      .where(eq(appTemplates.appId, app.id))
      .orderBy(asc(appTemplates.name))
  }

  /** By name or id; undefined when the app has no such template. */
  async find(app: App, ref: string): Promise<AppTemplate | undefined> {
    const byId = z.uuid().safeParse(ref).success
    const [row] = await this.db
      .select()
      .from(appTemplates)
      .where(
        and(
          eq(appTemplates.appId, app.id),
          byId ? eq(appTemplates.id, ref) : eq(appTemplates.name, ref),
        ),
      )
    return row
  }

  async get(app: App, ref: string): Promise<AppTemplate> {
    const t = await this.find(app, ref)
    if (!t) throw notFound('Template')
    return t
  }

  /**
   * The app's templates for these references (names or ids), keyed by the reference as given;
   * built-in and unknown names are left out.
   */
  async byRefs(app: App, refs: string[]): Promise<Map<string, AppTemplate>> {
    const unique = [...new Set(refs)]
    const ids = unique.filter((r) => z.uuid().safeParse(r).success)
    const names = unique.filter(
      (n) => TEMPLATE_NAME.test(n) && !(TEMPLATE_NAMES as string[]).includes(n),
    )
    if (!ids.length && !names.length) return new Map()
    const rows = await this.db
      .select()
      .from(appTemplates)
      .where(
        and(
          eq(appTemplates.appId, app.id),
          or(
            names.length ? inArray(appTemplates.name, names) : undefined,
            ids.length ? inArray(appTemplates.id, ids) : undefined,
          ),
        ),
      )
    const out = new Map<string, AppTemplate>()
    for (const r of rows) {
      if (names.includes(r.name)) out.set(r.name, r)
      if (ids.includes(r.id)) out.set(r.id, r)
    }
    return out
  }

  async create(app: App, input: CreateInput): Promise<AppTemplate> {
    const content = contentOf(input)
    if (!content) {
      throw new ApiError(422, 'validation_error', 'Give subject and markdown or html, or languages')
    }
    const count = await this.db.$count(appTemplates, eq(appTemplates.appId, app.id))
    if (count >= MAX_TEMPLATES_PER_APP) {
      throw new ApiError(
        422,
        'too_many_templates',
        `At most ${MAX_TEMPLATES_PER_APP} templates per app`,
      )
    }
    try {
      const [row] = await this.db
        .insert(appTemplates)
        .values({
          appId: app.id,
          name: input.name,
          description: input.description ?? null,
          ...content,
        })
        .returning()
      if (!row) throw new Error('insert returned no row')
      return row
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict(`A template named ${input.name} already exists`)
      throw err
    }
  }

  async update(app: App, ref: string, input: UpdateInput): Promise<AppTemplate> {
    const current = await this.get(app, ref)
    const content = contentOf(input, current)
    const patch = {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...content,
    }
    if (!Object.keys(patch).length) throw new ApiError(422, 'validation_error', 'nothing to update')
    try {
      const [row] = await this.db
        .update(appTemplates)
        .set(patch)
        .where(and(eq(appTemplates.appId, app.id), eq(appTemplates.id, current.id)))
        .returning()
      if (!row) throw notFound('Template')
      return row
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict(`A template named ${input.name} already exists`)
      throw err
    }
  }

  async delete(app: App, ref: string): Promise<void> {
    const current = await this.get(app, ref)
    await this.db
      .delete(appTemplates)
      .where(and(eq(appTemplates.appId, app.id), eq(appTemplates.id, current.id)))
  }
}
