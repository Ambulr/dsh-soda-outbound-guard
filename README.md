# dsh-soda-outbound-guard · outbound text guard

**English** | [中文](README.zh.md)

A last-line text guard for DeepSeek Harness (DSH) outgoing messages. It keeps a list of banned phrases and can block a whole message at the send layer (or just log what it would have blocked). Comes with a patch that wraps the QQ bot's `sender.sendMarkdown`.

## How it works

- `guard.js` has the pure logic: `guardOutgoing(text, opts)` returns `{ ok, blocked, text, hits, mode, reason }`.
- Matching normalizes the text: removes zero-width characters and inline formatting (`* _ \` ~` and spaces/tabs), tolerates split spellings, ignores fenced code blocks, and un-matches normal words in the whitelist (`认为`, `认真`, `认出`, …).
- Modes:
  - `shadow` (default): never blocks; logs a hit line and lets the original text through. `ok` is still `true` because the message is sent.
  - `enforce`: any hit blocks the whole message (`text: ''`).
- Config file: `~/.dsh/outbound-guard.json` (follows the user's DSH home):

```json
{
  "mode": "shadow",
  "extraRules": ["some phrase"],
  "ignoreRules": ["小笨蛋", "比之前的都[重轻稳平]"]
}
```

  `ignoreRules` also accepts the source of a built-in regex pattern to switch it off.
  Env overrides for tests: `OUTBOUND_GUARD_CONFIG`, `OUTBOUND_GUARD_LOG`.

## Hooking into the QQ bot (optional patch)

The QQ bot's sender is a closure inside `@tencent-connect/dsh-qqbot`'s `lib/gateway/bootstrap.js`. After installing this package into the DSH profile, run:

```bash
node node_modules/dsh-soda-outbound-guard/patch-qqbot-outbound.mjs           # apply (idempotent)
node node_modules/dsh-soda-outbound-guard/patch-qqbot-outbound.mjs --check   # verify
node node_modules/dsh-soda-outbound-guard/patch-qqbot-outbound.mjs --revert  # restore backup
```

- The patch pre-pends an import and wraps `sender.sendMarkdown` with `guardOutgoing(text, { channel: 'qq' })`.
- A backup is written next to the target file (`…/bootstrap.js.bak-outbound-guard`).
- Coverage: `sender.sendMarkdown`, streaming updates through `sender.openStream` (each `update(text)` is checked before it is sent), and the text `content` argument of `sender.sendFile` when present. Pure binary media payloads and fixed command receipts are not text-filtered.
- Other senders (your own scripts, other channels) can simply `import { guardOutgoing } from 'dsh-soda-outbound-guard/guard.js'` before sending.
- Restart DSH after applying the patch.

## Install

Install as a profile bundle (package manager or plugin manager), make sure `dsh-soda-outbound-guard` is in the profile's `dsh.profile.bundles`, then restart DSH. The Host bundle is just a declaration shell that makes `guard.js` resolvable and logs the active mode at startup.

## Test

```bash
node test.mjs
```

21 checks: default shadow mode, banned phrases, zero-width/split spellings, code-fence exemption, whitelist, regex rule, enforce blocks, shadow keeps sending, ignoreRules (including regex), logs without plaintext previews, cross-line false-positive prevention, and that a caller cannot downgrade `enforce` to `shadow` via opts.

## Limitations

- Policy is only as good as the rules you configure; semantic moderation is out of scope.
- The log file (`~/.dsh/outbound-guard.jsonl`) records time, channel, mode, hits and length — not message text.
- Shadow mode is the default: nothing is blocked until you switch to `enforce`.
- The QQ bot patch is pinned to the current bootstrap anchor; a qqbot upgrade may move it (`--check` will tell you).

## Other projects by the author

- [dsh-soda-restore](https://github.com/Ambulr/dsh-soda-restore) — memory audit / session archive / summary scripts
- [dsh-soda-session-keeper](https://github.com/Ambulr/dsh-soda-session-keeper) — auto-wake + session watching
- [dsh-soda-todo-nag](https://github.com/Ambulr/dsh-soda-todo-nag) — todo-list discipline guard
- [dsh-soda-ps1-guard](https://github.com/Ambulr/dsh-soda-ps1-guard) — PowerShell encoding guard
- [dsh-soda-wrap-up](https://github.com/Ambulr/dsh-soda-wrap-up) — wrap-up status capsule
- [dsh-soda-download-radar](https://github.com/Ambulr/dsh-soda-download-radar) — download progress radar
- [dsh-soda-market-radar](https://github.com/Ambulr/dsh-soda-market-radar) — community market watcher
- [dsh-soda-price-radar](https://github.com/Ambulr/dsh-soda-price-radar) — multi-platform price comparison
- [dsh-soda-authoring](https://github.com/Ambulr/dsh-soda-authoring) — plugin / skill authoring guide

## Since 1.2.0: multi-bubble replies (bubbles.js)

QQ caps passive replies at 4 per inbound private message. `planBubbles(text, budget)` is pure: it splits an assistant reply into messages on blank-line paragraph boundaries, but leaves short texts (< 80 chars), code fences, GFM tables, single paragraphs and tool error notices alone. When there are more paragraphs than the budget, it merges the shortest adjacent pair until they fit, preserving order; at most 4 bubbles.

The patched qqbot `sender.sendMarkdown` runs the whole text through the guard first, then computes the remaining quota with `replyLimiter.checkLimit(msgId).remaining`: `allowance = min(4, remaining - 1)` (one reply is reserved for later messages), and only splits when `allowance >= 2`. Each bubble is sent with the same `msg_id`, records one use in ReplyLimiter, and waits 650 ms after the previous one. Messages with a keyboard are never split. The local limit stays at 4 because that is the platform cap (a 5th reply on the same msg_id is rejected with HTTP 400); removing the local check would only add a guaranteed failing request. Tests: `node test-bubbles.mjs`.

### Since 1.3.0: drop tool-failure notices

The auto-generated qqbot notice starting with 「❌ 工具 … 执行失败」 (qqbot `tool-presenter.js`, error branch) also consumes one of the four passive-reply slots on a private message while adding no value to the chat. `isToolFailureNotice(text)` matches only that fixed prefix (after `trimStart`: ❌ 工具 `<name>` 执行失败 followed by a newline or end of text). The patch checks it after the guard and before splitting, returns immediately, sends no QQ API request and does not record a ReplyLimiter use. The real error stays in the session log and on the desktop. Normal chat mentioning tool failures is not dropped.

## License

MIT
