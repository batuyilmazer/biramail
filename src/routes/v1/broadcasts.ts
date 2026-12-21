import { Hono } from 'hono'
import { z } from 'zod'
import { requireFeature } from '../../lib/features.js'
import { parseBody } from '../../lib/validation.js'
import {
  type BroadcastService,
  createBroadcastSchema,
  serializeBroadcast,
  updateBroadcastSchema,
} from '../../services/broadcasts.js'
import type { AppEnv } from '../../types.js'

const SendBody = z.object({ scheduled_at: z.iso.datetime({ offset: true }).optional() }).strict()
const TestBody = z.object({ to: z.union([z.email(), z.array(z.email()).min(1).max(5)]) }).strict()
const PreviewBody = z.object({ email: z.email().optional() }).strict()

/** `/v1/broadcasts`: newsletters to a segment and topic, sent by the broadcast engine. */
export function v1BroadcastRoutes(service: BroadcastService) {
  return new Hono<AppEnv>()
    .use(requireFeature('audiences'))
    .get('/', async (c) =>
      c.json({
        object: 'list',
        data: (await service.list(c.get('app'))).map((b) => serializeBroadcast(b)),
      }),
    )
    .post('/', async (c) => {
      const body = await parseBody(c, createBroadcastSchema)
      return c.json(
        { broadcast: serializeBroadcast(await service.create(c.get('app'), body)) },
        201,
      )
    })
    .get('/:id', async (c) => {
      const b = await service.get(c.get('app'), c.req.param('id'))
      return c.json({ broadcast: serializeBroadcast(b, await service.stats(b)) })
    })
    .patch('/:id', async (c) => {
      const body = await parseBody(c, updateBroadcastSchema)
      const b = await service.update(c.get('app'), c.req.param('id'), body)
      return c.json({ broadcast: serializeBroadcast(b) })
    })
    .delete('/:id', async (c) => {
      await service.delete(c.get('app'), c.req.param('id'))
      return c.body(null, 204)
    })
    .get('/:id/audience', async (c) =>
      c.json(await service.audience(c.get('app'), c.req.param('id'))),
    )
    .post('/:id/preview', async (c) => {
      const body = await parseBody(c, PreviewBody)
      return c.json(await service.preview(c.get('app'), c.req.param('id'), body.email))
    })
    .post('/:id/test', async (c) => {
      const body = await parseBody(c, TestBody)
      const ids = await service.test(c.get('app'), c.req.param('id'), [body.to].flat())
      return c.json({ data: ids.map((id) => ({ id })) })
    })
    .post('/:id/send', async (c) => {
      const body = await parseBody(c, SendBody)
      const b = await service.schedule(c.get('app'), c.req.param('id'), body.scheduled_at)
      return c.json({ broadcast: serializeBroadcast(b) })
    })
    .post('/:id/cancel', async (c) => {
      const b = await service.cancel(c.get('app'), c.req.param('id'))
      return c.json({ broadcast: serializeBroadcast(b, await service.stats(b)) })
    })
}
