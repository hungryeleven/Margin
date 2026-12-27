import { inflections } from './inflections.ts'
import type { OfflineDefinition } from './port.ts'

// Original, deliberately small offline glossary. No lookup can access the
// network. Readers can add their own UTF-8 tab-separated definitions.
export type Definition = {
  lemma: string; gloss: string; pos: string; pronunciation: string; example: string
}
export type Dictionary = Map<string, Definition>
const starter = [
  ['postpone', '推迟，延期', 'v.', 'pəʊstˈpəʊn', 'We had to postpone the walk until Friday.'],
  ['recede', '退去，逐渐远离', 'v.', 'rɪˈsiːd', 'We waited for the water to recede.'],
  ['tarnish', '使失去光泽，损害声誉', 'v.', 'ˈtɑːnɪʃ', 'The damp air had tarnished the silver.'],
  ['tide', '潮汐，潮水', 'n.', 'taɪd', 'At low tide the rocks were easy to reach.'],
  ['shore', '岸，滨', 'n.', 'ʃɔː', 'A path follows the shore.'],
  ['coast', '海岸，沿海地区', 'n.', 'kəʊst', 'Our train ran along the coast.'],
  ['shallow', '浅的，肤浅的', 'adj.', 'ˈʃæləʊ', 'We crossed the stream at its shallow end.'],
  ['current', '水流，气流，电流；当前的', 'n. / adj.', 'ˈkʌrənt', 'The current carried the boat downstream.'],
  ['brass', '黄铜，黄铜制品', 'n.', 'brɑːs', 'Light fell on the brass bell.'],
  ['strike', '敲击，报时；突然想到', 'v.', 'straɪk', 'The clock struck six.'],
  ['notice', '注意到；通知', 'v. / n.', 'ˈnəʊtɪs', 'I noticed a change in her voice.'],
  ['disappear', '消失，不见', 'v.', 'ˌdɪsəˈpɪə', 'The hills disappeared in the mist.'],
  ['original', '原先的，原创的', 'adj.', 'əˈrɪdʒənəl', 'We went back to the original plan.'],
  ['purpose', '目的，用途', 'n.', 'ˈpɜːpəs', 'The meeting served a useful purpose.'],
  ['volunteer', '志愿者；自愿做', 'n. / v.', 'ˌvɒlənˈtɪə', 'Two students volunteered to read aloud.'],
  ['screwdriver', '螺丝刀', 'n.', 'ˈskruːdraɪvə', 'He turned the screw with a small screwdriver.'],
  ['needle', '针，指针', 'n.', 'ˈniːdəl', 'The needle pointed north.'],
  ['spare', '备用的，空余的；抽出', 'adj. / v.', 'speə', 'Do you have a spare key?'],
  ['figure', '数字，人物，图形；认为', 'n. / v.', 'ˈfɪɡə', 'The sales figure rose again.'],
  ['headline', '大标题，头条', 'n.', 'ˈhedlaɪn', 'The headline caught my eye.'],
  ['trouble', '使烦恼；困难', 'v. / n.', 'ˈtrʌbəl', 'One detail troubled him.'],
  ['mend', '修补，修理', 'v.', 'mend', 'She showed me how to mend a coat.'],
  ['replace', '更换，取代', 'v.', 'rɪˈpleɪs', 'We replaced the old lock.'],
  ['zip', '拉链；拉上拉链', 'n. / v.', 'zɪp', 'The zip on my bag broke.'],
  ['impressive', '给人深刻印象的', 'adj.', 'ɪmˈpresɪv', 'The view was impressive.'],
  ['particularly', '尤其，特别', 'adv.', 'pəˈtɪkjələli', 'One story was particularly moving.'],
  ['wheel', '轮，轮子', 'n.', 'wiːl', 'The wheel turned slowly.'],
  ['dial', '刻度盘，旋钮；拨号', 'n. / v.', 'ˈdaɪəl', 'Turn the dial to the left.'],
  ['crack', '裂开；裂缝', 'v. / n.', 'kræk', 'The cup cracked in the heat.'],
  ['replacement', '替代品，替换', 'n.', 'rɪˈpleɪsmənt', 'A replacement arrived the next day.'],
  ['file', '锉平，归档；锉刀，文件', 'v. / n.', 'faɪl', 'He filed the rough edge smooth.'],
  ['lend', '借给，提供', 'v.', 'lend', 'Can you lend me a pencil?'],
  ['modest', '不大的，适度的，谦虚的', 'adj.', 'ˈmɒdɪst', 'They made a modest start.'],
  ['attempt', '尝试，试图', 'n. / v.', 'əˈtempt', 'She made a second attempt.'],
  ['valuable', '有价值的，宝贵的', 'adj.', 'ˈvæljuəbəl', 'The advice proved valuable.'],
  ['expert', '专家；专业的', 'n. / adj.', 'ˈekspɜːt', 'We asked for expert advice.'],
  ['willing', '愿意的，乐意的', 'adj.', 'ˈwɪlɪŋ', 'He was willing to wait.'],
  ['confuse', '使困惑，混淆', 'v.', 'kənˈfjuːz', 'Do not confuse the two dates.'],
  ['budget', '预算，开支计划', 'n.', 'ˈbʌdʒɪt', 'The team had a limited budget.'],
  ['rough', '粗略的，粗糙的', 'adj.', 'rʌf', 'Can you give me a rough estimate?'],
  ['entry', '条目，记录，入口', 'n.', 'ˈentri', 'She made a short entry in her diary.'],
  ['uneven', '不平整的，不均匀的', 'adj.', 'ʌnˈiːvən', 'The path was narrow and uneven.'],
  ['repair', '修理，修复', 'n. / v.', 'rɪˈpeə', 'The gate needs repair.'],
  ['evidence', '证据，依据', 'n.', 'ˈevɪdəns', 'The claim needs stronger evidence.'],
  ['assume', '假定，认为', 'v.', 'əˈsjuːm', 'We assumed the shop was open.'],
  ['indicate', '表明，指出', 'v.', 'ˈɪndɪkeɪt', 'The arrow indicates the entrance.'],
  ['infer', '推断，推知', 'v.', 'ɪnˈfɜː', 'What can you infer from the title?'],
  ['imply', '暗示，意味着', 'v.', 'ɪmˈplaɪ', 'Silence does not always imply agreement.'],
  ['conduct', '开展，进行；行为', 'v. / n.', 'kənˈdʌkt / ˈkɒndʌkt', 'The class conducted a survey.'],
  ['survey', '调查，概览', 'n.', 'ˈsɜːveɪ', 'Half the class took part in the survey.'],
  ['account', '叙述，账户，说明', 'n.', 'əˈkaʊnt', 'His account of the trip was brief.'],
  ['approach', '方法；靠近', 'n. / v.', 'əˈprəʊtʃ', 'A new approach saved time.'],
  ['benefit', '好处；受益', 'n. / v.', 'ˈbenɪfɪt', 'Everyone benefited from the change.'],
  ['decline', '下降，谢绝', 'n. / v.', 'dɪˈklaɪn', 'The number of visitors declined.'],
  ['available', '可获得的，有空的', 'adj.', 'əˈveɪləbəl', 'No seats were available.'],
  ['significant', '重要的，显著的', 'adj.', 'sɪɡˈnɪfɪkənt', 'The difference was significant.'],
  ['potential', '潜在的；潜力', 'adj. / n.', 'pəˈtenʃəl', 'The idea has potential.'],
  ['affect', '影响，使感动', 'v.', 'əˈfekt', 'Weather can affect demand.'],
  ['effect', '效果，影响', 'n.', 'ɪˈfekt', 'We measured the effect of light.'],
  ['maintain', '维持，保养，主张', 'v.', 'meɪnˈteɪn', 'The club maintains the footpath.'],
  ['access', '使用机会，通道；访问', 'n. / v.', 'ˈækses', 'Students have access to the library.'],
  ['reduce', '减少，降低', 'v.', 'rɪˈdjuːs', 'They reduced the waiting time.'],
  ['challenge', '挑战，质疑', 'n. / v.', 'ˈtʃælɪndʒ', 'The report challenges that view.'],
  ['take … into account', '把……考虑在内', '搭配', '', 'Take the weather into account.'],
  ['so … that', '如此……以至于', '搭配', '', 'The bell was so quiet that I missed it.'],
  ['the more … the less', '越……就越不……', '搭配', '', 'The more he hurried, the less he noticed.'],
  ['take over', '接管，占用', '搭配', '', 'The children took over the kitchen.'],
]

