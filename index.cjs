/**
 * Reply helper, Host half.
 *
 * Whenever the agent stops to ask the human something — a native `ask_user_question`
 * tool call, or a plan waiting for review — this plugin drafts a short, rational
 * reply by reading the asking agent's own conversation and having a model pick the
 * best option. The browser half shows the draft beside the question and fills it in
 * on one click; the human still presses the question's own submit button.
 *
 * This file stays CommonJS on purpose. The Host loads a package declared
 * `"type": "module"` as ES modules, and only the Host's own copy of the
 * `@deepseek-ai/dsh-*` packages closes over the very `Session` instances a plugin
 * reads and writes; the CommonJS copy a plugin would resolve is a second class
 * whose identities never match.
 *
 * The draft reaches the browser half through the plugin's own `replyDrafter` Remote
 * namespace, which this bundle declares on both faces through `./remote`. The plugin never decides a
 * question by itself, and its one bounded drafting request can be aborted, so a
 * slow model can never hold the human's answer.
 */

const { z } = require('zod')
const { createRemoteContribution } = require('./remote.js')
const Schema = require('@deepseek-ai/schemastery')
const { TypertRemoteService } = require('@deepseek-ai/dsh-typert-protocol')
const { createUserMessage } = require('@deepseek-ai/dsh-llm')

/** Services this plugin reads. */
const inject = ['agents', 'llm', 'userQuestions']

/** Output cap for one deliberation. */
const MAX_OUTPUT_TOKENS = 600

/** Questions shown to the model in one deliberation. */
const MAX_QUESTIONS = 8

/** Tail of the conversation the model reads, in characters. */
const MAX_TRANSCRIPT_CHARS = 24000

/** Readable messages taken from the derived history. */
const MAX_TRANSCRIPT_MESSAGES = 40

/** Drafting requests kept per Session. */
const MAX_KEPT_DRAFTS = 24

/** How long a question keeps the plugin's answer slot. */
const SLOT_TIMEOUT_MS = 24 * 60 * 60 * 1000

/** Loader schema with defaults. */
const Config = Schema.object({
  enabled: Schema.boolean().default(true).description('是否为人提问生成答复建议。'),
  provider: Schema.string().description('生成建议使用的模型提供方；留空则沿用当前会话的模型。'),
  model: Schema.string().description('生成建议使用的模型；留空则沿用当前会话的模型。'),
  draftStyle: Schema.string().default('balanced')
    .description('建议的取向：rational（最省事、最稳妥）、balanced（默认）、thorough（更周全）。'),
  maxQuestionChars: Schema.number().default(24000).description('问题内容超过该字符数时跳过。'),
  timeoutMs: Schema.number().default(25000).description('单次生成的最长等待时间（毫秒）。'),
})

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

/**
 * Read one configuration field, whether the schema kept it plain or made it
 * volatile: a volatile field is a live getter, a plain one is its value.
 * @param config - the validated plugin configuration.
 * @param field - the field to read.
 * @param fallback - the value used when the field is absent.
 * @returns the field's current value.
 */
function setting(config, field, fallback) {
  const value = config === undefined || config === null ? undefined : config[field]
  if (value === undefined || value === null) return fallback
  if (typeof value === 'object' && typeof value.get === 'function') {
    const live = value.get()
    return live === undefined || live === null ? fallback : live
  }
  return value
}

/**
 * Whether the owning fiber or an ancestor is going away, so no new work starts.
 * @param ctx - plugin context.
 * @returns whether the plugin is unloading.
 */
function isStopping(ctx) {
  const fiber = ctx.fiber
  if (fiber === undefined) return false
  for (let current = fiber; ;) {
    if (current === undefined || current.uid === null) return true
    // FiberState.UNLOADING and FiberState.DISPOSED in the Cordis loader.
    if (current.state === 4 || current.state === 5) return true
    const parent = current.parent === undefined ? undefined : current.parent.fiber
    if (parent === undefined || parent === current) return false
    current = parent
  }
}

/** Read a value as a plain record, or undefined. */
function asRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : undefined
}

/** Read a string value, or an empty string. */
function asText(value) {
  return typeof value === 'string' ? value : ''
}

/**
 * A wire-preserved user-question rejection: the browser half rebuilds it from the
 * `name` and `code` the Remote carrier forwards.
 * @param code - the rejection code the question service expects.
 * @returns the error to reject with.
 */
