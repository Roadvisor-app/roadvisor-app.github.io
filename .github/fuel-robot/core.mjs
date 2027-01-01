// The fuel robot: reading the official news and deciding (no network, no files).
// The robot runs on GitHub in the website repo (see docs/guides/FUEL_UPDATE_GUIDE.md).
//
// Rule (Farouk, 1 January 2027: speed first): the FIRST clear article of the Emirates News
// Agency (WAM), English or Arabic, is enough. With one language the 4 prices must also pass
// the check `usualGaps`. The other language is compared as soon as it is there. When WAM
// articles differ, or ADNOC shows something else, nothing changes and the owner gets an alarm.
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

/** WAM wrote on the last day of the month in all months we know. From 08:00 on day 1 it is late. */
export function isLate(date, target) {
  const c = uaeClock(date);
  return c.year * 12 + c.month - 1 >= monthIndex(target) && (c.day > 1 || c.hour >= 8);
}

/** The days on which the robot looks every few minutes: the last 2 days of a month and day 1 to 5. */
export function isWatchDay(date) {
  const c = uaeClock(date);
  return c.day <= 5 || c.day >= new Date(Date.UTC(c.year, c.month, 0)).getUTCDate() - 1;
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
    // Every title with a fuel word is opened. The article text decides, not the title.
    const hit = lang === 'en'
      ? /\b(fuel|petrol|diesel|gasoline)\b/i.test(title)
      : /وقود|محروقات|جازولين|بنزين|ديزل/.test(title);
    if (hit) out.push(loc);
  }
  return [...new Set(out)];
}

// Only letters, digits, "." and "%" stay. So brackets, quotes, dots, dashes, colons or list
// signs around a name can never stop the reading. Arabic letters get one common form.
const plain = (s) => s
  .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
  .replace(/٪/g, '%')
  .replace(/[\p{M}\p{Cf}\u0640]/gu, '')
  .replace(/[أإآٱ]/g, 'ا')
  .replace(/(\d)[٫,،](\d\d)(?!\d)/g, '$1.$2')
  .replace(/[^\p{L}\p{N}.%]+/gu, ' ')
  .replace(/(\p{L})(?=\d)|(\d)(?=\p{L})/gu, '$1$2 ')
  .replace(/\.(?!\d)|(?<!\d)\./g, ' ')
  .replace(/ +/g, ' ');

const NAMES = {
  super98: /(?<![\d.])98(?![\d.%]| %)/g,
  special95: /(?<![\d.])95(?![\d.%]| %)/g,
  eplus91: /(?<![\d.])91(?![\d.%]| %)/g,
  diesel: /\bdiesel\b|ديزل/gi,
};
// A price has 2 decimals. A number with a percent word behind it is not a price.
const PRICES = /(?<![\d.])\d{1,2}\.\d{2}(?![\d.]| ?%| per ?cent| في الم| بالم)/gi;
const pricesIn = (text) => [...text.matchAll(PRICES)].map((m) => m[0]);

/**
 * The price of each grade: the price after its name and before the next name (or, when that
 * does not work, the price before its name). `previous`: last month's prices; an article may
 * name them too. Each grade must have exactly one price, else { reason }.
 */
function readPrices(text, previous) {
  const marks = GRADES.flatMap((g) => [...text.matchAll(NAMES[g])].map((m) => ({ g, from: m.index, to: m.index + m[0].length })))
    .sort((a, b) => a.from - b.from);
  const read = (after) => {
    const prices = {};
    for (const g of GRADES) {
      const found = new Set();
      marks.forEach((m, i) => {
        if (m.g !== g) return;
        const part = after ? text.slice(m.to, marks[i + 1]?.from) : text.slice(marks[i - 1]?.to ?? 0, m.from);
        for (const p of pricesIn(part)) found.add(p);
      });
      if (found.size === 2 && previous) found.delete(previous[g].toFixed(2));
      if (found.size !== 1) return { reason: `${g}: ${found.size ? `more than one price (${[...found].join(', ')})` : 'no price found'}` };
      prices[g] = Number([...found][0]);
      if (!inRange(prices[g])) return { reason: `${g}: ${prices[g]} is not a possible price` };
    }
    return { prices };
  };
  const first = read(true);
  if (first.prices) return first;
  const second = read(false);
  // The second way is used only when it gives the usual order of the petrol prices.
  return second.prices && !oddPrices(second.prices, previous) ? second : first;
}

const inRange = (p) => p >= PRICE_MIN && p <= PRICE_MAX;

/**
 * Reads one WAM article. Returns { month, prices, published }, or { reason } when it is not a
 * clear UAE fuel price article. When it is the right article but the prices cannot be read,
 * the answer has { reason, month, numbers, published }: see `confirm`.
 */
