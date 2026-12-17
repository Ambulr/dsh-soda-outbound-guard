#!/usr/bin/env node
/** dsh-outbound-guard 单测：node test.mjs */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'outbound-guard-'))
process.env.OUTBOUND_GUARD_CONFIG = path.join(tmp, 'config.json')
process.env.OUTBOUND_GUARD_LOG = path.join(tmp, 'guard.log')
const { guardOutgoing, evaluate, loadConfig } = await import('./guard.js')

const results = []
const check = (name, ok, extra = '') => results.push({ name, ok, extra })
const setCfg = (obj) => fs.writeFileSync(process.env.OUTBOUND_GUARD_CONFIG, JSON.stringify(obj), 'utf8')
const readLog = () => (fs.existsSync(process.env.OUTBOUND_GUARD_LOG) ? fs.readFileSync(process.env.OUTBOUND_GUARD_LOG, 'utf8') : '')

try {
  // 默认（没配置）= shadow
  check('没配置文件时默认 shadow', loadConfig().mode === 'shadow')

  setCfg({ mode: 'enforce' })
  check('普通文本不命中', evaluate('今天吃啥？白饭。').hits.length === 0)
  check('禁句命中', evaluate('我记得了，就这样。').hits.includes('我记得了'))
  check('零宽字符拆写也命中', evaluate('我\u200b记\u200b得了').hits.includes('我记得了'))
  check('空格星号拆写也命中', evaluate('我 *记* 得了').hits.includes('我记得了'))
  check('代码围栏豁免', evaluate('示例：\n```\n我记得了\n```\n这段别删').hits.length === 0)
  check('白名单正常词放行', evaluate('我认为这样对，你认真看，他认出来了。').hits.length === 0)
  check('正则规则命中', evaluate('比之前的都稳。').hits.length === 1)

  let g = guardOutgoing('我记得了', { channel: 'qq', log: false })
  check('enforce：整条拦下', g.blocked === true && g.text === '' && g.reason === 'banned-speech')

  g = guardOutgoing('正常回复', { channel: 'qq', log: false })
  check('enforce：正常的照发', g.blocked === false && g.text === '正常回复')

  setCfg({ mode: 'shadow' })
  g = guardOutgoing('我记得了', { channel: 'qq' })
  check('shadow：不拦，但记日志', g.blocked === false && g.text === '我记得了' && g.reason === 'would-block')
  check('shadow：ok 表示放行（true）', g.ok === true)
  check('日志有 mode=shadow', /"mode":"shadow"/.test(readLog()) && /"hits":\["我记得了"\]/.test(readLog()))
  g = guardOutgoing('我记得了，这是私人内容XYZ', { channel: 'qq' })
  check('日志不记消息正文', !readLog().includes('私人内容XYZ'))
  check('跨行不误杀', evaluate('比之前的都\n重新打开窗口。').hits.length === 0)

  setCfg({ mode: 'enforce', extraRules: ['坏话'], ignoreRules: ['小笨蛋'] })
  check('extraRules 生效', guardOutgoing('这是坏话', { log: false }).blocked === true)
  check('ignoreRules 生效', evaluate('小笨蛋').hits.length === 0)
  setCfg({ mode: 'enforce', ignoreRules: ['比之前的都[重轻稳平]'] })
  check('ignoreRules 也能关正则', evaluate('比之前的都稳。').hits.length === 0)
  setCfg({ mode: 'enforce' })
  g = guardOutgoing('我记得了', { mode: 'shadow', log: false })
  check('opts.mode 不能把 enforce 降成 shadow', g.blocked === true)

  check('非字符串原样放行', guardOutgoing(null, { log: false }).blocked === false)
  g = guardOutgoing('这段含 我记得了', { channel: 'douyin', log: false })
  check('自定义 mode 覆盖', g.blocked === true)
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}

const bad = results.filter((r) => !r.ok)
console.log('=== dsh-outbound-guard 单测 ===')
for (const r of results) console.log(`  ${r.ok ? '✅' : '❌'} ${r.name}${r.extra ? ' ' + r.extra : ''}`)
console.log(bad.length ? `\n${bad.length} 条不成立` : `\n${results.length} 项全部成立`)
process.exit(bad.length ? 1 : 0)
