import { Hono } from 'hono'
import { z } from 'zod'
import { requireFeature } from '../../lib/features.js'
import { parseBody, parseWith } from '../../lib/validation.js'
import {
  type AudienceService,
  createSegmentSchema,
  createTopicSchema,
  serializeSegment,
  serializeTopic,
  updateSegmentSchema,
  updateTopicSchema,
} from '../../services/audiences.js'
import { CONTACT_STATUSES, type ContactService } from '../../services/contacts.js'
import type { AppEnv } from '../../types.js'

const MembersQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(200).optional(),
  status: z.enum(CONTACT_STATUSES).optional(),
})
const AddMembersBody = z.object({ contacts: z.array(z.string().min(1).max(320)).min(1).max(1000) })

/** `/v1/topics`: subscription preferences contacts choose. */
export function v1TopicRoutes(service: AudienceService) {
  return new Hono<AppEnv>()
    .use(requireFeature('audiences'))
    .get('/', async (c) =>
      c.json({
        object: 'list',
        data: (await service.listTopics(c.get('app'))).map(serializeTopic),
      }),
    )
    .post('/', async (c) => {
      const body = await parseBody(c, createTopicSchema)
      return c.json({ topic: serializeTopic(await service.createTopic(c.get('app'), body)) }, 201)
    })
    .get('/:id', async (c) =>
      c.json({ topic: serializeTopic(await service.getTopic(c.get('app'), c.req.param('id'))) }),
    )
    .patch('/:id', async (c) => {
      const body = await parseBody(c, updateTopicSchema)
      const t = await service.updateTopic(c.get('app'), c.req.param('id'), body)
      return c.json({ topic: serializeTopic(t) })
    })
    .delete('/:id', async (c) => {
      await service.deleteTopic(c.get('app'), c.req.param('id'))
      return c.body(null, 204)
    })
}

/** `/v1/segments`: groups of contacts a broadcast goes to. */
export function v1SegmentRoutes(service: AudienceService, contacts: ContactService) {
  return new Hono<AppEnv>()
    .use(requireFeature('audiences'))
    .get('/', async (c) =>
      c.json({ object: 'list', data: await service.listSegments(c.get('app')) }),
    )
    .post('/', async (c) => {
      const body = await parseBody(c, createSegmentSchema)
      const s = await service.createSegment(c.get('app'), body)
      return c.json(
        { segment: serializeSegment(s, await service.countSegment(c.get('app'), s)) },
        201,
      )
    })
    .get('/:id', async (c) => {
      const s = await service.getSegment(c.get('app'), c.req.param('id'))
      return c.json({ segment: serializeSegment(s, await service.countSegment(c.get('app'), s)) })
    })
    .patch('/:id', async (c) => {
      const body = await parseBody(c, updateSegmentSchema)
      const s = await service.updateSegment(c.get('app'), c.req.param('id'), body)
      return c.json({ segment: serializeSegment(s, await service.countSegment(c.get('app'), s)) })
    })
    .delete('/:id', async (c) => {
      await service.deleteSegment(c.get('app'), c.req.param('id'))
      return c.body(null, 204)
    })
    .get('/:id/contacts', async (c) => {
      const q = parseWith(MembersQuery, c.req.query())
      const s = await service.getSegment(c.get('app'), c.req.param('id'))
      return c.json({ object: 'list', ...(await service.listMembers(c.get('app'), s, q)) })
    })
    .post('/:id/contacts', async (c) => {
      const body = await parseBody(c, AddMembersBody)
      const s = await service.getSegment(c.get('app'), c.req.param('id'))
      return c.json(await service.addToSegment(c.get('app'), s, body.contacts))
    })
    .delete('/:id/contacts/:ref', async (c) => {
      const s = await service.getSegment(c.get('app'), c.req.param('id'))
      const contact = await contacts.get(c.get('app'), c.req.param('ref'))
      await service.removeFromSegment(c.get('app'), s, contact)
      return c.body(null, 204)
    })
}
