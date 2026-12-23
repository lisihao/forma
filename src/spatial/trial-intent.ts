/** Local grammar for the catalogue, not a merchant connector. Only a complete
 * request may change budget / passage width. The host chooses its own source. */
export type TrialIntent = { budgetFen?: number; clearance?: number }
const numerals: Record<string, string> = {
  零: '0',
  〇: '0',
  一: '1',
  二: '2',
  两: '2',
  三: '3',
  四: '4',
  五: '5',
  六: '6',
  七: '7',
  八: '8',
  九: '9',
  点: '.',
}
function amount(raw: string) {
  const n = raw.replace(/[零〇一二两三四五六七八九点]/g, (c) => numerals[c])
  const tens = n.match(/^([1-9]?)十([1-9]?)$/)
  if (tens) return Number(tens[1] || 1) * 10 + Number(tens[2] || 0)
  if (!/^\d+(?:\.\d{1,2})?$/.test(n)) throw Error('请给出明确的预算或通道宽度')
  return Number(n)
}
const money =
  /(?:单件)?(?:预算(?:设为|改成|是|为)?|价格上限|超过|高于|不超过)([零〇一二两三四五六七八九十点\d.]+)(千|万)?(?:元|块钱|块)?(?:的)?(?:放到一边|放在一边|放到旁边|放在旁边|单独放|另放)?/g
const space =
  /(?:给)?(?:通道|走道)(?:至少|要|宽度|宽|预留|保留|留出|留)?([零〇一二两三四五六七八九十点\d.]+)(厘米|cm|米|m)/gi
const tryAll =
  /^(?:请)?(?:帮我)?(?:把|将)?(?:这个网站上|网站上|网页上|网页中|这里|这些商品中)?(?:所有|全部)(?:适合(?:我家|我|这个|我的)?(?:客厅|房间|空间)的|可用的|放得下的|能放下的|合适的)?(?:沙发|商品|家具|物件)(?:都)?(?:放进来|带进来|放到房间里|摆进来|试一遍|试摆|试一下)(?:让我)?(?:试试不同的摆放方式|试试不同摆法|试摆一下)?$/
export function readTrialIntent(raw: string): TrialIntent | undefined {
  if (typeof raw !== 'string' || raw.length > 500) throw Error('请用 500 字以内的试摆要求')
  const plain = raw.normalize('NFKC').replace(/\s/g, '')
  if (
    /\d[,]\d/.test(plain) &&
    [...plain.matchAll(/[\d,]*\d,\d[\d,]*/g)].some((m) => !/^,?\d{1,3}(?:,\d{3})+,?$/.test(m[0]))
  )
    throw Error('请用明确的数字写出金额')
  const normalized = plain.replace(/[，,。；;：:！!？?]/g, '')
  if (!/(所有|全部)/.test(normalized) || !/(沙发|家具|商品|物件)/.test(normalized)) return
  const budgets = [...normalized.matchAll(money)],
    widths = [...normalized.matchAll(space)]
  const body = normalized
    .replace(money, '')
    .replace(space, '')
    .replace(/(?:把)?(?:挡住通道|挡路|占用走道)的(?:标红|用红色标出)/, '')
  if (!tryAll.test(body)) return
  if (budgets.length > 1 || widths.length > 1) throw Error('请只指定一个预算和一个通道宽度')
  const out: TrialIntent = {}
  if (budgets.length) {
    const [, n, scale] = budgets[0]
    out.budgetFen = Math.round(amount(n) * (scale === '万' ? 1e6 : scale === '千' ? 1e5 : 100))
    if (!Number.isSafeInteger(out.budgetFen) || out.budgetFen > 1e11) throw Error('预算超出范围')
  }
  if (widths.length) {
    const [, n, unit] = widths[0]
    out.clearance = amount(n) / (/^(cm|厘米)$/i.test(unit) ? 100 : 1)
    if (out.clearance <= 0 || out.clearance > 10) throw Error('通道宽度应为不超过 10 米的正数')
  }
  return out
}
