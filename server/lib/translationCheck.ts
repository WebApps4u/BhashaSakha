// Small self-hosted models write fluent Hindi but sometimes change a fact: "Wednesday" became "Tuesday" in
// testing. These checks compare the facts that matter most (days, months, "tomorrow", numbers, "not") before such a
// translation is shown. They are strict on purpose: a false alarm only means the cloud model answers instead.

const DAYS: Array<[RegExp, string]> = [
  [/\bmondays?\b|\bsom[vw]aa?r\b|सोमवार/giu, 'mon'],
  [/\btuesdays?\b|\bmangal[vw]aa?r\b|मंगलवार|मङ्गलवार/giu, 'tue'],
  [/\bwednesdays?\b|\bbudh[vw]aa?r\b|ब[ुू](?:ध|द|द्ध)्?वार/giu, 'wed'],
  [/\bthursdays?\b|\bgur[uo]o?[vw]aa?r\b|गुर[ुू]वार|बृहस्पतिवार|वीरवार/giu, 'thu'],
  [/\bfridays?\b|\bshukra?[vw]aa?r\b|शुक्रवार/giu, 'fri'],
  [/\bsaturdays?\b|\bshani[vw]aa?r\b|शनिवार/giu, 'sat'],
  [/\bsundays?\b|\bra[vw]i[vw]aa?r\b|\bit[vw]aa?r\b|रविवार|इतवार/giu, 'sun'],
]
// March and May are left out: they are also everyday words.
const MONTHS: Array<[RegExp, string]> = [
  [/\bjanuary\b|जनवरी/giu, '1'],
  [/\bfebruary\b|रवरी/giu, '2'],
  [/\bapril\b|अप्रैल/giu, '4'],
  [/\bjune\b|जून/giu, '6'],
  [/\bjuly\b|जुलाई/giu, '7'],
  [/\baugust\b|अगस्त/giu, '8'],
  [/\bseptember\b|सितं?म?्?बर/giu, '9'],
  [/\boctober\b|अक्[टत]ू?ू?बर/giu, '10'],
  [/\bnovember\b|नवं?म?्?बर/giu, '11'],
  [/\bdecember\b|दिसं?म?्?बर/giu, '12'],
]

const WHEN: Array<[RegExp, string]> = [
  [/\btoday\b|\btonight\b|(?<![\u0900-\u097F])आज(?![\u0900-\u097F])/giu, 'today'],
  // Hindi has one word for both yesterday and tomorrow.
  [/(?<!day after )\btomorrow\b|(?<!day before )\byesterday\b|(?<![\u0900-\u097F])कल(?![\u0900-\u097F])/giu, 'next'],
  [/\bday after tomorrow\b|\bday before yesterday\b|(?<![\u0900-\u097F])परसों(?![\u0900-\u097F])/giu, 'two'],
]

/** In order of appearance, so that "Wednesday, not Thursday" and "Thursday, not Wednesday" differ. */
const inOrder = (text: string, table: Array<[RegExp, string]>) =>
  table
    .flatMap(([re, id]) => Array.from(text.matchAll(re), (m) => ({ at: m.index ?? 0, id })))
    .sort((a, b) => a.at - b.at)
    .map((x) => x.id)
    .join(' ')

const HINDI_DAY: Record<string, string> = { mon: 'सोमवार', tue: 'मंगलवार', wed: 'बुधवार', thu: 'गुरुवार', fri: 'शुक्रवार', sat: 'शनिवार', sun: 'रविवार' }

/** "on Wednesday" -> "on बुधवार". The Mac mini model mixes up day names, but copies one that is already translated. */
export const withHindiDays = (text: string) =>
  text.replace(/\b(mon|tue|wed|thu|fri|sat|sun)(?:s|nes|rs|ur)?days?\b/giu, (m, d: string) => HINDI_DAY[d.toLowerCase()] ?? m)

export const mentionsWeekday = (text: string) => inOrder(text, DAYS) !== ''

const numbersIn = (text: string): string[] =>
  Array.from(text
    .normalize('NFC')
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966))
    .replace(/(\d),(?=\d)/g, '$1')
    .match(/\d+(?:[.:]\d+)*/g) ?? []).sort()

const NEGATION = {
  en: /\b(?:not|no|never|none|nobody|nothing|neither|nor|cannot|without|unless)\b|n['’]t\b/iu,
  hi: /(?:^|[\s,।])(?:नहीं|नही|न|ना|मत|बिना|नाही|नको)(?=$|[\s,।.!?;])/u,
}
const negated = (text: string) => NEGATION.en.test(text) || NEGATION.hi.test(text)

const CHECKED = new Set(['en', 'hi'])

/** True when the translation into `lang` keeps the checkable facts of the source. */
export const keepsFacts = (source: string, target: unknown, lang: string) => {
  if (typeof target !== 'string' || !target.trim()) return false
  const s = source.normalize('NFC')
  const t = target.normalize('NFC')

  const wanted = numbersIn(s)
  const got = numbersIn(t)
  for (const n of wanted) {
    const i = got.indexOf(n)
    if (i < 0) return false
    got.splice(i, 1)
  }

  // A letter from a third alphabet that the source does not have is a slip of the model ("пост ऑफिस").
  const strange = CHECKED.has(lang) ? t.match(/(?![\p{Script=Latin}\p{Script=Devanagari}])\p{L}/gu) : null
  if (strange?.some((c) => !s.includes(c))) return false

  // Day names and "not" can only be compared in the languages listed above.
  if (!CHECKED.has(lang)) return !mentionsWeekday(s) && inOrder(s, MONTHS) === '' && inOrder(s, WHEN) === '' && !negated(s)
  if (lang === 'hi' && !/[\u0900-\u097F]/.test(t)) return false
  if (lang === 'en' && /[\u0900-\u097F]/.test(t)) return false
  if (inOrder(s, DAYS) !== inOrder(t, DAYS)) return false
  if (inOrder(s, MONTHS) !== inOrder(t, MONTHS)) return false
  if (inOrder(s, WHEN) !== inOrder(t, WHEN)) return false
  return !negated(s) || negated(t)
}
