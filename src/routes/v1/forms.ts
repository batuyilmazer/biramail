import { Hono } from 'hono'
import { requireFeature } from '../../lib/features.js'
import { parseBody } from '../../lib/validation.js'
import {
  createFormSchema,
  type SubscriptionService,
  serializeForm,
  updateFormSchema,
} from '../../services/subscriptions.js'
import type { AppEnv } from '../../types.js'

/** `/v1/forms`: public signup forms with double opt-in, hosted at `/s/:id`. */
export function v1FormRoutes(service: SubscriptionService, baseUrl: string) {
  const out = (f: Parameters<typeof serializeForm>[0]) => serializeForm(f, baseUrl)
  return new Hono<AppEnv>()
    .use(requireFeature('audiences'))
    .get('/', async (c) =>
      c.json({ object: 'list', data: (await service.list(c.get('app'))).map(out) }),
    )
    .post('/', async (c) => {
      const body = await parseBody(c, createFormSchema)
      return c.json({ form: out(await service.create(c.get('app'), body)) }, 201)
    })
    .get('/:id', async (c) =>
      c.json({ form: out(await service.get(c.get('app'), c.req.param('id'))) }),
    )
    .patch('/:id', async (c) => {
      const body = await parseBody(c, updateFormSchema)
      return c.json({ form: out(await service.update(c.get('app'), c.req.param('id'), body)) })
    })
    .delete('/:id', async (c) => {
      await service.delete(c.get('app'), c.req.param('id'))
      return c.body(null, 204)
    })
}
