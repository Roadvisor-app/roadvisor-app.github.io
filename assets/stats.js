// Visitor statistics. Google Analytics loads only after "Yes".
const bar = document.querySelector('#stats');
const id = bar.dataset.id;
const place = { get: () => { try { return localStorage.getItem('stats'); } catch { return null; } }, set: (v) => { try { localStorage.setItem('stats', v); } catch { /* private window */ } } };
let on = false;

function gtag() { window.dataLayer.push(arguments); }

function start() {
  window[`ga-disable-${id}`] = false;
  on = true;
  if (window.dataLayer) return;
  window.dataLayer = [];
  gtag('consent', 'default', { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
  gtag('js', new Date());
  gtag('config', id, { allow_google_signals: false, allow_ad_personalization_signals: false });
  const script = document.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${id}`;
  document.head.append(script);
}

function stop() {
  on = false;
  window[`ga-disable-${id}`] = true;
  for (const c of document.cookie.split('; ')) {
    const name = c.split('=')[0];
    if (name.startsWith('_ga')) {
      for (const domain of ['', `; domain=${location.hostname}`]) document.cookie = `${name}=; path=/; max-age=0${domain}`;
    }
  }
}

const count = (name, values) => { if (on) gtag('event', name, { page_language: document.documentElement.lang, ...values }); };

bar.addEventListener('click', (e) => {
  const answer = e.target.dataset?.answer;
  if (!answer) return;
  place.set(answer);
  bar.hidden = true;
  if (answer === 'yes') start(); else stop();
});
document.querySelector('.stats-change').addEventListener('click', () => {
  bar.hidden = false;
  bar.querySelector('button').focus();
});
document.addEventListener('click', (e) => {
  const link = e.target.closest?.('a');
  if (!link) return;
  if (link.dataset.store) count(`download_${link.dataset.store}`, { button_place: link.closest('footer') ? 'bottom' : link.closest('main') ? 'middle' : 'top' });
  else if (link.closest('.languages') && link.lang !== document.documentElement.lang) {
    // The next page sends it, because the browser can drop it when this page closes.
    if (on) try { sessionStorage.setItem('language', link.lang); } catch { /* private window */ }
  }
});
document.addEventListener('quiz', (e) => count(e.detail));

if (place.get() === 'yes') {
  start();
  try {
    const language = sessionStorage.getItem('language');
    sessionStorage.removeItem('language');
    if (language === document.documentElement.lang) count(`language_to_${language}`);
  } catch { /* private window */ }
}
else if (place.get() !== 'no') bar.hidden = false;