export const baseDictionary: Dictionary = new Map(starter.map(([lemma, gloss, pos, pronunciation, example]) =>
  [lemma, { lemma, gloss, pos, pronunciation, example }]))

export function normalizeWord(word: string) {
  return word.trim().replace(/[’‘]/gu, "'").replace(/\.{3}/gu, '…').replace(/\s*…\s*/gu, ' … ')
    .replace(/\s+/gu, ' ').toLowerCase()
}
export function parseDictionary(tsv: string): Dictionary {
  if (tsv.length > 1_000_000) throw Error('词典过大，请分成 100 万字符以内的文件。')
  const result: Dictionary = new Map()
  for (const [i, row] of tsv.replace(/^\uFEFF/u, '').split(/\r\n?|\n/u).entries()) {
    if (!row.trim() || row.startsWith('#')) continue
    const fields = row.split('\t').map(s => s.trim())
    const [lemma, gloss, pos = '', pronunciation = '', example = ''] = fields
    const key = normalizeWord(lemma)
    if (!key || !gloss || fields.length > 5 || fields.some((s, j) => s.length > [120, 600, 60, 100, 1000][j])) {
      throw Error('第 ' + (i + 1) + ' 行格式有误。请用制表符分隔词条、简释、词性、音标和例句，前两项必填。')
    }
    if (result.has(key)) throw Error('第 ' + (i + 1) + ' 行的词条重复。请合并释义。')
    result.set(key, { lemma, gloss, pos, pronunciation, example })
  }
  if (!result.size) throw Error('词典中没有可用的词条。')
  return result
}

