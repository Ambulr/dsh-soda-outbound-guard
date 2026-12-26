#!/usr/bin/env node
/**
 * patch-qqbot-outbound.mjs — 把出站硬闸挂到 qqbot 的发送层（2026-12-17）
 *
 * 为什么是补丁：qqbot 的 sender 是 lib/gateway/bootstrap.js 里的闭包，
 * 没暴露给别的插件；想让发送层拦，只能在那个 sendMarkdown 外面包一层。
 *
 * 改动：
 *   - 在 bootstrap.js 顶部 import guardOutgoing（来自 dsh-soda-outbound-guard/guard.js）
 *     + planBubbles（来自 bubbles.js，2026-12-26 分条回复）
 *   - 把 sender.sendMarkdown 的箭头函数换成：先 guardOutgoing(content)；
 *       enforce 命中 → 整条不发；工具执行失败提示（❌ 工具 `…` 执行失败）直接拦截不发（不占额度）；
 *       否则按剩余被动回复额度 planBubbles 拆成至多 3 条依次发
 *       （段间 650ms；保留 1 次额度给后续消息/意外；键盘消息、短句、代码块、表格不拆）。
 *
 * 为什么分条要算额度：QQ 单条私聊消息的被动回复硬上限 4 次（平台侧，去不掉）。
 * 2026-12-26 一位 QQ 好友那条最终回答被拒就是 4 次被 typing 心跳+工具报错耗尽；typing 另由
 * dsh-qq-access/patch-qqbot-typing.mjs 摘掉。这里 ReplyLimiter 仍是 4（对齐平台），
 * 每条分条都走 resolveReplyTarget 记一次限额、带同一个 msg_id 的被动回复。
 *
 * 幂等：已打过就跳过；找不到锚点就停手不写；首次打之前存 .bak-outbound-guard。
 * 用法：
 *   node patch-qqbot-outbound.mjs             # 打补丁（幂等）
 *   node patch-qqbot-outbound.mjs --check     # 0 = 已打，1 = 没打/锚点不在
 *   node patch-qqbot-outbound.mjs --revert    # 从 .bak-outbound-guard 还原
 *   node patch-qqbot-outbound.mjs --replay <源文件> <输出文件>  # 重放（给 patch-audit 用，不动线上）
 *
 * 注意：这个补丁只覆盖 sender.sendMarkdown（模型回复 / 工具结果 / 交付物文字）。
 * qqbot 的流式输出走 sender.openStream，硬闸要在整段发送前判 —— 所以 qqbot 配置里
 * streaming 必须为 false（见 补丁台账.md）。命令回执走 bot.sendMarkdown，是固定模板，不在闸内。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const PROFILE_DIR = process.env.DSH_PROFILE_DIR || path.join(process.env.USERPROFILE || os.homedir(), '.dsh', 'profiles', 'desktop')
export const TARGET = path.join(PROFILE_DIR, 'node_modules', '@tencent-connect', 'dsh-qqbot', 'lib', 'gateway', 'bootstrap.js')
export const BACKUP = `${TARGET}.bak-outbound-guard`
const IMPORT_ANCHOR = "import { QQBot } from '@tencent-connect/qqbot-nodejs';"
const IMPORT_LINE = "import { guardOutgoing } from 'dsh-soda-outbound-guard/guard.js'; /* dsh-outbound-guard */"
const BUBBLES_IMPORT = "import { planBubbles, isToolFailureNotice } from 'dsh-soda-outbound-guard/bubbles.js'; /* dsh-outbound-guard-bubbles */"
const SEND_ANCHOR = [
  '        sendMarkdown: (target, content, opts) => sendResolvedMarkdown(bot, resolveReplyTarget(target, replyLimiter, true), content, opts),',
  '        openStream: (target) => bot.openStream({',
  '            target: {',
  '                scope: target.scope,',
  '                targetId: target.targetId,',
  '                msgId: target.msgId,',
  '            },',
  '        }),',
].join('\n')
const SEND_PATCHED = [
  '        /* dsh-outbound-guard */ sendMarkdown: async (target, content, opts) => {',
  "            const g = guardOutgoing(content, { channel: 'qq' });",
  '            if (g.blocked) return;',
  '            if (isToolFailureNotice(g.text)) return; // 工具报错提示不发 QQ、不占被动回复额度',
  '            /* dsh-outbound-guard-bubbles */',
  '            let parts = [g.text];',
  '            try {',
  '                const mid = target && target.msgId;',
  '                const hasKeyboard = !!(opts && opts.keyboard);',
  "                if (mid && !hasKeyboard && typeof g.text === 'string') {",
  '                    const st = replyLimiter.checkLimit(mid);',
  '                    if (st && st.allowed) {',
  '                        const remaining = typeof st.remaining === "number" ? st.remaining : replyLimiter.limit;',
  '                        const allowance = Math.min(4, remaining - 1);',
  '                        if (allowance >= 2) parts = planBubbles(g.text, allowance);',
  '                    }',
  '                }',
  '            } catch {}',
  '            for (let i = 0; i < parts.length; i++) {',
  '                await sendResolvedMarkdown(bot, resolveReplyTarget(target, replyLimiter, true), parts[i], opts);',
  '                if (i < parts.length - 1) await new Promise((r) => setTimeout(r, 650));',
  '            }',
  '        },',
  '        /* dsh-outbound-guard-stream */ openStream: (target) => {',
  '            const stream = bot.openStream({',
  '                target: {',
  '                    scope: target.scope,',
  '                    targetId: target.targetId,',
  '                    msgId: target.msgId,',
  '                },',
  '            });',
  '            try {',
  '                const originalUpdate = stream && typeof stream.update === "function" ? stream.update.bind(stream) : null;',
  '                if (originalUpdate) {',
  '                    stream.update = (text) => {',
  '                        const g = guardOutgoing(typeof text === "string" ? text : "", { channel: "qq" });',
  '                        if (g.blocked) return Promise.resolve();',
  '                        return originalUpdate(g.text);',
  '                    };',
  '                }',
  '            } catch {}',
  '            return stream;',
  '        },',
].join('\n')
const MEDIA_ANCHOR = '        sendFile: (target, source, opts) => bot.sendFile(resolveReplyTarget(target, replyLimiter, false), source, opts),'
const MEDIA_PATCHED = [
  '        /* dsh-outbound-guard-media */ sendFile: (target, source, opts) => {',
  '            const text = opts && typeof opts.content === "string" ? opts.content : (source && typeof source.content === "string" ? source.content : null);',
  '            if (text !== null && guardOutgoing(text, { channel: "qq" }).blocked) return Promise.resolve();',
  '            return bot.sendFile(resolveReplyTarget(target, replyLimiter, false), source, opts);',
  '        },',
].join('\n')

