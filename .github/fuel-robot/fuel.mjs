// Fuel price rules (ROADMAP.md section 2.7, Phase 6A).
// - checkFuelFile: the rules for public_site/fuel.json. The app has the same rules in
//   app/lib/companion/logic/fuel.dart; keep both the same.
// - checkFuelMessages: the push texts in data/10_COMPANION/fuel_messages.json, with the
//   ban list (R-FUEL-9: a text never tells the driver to hurry or to go to a station).
// - fuelCase / fuelMessages: pick down, up, same or mixed and fill in the texts
//   (used by tools/fuel_message.mjs).
// Tests: fuel.test.mjs (node --test).

export const FUEL_SCHEMA = 1;
/** The 4 prices of a month, in the order the app shows them. */
export const GRADES = ['super98', 'special95', 'eplus91', 'diesel'];
export const PRICE_MIN = 0.5;
export const PRICE_MAX = 15;
export const MAX_BYTES = 10 * 1024;
/** The app keeps the last 12 months; a longer file is allowed but wasted. */
export const KEEP_MONTHS = 12;
export const CASES = ['down', 'up', 'same', 'mixed'];
export const MONTH_PLACEHOLDER = '{month}';
/** Push limits: the phone cuts longer texts. */
export const TITLE_MAX = 50;
export const BODY_MAX = 160;

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** "2026-11" → months since year 0, or null. */
export function monthIndex(text) {
  const m = typeof text === 'string' ? MONTH.exec(text) : null;
  return m ? Number(m[1]) * 12 + Number(m[2]) - 1 : null;
}

export const monthOf = (date) => date.getFullYear() * 12 + date.getMonth();

/**
 * Checks the fuel file. `body` is the file text; `today` is a Date (local time).
 * Returns { errors, warnings, data }. Any error = the app ignores the whole file.
 */
export function checkFuelFile(body, today = new Date()) {
  const errors = [];
  const warnings = [];
  const bytes = Buffer.byteLength(body, 'utf8');
  if (bytes > MAX_BYTES) errors.push(`the file has ${bytes} bytes; the app accepts at most ${MAX_BYTES}`);
  let data;
  try { data = JSON.parse(body); } catch (e) { return { errors: [...errors, `not valid JSON (${e.message})`], warnings, data: null }; }
  if (!isPlainObject(data)) return { errors: [...errors, 'the file must hold one JSON object'], warnings, data: null };
  if (data.schema !== FUEL_SCHEMA) errors.push(`"schema" must be ${FUEL_SCHEMA}`);
  if (!Array.isArray(data.months) || data.months.length === 0) {
    errors.push('"months" must be a list with at least one month');
    return { errors, warnings, data };
  }
  const now = monthOf(today);
  let last = null;
  data.months.forEach((m, i) => {
    const at = `months[${i + 1}]`;
    if (!isPlainObject(m)) return errors.push(`${at}: must be an object`);
    const idx = monthIndex(m.month);
    if (idx === null) errors.push(`${at}: "month" must look like 2026-12 (got ${JSON.stringify(m.month)})`);
    else {
      if (last !== null && idx <= last) errors.push(`${at}: ${m.month} is not after the month before it (oldest first, no month twice)`);
      if (idx > now + 1) errors.push(`${at}: ${m.month} is more than 1 month in the future`);
      last = idx;
    }
    for (const g of GRADES) {
      const p = m[g];
      if (typeof p !== 'number' || !Number.isFinite(p)) errors.push(`${at}.${g}: a price in AED is needed`);
      else if (p < PRICE_MIN || p > PRICE_MAX) errors.push(`${at}.${g}: ${p} is not between ${PRICE_MIN.toFixed(2)} and ${PRICE_MAX.toFixed(2)}`);
      else if (Math.abs(p * 100 - Math.round(p * 100)) > 1e-6) warnings.push(`${at}.${g}: ${p} has more than 2 decimals`);
    }
  });
  if (data.months.length > KEEP_MONTHS) warnings.push(`the file has ${data.months.length} months; the app keeps only the last ${KEEP_MONTHS}`);
  if (last !== null && last < now) warnings.push(`the newest month is older than this month (${formatMonth(now)})`);
  return { errors, warnings, data };
}

