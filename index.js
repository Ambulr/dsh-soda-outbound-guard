/**
 * dsh-outbound-guard — 出站硬闸（Host 半，2026-12-17）
 *
 * 干什么：把「口癖/禁词」从提示词软约束变成发送层的硬拦截。
 * 真正的拦截调用点有两个（都在 guard.js 里）：
 *   - QQ：qqbot 发送层补丁（patch-qqbot-outbound.mjs）在 sender.sendMarkdown 外包一层；
 *   - 其它发送脚本：在发送前 import guardOutgoing 即可复用同一套规则。
 *
 * 这个 Host 插件本身只做两件事：
 *   1. 给 profile 一个可安装的 bundle 壳，让 qqbot 补丁可以用包名 import guard.js；
 *   2. 启动时读一次配置（~/.dsh/outbound-guard.json）把模式打进日志，方便排查。
 *
 * 模式：shadow（默认，只记 would-block 不拦）→ 观察无误杀后改 enforce（拦下整条不发）。
 * 配置：~/.dsh/outbound-guard.json，形如 {"mode":"shadow"}（可选 extraRules / ignoreRules）。
 */
import { loadConfig, LOG_FILE } from './guard.js'

export const name = 'dsh-soda-outbound-guard'
export const inject = []

export function apply(ctx, config) {
  const cfg = loadConfig()
  const enabled = config?.enabled !== false
  try {
    ctx.logger?.info?.(`[outbound-guard] loaded enabled=${enabled} mode=${cfg.mode} log=${LOG_FILE}`)
  } catch { /* 日志失败不影响 */ }
}