function questionError(code) {
  const error = new Error(`ask_user_question ended with ${code}`)
  error.name = 'UserQuestionError'
  error.code = code
  return error
}

/* ------------------------------------------------------------------ */
/* Reading the conversation                                            */
/* ------------------------------------------------------------------ */

/**
 * Read the readable text of one derived message.
 * @param message - a Session-derived message.
 * @returns its text and tool-call blocks joined.
 */
function messageText(message) {
  const content = message === null || message === undefined ? undefined : message.content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block === null || typeof block !== 'object') continue
    if (block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
    else if (block.type === 'tool-call' && typeof block.name === 'string') parts.push(`[调用工具 ${block.name}]`)
  }
  return parts.join('\n').trim()
}

/**
 * Describe one message the way the drafting model reads it.
 * @param message - a Session-derived message.
 * @returns a role-labelled line, or undefined for a message with no readable text.
 */
function transcriptLine(message) {
  if (message === null || message === undefined) return undefined
  const text = messageText(message)
  if (text === '') return undefined
  switch (message.role) {
    case 'user': return `用户：${text}`
    case 'assistant': return `助手：${text}`
    case 'tool': return `工具结果：${text.length > 1500 ? `${text.slice(0, 1500)}…` : text}`
    default: return undefined
  }
}

/**
 * Read the tail of one Session's derived conversation, newest kept.
 * @param session - the asking agent's Session.
 * @returns the transcript text.
 */
function transcriptOf(session) {
  let messages
  try {
    messages = session.deriveMessages()
  } catch {
    return '（无法读取会话记录）'
  }
  if (!Array.isArray(messages)) return '（无法读取会话记录）'
  const lines = []
  for (let index = messages.length - 1; index >= 0 && lines.length < MAX_TRANSCRIPT_MESSAGES; index -= 1) {
    const line = transcriptLine(messages[index])
    if (line !== undefined) lines.unshift(line)
  }
  let text = lines.join('\n\n')
  if (text.length > MAX_TRANSCRIPT_CHARS) text = `…（前略）\n${text.slice(text.length - MAX_TRANSCRIPT_CHARS)}`
  return text === '' ? '（本轮对话尚无可用内容）' : text
}

/* ------------------------------------------------------------------ */
/* Prompting                                                           */
/* ------------------------------------------------------------------ */

/**
 * Render one question and its options for the drafting model, numbering the
 * options so the answer can name an exact index.
 * @param item - one question of the request.
 * @returns the prompt section for that question.
 */
function describeQuestion(item) {
  const lines = []
  if (asText(item.header) !== '') lines.push(`标题：${item.header}`)
  lines.push(`问题：${item.question}`)
  const detail = asText(item.detail)
  if (detail !== '') {
    lines.push(`详情：\n${detail.length > 8000 ? `${detail.slice(0, 8000)}\n…（后略）` : detail}`)
  }
  const options = Array.isArray(item.options) ? item.options : []
  if (options.length > 0) {
    lines.push('选项：')
    options.forEach((option, index) => {
      const description = asText(option.description)
      lines.push(`  [${index}] ${option.label}${description === '' ? '' : `：${description}`}`)
    })
  } else {
    lines.push('该问题没有选项，需要自由作答。')
  }
  if (item.intent !== undefined && item.intent !== null) {
    lines.push(item.intent.kind === 'plan-review' ? '这是一次计划审批。' : '这是一次权限确认。')
  }
  return lines.join('\n')
}

/**
 * The rules that make the model write the human's reply.
 * @param style - the configured draft style.
 * @returns the instruction block.
 */
function instructions(style) {
  const stance = style === 'rational'
    ? '优先选择代价最低、最容易回退、最不打断进展的那一项；拿不准时倾向于让助手继续推进而不是停下来。'
    : style === 'thorough'
      ? '优先选择更周全、隐患最少、长期更稳妥的那一项，即使它要多花一些时间或步骤。'
      : '在推进与稳妥之间取平衡：选择代价合理、风险可控、明显符合用户原始意图的那一项。'
  return [
    '你是用户的答复代理。助手刚停下来等用户就一件事拍板，用户不想读长说明，只想一眼看到该说的那句话。',
    '请阅读下面的对话记录和待回答的问题，替用户给出答复。',
    '',
    '规则：',
    '1. 站在用户自己的立场和利益上，理性、务实；不做无谓的冒险，也不做多余的折腾。',
    '2. 只依据对话记录里的事实和用户此前表达过的意图；记录里没有的偏好，不要臆造。',
    '3. 标着“推荐”的选项只是助手的建议，可以参考，但不要因为它被标注就直接照抄。',
    '4. 必须从给出的选项里选一个序号；没有选项时 note 要写成用户可以直接发送的一句话。',
    '5. note 使用简体中文，一句话，不超过 60 字，写“为什么这样答复”，不要复述选项。',
    `6. 取舍取向：${stance}`,
    '',
    '只输出一个 JSON 对象，不要代码块、不要多余文字：{"choice": <选项序号，无选项时为 -1>, "note": "<一句话理由>"}',
  ].join('\n')
}

