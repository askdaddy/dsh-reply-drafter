![A one-line suggestion above the question card, with Adopt and Another](preview.svg)

# Reply drafter

When the agent stops to ask you something, this plugin drafts a one-line reply and shows it above the question card. Click Adopt to fill it in and submit, or Another to try again. Nothing happens unless you click.

## What it does

When the agent calls `ask_user_question` (including a plan waiting for your review):

1. It reads the last ~40 messages of this session (at most ~24000 characters), plus the question and its options.
2. A model picks one option and writes a one-line reason; `draftStyle` picks the stance.
3. The result appears as one row above the question card: the chosen option, the reason, Adopt, and Another.
4. When you click Adopt, the reply is written into the question card's own answer field and the question is submitted.

## What it does not do

- It never decides for you. No click, no reply.
- It does not change the session log and adds no new event types.
- When no suggestion is available (model unavailable, timeout, content too long), the question reaches the question card exactly as it would without this plugin.
- It does not handle permission approvals: an approval offers nothing to pick.

## Configuration

The plugin is configured in its own `cordis.patch.yml`, in the `config` section:

```yaml
- insert:
    - id: dsh-reply-drafter
      name: '@local/dsh-reply-drafter'
      config:
        enabled: true
        draftStyle: balanced
```

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `true` | Whether to draft. Setting `false` takes effect at once: open questions return to the browser card without a reload. |
| `provider` | the session's own | Model provider used for the draft. |
| `model` | the session's own | Model used for the draft. |
| `draftStyle` | `balanced` | `rational` cheapest and safest; `balanced` balanced; `thorough` most thorough. |
| `maxQuestionChars` | `24000` | Skip questions longer than this. |
| `timeoutMs` | `25000` | Longest wait for one draft, in milliseconds. |

`enabled` takes effect while the plugin runs; the other fields take effect on the next load.

## Cost and data

- Each question costs one extra model request, at most about 600 output tokens.
- Sent to the model: the tail of this session's conversation, this question and its options. No other session, no files, no network.
- Drafts are kept per session and dropped when the session is disposed.

## Uninstalling

Either way:

1. Set `enabled` to `false`: it takes effect at once, the question card returns to its normal behavior, and the model is no longer asked.
2. Disable or remove "Reply drafter" on the Plugins page: it takes effect when the plugin tree loads next.

Neither leaves anything behind in a session.
