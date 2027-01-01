// The fuel robot: reading the official news and deciding (no network, no files).
// The robot runs on GitHub in the website repo (see docs/guides/FUEL_UPDATE_GUIDE.md).
//
// Rule: the prices are published only when the ENGLISH and the ARABIC article of the
// Emirates News Agency (WAM) name the same month and the same 4 prices, and the ADNOC price
// page does not show something else. In every other case nothing changes.
import { GRADES, monthIndex, formatMonth, PRICE_MIN, PRICE_MAX } from './fuel.mjs';

export const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
export const AR_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو',
  'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

/** Date and time in the UAE (UTC+4, no summer time). */
export function uaeClock(date) {
  const d = new Date(date.getTime() + 4 * 3600 * 1000);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour: d.getUTCHours() };
}

/** The month the robot looks for: from day 25 on the next month, before that this month. */
export function targetMonth(date) {
  const c = uaeClock(date);
  return formatMonth(c.year * 12 + c.month - 1 + (c.day >= 25 ? 1 : 0));
}

/** After 14:00 on day 1 the new prices must be there. */
export function isLate(date, target) {
  const c = uaeClock(date);
  return c.year * 12 + c.month - 1 >= monthIndex(target) && (c.day > 1 || c.hour >= 14);
}

/** Push messages only from 08:00 to 20:59 in the UAE, never at night. */
export function isPushHour(date) {
  const { hour } = uaeClock(date);
  return hour >= 8 && hour < 21;
}

const decodeXml = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** Links of possible fuel price articles in a WAM news list. */
export function findArticles(xml, lang) {
  const out = [];
  for (const block of xml.split('<url>').slice(1)) {
    const loc = decodeXml(/<loc>([^<]+)<\/loc>/.exec(block)?.[1]?.trim() ?? '');
    const title = decodeXml(/<news:title>([^<]*)/.exec(block)?.[1] ?? '');
    if (!loc.startsWith(`https://www.wam.ae/${lang}/article/`)) continue;
    const hit = lang === 'en'
      ? /\b(fuel|petrol|diesel|gasoline)\b/i.test(title) && /\bprices?\b/i.test(title)
      : /سعار|سعر/.test(title) && /وقود|جازولين|بنزين|ديزل/.test(title);
    if (hit) out.push(loc);
  }
  return [...new Set(out)];
}

const plain = (s) => s
  .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
  .replace(/٫/g, '.')
  .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\u0640]/g, '')
  .replace(/["'“”„‘’«»`´()]/g, ' ')
  .replace(/[\s\u00a0]+/g, ' ');

const PRICE = String.raw`(\d{1,2}\.\d{2})(?![\d%])`;
const SEP = String.raw`\s*(?:[:：\-–—]\s*)?`;
const EN_PRICE = {
  super98: `Super\\s*98${SEP}(?:at\\s+)?(?:AED|Dhs?\\.?)\\s*${PRICE}`,
  special95: `Special\\s*95${SEP}(?:at\\s+)?(?:AED|Dhs?\\.?)\\s*${PRICE}`,
  eplus91: `E-?\\s?Plus\\s*91${SEP}(?:at\\s+)?(?:AED|Dhs?\\.?)\\s*${PRICE}`,
  diesel: `Diesel${SEP}(?:at\\s+)?(?:AED|Dhs?\\.?)\\s*${PRICE}`,
};
const AR_PRICE = {
  super98: `سوبر\\s*98${SEP}${PRICE}\\s*در[ا]?هم`,
  special95: `خصوصي\\s*95${SEP}${PRICE}\\s*در[ا]?هم`,
  eplus91: `[إا]ي\\s*بلس\\s*91${SEP}${PRICE}\\s*در[ا]?هم`,
  diesel: `ديزل${SEP}${PRICE}\\s*در[ا]?هم`,
};

const inRange = (p) => p >= PRICE_MIN && p <= PRICE_MAX;

/**
 * Reads one WAM article. Returns { month, prices } or { reason } when it is not a clear
 * UAE fuel price article. Each grade must have exactly one price.
 */
export function parseArticle(html, lang) {
  const raw = /"articleBody"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(html)?.[1];
  if (!raw) return { reason: 'no article text' };
  let body;
  try { body = plain(JSON.parse(raw)); } catch { return { reason: 'the article text is damaged' }; }
  const ours = lang === 'en'
    ? /(UAE Fuel Price Committee|(Gasoline|Petrol) and Diesel Prices? Follow-up Committee)/i
    : /لجنة متابعة أسعار/;
  if (!ours.test(body)) return { reason: 'not from the UAE fuel price committee' };

  const names = lang === 'en' ? EN_MONTHS : AR_MONTHS;
  const monthRe = new RegExp(lang === 'en'
    ? `\\bprices? for (?:the month of )?(${names.join('|')}),? (20\\d\\d)\\b`
    : `لشهر (${names.join('|').replace('أبريل', '[أإا]بريل')}) (20\\d\\d)`, 'gi');
  const months = new Set();
  for (const m of body.matchAll(monthRe)) {
    const key = m[1].toLowerCase().replace(/^[إا]بريل$/, 'أبريل');
    months.add(formatMonth(Number(m[2]) * 12 + names.findIndex((n) => n.toLowerCase() === key)));
  }
  if (months.size !== 1) return { reason: `the month is not clear (${[...months].join(', ') || 'none'})` };

  const prices = {};
  for (const g of GRADES) {
    const found = new Set([...body.matchAll(new RegExp((lang === 'en' ? EN_PRICE : AR_PRICE)[g], 'gi'))].map((m) => m[1]));
    if (found.size !== 1) return { reason: `${g}: ${found.size ? `more than one price (${[...found].join(', ')})` : 'no price found'}` };
    prices[g] = Number([...found][0]);
    if (!inRange(prices[g])) return { reason: `${g}: ${prices[g]} is not a possible price` };
  }
  const published = /"datePublished"\s*:\s*"([^"]+)"/.exec(html)?.[1];
  const at = published ? new Date(published) : null;
  if (!at || Number.isNaN(at.getTime())) return { reason: 'no date' };
  const month = [...months][0];
  if (targetMonth(at) !== month) return { reason: `an article of ${published} for ${month}` };
  return { month, prices, published };
}

