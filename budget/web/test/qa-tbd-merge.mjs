// QA helper (not a test): adds up the shards qa-tbd-sweep.mjs wrote with OUT=<file>:  node test/qa-tbd-merge.mjs <files...>
import fs from 'node:fs';
const cnt = {}, ex = {}, mag = {};
for (const f of process.argv.slice(2)) {
  let j; try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { console.log('unreadable: ' + f); continue; }
  for (const [k, v] of Object.entries(j.cnt)) cnt[k] = (cnt[k] || 0) + v;
  for (const [k, v] of Object.entries(j.ex)) (ex[k] ||= []).push(...v);
  for (const [k, v] of Object.entries(j.mag || {})) (mag[k] ||= []).push(...v);
}
const fmt = c => '$' + (c / 100).toFixed(2);
const med = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
for (const k of Object.keys(cnt).sort()) console.log(`${String(cnt[k]).padStart(9)}  ${k}`);
for (const k of Object.keys(mag).sort()) console.log(`   sizes  ${k}: n ${mag[k].length}, median ${fmt(med(mag[k]))}, max ${fmt(Math.max(...mag[k]))}`);
for (const k of Object.keys(ex).sort()) { console.log('--- ' + k); for (const m of ex[k].slice(0, +(process.env.EX || 4))) console.log('   ' + m); }
