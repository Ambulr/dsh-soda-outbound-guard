/**
 * bubbles.js — 把一条助手回复按自然段拆成几条 QQ 消息（2026-12-26）
 *
 * 为什么：QQ 对同一条用户消息的被动回复硬上限是 4 次（多回会被平台 400 拒绝）。
 * 真的按 4 条连发会看起来像分条消息，但更适合聊天：回复长了自然段分开，
 * 短回复仍是一条；代码块 / 表格不拆；每条都含完整原意。
 *
 * 纯函数，不碰网络、不读配置。预算计算由调用方（sender）按 ReplyLimiter 剩余额度做。
 */

/** 少于这么多字不拆（太短分条像刷屏，工具报错、命令回执也走不到这里） */
export const MIN_SPLIT_CHARS = 80
/** 单条回复最多拆成几段（给后续消息 / 意外留余量，不把 4 次全用光） */
export const MAX_BUBBLES = 4

/** 按空行切自然段（CRLF 兼容；段内单换行保留） */
function paragraphsOf(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const parts = []
  let cur = []
  const flush = () => {
    const s = cur.join('\n').trim()
    if (s) parts.push(s)
    cur = []
  }
  for (const line of lines) {
    if (/^\s*$/.test(line)) flush()
    else cur.push(line)
  }
  flush()
  return parts
}

/**
 * 这一条是不是 qqbot 自动生成的「工具执行失败」提示（tool-presenter.formatToolResult 的错误分支）？
 * 2026-12-26 起出站层直接拦掉、不发给 QQ：这类提示也占同一条消息的 4 次被动回复额度，
 * 却只是噪音（真正的错误在会话日志和桌面端里都有）；省下额度留给正文。
 * 格式：`❌ 工具 \`<name>\` 执行失败` + 可选换行明细；只认这个固定前缀，正常聊天不受影响。
 */
export function isToolFailureNotice(text) {
  return typeof text === 'string' && /^❌ 工具 `[^`\n]+` 执行失败(?:\r?\n|$)/.test(text.trimStart())
}

/**
 * 计划怎么拆。
 * @param {string} text 已经过出站闸的文本
 * @param {number} budget 这一条最多能拆成几段（调用方按剩余被动回复额度算，1 = 不拆）
 * @returns {string[]} 按顺序要发的消息正文；不拆时原样返回 [text]
 */
export function planBubbles(text, budget = 1) {
  if (typeof text !== 'string' || !text.trim()) return [text]
  const max = Math.min(MAX_BUBBLES, Math.floor(Number(budget) || 1))
  if (max <= 1) return [text]
  if (text.trim().length < MIN_SPLIT_CHARS) return [text]
  // 代码块、GFM 表格整段保留（切坏比少拆一条糟）
  if (/```/.test(text)) return [text]
  if (/^\s*\|.+\|\s*$/m.test(text)) return [text]
  const parts = paragraphsOf(text)
  if (parts.length < 2) return [text]
  // 段数超过预算：每次合并「合并后最短」的相邻两段（保持顺序、尽量均衡）
  while (parts.length > max) {
    let best = 0
    let bestLen = Infinity
    for (let i = 0; i < parts.length - 1; i++) {
      const len = parts[i].length + parts[i + 1].length
      if (len < bestLen) { bestLen = len; best = i }
    }
    parts.splice(best, 2, parts[best] + '\n\n' + parts[best + 1])
  }
  return parts
}
