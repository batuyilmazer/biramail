import { Hono } from 'hono'
import { z } from 'zod'
import type { TemplateVariant } from '../../db/schema.js'
import { ApiError } from '../../lib/errors.js'
import { requireFeature } from '../../lib/features.js'
import { parseBody } from '../../lib/validation.js'
import {
  createTemplateSchema,
  serializeTemplate,
  type TemplateService,
  updateTemplateSchema,
} from '../../services/templates.js'
import {
  describeTemplates,
  LANGUAGES,
  type Rendered,
  render,
  TEMPLATE_NAMES,
  TemplateError,
} from '../../templates/index.js'
import { defaultTemplateLanguage, renderContent, renderStored } from '../../templates/stored.js'
import type { AppEnv } from '../../types.js'

const variables = z.record(z.string(), z.unknown()).default({})
const PreviewBody = z.object({ variables, language: z.enum(LANGUAGES).optional() })
const DraftPreviewBody = createTemplateSchema
  .omit({ name: true, description: true })
  .extend({ variables, preview_language: z.enum(LANGUAGES).optional() })
  .strict()

const isBuiltin = (name: string) => (TEMPLATE_NAMES as string[]).includes(name)

const asValidation = (fn: () => Rendered) => {
  try {
    return fn()
  } catch (err) {
    if (err instanceof TemplateError) {
      throw new ApiError(422, 'validation_error', err.message, err.issues)
    }
    throw err
  }
}

const builtinReadOnly = () =>
  new ApiError(422, 'builtin_template', 'Built-in templates cannot be changed or deleted')

/**
 * `/v1/templates`: the built-in templates and the app's own stored ones. Both are usable in
 * `POST /v1/emails` as `template: { name, variables, language }`.
 */
export function v1TemplateRoutes(service: TemplateService) {
  return (
    new Hono<AppEnv>()
      .use(requireFeature('templates'))
      .get('/', async (c) => {
        const own = await service.list(c.get('app'))
        return c.json({ templates: [...describeTemplates(), ...own.map(serializeTemplate)] })
      })
      .post('/', async (c) => {
        const body = await parseBody(c, createTemplateSchema)
        const t = await service.create(c.get('app'), body)
        return c.json({ template: serializeTemplate(t) }, 201)
      })
      // Renders unsaved content (the panel's live preview).
      .post('/preview', async (c) => {
        const body = await parseBody(c, DraftPreviewBody)
        const lang = body.language ?? defaultTemplateLanguage()
        let variants: Record<string, TemplateVariant>
        if (body.languages) {
          variants = body.languages as Record<string, TemplateVariant>
        } else {
          if (!body.subject || (body.markdown === undefined) === (body.html === undefined)) {
            throw new ApiError(422, 'validation_error', 'Give subject and markdown or html')
          }
          variants = {
            [lang]: {
              subject: body.subject,
              ...(body.markdown !== undefined ? { markdown: body.markdown } : {}),
              ...(body.html !== undefined ? { html: body.html } : {}),
              ...(body.text !== undefined ? { text: body.text } : {}),
            },
          }
        }
        return c.json(
          asValidation(() =>
            renderContent(variants, lang, body.variables, {
              language: body.preview_language,
              appName: c.get('app').name,
            }),
          ),
        )
      })
      .get('/:name', async (c) => {
        const name = c.req.param('name')
        if (isBuiltin(name)) {
          return c.json({ template: describeTemplates().find((t) => t.name === name) })
        }
        return c.json({ template: serializeTemplate(await service.get(c.get('app'), name)) })
      })
      .patch('/:name', async (c) => {
        if (isBuiltin(c.req.param('name'))) throw builtinReadOnly()
        const body = await parseBody(c, updateTemplateSchema)
        const t = await service.update(c.get('app'), c.req.param('name'), body)
        return c.json({ template: serializeTemplate(t) })
      })
      .delete('/:name', async (c) => {
        if (isBuiltin(c.req.param('name'))) throw builtinReadOnly()
        await service.delete(c.get('app'), c.req.param('name'))
        return c.body(null, 204)
      })
      .post('/:name/preview', async (c) => {
        const body = await parseBody(c, PreviewBody)
        const name = c.req.param('name')
        const opts = { language: body.language, appName: c.get('app').name }
        if (isBuiltin(name)) return c.json(asValidation(() => render(name, body.variables, opts)))
        const own = await service.get(c.get('app'), name)
        return c.json(asValidation(() => renderStored(own, body.variables, opts)))
      })
  )
}