const MARK = '/* dsh-outbound-guard */'

function isPatched(text) {
  // 2026-12-17 加固：光有 MARK（import 行）+ guardOutgoing 字样不够 ——
  // wrapper 丢了也会被当成已打。分别核对 import 行和 sendMarkdown 包装体。
  return text.includes(IMPORT_LINE)
    && text.includes(BUBBLES_IMPORT)
    && text.includes("const g = guardOutgoing(content, { channel: 'qq' });")
    && text.includes('if (g.blocked) return;')
    && text.includes('if (isToolFailureNotice(g.text)) return;')
    && text.includes('planBubbles(g.text, allowance)')
    && text.includes('setTimeout(r, 650)')
    && text.includes('/* dsh-outbound-guard-stream */')
    && text.includes('/* dsh-outbound-guard-media */')
}

/** 对一段源码做变换；已是补丁版返回 null（幂等） */
export function applyTransform(text) {
  if (isPatched(text)) return null
  if (text.includes(MARK)) throw new Error('检测到半截补丁（有 MARK 但 wrapper/import 不完整），请人工检查后再打')
  if (!text.includes(IMPORT_ANCHOR)) throw new Error('找不到 import 锚点（qqbot 版本变了？）')
  if (!text.includes(SEND_ANCHOR)) throw new Error('找不到 sendMarkdown 锚点（qqbot 版本变了？）')
  if (!text.includes(MEDIA_ANCHOR)) throw new Error('找不到 mediaSender.sendFile 锚点（qqbot 版本变了？）')
  let out = text.replace(IMPORT_ANCHOR, `${IMPORT_LINE}\n${BUBBLES_IMPORT}\n${IMPORT_ANCHOR}`)
  out = out.replace(SEND_ANCHOR, SEND_PATCHED)
  out = out.replace(MEDIA_ANCHOR, MEDIA_PATCHED)
  return out
}