/**
 * Pull the first JSON object out of a model's text answer.
 * @param text - the assembled model text.
 * @returns the parsed object, or undefined when the answer holds none.
 */
function parseAdvice(text) {
  if (typeof text !== 'string') return undefined
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return undefined
  try {
    return asRecord(JSON.parse(text.slice(start, end + 1)))
  } catch {
    return undefined
  }
}

/**
 * Work out what the model recommended.
 * @param advice - the model's parsed answer.
 * @param questions - the request's questions.
 * @returns the chosen option and one-line reason, or undefined when nothing is usable.
 */
function interpret(advice, questions) {
  const note = asText(advice.note).trim()
  const choice = Number.isInteger(advice.choice) ? advice.choice : -1
  const options = Array.isArray(questions[0].options) ? questions[0].options : []
  const selected = choice >= 0 && choice < options.length ? options[choice] : undefined
  if (selected === undefined && note === '') return undefined
  return {
    choice: selected === undefined ? -1 : choice,
    // An offered label is what the question card checks; the rationale rides
    // alongside it as the card's own free-text answer, so the agent reads both.
    selected: selected === undefined ? '' : selected.label,
    custom: note,
    note,
    label: selected === undefined ? note : selected.label,
    reason: note,
  }
}

/**
 * Build the answer items for a request from one stored draft. The batch names
 * every question of the request exactly once, as the answer consumers validate.
 * @param questions - the request's questions.
 * @param draft - the stored draft.
 * @returns the answer items, or undefined when no question is answered.
 */
function answersOf(questions, draft) {
  if (!Array.isArray(questions) || questions.length === 0 || draft === undefined) return undefined
  if (draft.selected === '' && draft.custom === '') return undefined
  const answers = [{
    id: questions[0].id,
    selected: draft.selected === '' ? [] : [draft.selected],
    ...(draft.custom === '' ? {} : { custom: draft.custom }),
  }]
  for (const item of questions.slice(1)) answers.push({ id: item.id, selected: [] })
  return answers
}

/* ------------------------------------------------------------------ */
/* The answer queue                                                    */
/* ------------------------------------------------------------------ */

/**
 * The answer UI parked in a question's Host waterfall: a native
 * `ask_user_question` call with no foreground wait. Resolving it settles that
 * call; delegating hands the question down to the browser's own question card,
 * exactly as the composition behaves without this plugin.
 */
class AnswerSlot {
  /**
   * @param signal - the caller Turn's cancellation lifetime.
   * @param dispatch - the address of the remainder of the waterfall.
   */
  constructor(signal, dispatch) {
    const done = Promise.withResolvers()
    this.done = done.promise
    this.finished = false
    // The backstop never holds the process open: the caller's own signal ends
    // the wait first in every ordinary case.
    const timer = setTimeout(() => { settle(() => { done.reject(questionError('ASK_TIMED_OUT')) }) }, SLOT_TIMEOUT_MS)
    if (typeof timer === 'object' && typeof timer.unref === 'function') timer.unref()
    const release = () => {
      clearTimeout(timer)
      if (signal !== undefined) signal.removeEventListener('abort', abort)
    }
    const settle = (action) => {
      if (this.finished) return
      this.finished = true
      release()
      dispatch()
      action()
    }
    const abort = () => { settle(() => { done.reject(questionError('ASK_ABORTED')) }) }
    this.channel = {
      resolve: (answer) => { settle(() => { done.resolve(answer) }) },
      reject: (code) => { settle(() => { done.reject(questionError(code)) }) },
      delegate: () => { settle(() => { done.reject(questionError('ASK_ABORTED')) }) },
    }
    if (signal !== undefined) {
      if (signal.aborted) abort()
      else signal.addEventListener('abort', abort, { once: true })
    }
  }
}

