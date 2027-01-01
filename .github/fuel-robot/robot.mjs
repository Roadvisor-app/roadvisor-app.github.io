// The fuel robot. Runs on GitHub from .github/workflows/fuel.yml in the website repo.
//   node robot.mjs prices   reads the sources, writes fuel.json when all agree
//   node robot.mjs push     sends the 4 messages, one time per month
// Settings (environment):
//   DRY_RUN=1        prices: nothing is saved. push: Google checks the messages, no phone gets them
//   TEST_DEVICE=id   push with DRY_RUN=1: sends the real text to this ONE device (app language: TEST_LANG)
//   WATCH_MINUTES=n  prices: on the important days look again every minute, for n minutes
//   FUEL_NOW=<date>  a different "now" (only with DRY_RUN=1)
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkFuelFile, fuelCase, fuelMessages, monthIndex } from './fuel.mjs';
import * as core from './core.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const FILE = process.env.FUEL_FILE || here('../../fuel.json');
const STATE = here('./state.json');
const LIVE = 'https://roadvisor-app.github.io/fuel.json';
const PROJECT = 'roadvisor98';
const AGENT = 'RoadvisorFuelBot/1.0 (+https://roadvisor-app.github.io)';
const LANGS = ['en', 'ar', 'ur', 'hi'];
const DRY = process.env.DRY_RUN === '1';
const WATCH = Number(process.env.WATCH_MINUTES || 0) * 60000;
const PAUSE = 60000;
const CONFIRM = 3 * 3600000; // so long the robot waits for the other language
let NOW = DRY && process.env.FUEL_NOW ? new Date(process.env.FUEL_NOW) : new Date();
if (Number.isNaN(NOW.getTime())) throw new Error('FUEL_NOW is not a date');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (s) => {
  console.log(s);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${s}\n\n`);
};
const output = (k, v) => {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${String(v).replace(/\s+/g, ' ')}\n`);
};
const readState = () => JSON.parse(readFileSync(STATE, 'utf8'));
const writeState = (s) => writeFileSync(STATE, `${JSON.stringify(s, null, 2)}\n`);

async function get(url) {
  let last;
  for (let i = 0; i < 3; i++) {
    if (i) await sleep(3000 * i);
    try {
      const r = await fetch(url, { headers: { 'user-agent': AGENT }, signal: AbortSignal.timeout(60000) });
      if (r.ok) return await r.text();
      last = `status ${r.status}`;
    } catch (e) { last = e.message; }
  }
  throw new Error(`${url}: ${last}`);
}

const other = new Set(); // articles that are not about the UAE prices: opened only one time
let round = 0;

/** All articles of one language for the month: today's news list, then the month lists. */
async function wam(lang, target, previous) {
  const file = { en: 'english', ar: 'arabic' }[lang];
  const idx = monthIndex(target);
  const c = core.uaeClock(NOW);
  const monthUrl = (i) => `https://www.wam.ae/sitemap/news/${lang}/${Math.floor(i / 12)}/${String((i % 12) + 1).padStart(2, '0')}/${file}.xml`;
  const lists = [`https://www.wam.ae/${lang}/sitemap/news.xml`];
  // The month lists are big: when watching, only every 15th time.
  if (round % 15 === 0) {
    lists.push(monthUrl(idx - 1));
    if (c.year * 12 + c.month - 1 >= idx) lists.push(monthUrl(idx));
  }
  const good = [];
  const unread = [];
  const seen = new Set();
  let failed = 0;
  for (const list of lists) {
    let links;
    try { links = core.findArticles(await get(list), lang); } catch (e) { failed++; console.log(`  ${lang}: ${e.message}`); continue; }
    for (const link of links) {
      if (seen.has(link) || other.has(link)) continue;
      seen.add(link);
      let a;
      try { a = core.parseArticle(await get(encodeURI(decodeURI(link))), lang, previous); } catch (e) { failed++; console.log(`  ${lang}: ${e.message}`); continue; }
      if (a.month === target && a.prices) { good.push(a); say(`WAM ${lang}: ${core.priceText(a.prices)} (${a.published}) ${link}`); }
      else if (a.month === target) { if (a.numbers.length >= 3) unread.push({ ...a, link }); console.log(`  ${lang}: ${a.reason} - ${link}`); }
      else if (/not from the UAE/.test(a.reason ?? '')) other.add(link);
      else if (a.reason) console.log(`  ${lang}: ${a.reason} - ${link}`);
    }
    if (good.length) break;
  }
  if (!good.length) console.log(`  ${lang}: no readable article for ${target} (${failed} page(s) not reached)`);
  return { good, unread };
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();

/** Saves the given files in the website repo. Tries again when somebody else saved first. */
async function save(message, files) {
  git('add', '--', ...files);
  git('commit', '-m', message);
  for (let i = 0; ; i++) {
    try { git('push', 'origin', 'HEAD:main'); return; } catch (e) {
      if (i >= 3) throw e;
      await sleep(2000 * (i + 1));
      git('pull', '--rebase', 'origin', 'main');
    }
  }
}

/** Asks GitHub to put the new file online (a robot save does not start this by itself). */
async function buildSite() {
  const r = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/pages/builds`, {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.GH_TOKEN}`, accept: 'application/vnd.github+json', 'user-agent': AGENT },
  });
  console.log(`site build: ${r.status}`);
}