const forms = new Map(Object.entries({
  took: 'take', taken: 'take', went: 'go', gone: 'go', began: 'begin', begun: 'begin', brought: 'bring',
  bought: 'buy', came: 'come', did: 'do', done: 'do', gave: 'give', given: 'give',
  grew: 'grow', grown: 'grow', had: 'have', has: 'have', lent: 'lend', made: 'make', met: 'meet',
  ran: 'run', seen: 'see', said: 'say', stood: 'stand', struck: 'strike',
  drew: 'draw', drawn: 'draw', knew: 'know', known: 'know', wrote: 'write', written: 'write',
  children: 'child', women: 'woman', men: 'man', feet: 'foot', shelves: 'shelf',
}))

// The reciprocal index excludes ambiguous forms and exact headwords.
// Keep client and host on the same baseline regardless of CET badge settings.
let indexed: Map<string, string> | undefined
function indexedForms() {
  if (indexed) return indexed
  indexed = new Map()
  for (const row of inflections.split('\n')) {
    const [head, ...words] = row.split(' ')
    for (const word of words) indexed.set(word, head)
  }
  return indexed
}

export function headword(form: string, dictionary = baseDictionary) {
  const key = normalizeWord(form)
  if (dictionary.has(key) || !/^[a-z]+$/u.test(key)) return key
  const known = forms.get(key) ?? indexedForms().get(key)
  if (known) return known
  // A suffix can suggest a lookup, never supply a missing headword.
  const candidates = new Set<string>()
  const consider = (word: string) => { if (dictionary.has(word)) candidates.add(word) }
  if (/(?:ies|ied)$/u.test(key)) consider(key.slice(0, -3) + 'y')
  if (key.endsWith('ed') || key.endsWith('ing')) {
    const stem = key.slice(0, key.endsWith('ed') ? -2 : -3)
    if (stem.length >= 2) {
      consider(stem)
      consider(stem + 'e')
      if (/([bdgmnprt])\1$/u.test(stem)) consider(stem.slice(0, -1))
    }
  }
  if (/(?:ch|sh|s|x|z)es$/u.test(key)) consider(key.slice(0, -2))
  if (key.endsWith('s') && !/(?:ss|us|is|ous|ics|ness|news)$/u.test(key)) consider(key.slice(0, -1))
  return candidates.size === 1 ? [...candidates][0] : key
}

export function lookup(form: string, dictionary = baseDictionary) {
  const key = normalizeWord(form)
  return dictionary.get(key) ?? dictionary.get(headword(form, dictionary))
}

// Optional fallback for forms outside any Map. It receives keys that the rules
// above already merged, so the large offline list never changes lemmatisation,
// labels or the Map itself. Without a provider nothing below runs.
export type OfflineProvider = (words: string[], signal?: AbortSignal) => Promise<(OfflineDefinition | null)[]>
let provider: OfflineProvider | undefined
export function setOfflineProvider(next: OfflineProvider | undefined) { provider = next }

/** The merged headword wins; the surface form and its ellipsis-free spelling are only tried afterwards. */
export async function offlineLookup(lemma: string, form: string, signal?: AbortSignal): Promise<OfflineDefinition | null> {
  if (!provider) return null
  const head = normalizeWord(lemma)
  if (!head) return null
  const words = [head]
  for (const candidate of [normalizeWord(form), normalizeWord(form).replace(/ … /gu, ' ')]) {
    if (candidate && !words.includes(candidate)) words.push(candidate)
  }
  const found = await provider(words, signal)
  return found?.find(entry => !!entry) ?? null
}