/** The 4 prices on the ADNOC page, or { reason }. The page does not name a month. */
export function parseAdnoc(html) {
  const names = { super98: 'Super 98', special95: 'Special 95', eplus91: 'E-Plus 91', diesel: 'Diesel' };
  const items = [...html.matchAll(/__price"[^>]*>\s*(\d{1,2}\.\d{1,2})\s*<\/h4>((?:(?!__price")[\s\S])*?)__fuel-text"[^>]*>\s*([^<]+?)\s*</g)];
  const prices = {};
  for (const g of GRADES) {
    const found = new Set(items.filter((m) => m[3].toLowerCase() === names[g].toLowerCase()).map((m) => Number(m[1])));
    if (found.size !== 1) return { reason: `${g}: ${found.size} prices found` };
    prices[g] = [...found][0];
    if (!inRange(prices[g])) return { reason: `${g}: ${prices[g]} is not a possible price` };
  }
  return { prices };
}

const fils = (p) => Math.round(p * 100);
export const samePrices = (a, b) => GRADES.every((g) => fils(a[g]) === fils(b[g]));
export const priceText = (p) => GRADES.map((g) => `${g} ${p[g].toFixed(2)}`).join(', ');

/** Last safety net: things that never happen with real prices. Returns a problem or null. */
export function oddPrices(prices, previous) {
  if (!(fils(prices.super98) > fils(prices.special95) && fils(prices.special95) > fils(prices.eplus91))) {
    return 'Super 98, Special 95 and E-Plus 91 are not in the usual order';
  }
  if (fils(prices.super98) - fils(prices.eplus91) > 60) return 'the petrol prices are too far apart';
  if (previous) {
    for (const g of GRADES) {
      const r = prices[g] / previous[g];
      if (r > 1.8 || r < 0.55) return `${g} changes from ${previous[g].toFixed(2)} to ${prices[g].toFixed(2)}`;
    }
  }
  return null;
}

/**
 * Decides. `en` and `ar`: lists of parsed articles for the target month. `adnoc`: prices or null.
 * `previous`: the month before in our file. Returns { kind, prices?, why }:
 *   ok       = safe to publish
 *   wait     = not enough information yet
 *   conflict = the sources say different things
 */
export function decide({ en, ar, adnoc, previous, adnocLate = false }) {
  const all = [...en, ...ar];
  if (!all.length) return { kind: 'wait', why: 'WAM has no article for this month yet' };
  const first = all[0].prices;
  if (all.some((a) => !samePrices(a.prices, first))) {
    return { kind: 'conflict', why: `WAM articles differ: ${all.map((a) => priceText(a.prices)).join(' / ')}` };
  }
  if (!en.length || !ar.length) return { kind: 'wait', why: `only the ${en.length ? 'English' : 'Arabic'} WAM article is there` };
  // Before day 1 ADNOC still shows the old month. That is normal.
  if (adnoc && !samePrices(adnoc, first)) {
    const old = previous && samePrices(adnoc, previous);
    if (!old) return { kind: 'conflict', why: `WAM: ${priceText(first)}. ADNOC: ${priceText(adnoc)}` };
    if (adnocLate) return { kind: 'conflict', why: `the month has started, but ADNOC still shows the old prices: ${priceText(adnoc)}` };
  }
  const odd = oddPrices(first, previous);
  if (odd) return { kind: 'conflict', why: `strange prices: ${odd}` };
  return { kind: 'ok', prices: first, why: `WAM English and Arabic agree${adnoc && samePrices(adnoc, first) ? ', ADNOC too' : ''}` };
}

/** The file text with the month added or corrected. The last 12 months stay. */
export function withMonth(data, month, prices) {
  const months = data.months.filter((m) => m.month !== month);
  months.push({ month, ...Object.fromEntries(GRADES.map((g) => [g, prices[g]])) });
  months.sort((a, b) => monthIndex(a.month) - monthIndex(b.month));
  const lines = months.slice(-12).map((m) =>
    `    { "month": "${m.month}", ${GRADES.map((g) => `"${g}": ${m[g].toFixed(2)}`).join(', ')} }`);
  return `{\n  "schema": 1,\n  "months": [\n${lines.join(',\n')}\n  ]\n}\n`;
}
