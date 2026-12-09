import * as z from 'zod'

// Bare legacy success and delegated closes do not prove permanent retirement.
export const sessionTabCloseReplySchema = z
  .looseObject({
    closed: z.unknown().optional(),
    refused: z.unknown().optional(),
    refusalReason: z.unknown().optional(),
    retirementConfirmed: z.unknown().optional()
  })
  .catch({})
  .transform((reply) => ({
    closed: reply.closed === true,
    refused: reply.refused === true,
    refusalReason: typeof reply.refusalReason === 'string' ? reply.refusalReason : undefined,
    retirementConfirmed:
      reply.closed === true &&
      reply.retirementConfirmed === true &&
      (reply.refused === undefined || reply.refused === false)
  }))
