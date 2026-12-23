// Browsers and GitHub's servers keep files for ten minutes, each for its own ten: after an update a visitor could get
// the old game, or half of each. So every script and style is loaded under an address that changes with its content.
// Run `npm run stamp` after changing anything in css/, js/ or vendor/. A test fails if it was forgotten.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = new URL('../', import.meta.url), read = (f) => readFileSync(new URL(f, ROOT));
const address = (f) => `${f}?${createHash('sha256').update(read(f)).digest('hex').slice(0, 8)}`;

export const page = () => read('index.html').toString();
export function stamp(html) {
  const files = [...readdirSync(new URL('js/', ROOT)).sort().map((f) => `js/${f}`), 'vendor/three.module.min.js'];
  const map = files.map((f) => `    "./${f}": "./${address(f)}"`).join(',\n');
  return html
    .replace(/(<script type="importmap">)[^]*?(<\/script>)/, `$1\n  { "imports": {\n${map}\n  } }\n$2`)
    .replace(/(src|href)="((?:css|js|vendor)\/[\w.]+)[^"]*"/g, (_, a, f) => `${a}="${address(f)}"`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) writeFileSync(new URL('index.html', ROOT), stamp(page()));
