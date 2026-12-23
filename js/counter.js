// How many people play, and nothing about who they are. On the first run of a day the game asks GitHub for one of four tiny
// files, and GitHub counts how often each was asked for: no cookies, no identifier, no other company, and not even the
// address of the page goes along. Every night .github/workflows/counter.yml writes down what the day has brought, in the
// text of the release that holds the files. stats.html shows it.
import { LINKS } from './config.js';

export const KINDS = ['new-phone', 'new-computer', 'back-phone', 'back-computer'];
const NAMES = ['New, on a phone', 'New, on a computer', 'Returning, on a phone', 'Returning, on a computer'];

export function countPlayer(store, phone) {
  const d = new Date(), today = [d.getFullYear(), d.getMonth() + 1, d.getDate()].join('-'), last = store.get('counted', '');
  if (last === today || location.origin !== new URL(LINKS.site).origin) return;      // copies and tests do not count
  const kind = KINDS[(last || store.get('runs', 0) ? 2 : 0) + (phone ? 0 : 1)];
  // Whatever comes back, the page may not read it. Only when nothing comes back is it tried again with the next run.
  fetch(`${LINKS.counter}/${kind}.txt`, { mode: 'no-cors', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', keepalive: true })
    .then(() => store.set('counted', today), () => { /* offline or blocked */ });
}

// What the release says: the days written down, all that was ever counted, and what has come since the last of those days.
export function readCounter({ body, assets }) {
  const days = [...(body || '').matchAll(/^\| (\d{4}-\d\d-\d\d) \| (\d+) \| (\d+) \| (\d+) \| (\d+) \|/gm)].map((m) => ({ day: m[1], n: m.slice(2, 6).map(Number) })).reverse();
  const total = KINDS.map((k) => assets.find((a) => a.name === `${k}.txt`)?.download_count ?? 0);
  return { days, total, since: total.map((t, i) => Math.max(0, t - days.reduce((s, d) => s + d.n[i], 0))) };
}

// The text of the release, the latest day on top, and that text with one more day.
export const counterText = (days) => `Arc Runner counts its players here, and learns nothing about them: when somebody plays for the first time on a day, the game asks for one of the files below, and GitHub counts how often each was asked for. As a picture: ${LINKS.site}stats.html

| Day | ${NAMES.join(' | ')} |
|---|---|---|---|---|
${days.map(({ day, n }) => `| ${day} | ${n.join(' | ')} |\n`).reverse().join('')}`;

export function addDay(release, day) {
  const { days, since } = readCounter(release), known = days.find((d) => d.day === day);
  if (known) known.n = known.n.map((n, i) => n + since[i]); else days.push({ day, n: since });
  return counterText(days);
}
