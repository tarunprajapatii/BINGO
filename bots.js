// Bot players for testing. Needs Node 18+ (no npm install).
// Usage:  node bots.js ROOMCODE [bots=3] [host=localhost:3000] [delayMs=1200]
// Example: node bots.js ABCDE 3
// Bots join the lobby (so run this BEFORE you press Start), then pick random numbers on their turn.
const http = require('http');
const [code0, count = '3', host = 'localhost:3000', delay = '1200'] = process.argv.slice(2);
if (!code0) { console.log('Usage: node bots.js ROOMCODE [bots=3] [host=localhost:3000] [delayMs=1200]'); process.exit(1); }
const code = code0.toUpperCase(), base = 'http://' + host;
const NAMES = ['Bot Ravi', 'Bot Simran', 'Bot Kabir', 'Bot Neha', 'Bot Arjun', 'Bot Tara', 'Bot Vikram', 'Bot Isha', 'Bot Dev'];
const post = b => fetch(base + '/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...b, code }) }).then(r => r.json());
let alive = 0;
async function bot(i) {
  const pid = 'bot' + Math.random().toString(36).slice(2, 10), name = NAMES[i % NAMES.length];
  const j = await post({ action: 'join', pid, name });
  if (j.error) { console.log(name + ': ' + j.error); return; }
  alive++; console.log(name + ' joined room ' + code);
  let lastKey = '';
  http.get(`${base}/events?code=${code}&pid=${pid}`, res => {
    let buf = '';
    res.on('data', d => {
      buf += d; let k;
      while ((k = buf.indexOf('\n\n')) >= 0) {
        const m = buf.slice(0, k).match(/^data: (.*)$/m); buf = buf.slice(k + 2);
        if (!m) continue;
        const S = JSON.parse(m[1]);
        if (S.removed) { console.log(name + ' left: ' + S.removed); res.destroy(); if (!--alive) process.exit(0); return; }
        if (S.status === 'finished' && lastKey !== 'f') { lastKey = 'f'; console.log(name + ': game finished. Winner: ' + (S.winners[0] || '-')); }
        if (S.status === 'lobby') lastKey = '';
        if (S.status === 'playing' && S.order[S.turn] === pid && lastKey !== 'p' + S.called.length) {
          lastKey = 'p' + S.called.length;
          setTimeout(() => {
            const free = []; for (let n = 1; n <= S.size * S.size; n++) if (!S.called.includes(n)) free.push(n);
            const n = free[Math.floor(Math.random() * free.length)];
            post({ action: 'pick', pid, n }).then(r => r.error ? console.log(name + ': ' + r.error) : console.log(name + ' picked ' + n));
          }, +delay);
        }
      }
    });
    res.on('end', () => { if (!--alive) process.exit(0); });
  }).on('error', e => { console.log(name + ' connection error: ' + e.message); });
}
(async () => { for (let i = 0; i < +count; i++) await bot(i); if (!alive) process.exit(1); console.log('Bots ready. Press Ctrl+C to stop.'); })();