/** Waits until the public file (the address the app uses) shows the month with these prices. */
async function waitLive(month, prices, tries = 120) {
  for (let i = 0; i < tries; i++) {
    try {
      const { errors, data } = checkFuelFile(await get(LIVE), NOW);
      const m = errors.length ? null : data.months.find((x) => x.month === month);
      if (m && core.samePrices(m, prices)) return true;
    } catch (e) { console.log(`  ${e.message}`); }
    if (i < tries - 1) await sleep(5000);
  }
  return false;
}

function readFile() {
  const { errors, data } = checkFuelFile(readFileSync(FILE, 'utf8'), NOW);
  if (errors.length) throw new Error(`fuel.json has problems: ${errors.join('; ')}`);
  return data;
}

/** One look at the sources. Returns { alarm, push, open }; open = something is still to do. */
async function look() {
  const target = core.targetMonth(NOW);
  const late = core.isLate(NOW, target);
  const data = readFile();
  const state = readState();
  const have = data.months.find((m) => m.month === target);
  const prev = data.months.find((m) => monthIndex(m.month) === monthIndex(target) - 1);
  say(`Month ${target}. In our file: ${have ? core.priceText(have) : 'not yet'}.`);

  const [e, a] = await Promise.all([wam('en', target, prev), wam('ar', target, prev)]);
  const en = e.good;
  const ar = a.good;
  // One language is clear and the other has a new text form: its numbers can still confirm.
  const sure = (en[0] ?? ar[0])?.prices;
  const unread = [];
  for (const [list, from, lang] of [[en, e.unread, 'en'], [ar, a.unread, 'ar']]) {
    for (const u of from) {
      const c = sure && core.confirm(u, sure, prev);
      if (c) { list.push(c); say(`WAM ${lang}: new text form, but it has the same 4 prices. ${u.link}`); } else unread.push(u);
    }
  }
  let adnoc = null;
  if (en.length || ar.length) try {
    const a = core.parseAdnoc(await get('https://www.adnocdistribution.ae/en/consumer-fuel'));
    if (a.prices) { adnoc = a.prices; say(`ADNOC now: ${core.priceText(adnoc)}`); } else console.log(`  ADNOC: ${a.reason}`);
  } catch (e) { console.log(`  ADNOC: ${e.message}`); }

  let d = core.decide({ en, ar, adnoc, previous: prev });
  // The other language is there, but it does not have all 4 prices of the first one.
  const clash = d.kind === 'ok' && unread.find((u) => !core.confirm({ ...u, numbers: u.numbers.filter((n) => core.priceText(d.prices).includes(n)) }, d.prices, prev));
  if (clash) d = { kind: 'conflict', why: `the other language seems to have other prices: ${clash.link}` };
  say(`Decision: ${d.kind} - ${d.why}`);
  let alarm = '';
  let pushOk = false;

  if (d.kind === 'conflict') alarm = `The sources do not agree. Nothing was changed. ${d.why}`;
  else if (d.kind === 'wait') {
    const first = Math.min(...[...en, ...ar].map((x) => new Date(x.published).getTime()));
    if (have) { /* nothing is missing */ }
    else if (unread.length) alarm = `WAM has the news for ${target}, but the robot cannot read the prices (${unread[0].reason}): ${unread[0].link}`;
    else if (NOW - first > CONFIRM) alarm = `The prices for ${target} are not online since 3 hours. ${d.why}`;
    else if (late) alarm = `The prices for ${target} are missing. ${d.why}`;
  } else if (have && core.samePrices(have, d.prices)) {
    say('Our file is correct.');
    pushOk = true;
  } else {
    if (!prev) throw new Error(`the month before ${target} is missing in fuel.json; add it first`);
    const text = core.withMonth(data, target, d.prices);
    const check = checkFuelFile(text, NOW);
    if (check.errors.length) throw new Error(`the new file is not good: ${check.errors.join('; ')}`);
    if (DRY) say(`TEST: would save\n\n${text}`);
    else {
      writeFileSync(FILE, text);
      // The message is planned only the first time. A correction or a repair sends nothing new.
      if (state.month !== target) writeState({ month: target, push: Object.fromEntries(LANGS.map((l) => [l, 'planned'])) });
      await save(`Fuel prices ${target}${have ? ' (corrected)' : ''}`, [FILE, STATE]);
      await buildSite();
      say(`Saved: ${core.priceText(d.prices)}`);
    }
    if (have) alarm = `The prices for ${target} were corrected from (${core.priceText(have)}) to (${core.priceText(d.prices)}). Please look.`;
    pushOk = true;
  }

  // The messages go out only when the public file shows the right prices.
  const s = readState();
  if (!DRY && d.kind === 'ok') {
    if (!await waitLive(target, d.prices)) {
      await buildSite();
      alarm ||= 'The public file does not show the new prices yet.';
      pushOk = false;
    } else say('The public file shows the right prices.');
  }
  const open = s.month === target && LANGS.some((l) => s.push[l] === 'planned');
  if (s.month === target && LANGS.some((l) => s.push[l] === 'sending')) {
    alarm ||= `It is not clear if every message for ${target} was sent (see state.json). The robot does not send again.`;
  }
  // Published from one language: stay awake to compare the other one.
  const check = !!d.single && NOW - new Date((en[0] ?? ar[0]).published) < CONFIRM;
  return { alarm, push: pushOk && open, check, open: open || check || !readFile().months.some((m) => m.month === target) };
}

