// The road sign quiz on the start page and the question quiz on the theory guide.
const box = document.querySelector('#quiz');
const data = JSON.parse(document.querySelector('#quiz-data').textContent);
const sign = box.querySelector('.sign');
const question = box.querySelector('.question');
const answers = box.querySelector('.answers');
const result = box.querySelector('.result');
let index = 0;
let score = 0;

function element(tag, className, text) {
  const e = document.createElement(tag);
  if (tag === 'button') e.type = 'button';
  e.className = className;
  e.textContent = text;
  return e;
}

function show(focus) {
  const q = data.questions[index];
  box.dataset.mood = 'ask';
  sign.src = q.image;
  if (question) question.textContent = q.question;
  result.replaceChildren();
  const order = q.answers
    .map((_, i) => [Math.random(), i])
    .sort((a, b) => a[0] - b[0])
    .map(([, i]) => i);
  answers.replaceChildren(...order.map((i) => {
    const b = element('button', 'answer', q.answers[i]);
    b.dataset.i = i;
    b.addEventListener('click', () => pick(i));
    return b;
  }));
  if (focus) answers.firstChild.focus({ preventScroll: true });
}

// For the visitor statistics (stats.js).
const tell = (name) => document.dispatchEvent(new CustomEvent('quiz', { detail: name }));

function pick(i) {
  const q = data.questions[index];
  if (index === 0) tell('quiz_start');
  const right = i === 0;
  const last = index === data.questions.length - 1;
  if (right) score += 1;
  if (last) { tell('quiz_finish'); tell(`quiz_score_${score}`); }
  box.dataset.mood = right ? 'right' : 'wrong';
  for (const b of answers.children) {
    b.disabled = true;
    if (b.dataset.i === '0') b.classList.add('is-right');
    else if (Number(b.dataset.i) === i) b.classList.add('is-wrong');
  }

  const why = element('p', '', q.why);
  why.prepend(element('strong', '', right ? data.right : data.wrong), ' ');
  const go = element('button', 'button', last ? data.again : data.next);
  go.addEventListener('click', () => {
    if (last) score = 0;
    index = last ? 0 : index + 1;
    show(true);
  });
  const total = data.score.replace('{correct}', score).replace('{total}', data.questions.length);
  const end = [];
  if (last) end.push(element('p', 'score', total));
  if (last && data.more) {
    go.classList.add('button-second');
    end.push(element('p', 'more', data.more), document.querySelector('.stores').cloneNode(true));
  }
  result.replaceChildren(why, ...end, go);
  result.querySelector('.button').focus({ preventScroll: true });
}

show(false);

// The guides row on the start page: the arrows move it by almost one screen.
const row = document.querySelector('.guide-row');
if (row) {
  const arrows = document.querySelector('.arrows');
  const [back, on] = arrows.children;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const rtl = document.documentElement.dir === 'rtl' ? -1 : 1;
  const update = () => {
    const space = row.scrollWidth - row.clientWidth;
    const at = Math.abs(row.scrollLeft);
    arrows.hidden = space < 4;
    back.disabled = at < 4;
    on.disabled = at > space - 4;
  };
  arrows.addEventListener('click', (e) => {
    const button = e.target.closest('button');
    if (!button) return;
    const way = button === on ? 1 : -1;
    const card = row.firstElementChild.offsetWidth + 16;
    const step = Math.max(1, Math.floor(row.clientWidth / card) - 1) * card;
    row.scrollBy({ left: way * rtl * step, behavior: calm.matches ? 'auto' : 'smooth' });
  });
  row.addEventListener('scroll', update, { passive: true });
  addEventListener('resize', update);
  update();
}
