// For .github/workflows/counter.yml. "node counter.mjs new" writes the text of a fresh counter,
// "node counter.mjs day FILE YYYY-MM-DD" that of the release in FILE (JSON from GitHub) with this day added.
import { readFileSync } from 'node:fs';
import { addDay, counterText } from '../js/counter.js';

const [what, file, day] = process.argv.slice(2);
process.stdout.write(what === 'day' ? addDay(JSON.parse(readFileSync(file)), day) : counterText([]));