export const formatMonth = (idx) => `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;

/**
 * The case of the push for a new month against the month before:
 * down = none up and at least one down; up = none down and at least one up;
 * same = no change; mixed = some up and some down.
 */
export function fuelCase(previous, next) {
  let up = 0;
  let down = 0;
  for (const g of GRADES) {
    const a = Math.round(previous[g] * 100);
    const b = Math.round(next[g] * 100);
    if (b > a) up++;
    if (b < a) down++;
  }
  if (up && down) return 'mixed';
  if (up) return 'up';
  if (down) return 'down';
  return 'same';
}

/**
 * Words a push text must never have (R-FUEL-9, owner rule): hurry, rush, "now", a deadline,
 * a call to fill up or to go to a station. Matched without case; Arabic and Urdu as parts of
 * words, because they join to other words ("والآن", "بسرعة").
 */
export const BANNED = {
  en: ['hurry', 'rush', 'now', 'quick', 'fast', 'urgent', 'midnight', 'tonight', 'last chance',
    'don\'t miss', 'do not miss', 'before it', 'top up', 'fill up', 'fill your', 'station', 'pump',
    'today only', 'limited', 'deadline', 'run to', 'go to', 'head to', 'immediately', 'asap'],
  // Not "الان" without hamza: it is inside "الانخفاض" (the fall).
  ar: ['أسرع', 'اسرع', 'سارع', 'بسرعة', 'استعجل', 'الآن', 'فورا', 'فوراً', 'منتصف الليل',
    'الليلة', 'فرصة أخيرة', 'آخر فرصة', 'لا تفوت', 'محطة', 'محطات', 'املأ', 'عبئ', 'عبّئ',
    'اذهب', 'توجه إلى', 'قبل فوات'],
  ur: ['جلدی', 'جلد از جلد', 'فوراً', 'فورا', 'ابھی', 'آدھی رات', 'آج رات', 'آخری موقع', 'موقع نہ',
    'پیٹرول پمپ', 'پمپ', 'اسٹیشن', 'سٹیشن', 'ٹنکی بھر', 'بھروا', 'پر جائیں', 'چلے جائیں', 'جاؤ', 'دوڑ'],
  hi: ['जल्दी', 'जल्द से जल्द', 'तुरंत', 'फ़ौरन', 'फौरन', 'अभी', 'आधी रात', 'आज रात', 'आख़िरी मौका',
    'आखिरी मौका', 'मौका न', 'पेट्रोल पंप', 'पंप', 'स्टेशन', 'टंकी भर', 'भरवा', 'पर जाएं', 'पर जाएँ',
    'चले जाएं', 'जाओ', 'दौड़'],
};

/** The banned words found in one text of one language. */
export function bannedWordsIn(lang, text) {
  const lower = String(text).toLowerCase();
  return (BANNED[lang] ?? []).filter((w) => {
    if (lang !== 'en') return lower.includes(w);
    // English: whole words only ("now" must not hit "know").
    const re = new RegExp(`(^|[^a-z])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z]|$)`);
    return re.test(lower);
  });
}

const LANGS = ['en', 'ar', 'ur', 'hi'];
const placeholders = (s) => (String(s).match(/\{[a-z_]+\}/g) ?? []).sort().join(',');

/** Checks fuel_messages.json (after comments are removed). `err` gets each problem. */
export function checkFuelMessages(where, data, err) {
  if (!isPlainObject(data.cases)) return err(`${where}: "cases" must be an object with ${CASES.join(', ')}`);
  const keys = Object.keys(data.cases).sort().join(',');
  if (keys !== [...CASES].sort().join(',')) err(`${where}.cases: must be exactly ${CASES.join(', ')} (got ${keys})`);
  for (const c of CASES) {
    const one = data.cases[c];
    if (!isPlainObject(one)) continue;
    for (const part of ['title', 'body']) {
      const t = one[part];
      const at = `${where}.cases.${c}.${part}`;
      if (!isPlainObject(t)) { err(`${at}: a text in en, ar, ur and hi is needed`); continue; }
      const max = part === 'title' ? TITLE_MAX : BODY_MAX;
      for (const l of LANGS) {
        if (typeof t[l] !== 'string') continue;
        const hits = bannedWordsIn(l, t[l]);
        if (hits.length) err(`${at}.${l}: banned word(s) ${hits.map((h) => JSON.stringify(h)).join(', ')} (R-FUEL-9: no hurry, no station)`);
        if (t[l].length > max) err(`${at}.${l}: ${t[l].length} characters; at most ${max}`);
        if (/\{(?!month\})[^}]*\}/.test(t[l])) err(`${at}.${l}: unknown placeholder; only ${MONTH_PLACEHOLDER}`);
        if (placeholders(t[l]) !== placeholders(t.en)) err(`${at}.${l}: placeholders differ from en`);
      }
    }
  }
  const months = data.months;
  if (!isPlainObject(months)) return err(`${where}.months: the 12 month names in en, ar, ur and hi are needed`);
  for (const l of LANGS) {
    if (!Array.isArray(months[l]) || months[l].length !== 12 || months[l].some((m) => typeof m !== 'string' || !m.trim())) {
      err(`${where}.months.${l}: a list of 12 month names is needed`);
    }
  }
}

/** The 4 push texts for a case and a month index, ready to paste. */
export function fuelMessages(messages, kase, monthIdx) {
  const out = {};
  for (const l of LANGS) {
    const name = `${messages.months[l][monthIdx % 12]} ${Math.floor(monthIdx / 12)}`;
    const fill = (s) => s.split(MONTH_PLACEHOLDER).join(name);
    out[l] = { title: fill(messages.cases[kase].title[l]), body: fill(messages.cases[kase].body[l]) };
  }
  return out;
}