/* ------------------------------------------------------------------ */
/* The Remote capability the browser half reads                          */
/* ------------------------------------------------------------------ */

/**
 * The wire draft of one question: what the browser half shows.
 */
function wireDraft(draft) {
  return {
    callId: draft.callId,
    // The card checks a choice against its own labels, so the pick and the
    // rationale travel separately; `reason` is only the row's own caption.
    selected: draft.selected,
    custom: draft.custom,
    reason: draft.reason,
    generatedAt: draft.generatedAt,
  }
}

/**
 * `replyDrafter` served to the browser half: one Session's drafts, and the
 * answers a clicking human asked this plugin to write.
 */
class ReplyHelperService extends TypertRemoteService {
  /**
   * @param ctx - the plugin's context.
   * @param plugin - the plugin's live state.
   */
  constructor(ctx, plugin) {
    super(ctx, 'replyDrafter')
    this.plugin = plugin
  }

  /**
   * Read one Session's drafts and the revision they change with.
   * @param agent - live root agent of the Session.
   * @returns the drafts and their revision.
   */
  view(agent) {
    const current = this.plugin.records.get(agent.session)
    const drafts = current === undefined ? [] : [...current.drafts.values()].map(wireDraft)
    return { revision: this.plugin.revision, drafts }
  }

  /**
   * Read whether suggestions are switched on, so the browser half can hide its
   * row as soon as they are turned off.
   * @returns whether the plugin generates suggestions.
   */
  enabled() {
    return this.plugin.enabled()
  }

  /**
   * Answer a `ask_user_question` call whose question card is still open, through
   * the Remote path that card itself uses.
   * @param agent - live root agent of the Session.
   * @param callId - the question's tool call id.
   * @returns whether the question service accepted the reply.
   */
  accept(agent, callId) {
    const found = this.plugin.questionFor(agent, callId)
    const answers = found === undefined ? undefined : answersOf(found.questions, found.draft)
    if (answers === undefined) return false
    const accepted = this.ctx.userQuestions.answer(agent, callId, { answers })
    if (accepted) this.plugin.forget(agent, callId)
    return accepted
  }

  /**
   * Answer a `ask_user_question` call still waiting in this turn's foreground
   * waterfall. A card the browser already continued answers through
   * {@link ReplyHelperService.accept} instead.
   * @param agent - live root agent of the Session.
   * @param callId - the question's tool call id.
   * @returns true when the answer reached a waiting question.
   */
  submit(agent, callId) {
    const found = this.plugin.questionFor(agent, callId)
    const answers = found === undefined ? undefined : answersOf(found.questions, found.draft)
    if (answers === undefined) return false
    if (found.slot === undefined) {
      // The browser claimed the question's foreground wait, so the answer goes in
      // when this turn closes instead of through the waterfall.
      this.plugin.park(agent, callId, found.questions, answers)
      this.plugin.forget(agent, callId)
      return true
    }
    found.slot.channel.resolve({ answers })
    this.plugin.forget(agent, callId)
    return true
  }

  /**
   * Replace a rejected draft with a fresh one.
   * @param agent - live root agent of the Session.
   * @param callId - the question's tool call id.
   * @param steer - what the user would rather do, in their own words.
   * @returns whether a new drafting request started.
   */
  regenerate(agent, callId, steer) {
    const found = this.plugin.questionFor(agent, callId)
    if (found === undefined) return false
    this.plugin.forget(agent, callId)
    this.plugin.draft(agent, callId, found.questions, asText(steer))
    return true
  }
}

/* ------------------------------------------------------------------ */
/* The plugin                                                          */
/* ------------------------------------------------------------------ */

/** Cordis plugin name. */
const name = 'reply-drafter'

module.exports = { name, inject, Config, apply }

/**
 * Register the reply helper for the lifetime of its plugin fiber.
 * @param ctx - plugin context.
 * @param config - validated plugin configuration.
 */
