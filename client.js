/**
 * Reply helper, browser half.
 *
 * Draws one line above the question card with the reply the Host drafted, and
 * fills that card's own answer fields on one click. It is a hoc layer around
 * `conversation.composer`, so the question card keeps the seat and stays the
 * only thing that answers: `children` is the composer the layer wraps, and the
 * draft is a suggestion until the human clicks it.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-reply-drafter',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    // One declaration serves both faces, so the Host cannot route a call this
    // bundle does not answer; the module table keeps `require` from naming it.

    /** Dictionary namespace the row's copy lives in. */
    const NS = 'replyDrafter'

    /** The row's copy, keyed so a locale switch re-reads it. */
    const COPY = {
      zh: {
        adopt: '采用',
        another: '换一个',
        adoptHint: '填入这条答复并提交这个问题',
        anotherHint: '换一个建议',
        idle: '点“采用”填好答复，或自己挑别的',
        regenerating: '正在换一个建议…',
        filled: '已填入，请点卡片上的提交按钮',
        unsent: '答复未能自动发送，请在卡片上提交',
        failed: '无法生成新的建议',
      },
      en: {
        adopt: 'Adopt',
        another: 'Another',
        adoptHint: 'Fill this answer in and submit the question',
        anotherHint: 'Ask for another suggestion',
        idle: 'Click Adopt to fill it in, or choose your own',
        regenerating: 'Drafting another suggestion…',
        filled: 'Filled in; press the card’s submit button',
        unsent: 'Could not send it; submit from the card',
        failed: 'Could not draft another suggestion',
      },
    }

    /** Copy for a locale id, falling back to English. */
    function copyFor(id) {
      const language = typeof id === 'string' ? id.split('-')[0] : ''
      return COPY[language] ?? COPY.en
    }

    /*
     * GENERATED-FROM remote.js — edit both copies together.
     *
     * A mounting face only sees the names in its module table, and `./remote.js`
     * is not one of them, so both halves carry the same declaration verbatim.
     * Keeping the descriptors identical is what lets the Host route a call this
     * bundle answers.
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
    /* END GENERATED-FROM remote.js */

    /** How often the row looks for a draft that has not arrived yet. */
    const POLL_MS = 1500

    /** Reads that may find nothing before the row stops asking for a draft. */
    const GIVE_UP_POLLS = 25

    /**
     * Build the question card's drafts from one suggestion.
     * @param questions - the request's questions, in order.
     * @param draft - the suggestion the Host kept.
     * @returns one draft per question, in request order.
     */
    function progresses(questions, draft) {
      return questions.map((item, index) => {
        if (index !== 0) return { selected: [], custom: '', skipped: false }
        if (draft.selected !== '') return { selected: [draft.selected], custom: draft.custom, skipped: false }
        return { selected: [], custom: draft.custom, skipped: false }
      })
    }

    /** Read a Remote result's value, or undefined when the call refused. */
    function valueOf(result) {
      if (result === null || typeof result !== 'object') return undefined
      return result.ok === true ? result.value : undefined
    }

    const styles = {
      frame: {
        display: 'flex',
        justifyContent: 'center',
        padding: '6px calc(var(--dsh-composer-side-clearance) + 16px) 0',
      },
      row: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        width: '100%',
        maxWidth: 'var(--dsh-chat-content-width)',
        boxSizing: 'border-box',
        padding: '8px 12px',
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: 'var(--dsw-radius-md)',
        background: 'var(--dsw-alias-bg-module-platform)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '13px',
        lineHeight: '20px',
      },
      copy: { display: 'flex', flexDirection: 'column', gap: '2px', flex: '1', minWidth: '0' },
      label: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      reason: { color: 'var(--dsw-alias-label-tertiary)', fontSize: '11px', lineHeight: '16px' },
      quiet: { color: 'var(--dsw-alias-label-tertiary)', fontSize: '12px' },
      action: (primary) => ({
        flexShrink: '0',
        border: primary ? '0' : '1px solid var(--dsw-alias-border-l2)',
        borderRadius: 'var(--dsw-radius-sm)',
        background: primary ? 'var(--dsw-alias-button-info-fill)' : 'transparent',
        color: primary ? 'var(--dsw-alias-label-primary-foreground)' : 'var(--dsw-alias-label-secondary)',
        padding: primary ? '4px 12px' : '4px 8px',
        fontSize: '12px',
        lineHeight: '18px',
        cursor: 'pointer',
      }),
    }

    /**
     * Wrap the composer seat with the draft row.
     * @param props - the framework's standard props, the matched question, and the composer this layer wraps.
     * @returns the wrapper and the composer, unchanged.
     */
    function ReplyHelperLayer(props) {
      const { sessionId, pendingInteraction, useStore, remote, children } = props
      // The slot's `locale` namespace supplies `t`; without it the row reads the
      // same dictionary directly, so copy never disappears.
      const t = props.t === undefined ? (key) => copyFor(undefined)[key] : props.t
      const [enabled, setEnabled] = React.useState(false)
      const [drafts, setDrafts] = React.useState({})
      const [note, setNote] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [regenerating, setRegenerating] = React.useState(false)

      const question = pendingInteraction === undefined ? null : pendingInteraction
      const key = question === null ? undefined : question.key
      const questions = question === null ? undefined : question.questions
      const callId = question === null || question.callId === undefined ? undefined : String(question.callId)

      React.useEffect(() => {
        if (sessionId === undefined || remote === undefined || callId === undefined) {
          setEnabled(false)
          return undefined
        }
        let live = true
        let timer
        let seen = 0
        const stop = () => {
          clearInterval(timer)
          timer = undefined
        }
        const read = async () => {
          try {
            // Asking the switch too is what makes a field edited while this
            // question waits hide the row without a reload.
            const [view, switched] = await Promise.all([remote.view(sessionId), remote.enabled()])
            if (!live) return
            void sessionId
            setEnabled(valueOf(switched) === true)
            const next = {}
            if (view !== undefined) {
              for (const draft of view.drafts) next[String(draft.callId)] = draft
            }
            setDrafts(next)
            // Poll only until this question has a suggestion, or until the Host
            // stops answering: the row never keeps asking for an answered one.
            if (next[callId] !== undefined) stop()
            else if (view === undefined && ++seen > GIVE_UP_POLLS) stop()
          } catch {
            if (live) setEnabled(false)
            stop()
          }
        }
        void read()
        timer = setInterval(() => { void read() }, POLL_MS)
        return () => {
          live = false
          stop()
        }
      }, [sessionId, remote, callId, question?.key])

      const draft = callId === undefined || questions === undefined ? undefined : drafts[callId]
      if (!enabled || draft === undefined || key === undefined || callId === undefined) return children

      const apply = async () => {
        if (busy) return
        setBusy(true)
        setNote('')
        const current = useStore.getState().progressByRequest[key]
        const index = current === undefined || current.index >= questions.length ? 0 : current.index
        // The card's own store: its answer inputs read this draft immediately.
        useStore.actions.replace(key, { index, drafts: progresses(questions, draft), wait: 'editing' })
        try {
          const sent = question.state === 'continued'
            ? await remote.accept(sessionId, callId)
            : await remote.submit(sessionId, callId)
          if (valueOf(sent) !== true) setNote(t('filled'))
        } catch {
          // The draft stays filled in; the card's own button still sends it.
          setNote(t('unsent'))
        } finally {
          setBusy(false)
        }
      }

      const regenerate = async () => {
        if (busy) return
        setBusy(true)
        setRegenerating(true)
        setNote('')
        try {
          await remote.regenerate(sessionId, callId, '')
        } catch {
          setNote(t('failed'))
        } finally {
          setRegenerating(false)
          setBusy(false)
        }
      }

      // A new question starts with no leftover note from the previous one.
      React.useEffect(() => {
        setNote('')
        setRegenerating(false)
      }, [question?.key])

      return h(React.Fragment, null,
        h('div', { style: styles.frame },
          h('div', { style: styles.row, 'data-reply-drafter': 'ready' },
            h('span', { style: styles.copy },
              h('span', { style: styles.label, title: draft.selected !== '' ? draft.selected : draft.custom },
                draft.selected !== '' ? draft.selected : draft.custom),
              h('span', { style: styles.reason },
                note !== ''
                  ? note
                  : regenerating
                    ? t('regenerating')
                    : draft.reason !== '' ? draft.reason : t('idle'))),
            h('button', {
              type: 'button',
              style: styles.action(true),
              title: t('adoptHint'),
              disabled: busy,
              onClick: () => { void apply() },
            }, t('adopt')),
            h('button', {
              type: 'button',
              style: styles.action(false),
              title: t('anotherHint'),
              disabled: busy,
              onClick: () => { void regenerate() },
            }, t('another')))),
        children)
    }

    return {
      inject: ['slots', 'locale', 'remote', 'remote.replyDrafter'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, COPY), 'reply-drafter: dictionaries')
        const t = ctx.locale.bind(NS)
        // The Host declared the same endpoints, so a mounted namespace sends these
        // calls to the Host half and rejects them while it is unavailable.
        ctx.effect(() => void ctx.remote.$mount(remoteContribution(require('zod'))), 'reply-drafter: Remote namespace')
        ctx.effect(() => ctx.slots.register({
          name: 'conversation.composer',
          kind: 'hoc',
          id: 'reply-drafter',
          locale: NS,
          // Read through a thunk so the row follows the active locale.
          label: () => t('adopt'),
        }, ReplyHelperLayer), 'reply-drafter: suggestion row')
      },
    }
  },
})
