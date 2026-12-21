import { Hono } from 'hono'
import { z } from 'zod'
import { forbidden } from '../../lib/errors.js'
import { assertFeature, requireFeature } from '../../lib/features.js'
import { localPartSchema, passwordSchema } from '../../lib/local-part.js'
import { parseBody, parseWith } from '../../lib/validation.js'
import { type AccountService, serializeAccount } from '../../services/accounts.js'
import type { AppEnv } from '../../types.js'

/** Longest undo-send window. */
const MAX_SEND_DELAY_SECONDS = 300
const displayNameSchema = z.string().trim().min(1).max(200).nullable()

const CreateBody = z.object({
  local_part: localPartSchema,
  /** A verified custom domain of the app; default its primary domain. */
  domain: z.string().trim().toLowerCase().max(253).optional(),
  display_name: displayNameSchema.optional(),
  /** Omit to let the service generate one; it is returned once. Agents have none. */
  password: passwordSchema.optional(),
  /** `agent`: a mailbox an AI works in through the API/MCP (no password, no IMAP login). */
  kind: z.enum(['person', 'agent']).default('person'),
})
function updateBody(maxForwardTargets: number) {
  const forwarding = z
    .object({
      /** External addresses that get a copy of each accepted, non-junk message. */
      to: z.array(z.email().max(320)).max(maxForwardTargets),
      /** Also keep the message in this account (default true). */
      keep_copy: z.boolean().default(true),
    })
    .nullable()
  return z
    .object({
      display_name: displayNameSchema.optional(),
      password: passwordSchema.optional(),
      calendars: z.boolean().optional(),
      contacts: z.boolean().optional(),
      forwarding: forwarding.optional(),
      /** `ali+tag@` reaches the account and it may send as it. */
      plus_addressing: z.boolean().optional(),
      /** Undo send: JMAP submissions wait this long and can be canceled meanwhile. */
      send_delay_seconds: z.number().int().min(0).max(MAX_SEND_DELAY_SECONDS).optional(),
    })
    .refine(
      (b) =>
        b.display_name !== undefined ||
        b.calendars !== undefined ||
        b.contacts !== undefined ||
        b.password !== undefined ||
        b.forwarding !== undefined ||
        b.plus_addressing !== undefined ||
        b.send_delay_seconds !== undefined,
      'nothing to update',
    )
}
const ListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(320).optional(),
})
const IdParam = z.uuid()

/** `/v1/accounts`: mailboxes under the calling app's mail domain. */
export function v1AccountRoutes(
  accounts: AccountService,
  opts: { maxForwardTargets?: number } = {},
) {
  const id = (raw: string | undefined) => parseWith(IdParam, raw)
  const UpdateBody = updateBody(opts.maxForwardTargets ?? 5)

  return new Hono<AppEnv>()
    .use(requireFeature('mailboxes'))
    .post('/', async (c) => {
      checkPassword(c.get('permissions'))
      const body = await parseBody(c, CreateBody)
      const { account, generatedPassword } = await accounts.create(c.get('app'), {
        localPart: body.local_part,
        domain: body.domain,
        displayName: body.display_name,
        password: body.password,
        kind: body.kind,
      })
      return c.json(
        {
          account: serializeAccount(account, c.get('app')),
          ...(generatedPassword ? { password: generatedPassword } : {}),
        },
        201,
      )
    })
    .get('/', async (c) => {
      const q = parseWith(ListQuery, c.req.query())
      const rows = await accounts.list(c.get('app'), { limit: q.limit + 1, after: q.cursor })
      const page = rows.slice(0, q.limit)
      const next = rows.length > q.limit ? page.at(-1)?.address : undefined
      return c.json({
        accounts: page.map((a) => serializeAccount(a, c.get('app'))),
        next_cursor: next ?? null,
      })
    })
    .get('/:id', async (c) =>
      c.json({
        account: serializeAccount(
          await accounts.get(c.get('app'), id(c.req.param('id'))),
          c.get('app'),
        ),
      }),
    )
    .patch('/:id', async (c) => {
      const body = await parseBody(c, UpdateBody)
      if (body.forwarding) assertFeature(c.get('app'), 'forwarding')
      const allowed = c.get('permissions')
      if (body.password !== undefined) checkPassword(allowed)
      if (
        allowed &&
        !allowed.includes('accounts.write') &&
        Object.keys(body).some((k) => k !== 'password')
      )
        throw forbidden('Missing account permission')
      const account = await accounts.update(c.get('app'), id(c.req.param('id')), {
        displayName: body.display_name,
        password: body.password,
        forwarding:
          body.forwarding === undefined
            ? undefined
            : body.forwarding && { to: body.forwarding.to, keepCopy: body.forwarding.keep_copy },
        calendars: body.calendars,
        contacts: body.contacts,
        plusAddressing: body.plus_addressing,
        sendDelaySeconds: body.send_delay_seconds,
      })
      if (allowed && !allowed.includes('accounts.read'))
        return c.json({ account: { id: account.id } })
      return c.json({ account: serializeAccount(account, c.get('app')) })
    })
    .delete('/:id', async (c) => {
      await accounts.delete(c.get('app'), id(c.req.param('id')))
      return c.body(null, 204)
    })
}

function checkPassword(p?: string[]) {
  if (p && !p.includes('accounts.password')) throw forbidden('Missing password permission')
}
