# dsh-soda-outbound-guard · 出站文本硬闸

[English](README.md) | **中文**

给 DeepSeek Harness（DSH）对外发送的消息加一道文本硬闸：维护一份禁句表，可以在发送层把整条消息拦下，或者只记录「本来会拦住什么」。附带一个补丁，可以把闸挂到 QQ 机器人 `sender.sendMarkdown` 上。

## 怎么工作

- `guard.js` 是纯逻辑：`guardOutgoing(text, opts)` 返回 `{ ok, blocked, text, hits, mode, reason }`。
- 判定前先规范化：去掉零宽字符与行内格式符（`* _ \` ~` 以及空格/制表符），容忍拆写，代码围栏整段豁免，白名单里的正常词（`认为`、`认真`、`认出`…）先摘掉。
- 两种模式：
  - `shadow`（默认）：从不拦截，只记一条命中日志，原文照发；`ok` 仍为 `true`（消息已发出）。
  - `enforce`：命中即整条拦下（`text: ''`）。
- 配置：`~/.dsh/outbound-guard.json`（跟随用户 DSH home）：

```json
{
  "mode": "shadow",
  "extraRules": ["某个禁句"],
  "ignoreRules": ["小笨蛋", "比之前的都[重轻稳平]"]
}
```

  `ignoreRules` 也可以写内置正则的源码，把那条正则关掉。
  测试用环境变量：`OUTBOUND_GUARD_CONFIG`、`OUTBOUND_GUARD_LOG`。

## 挂到 QQ 机器人（可选补丁）

QQ 机器人的 sender 是 `@tencent-connect/dsh-qqbot` 的 `lib/gateway/bootstrap.js` 里的闭包。把本包装进 DSH profile 后，运行：

```bash
node node_modules/dsh-soda-outbound-guard/patch-qqbot-outbound.mjs           # 打补丁（幂等）
node node_modules/dsh-soda-outbound-guard/patch-qqbot-outbound.mjs --check   # 核对
node node_modules/dsh-soda-outbound-guard/patch-qqbot-outbound.mjs --revert  # 从备份还原
```

- 补丁会加一行 import，并把 `sender.sendMarkdown` 包一层 `guardOutgoing(text, { channel: 'qq' })`。
- 目标文件旁边会留备份（`…/bootstrap.js.bak-outbound-guard`）。
- 覆盖：`sender.sendMarkdown`；流式 `sender.openStream`（每次 `update(text)` 发送前过闸）；`sender.sendFile` 带文字 `content` 时也过闸。纯二进制媒体负载与固定模板命令回执不做文本过滤。
- 别的发送路径（自己的脚本等）在发送前 `import { guardOutgoing } from 'dsh-soda-outbound-guard/guard.js'` 就能复用同一套规则。
- 打完补丁重启 DSH。

## 安装

作为 profile bundle 安装（插件管理器或包管理器），确认 `dsh-soda-outbound-guard` 在 profile 的 `dsh.profile.bundles` 里，然后重启 DSH。Host 插件本身只是个声明壳：让 `guard.js` 能被按包名解析，并在启动日志里打印当前模式。

## 自测

```bash
node test.mjs
```

21 项：默认 shadow、禁句命中、零宽/拆写、代码围栏豁免、白名单、正则规则、enforce 整条拦、shadow 照发、ignoreRules（含正则）、日志不记正文、跨行不误杀、调用方不能通过 opts 把 enforce 降成 shadow。

## 限制

- 效果取决于配的规则；语义层审核不在范围内。
- 日志（`~/.dsh/outbound-guard.jsonl`）只记时间、channel、mode、hits 和长度，不记消息正文。
- 默认 shadow：不改 `enforce` 就什么都不拦。
- QQ 机器人补丁钉在当前 bootstrap 锚点上，qqbot 升级可能挪位置（`--check` 会告诉你）。

## 作者其他项目

- [dsh-soda-restore](https://github.com/Ambulr/dsh-soda-restore) — 记忆体检 / 会话归档 / 总结脚本
- [dsh-soda-session-keeper](https://github.com/Ambulr/dsh-soda-session-keeper) — 自动唤醒 + 会话看护
- [dsh-soda-todo-nag](https://github.com/Ambulr/dsh-soda-todo-nag) — 待办纪律提醒
- [dsh-soda-ps1-guard](https://github.com/Ambulr/dsh-soda-ps1-guard) — PowerShell 编码守卫
- [dsh-soda-wrap-up](https://github.com/Ambulr/dsh-soda-wrap-up) — 收尾状态胶囊
- [dsh-soda-download-radar](https://github.com/Ambulr/dsh-soda-download-radar) — 下载进度雷达
- [dsh-soda-market-radar](https://github.com/Ambulr/dsh-soda-market-radar) — 社区市场雷达
- [dsh-soda-price-radar](https://github.com/Ambulr/dsh-soda-price-radar) — 多平台比价
- [dsh-soda-authoring](https://github.com/Ambulr/dsh-soda-authoring) — 插件 / skill 制作手册

## 1.2.0 起：分条回复（bubbles.js）

QQ 单条私聊消息的被动回复平台硬上限是 4 次。`planBubbles(text, budget)` 是纯函数：按空行自然段把一条助手回复拆成几条消息——短于 80 字、代码块、GFM 表格、单段、工具报错不拆；段数超预算时合并最短相邻段并保持顺序；最多 4 条。

打在 qqbot `sender.sendMarkdown` 的补丁会先整段过闸，再按 `replyLimiter.checkLimit(msgId).remaining` 算剩余额度：`allowance = min(4, remaining - 1)`（给后续消息留 1 次余量），`allowance >= 2` 才拆；每条带同一个 `msg_id` 各记一次限额，段间等 650ms。键盘消息不拆。本地限额仍是 4，因为那是平台上限（同 msg_id 第 5 次会被 QQ 400 拒绝），删掉本地限额只会多一次失败请求。单测：`node test-bubbles.mjs`。

### 1.3.0 起：拦截工具报错提示

qqbot 自动生成的「❌ 工具 … 执行失败」提示（`tool-presenter.js` 错误分支）也占同一条私聊消息的 4 次被动回复额度，却只是噪音。`isToolFailureNotice(text)` 只认这个固定前缀（`trimStart` 后以 ❌ 工具 `<name>` 执行失败 开头、后接换行或结尾）；补丁在整段过闸之后、分条之前判它——命中直接 return，不调 QQ API、不计入 ReplyLimiter，错误本身仍留在会话日志和桌面端。普通聊天里说「工具执行失败」不会被误拦。

## 许可

MIT