const args = process.argv.slice(2)

if (args[0] === '--replay') {
  const [src, dst] = args.slice(1)
  if (!src || !dst) {
    console.error('用法：--replay <源文件> <输出文件>')
    process.exit(2)
  }
  const text = fs.readFileSync(src, 'utf8')
  const out = applyTransform(text)
  if (out === null) {
    console.error('源文件已经是补丁版，没法重放')
    process.exit(1)
  }
  fs.writeFileSync(dst, out, 'utf8')
  console.log(`replayed → ${dst}`)
  process.exit(0)
}

if (!fs.existsSync(TARGET)) {
  console.error(`找不到目标文件：${TARGET}`)
  process.exit(1)
}
const live = fs.readFileSync(TARGET, 'utf8')

if (args[0] === '--check') {
  if (isPatched(live)) {
    console.log('✅ qqbot 出站硬闸补丁已打（含分条回复）')
    process.exit(0)
  }
  console.log('❌ qqbot 出站硬闸补丁没打 / 还是旧版（或已被升级冲掉）')
  process.exit(1)
}

if (args[0] === '--revert') {
  if (!fs.existsSync(BACKUP)) {
    console.error(`找不到备份：${BACKUP}`)
    process.exit(1)
  }
  fs.copyFileSync(BACKUP, TARGET)
  console.log('已从 .bak-outbound-guard 还原')
  process.exit(0)
}

// 默认：打补丁
try {
  // 2026-12-26：线上若是旧版 guard 补丁（无分条），先回退到原始备份再打新版
  let base = live
  let upgrading = false
  if (!isPatched(live) && live.includes(MARK)) {
    if (!fs.existsSync(BACKUP)) throw new Error('线上是旧版补丁，但找不到原始备份：' + BACKUP)
    const bak = fs.readFileSync(BACKUP, 'utf8')
    if (bak.includes(MARK)) throw new Error('备份本身已是补丁版，没法升级；请人工检查')
    base = bak
    upgrading = true
  }
  const out = applyTransform(base)
  if (out === null) {
    console.log('已经打过（幂等跳过）')
    process.exit(0)
  }
  // 2026-12-17 修：每次补丁前都刷新备份为「当前未补丁原文」；旧备份留一份 .old-<ts>
  // 2026-12-26：从旧版升级时 BACKUP 就是原始未补丁原文，保持不动
  if (upgrading) {
    fs.copyFileSync(TARGET, `${TARGET}.old-guard-${Date.now()}`)
  } else if (fs.existsSync(BACKUP)) {
    try {
      if (fs.readFileSync(BACKUP, 'utf8') !== live) fs.copyFileSync(BACKUP, `${BACKUP}.old-${Date.now()}`)
    } catch {}
    fs.copyFileSync(TARGET, BACKUP)
  }
  if (!upgrading && !fs.existsSync(BACKUP)) fs.copyFileSync(TARGET, BACKUP)
  fs.writeFileSync(TARGET, out, 'utf8')
  const chk = spawnSync(process.execPath, ['--check', TARGET], { encoding: 'utf8' })
  if (chk.status !== 0) {
    // 用本次读到的 live 回滚（不是历史备份）
    fs.writeFileSync(TARGET, live, 'utf8')
    console.error('打了补丁但语法检查不过，已还原：')
    console.error((chk.stderr || '').slice(0, 500))
    process.exit(1)
  }
  console.log(`✅ 已给 qqbot sender.sendMarkdown 包上 guardOutgoing${upgrading ? '（从旧版 guard 升级到 v2 分条版）' : ''}`)
  console.log(`   备份：${BACKUP}`)
  console.log('   ⚠️ 重启/重载 qqbot 后生效；qqbot 升级会冲掉（patch-audit 会报）')
} catch (e) {
  console.error(`❌ ${e.message}`)
  console.error('   未改动任何文件')
  process.exit(1)
}