export function parseArticle(html, lang, previous = null) {
  const raw = /"articleBody"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(html)?.[1];
  if (!raw) return { reason: 'no article text' };
  let body;
  try { body = plain(JSON.parse(raw)); } catch { return { reason: 'the article text is damaged' }; }
  const ours = lang === 'en'
    ? /UAE Fuel Prices? Committee|(Gasoline|Petrol|Fuel) (and Diesel )?Prices? Follow ?up Committee/i.test(body)
      || (/\bUAE\b|Emirates/.test(body) && /E ?Plus 91/i.test(body))
    : /لجنة (متابعة )?اسعار/.test(body) || (/الامارات|الدولة/.test(body) && /اي ?بلس 91/.test(body));
  if (!ours) return { reason: 'not from the UAE fuel price committee' };

  const published = (/"datePublished"\s*:\s*"([^"]+)"/.exec(html) ?? /article:published_time"[^>]*content="([^"]+)"/.exec(html))?.[1];
  const at = published ? new Date(published) : null;
  if (!at || Number.isNaN(at.getTime())) return { reason: 'no date' };
  // The date of the article gives the month. The text must name this month, not another one.
  const month = targetMonth(at);
  const idx = monthIndex(month);
  const names = lang === 'en' ? EN_MONTHS : AR_MONTHS.map((n) => n.replace(/[أإ]/g, 'ا'));
  const years = [...body.matchAll(new RegExp(`(?<!\\p{L})${names[idx % 12]}(?!\\p{L})(?: (20\\d\\d))?`, 'gu'))].map((m) => m[1]);
  if (!years.some((y) => !y || Number(y) === Math.floor(idx / 12))) return { reason: `an article of ${published}, but it does not name ${month}` };
  const priced = new RegExp(lang === 'en'
    ? `\\b[Pp]rices? for (?:the month of )?(${names.join('|')}) (20\\d\\d)`
    : `اسعار الوقود لشهر (${names.join('|')}) (20\\d\\d)`, 'g');
  for (const m of body.matchAll(priced)) {
    const i = Number(m[2]) * 12 + names.indexOf(m[1]);
    if (i !== idx && i !== idx - 1) return { reason: `the month is not clear (${formatMonth(i)}, ${month})` };
  }

  const r = readPrices(body, previous);
  return r.prices ? { month, prices: r.prices, published } : { ...r, month, published, numbers: [...new Set(pricesIn(body))] };
}

/**
 * The right article in the other language, with a text form the robot cannot read: it still
 * confirms the prices when all 4 are in its text and it has no other price (only last month's).
 */
export function confirm(article, prices, previous) {
  if (!article.numbers) return null;
  const want = GRADES.map((g) => prices[g].toFixed(2));
  const old = previous ? GRADES.map((g) => previous[g].toFixed(2)) : [];
  const ok = want.every((p) => article.numbers.includes(p)) && article.numbers.every((p) => want.includes(p) || old.includes(p));
  return ok ? { month: article.month, prices, published: article.published } : null;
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
 * The official petrol prices always have the same distance: 98 is 10 to 13 fils over 95, and
 * 95 is 6 to 9 fils over 91 (all 25 months from December 2024 to January 2027). A typing
 * mistake in one petrol price breaks this.
 */
export const usualGaps = (p) => {
  const a = fils(p.super98) - fils(p.special95);
  const b = fils(p.special95) - fils(p.eplus91);
  return a >= 10 && a <= 13 && b >= 6 && b <= 9;
};

/**
 * Decides. `en` and `ar`: lists of parsed articles for the target month. `adnoc`: prices or null.
 * `previous`: the month before in our file. Returns { kind, prices?, why }:
 *   ok       = safe to publish (`single`: only one language is there)
 *   wait     = not enough information yet
 *   conflict = the sources say different things
 */
export function decide({ en, ar, adnoc, previous }) {
  const all = [...en, ...ar];
  if (!all.length) return { kind: 'wait', why: 'WAM has no article for this month yet' };
  const first = all[0].prices;
  if (all.some((a) => !samePrices(a.prices, first))) {
    return { kind: 'conflict', why: `WAM articles differ: ${all.map((a) => priceText(a.prices)).join(' / ')}` };
  }
  const single = !en.length || !ar.length;
  const only = `only the ${en.length ? 'English' : 'Arabic'} WAM article is there`;
  // ADNOC often shows the old month for some time, also after day 1. That stops nothing.
  if (adnoc && !samePrices(adnoc, first)) {
    const old = previous && samePrices(adnoc, previous);
    if (!old) return { kind: 'conflict', why: `WAM: ${priceText(first)}. ADNOC: ${priceText(adnoc)}` };
  }
  const odd = oddPrices(first, previous);
  if (odd) return { kind: 'conflict', why: `strange prices: ${odd}` };
  if (single && !usualGaps(first)) return { kind: 'wait', why: `${only}, and the petrol prices do not have the usual distance: ${priceText(first)}` };
  return { kind: 'ok', single, prices: first, why: `${single ? only : 'WAM English and Arabic agree'}${adnoc && samePrices(adnoc, first) ? ', ADNOC too' : ''}` };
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
