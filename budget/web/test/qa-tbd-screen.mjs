// QA helper (not a test; run by hand): qa-payfund-screen.mjs's on-screen checks (every sentence of Accounts and of
// the account pages against what the engine does) on the budgets of qa-tbd-sweep.mjs's generators: cash spending
// filed in Card payoff with no card debt held there (GEN=cash), and plain books (GEN=simple), as generated and
// after taking half back.   SEEDS=1500 GEN=cash node --no-warnings test/qa-tbd-screen.mjs
process.argv[1] = 'imported';
const { B, F, M, takeBack, unmount, setHideMoney, rng } = await import('./qa-payfund-lib.mjs');
const { checkBudget, cnt, ex } = await import('./qa-payfund-screen.mjs');
const { gen2, gen3, stamp } = await import('./qa-tbd-sweep.mjs');
const SEEDS = +(process.env.SEEDS || 300), FROM = +(process.env.FROM || 1), GEN = process.env.GEN || 'cash';
const note = (k, msg) => { cnt[k] = (cnt[k] || 0) + 1; (ex[k] ||= []).length < 4 && ex[k].push(msg); };
let n = 0;
for (let seed = FROM; seed < FROM + SEEDS; seed++) {
  const g = GEN === 'cash' ? gen2(seed) : gen3(seed), d = stamp(g.d, GEN === 'simple' ? 0 : [0, 0, 0, 1, 2, 3][seed % 6], rng(seed * 31 + 7));
  const states = [['as generated', d]];
  const here = F.payoffTakeable(d, M, M).here;
  if (here > 1) states.push(['took half', takeBack(F, d, Math.ceil(here / 2)).d]);
  for (const [what, x] of states) {
    n++; setHideMoney(seed % 5 === 0);
    try { await checkBudget(x, { ...g.info, seed: seed + 1e6 }, (k, m) => note(k, `${GEN} seed ${seed} ${what}: ${m}`)); } catch (e) { note('THREW', `${GEN} seed ${seed} ${what}: ${String(e.stack).split('\n').slice(0, 3).join(' | ')}`); try { await unmount(); } catch {} }
  }
}
setHideMoney(false);
console.log(`${GEN}: ${n} budgets drawn`);
for (const k of Object.keys(cnt).sort()) console.log(`${String(cnt[k]).padStart(8)}  ${k}`);
for (const k of Object.keys(ex).sort()) { console.log('--- ' + k); for (const m of ex[k]) console.log('   ' + m.slice(0, 700)); }
process.exit(0);
