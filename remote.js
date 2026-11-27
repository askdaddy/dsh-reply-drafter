/**
 * The `replyDrafter` Remote contribution this bundle declares on both faces.
 *
 * The browser half mounts it through `ctx.remote.$mount`, and the Host half
 * registers the same declaration with `ctx.typert.register` so calls that arrive
 * for it can be routed. Both faces import this one file, so the two declarations
 * cannot drift apart.
 */

/**
 * Build the `replyDrafter` Remote contribution for one face.
 *
 * The generated artifacts every shipped package mounts are produced by a build
 * step; this bundle has none, so it writes the same shape by hand: one direct
 * method per endpoint, each parameter a strict codec, and the whole list frozen
 * so a mounting face cannot mutate what the Host declared.
 * @param zod - this face's Zod instance; both faces pass their own, because a
 *   schema built from the wrong copy fails the other face's validation.
 * @returns the contribution to mount and to register with the Host's Typert registry.
 */
function remoteContribution(zod) {
  const lazy = (build) => {
    let value
    return () => (value ??= build())
  }
  const codec = (typeSymbol, schema, jsonSchema) => ({
    mode: 'strict',
    typeSymbol,
    create: lazy(schema),
    jsonSchema,
  })
  const agentParameter = {
    name: 'agent',
    wire: 'agentId',
    description: 'live root agent of the Session.',
    source: 'lookup',
    lookup: 'agent',
    codec: codec('@deepseek-ai/dsh-session/types#SessionId', () => zod.string(), { type: 'string' }),
    strictCodec: codec('@deepseek-ai/dsh-session/types#SessionId', () => zod.string(), { type: 'string' }),
  }
  const textParameter = (name, description) => ({
    name,
    wire: name,
    description,
    source: 'json',
    codec: codec(`reply-drafter#${name}`, () => zod.string(), { type: 'string' }),
    strictCodec: codec(`reply-drafter#${name}`, () => zod.string(), { type: 'string' }),
  })
  const booleanResult = (description) => codec('reply-drafter#result', () => zod.boolean(), { type: 'boolean' })
  const draftSchema = zod.object({
    callId: zod.string().describe('the question card this draft answers.'),
    selected: zod.string().describe('the option label the draft picks, or an empty string.'),
    custom: zod.string().describe('free-text answer or rationale sent with the pick.'),
    reason: zod.string().describe('why the draft answers this way.'),
    generatedAt: zod.number().describe('when the draft was made.'),
  })
  const viewSchema = zod.object({
    revision: zod.number().describe('changes whenever the drafts change.'),
    drafts: zod.array(draftSchema).describe('the drafts kept for this Session.'),
  })
  const draftJson = {
    type: 'object',
    properties: {
      callId: { type: 'string', description: 'the question card this draft answers.' },
      selected: { type: 'string', description: 'the option label the draft picks, or an empty string.' },
      custom: { type: 'string', description: 'free-text answer or rationale sent with the pick.' },
      reason: { type: 'string', description: 'why the draft answers this way.' },
      generatedAt: { type: 'number', description: 'when the draft was made.' },
    },
    required: ['callId', 'selected', 'custom', 'reason', 'generatedAt'],
    additionalProperties: false,
  }
  const endpoint = (method, description, parameters, result) => ({
    service: 'replyDrafter',
    implementation: method,
    description,
    invocation: { kind: 'direct' },
    scope: { context: 'agent', wire: 'agentId' },
    parameters,
    result,
  })
  const callId = textParameter('callId', 'the question\'s tool call id.')
  // The Typert registry reads `invocations`, while a mounting face reads
  // `descriptors`; the generated artifacts expose both from one list.
  const descriptors = Object.freeze([
      {
        ...endpoint(
          'view',
          'Read the reply drafts of one Session and the revision they change with.',
          [agentParameter],
          codec('reply-drafter#view', () => viewSchema, {
            type: 'object',
            properties: {
              revision: { type: 'number' },
              drafts: { type: 'array', items: draftJson },
            },
            required: ['revision', 'drafts'],
            additionalProperties: false,
          }),
        ),
        id: 'reply-drafter#replyDrafter/view',
        namespace: 'replyDrafter',
        method: 'view',
      },
      {
        ...endpoint(
          'accept',
          'Answer a continued ask_user_question call with the draft kept for it.',
          [agentParameter, callId],
          booleanResult('whether the question service accepted the reply.'),
        ),
        id: 'reply-drafter#replyDrafter/accept',
        namespace: 'replyDrafter',
        method: 'accept',
      },
      {
        ...endpoint(
          'submit',
          'Answer an ask_user_question call still waiting in this turn.',
          [agentParameter, callId],
          booleanResult('whether the answer reached a waiting question.'),
        ),
        id: 'reply-drafter#replyDrafter/submit',
        namespace: 'replyDrafter',
        method: 'submit',
      },
      {
        ...endpoint(
          'regenerate',
          'Replace a draft the user rejected with a fresh one.',
          [agentParameter, callId, textParameter('steer', 'what the user would rather do.')],
          booleanResult('whether a fresh drafting request started.'),
        ),
        id: 'reply-drafter#replyDrafter/regenerate',
        namespace: 'replyDrafter',
        method: 'regenerate',
      },
      {
        ...endpoint(
          'enabled',
          'Whether this plugin is switched on for the row, which the switch may change at any time.',
          [],
          booleanResult('whether suggestions are switched on.'),
        ),
        id: 'reply-drafter#replyDrafter/enabled',
        namespace: 'replyDrafter',
        method: 'enabled',
      },
  ])
  return Object.freeze({
    package: 'reply-drafter',
    face: 'client',
    schemas: [],
    descriptors,
    invocations: descriptors,
    model: { services: [], events: [], objects: [] },
  })
}

/**
 * Build the contribution with the Zod instance of whichever face loaded this file.
 * @param zod - this face's Zod instance.
 * @returns the contribution to mount and to register with the Host's Typert registry.
 */
export function createRemoteContribution(zod) {
  return remoteContribution(zod)
}
