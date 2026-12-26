/**
 * guard.js — 出站硬闸的纯逻辑（2026-12-17）
 *
 * 借小曦的 guardOutgoing：发送层最后一刀——命中就整条不发；白名单保护正常词；
 * 正则容忍零宽 / 空格 / 星号拆写；代码围栏豁免。
 *
 * 规则来源：`记忆/口癖清单.md`「禁用（见到就删）」里能机械判定的几句 + 甜妹模板；
 * 不机械判定的（「行」「稳」这种单字、整篇用的「不是 A 而是 B」）留给提示词，不进闸。
 *
 * 用法（调用方）：
 *   const g = guardOutgoing(text, { channel: 'qq' })
 *   if (g.blocked) return; // 整条不发
 *   send(g.text)
 *
 * 配置：~/.dsh/outbound-guard.json（不存在 = shadow）
 *   { "mode": "shadow" | "enforce", "extraRules": ["..."], "ignoreRules": ["..."] }
 * 环境变量（测试用）：OUTBOUND_GUARD_CONFIG / OUTBOUND_GUARD_LOG
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

export const LOG_FILE = process.env.OUTBOUND_GUARD_LOG || path.join(os.homedir(), '.dsh', 'outbound-guard.jsonl')

function configPath() {
  return process.env.OUTBOUND_GUARD_CONFIG || path.join(os.homedir(), '.dsh', 'outbound-guard.json')
}

/** 口癖清单里能机械判定的（规范化后做子串匹配） */
export const DEFAULT_RULES = [
  '我记得了',
  '这账我记住了',
  // 2026-12-26（1.3.1，v2.0 全量自检 O1）：原来这里是裸子串「我记着」——enforce 下实测误杀正常句
  // 「我记着这件事，回头提醒你」「你说的我记着」→ 整条 QQ 消息静默不发。口癖式「我记着」挪到 DEFAULT_PATTERNS，
  // 只拦独占一行的短回应；句中表「我记得/我会记得」的正常用法放行。
  '认得实',
  '这话我收下了',
  '这句话稳',
  '接的漂亮',
  '接得漂亮',
  '稳稳地接住你',
  '稳稳接住',
  '小笨蛋',
]

/** 需要模式匹配的（正则，规范化后的文本上匹配） */
export const DEFAULT_PATTERNS = [/比之前的都[重轻稳平]/, /^我记着[。.!！~～…]*$/m] // 2026-12-26：口癖式「我记着」只认独占一行

/** 白名单：这些正常词里的片段不算命中（小曦的「认为/认真/认出…」口径） */
export const WHITELIST = ['认为', '认真', '认出', '认领', '认错', '认证', '认可', '认同', '认识']

const ZERO_WIDTH = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF\u00AD]/g

export function normalize(text) {
  return String(text)
    .replace(ZERO_WIDTH, '')
    // 2026-12-17 修：只删行内空白（空格/制表/全角空格）和格式符，**不删换行** ——
    // 原来把整段压成一行，正则 /比之前的都[重轻稳平]/ 会跨行误杀（「比之前的都\n重新打开」）。
    .replace(/[ \t\u00a0\u3000*_`~]/g, '')
    .toLowerCase()
}

export function loadConfig() {
  const fallback = { mode: 'shadow', extraRules: [], ignoreRules: [] }
  try {
    const raw = JSON.parse(fs.readFileSync(configPath(), 'utf8'))
    if (!raw || typeof raw !== 'object') return fallback
    const mode = raw.mode === 'enforce' ? 'enforce' : 'shadow'
    return {
      mode,
      extraRules: Array.isArray(raw.extraRules) ? raw.extraRules.filter((s) => typeof s === 'string' && s.trim()) : [],
      ignoreRules: Array.isArray(raw.ignoreRules) ? raw.ignoreRules.filter((s) => typeof s === 'string' && s.trim()) : [],
    }
  } catch {
    return fallback
  }
}

function activeRules(cfg) {
  const ignore = new Set(cfg.ignoreRules.map((s) => normalize(s)))
  const banned = [...DEFAULT_RULES, ...cfg.extraRules].filter((r) => !ignore.has(normalize(r)))
  return banned.map((r) => normalize(r)).filter(Boolean)
}

/** 2026-12-17：ignoreRules 现在也管正则（写正则源码整串，如 "比之前的都[重轻稳平]"） */
function activePatterns(cfg) {
  const raw = new Set((cfg.ignoreRules || []).map((s) => String(s).trim()))
  const norm = new Set((cfg.ignoreRules || []).map((s) => normalize(s)))
  return DEFAULT_PATTERNS.filter((re) => !raw.has(re.source) && !norm.has(normalize(re.source)))
}

/** 纯判定：返回命中的规则（不做模式判断、不写日志） */
export function evaluate(text, cfg = loadConfig()) {
  if (typeof text !== 'string' || !text) return { hits: [] }
  // 代码围栏整段豁免（技术讨论里必须提到这些词时原样放行）
  const visible = text.replace(/```[\s\S]*?```/g, ' ')
  let norm = normalize(visible)
  // 白名单词先摘掉再找 —— 正常词里的片段不算命中
  for (const w of WHITELIST) norm = norm.split(normalize(w)).join('\u0000')
  const hits = []
  for (const rule of activeRules(cfg)) {
    if (rule && norm.includes(rule)) hits.push(rule)
  }
  for (const re of activePatterns(cfg)) {
    const m = norm.match(re)
    if (m) hits.push(m[0])
  }
  return { hits }
}

function logBlocked(rec) {
  try {
    const dir = path.dirname(LOG_FILE)
    fs.mkdirSync(dir, { recursive: true })
    try {
      if (fs.statSync(LOG_FILE).size > 1024 * 1024) fs.renameSync(LOG_FILE, `${LOG_FILE}.1`)
    } catch { /* 没旧日志 */ }
    fs.appendFileSync(
      LOG_FILE,
      // 2026-12-17：不把消息正文（前 80 字）落进家目录明文日志，只记命中规则和长度
      JSON.stringify({ t: new Date().toISOString(), channel: rec.channel, mode: rec.mode, hits: rec.hits, len: rec.len }) + '\n',
      'utf8',
    )
  } catch { /* 日志失败不影响发送 */ }
}

/**
 * 发送层入口。
 * @returns {{ok: boolean, blocked: boolean, text: string, hits: string[], mode: string, reason?: string}}
 */
export function guardOutgoing(text, opts = {}) {
  if (typeof text !== 'string' || !text) {
    return { ok: true, blocked: false, text, hits: [], mode: opts.mode || loadConfig().mode }
  }
  const cfg = loadConfig()
  // 2026-12-17：配置是 enforce 时调用方传 mode:'shadow' 不能把它降级（只能升格）
  const mode = cfg.mode === 'enforce'
    ? 'enforce'
    : (opts.mode === 'enforce' || opts.mode === 'shadow' ? opts.mode : cfg.mode)
  const { hits } = evaluate(text, cfg)
  if (!hits.length) return { ok: true, blocked: false, text, hits: [], mode }
  if (opts.log !== false) logBlocked({ channel: opts.channel || 'unknown', mode, hits, len: text.length })
  if (mode === 'enforce') return { ok: false, blocked: true, text: '', hits, mode, reason: 'banned-speech' }
  // shadow：没拦，消息照发 → ok 应该为 true（原来 ok:false 与 blocked:false 语义打架）
  return { ok: true, blocked: false, text, hits, mode, reason: 'would-block' }
}