/** Looks one time, or again and again on the important days until the work is done. */
async function prices() {
  const end = Date.now() + WATCH;
  let r;
  for (; ; round++) {
    r = await look();
    if (r.alarm || r.push || !r.open || !WATCH || !core.isWatchDay(NOW)) break;
    if (Date.now() + PAUSE > end) { output('next', 'yes'); say('The time of this run is over. The next run goes on.'); break; }
    await sleep(PAUSE);
    if (!DRY) {
      NOW = new Date();
      try { git('pull', '--ff-only', '-q', 'origin', 'main'); } catch { console.log('  git pull did not work'); }
    }
  }
  // The next run waits until this one has sent the messages. It compares the other language.
  if (r.push && r.check && WATCH) output('next', 'yes');
  output('push', r.push ? 'yes' : 'no');
  output('alarm', r.alarm);
  if (r.alarm) say(`ALARM: ${r.alarm}`);
}

/** The body Google gets for one language. The same fields as in the Firebase console. */
export function messageFor(lang, text) {
  return { topic: `fuel_${lang}`, notification: { title: text.title, body: text.body }, data: { open: 'fuel' }, android: { priority: 'HIGH' }, apns: { headers: { 'apns-priority': '10' } } };
}

async function sendOne(message, validateOnly) {
  const r = await fetch(`https://fcm.googleapis.com/v1/projects/${PROJECT}/messages:send`, {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.FCM_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ validate_only: validateOnly, message }),
    signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) throw Object.assign(new Error(`Google said ${r.status}: ${(await r.text()).slice(0, 300)}`), { status: r.status });
}

async function push() {
  if (!process.env.FCM_TOKEN) throw new Error('no access to Firebase');
  const data = readFile();
  const state = readState();
  const next = data.months.at(-1);
  const prev = data.months.at(-2);
  if (!DRY && state.month !== next.month) throw new Error('nothing is planned');
  if (!prev || monthIndex(prev.month) !== monthIndex(next.month) - 1) throw new Error('the month before is missing');
  const messages = JSON.parse(readFileSync(here('./fuel_messages.json'), 'utf8'));
  const texts = fuelMessages(messages, fuelCase(prev, next), monthIndex(next.month));

  // First Google checks all 4 messages without sending. One bad message stops everything.
  for (const l of LANGS) await sendOne(messageFor(l, texts[l]), true);
  say(`Google accepts the 4 messages (${fuelCase(prev, next)}, ${next.month}): "${texts.en.title}"`);
  if (DRY && process.env.TEST_DEVICE) {
    const device = process.env.TEST_DEVICE === 'input' ? JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')).inputs.device : process.env.TEST_DEVICE;
    const lang = LANGS.includes(process.env.TEST_LANG) ? process.env.TEST_LANG : 'en';
    const { topic, ...rest } = messageFor(lang, texts[lang]);
    // New app versions have an installation ID, old ones a token. Google refuses the wrong kind.
    const answers = [];
    for (const kind of ['fid', 'token']) {
      try { await sendOne({ [kind]: device, ...rest }, false); return say(`TEST: sent to one device (${kind}, ${lang}).`); } catch (e) { answers.push(`${kind}: ${e.message}`); }
    }
    throw new Error(answers.join(' / ').replaceAll(device, '<device>'));
  }
  if (DRY) return say('TEST: no phone gets a message.');

  // "sending" is saved before the message goes out. If something breaks in between, the
  // robot never sends a second time.
  const mine = LANGS.filter((l) => state.push[l] === 'planned');
  if (!mine.length) return say('All messages were sent before.');
  for (const l of mine) state.push[l] = 'sending';
  writeState(state);
  await save(`Fuel message ${next.month}: start`, [STATE]);
  const problems = [];
  for (const l of mine) {
    try { await sendOne(messageFor(l, texts[l]), false); state.push[l] = 'sent'; } catch (e) {
      // 4xx: Google refused, so nothing went out and a new try is safe.
      if (e.status >= 400 && e.status < 500) state.push[l] = 'planned';
      problems.push(`${l}: ${e.message}`);
    }
  }
  writeState(state);
  await save(`Fuel message ${next.month}: done`, [STATE]);
  say(`Messages: ${LANGS.map((l) => `${l} ${state.push[l]}`).join(', ')}`);
  if (problems.length) throw new Error(problems.join(' / '));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const job = { prices, push }[process.argv[2]];
  if (!job) throw new Error('use: node robot.mjs prices | push');
  try { await job(); } catch (e) { say(`ERROR: ${e.message}`); process.exit(1); }
}