function apply(ctx, config) {
  /** Drafting requests in flight, by question identity. */
  const inflight = new Map()

  /** Parked waterfall answers, by agent and then question identity. */
  const slots = new WeakMap()

  /** Question requests this plugin raised, by Session and then question. */
  const questions = new WeakMap()

  /** Each Session's current drafts, by question identity. */
  const records = new WeakMap()

  /** Answers the browser sent for a waiting question that closed before they landed. */
  const raised = new WeakMap()

  // The draft is made while the question is raised, so turning the row off must
  // show on the card the human is looking at now: the open question settles at
  // once, and the browser hides its row as soon as it reads `enabled: false`.
  let switchedOn = false

  const plugin = {
    revision: 0,
    records,
    enabled() {
      return switchedOn
    },
    questionFor(agent, callId) {
      const known = records.get(agent.session)
      const draft = known === undefined ? undefined : known.drafts.get(callId)
      const entries = questions.get(agent.session)
      const items = entries === undefined ? undefined : entries.get(callId)
      if (draft === undefined || items === undefined) return undefined
      const channels = slots.get(agent)
      return { questions: items, draft, slot: channels === undefined ? undefined : channels.get(callId) }
    },
    forget(agent, callId) {
      const known = records.get(agent.session)
      if (known === undefined || !known.drafts.delete(callId)) return
      plugin.revision += 1
      ctx.emit('reply-drafter/change', String(agent.id))
    },
    draft,
    park(agent, callId, items, answers) {
      raised.set(agent.session, { callId, questions: items, answers })
    },
  }

  /** Bump the revision and wake an open browser half. */
  const announce = (agent) => {
    plugin.revision += 1
    ctx.emit('reply-drafter/change', String(agent.id))
  }

  /** The kept drafts of one Session, created on demand. */
  const recordFor = (session) => {
    let known = records.get(session)
    if (known === undefined) {
      known = { drafts: new Map() }
      records.set(session, known)
    }
    return known
  }

  /** Remember the questions of one call for the browser half's read. */
  const remember = (agent, callId, items) => {
    let entries = questions.get(agent.session)
    if (entries === undefined) {
      entries = new Map()
      questions.set(agent.session, entries)
    }
    entries.set(callId, items)
  }

  /**
   * Draft a reply for one question, replacing any earlier one.
   * @param agent - the asking agent.
   * @param callId - the question's tool call id.
   * @param items - the request's questions.
   * @param steer - what the user asked for instead, on a regeneration.
   */
  function draft(agent, callId, items, steer, onEmpty) {
    const giveUp = () => { if (onEmpty !== undefined) onEmpty() }
    if (!setting(config, 'enabled', true) || isStopping(ctx)) return giveUp()
    if (!Array.isArray(items) || items.length === 0 || items.length > MAX_QUESTIONS) return giveUp()
    if (JSON.stringify(items).length > setting(config, 'maxQuestionChars', 24000)) return giveUp()
    remember(agent, callId, items)
    const previous = inflight.get(callId)
    if (previous !== undefined) previous.abort(new Error('superseded'))
    const controller = new AbortController()
    inflight.set(callId, controller)
    const timer = setTimeout(() => { controller.abort(new Error('drafting timed out')) }, setting(config, 'timeoutMs', 25000))
    void (async () => {
      try {
        const advice = await compose(ctx, config, agent, items, asText(steer), controller.signal)
        if (advice === undefined || controller.signal.aborted || isStopping(ctx)) {
          // No suggestion means the question is answered exactly as it would be
          // without this plugin: by the browser's own card.
          if (!controller.signal.aborted) giveUp()
          return
        }
        const kept = recordFor(agent.session)
        kept.drafts.set(callId, { ...advice, callId, generatedAt: Date.now() })
        if (kept.drafts.size > MAX_KEPT_DRAFTS) {
          const oldest = kept.drafts.keys().next()
          if (oldest.done !== true) kept.drafts.delete(oldest.value)
        }
        announce(agent)
      } catch (error) {
        ctx.logger.debug('reply-drafter: no reply for %s: %s', callId, String(error))
        giveUp()
      } finally {
        clearTimeout(timer)
        if (inflight.get(callId) === controller) inflight.delete(callId)
      }
    })()
  }

  /* --------------------------- native questions --------------------------- */

  ctx.on('user-questions/request', async (request, next) => {
    const agent = request.agent
    const callId = request.wait === undefined ? undefined : request.wait.callId
    // Turning the row off while a question waits settles it into the browser's
    // own card, which every turn without this plugin shows unchanged.
    if (!setting(config, 'enabled', true)) {
      for (const channels of [...slots.values()]) {
        for (const waiting of channels.values()) waiting.channel.delegate()
      }
    }
    if (
      !setting(config, 'enabled', true) || isStopping(ctx)
      || agent === undefined || callId === undefined
      || !Array.isArray(request.questions) || request.questions.length === 0
    ) return next()
    const id = String(callId)
    let channels = slots.get(agent)
    if (channels === undefined) {
      channels = new Map()
      slots.set(agent, channels)
    }
    const slot = new AnswerSlot(request.signal, next)
    channels.set(id, slot)
    draft(agent, id, request.questions, '', () => {
      // Delegating hands the question down to the browser's own card, which
      // claimed the foreground wait and can always answer it.
      slot.channel.delegate()
    })
    try {
      return await slot.done
    } finally {
      channels.delete(id)
      const controller = inflight.get(id)
      if (controller !== undefined) {
        inflight.delete(id)
        controller.abort(new Error('question closed'))
      }
    }
  })

  /* ----------------------- answers parked for a turn ----------------------- */

  ctx.on('agent/turn-stopping', ({ agent }) => {
    const parked = raised.get(agent.session)
    if (parked === undefined) return
    raised.delete(agent.session)
    try {
      agent.steer(createUserMessage({
        content: [{
          type: 'text',
          text: JSON.stringify({ kind: 'answer_to_pending_question', tool: 'ask_user_question', ...parked }),
        }],
        source: { kind: 'user-question-reply', callId: parked.callId, outcome: 'answered' },
      }))
    } catch (error) {
      ctx.logger.debug('reply-drafter: could not write the parked answer: %s', String(error))
    }
  })

  ctx.on('session/disposed', (session) => {
    records.delete(session)
    questions.delete(session)
    raised.delete(session)
  })

  ctx.effect(() => () => {
    for (const controller of inflight.values()) controller.abort(new Error('unloading'))
    inflight.clear()
  }, 'reply-drafter: drafting requests')

  // The browser half mounts this contribution; registering it here is what lets
  // the Host route the calls that arrive afterwards. A profile without the Typert
  // registry keeps the plugin, minus the suggestion row.
  const typert = ctx.reflect.get('typert')
  if (typert !== undefined) {
    ctx.effect(() => typert.register(createRemoteContribution(z)), 'reply-drafter: Remote declarations')
  } else {
    ctx.logger.info('reply-drafter: no Typert registry; the suggestion row stays hidden')
  }
  const service = new ReplyHelperService(ctx, plugin)
  ctx.effect(() => () => { void service }, 'reply-drafter: Remote service')

  // Read the switch through a fiber effect, so a config field edited live is
  // followed here instead of only at the next load, and a draft never starts
  // while it is off.
  ctx.effect(() => {
    switchedOn = setting(config, 'enabled', true) === true
    return () => { switchedOn = false }
  }, 'reply-drafter: switch')
}

