#!/usr/bin/env node
/** bubbles.js 单测：node test-bubbles.mjs */
import { planBubbles, isToolFailureNotice, MIN_SPLIT_CHARS, MAX_BUBBLES } from './bubbles.js'

const results = []
const check = (name, ok, extra = '') => results.push({ name, ok, extra })
const strip = (arr) => arr.join('').replace(/\s+/g, '')

const four = [
  '**能煮，但它不是电饭煲。** 开关只有一个，按一下就是一直加热，没有煮饭档，也没有自动跳保温。',
  '煮饭得自己盯：米先泡一会儿，水快收干就手动断电，盖着盖子靠余温焖，不然容易糊底或者夹生。',
  '它更适合煮粥、泡面、小火锅。一点二升的容量煮一人份还行，想多煮就不行了。',
  '还有件事：页面显示已下架，真下单前先确认还能不能买；想天天吃米饭不如买个小电饭煲。',
].join('\n\n')

// 1) 预算 1 / 0 / 负数 = 不拆，原文返回
check('budget=1 原样一条', planBubbles(four, 1).length === 1 && planBubbles(four, 1)[0] === four)
check('budget=0 原样一条', planBubbles(four, 0).length === 1)
check('budget=NaN 原样一条', planBubbles(four, NaN).length === 1)
// 2) 短文本不拆
check('短文本不拆', planBubbles('好的\n\n马上来', 3).length === 1)
check('MIN_SPLIT_CHARS 已定义且为 80', MIN_SPLIT_CHARS === 80)
// 3) 四段预算 3（运行时留 1 次余量）= 3 条，内容不丢
const three = planBubbles(four, 3)
check('4 段 + 预算 3 → 3 条', three.length === 3, `got ${three.length}`)
check('3 条内容不丢', strip(three) === strip([four]))
check('3 条每条非空', three.every((s) => s.trim().length > 0))
// 4) 两段预算 3 → 2 条
const twoParts = four.split('\n\n').slice(0, 2).join('\n\n')
const two = planBubbles(twoParts, 3)
check('2 段 → 2 条', two.length === 2)
check('2 条保持原段落', two[0].includes('不是电饭煲') && two[1].includes('自己盯'))
// 5) 预算上限 MAX_BUBBLES
check('MAX_BUBBLES 已定义', MAX_BUBBLES >= 2)
const many = Array.from({ length: 8 }, (_, i) => `第 ${i + 1} 段：` + '这段话用来凑长度测试合并逻辑，确保不会超过预算也不会丢字。').join('\n\n')
const capped = planBubbles(many, 99)
check('预算再大也不超过 MAX_BUBBLES', capped.length <= MAX_BUBBLES && capped.length >= 2, `got ${capped.length}`)
check('多段合并后内容不丢', strip(capped) === strip([many]))
// 6) 代码块不拆
const code = '先看代码：\n\n```js\nconst a = 1\n\nconst b = 2\n```\n\n上面就是全部，照着跑就行。'.repeat(2)
check('含代码块不拆', planBubbles(code, 3).length === 1)
// 7) 表格不拆
const table = ('先看这张表：\n\n| 项 | 值 |\n|---|---|\n| 功率 | 450W |\n\n最后一句：表格里写得挺清楚，按这个选就行，别买错。').repeat(2)
check('含表格不拆', planBubbles(table, 3).length === 1)
// 8) 单段不拆
const single = '这是一段很长很长的话但是中间没有空行所以不管有多长都不应该在段落边界拆开，因为它只有一个自然段，分条要按自然段来而不是按字数硬切。'.repeat(2)
check('单段不拆', planBubbles(single, 3).length === 1)
// 9) 工具报错提示（短）不拆
const err = '❌ 工具 `web_search` 执行失败\n`ToolTimeoutError: TOOL_TIMEOUT`'
check('工具报错不拆', planBubbles(err, 3).length === 1)
// 9b) 工具报错提示识别（出站直接拦）
check('识别 web_search 超时提示', isToolFailureNotice(err) === true)
check('识别 tool 报错无明细', isToolFailureNotice('❌ 工具 `pwsh` 执行失败') === true)
check('识别带 CRLF 的报错提示', isToolFailureNotice('❌ 工具 `read` 执行失败\r\nError: ENOENT') === true)
check('正常聊天不误判', isToolFailureNotice('刚才那个工具执行失败了，我换个办法。') === false)
check('成功结果提示不误判', isToolFailureNotice('🔧 `read` 完成\n内容') === false)
check('普通文本/空值不误判', isToolFailureNotice('') === false && isToolFailureNotice(undefined) === false)
check('只有前缀没有失败语义的不误判', isToolFailureNotice('❌ 工具 `x` 执行失败啦？不是的') === false)
// 10) 空串安全
check('空串安全', planBubbles('', 3).length === 1)
// 11) CRLF 也能拆
const crlf = four.replace(/\n/g, '\r\n')
check('CRLF 4 段也能拆', planBubbles(crlf, 3).length === 3)
// 12) 合并时保留顺序（首段在第一、末段在最后）
check('合并保持顺序', three[0].includes('不是电饭煲') && three[three.length - 1].includes('小电饭煲'))

const bad = results.filter((r) => !r.ok)
for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.name}${r.extra ? ' — ' + r.extra : ''}`)
console.log(`\n${results.length - bad.length}/${results.length} 项通过`)
process.exit(bad.length ? 1 : 0)
