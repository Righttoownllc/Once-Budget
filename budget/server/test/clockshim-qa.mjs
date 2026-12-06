// QA fixture: shifts the server's clock by the number of milliseconds in $CLOCK_FILE, so a test can
// move the server forward in time without waiting. Loaded with NODE_OPTIONS=--import.
// A file holding "=<ms>" instead stops the clock at exactly that time (Date.now() returns it until the
// file changes), for tests that must not depend on how fast the machine runs.
import { readFileSync } from 'node:fs';
const real = Date.now.bind(Date);
const file = process.env.CLOCK_FILE;
Date.now = () => {
  let s = ''; try { s = readFileSync(file, 'utf8').trim(); } catch {}
  return s.startsWith('=') ? Number(s.slice(1)) : real() + (Number(s) || 0);
};