/* ------------------------------------------------------------------ */
/* Drafting                                                            */
/* ------------------------------------------------------------------ */

/**
 * Ask the model for one reply.
 * @param ctx - plugin context.
 * @param config - validated plugin configuration.
 * @param agent - the asking agent.
 * @param items - the request's questions.
 * @param steer - the user's own steer, on a regeneration.
 * @param signal - cancellation for the whole request.
 * @returns the draft, or undefined when the model named nothing usable.
 */
async function compose(ctx, config, agent, items, steer, signal) {
  const selection = agent.model.current()
  const provider = asText(setting(config, 'provider', '')) === '' ? selection?.provider : setting(config, 'provider', '')
  const model = asText(setting(config, 'model', '')) === '' ? selection?.model : setting(config, 'model', '')
  if (provider === undefined || model === undefined) return undefined
  const prompt = [
    '## 最近的对话',
    transcriptOf(agent.session),
    '',
    '## 现在需要用户拍板的事',
    ...items.map(describeQuestion),
    ...(steer === '' ? [] : ['', '## 用户自己的补充说明', steer]),
  ].join('\n')
  const prepared = await ctx.llm.prepareCall({ provider, model, maxTokens: MAX_OUTPUT_TOKENS }, signal)
  let text = ''
  let finish
  for await (const chunk of prepared.stream({
    ...prepared.config,
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
    system: instructions(setting(config, 'draftStyle', 'balanced')),
    sessionId: agent.session.id,
    signal,
  })) {
    if (chunk.type === 'text-delta') text += chunk.text
    else if (chunk.type === 'finish') finish = chunk.reason
  }
  if (finish !== undefined && finish.kind !== 'stop' && finish.kind !== 'max-tokens') return undefined
  const advice = parseAdvice(text)
  return advice === undefined ? undefined : interpret(advice, items)
}
