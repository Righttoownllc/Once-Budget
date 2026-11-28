// QA fixture: shifts the server's clock by the number of milliseconds in $CLOCK_FILE, so a test can
// move the server forward in time without waiting. Loaded with NODE_OPTIONS=--import.
import { readFileSync } from 'node:fs';
const real = Date.now.bind(Date);
const file = process.env.CLOCK_FILE;
Date.now = () => { let off = 0; try { off = Number(readFileSync(file, 'utf8')) || 0; } catch {} return real() + off; };
