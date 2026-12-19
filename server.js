// Number Bingo - multiplayer server (frontend is in public/index.html).
// Run:  node server.js     then open http://localhost:3000
// Needs only Node.js 16+ (no npm install). Server decides everything; clients only display.
const http = require('http');
const fs = require('fs');
const PORT = process.env.PORT || 3000;
const rooms = {};
const LC = {};
function linesFor(n) {                       // all rows, columns and 2 diagonals for an n x n board
  if (LC[n]) return LC[n];
  const L = [], r = Array.from({length:n}, (_, j) => j);
  for (let i = 0; i < n; i++) L.push(r.map(j => i*n+j), r.map(j => j*n+i));
  L.push(r.map(j => j*(n+1)), r.map(j => j*n+n-1-j));
  return (LC[n] = L);
}
const raw = (b, c, n) => { const s = new Set(c); return linesFor(n).filter(l => l.every(i => s.has(b[i]))).length; };
// A finished player's lines are frozen at the moment they finished and never shown above the target.
const eff = (r, p) => p.fin ? r.called.slice(0, p.fin) : r.called;
const cnt = (r, p) => Math.min(raw(p.board, eff(r, p), r.size), r.need);
const shuffle = n => { const t = n*n, a = Array.from({length:t}, (_, i) => i+1); for (let i = t-1; i > 0; i--) { const j = Math.floor(Math.random()*(i+1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const unfinished = r => Object.values(r.players).filter(p => !p.fin);

function ranking(r) {                        // finish order first, then the rest by lines
  const arr = Object.entries(r.players).map(([id, p]) => ({ id, name: p.name, lines: cnt(r, p), fin: p.rank || 0 }));
  const done = arr.filter(x => x.fin).sort((a, b) => a.fin - b.fin);
  const rest = arr.filter(x => !x.fin).sort((a, b) => b.lines - a.lines);
  done.forEach((p, i) => p.rank = i + 1);
  rest.forEach((p, i) => { p.rank = i && p.lines === rest[i-1].lines ? rest[i-1].rank : done.length + i + 1; });
  return done.concat(rest);
}
function view(r, pid) {
  const me = r.players[pid];
  const out = { code: r.code, host: r.host, status: r.status, called: r.called, need: r.need, size: r.size,
    order: r.order, turn: r.turn, board: me.board, myFin: me.fin || 0, winners: [],
    players: Object.entries(r.players).map(([id, p]) => ({ id, name: p.name, lines: cnt(r, p), rank: p.rank || 0 })) };
  if (r.status === 'finished') {
    out.final = ranking(r);                                  // 1st, 2nd, 3rd ...
    const top = out.final[0], w = r.players[top.id];
    if (top.fin) out.winners = [top.name];
    const wc = eff(r, w);
    out.winnerBoard = { name: w.name, board: w.board, called: wc, unmarked: w.board.filter(n => !wc.includes(n)) };
  }
  return out;
}
function push(r) {
  r.t = Date.now();
  for (const [id, p] of Object.entries(r.players)) {
    const d = 'data: ' + JSON.stringify(view(r, id)) + '\n\n';
    for (const s of p.streams) s.write(d);
  }
}
// Move the turn to the next player who has not finished yet (starting at index `from`).
function advance(r, from) {
  const k = r.order.length;
  for (let s = 0; s < k; s++) { const i = (from + s) % k; if (!r.players[r.order[i]].fin) { r.turn = i; return; } }
}
// Game ends when at most one player is still unfinished (or fewer than 2 players are left).
function checkEnd(r) {
  if (unfinished(r).length <= 1 || Object.keys(r.players).length < 2) r.status = 'finished';
}
function remove(r, id, reason) {
  const p = r.players[id]; if (!p) return;
  for (const s of p.streams) { s.write('data: ' + JSON.stringify({ removed: reason }) + '\n\n'); s.end(); }
  p.streams.clear();
  if (r.host === id) r.host = r.order.find(x => x !== id && r.players[x]) || Object.keys(r.players).find(x => x !== id);
  delete r.players[id];
  if (!Object.keys(r.players).length) { delete rooms[r.code]; return; }
  if (r.status === 'playing') {
    const idx = r.order.indexOf(id);
    if (idx >= 0) { r.order.splice(idx, 1); if (idx < r.turn) r.turn--; }
    if (r.turn >= r.order.length) r.turn = 0;
    advance(r, r.turn); checkEnd(r);
  }
  push(r);
}
function act(b) {
  const { action, pid } = b;
  let name = String(b.name || '').trim().slice(0, 14);
  if (!pid || typeof pid !== 'string') return { error: 'Bad request' };
  if (action === 'create') {
    if (!name) return { error: 'Enter your name first.' };
    const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; let code;
    do { code = Array.from({length:5}, () => A[Math.floor(Math.random()*A.length)]).join(''); } while (rooms[code]);
    rooms[code] = { code, host: pid, status: 'lobby', called: [], need: 5, size: 5, done: 0, order: [], turn: 0, t: Date.now(),
      players: { [pid]: { name, board: shuffle(5), streams: new Set() } } };
    return { ok: true, code };
  }
  const r = rooms[String(b.code || '').toUpperCase()];
  if (!r) return { error: 'No room with that code.' };
  if (action === 'join') {
    if (!r.players[pid]) {
      if (!name) return { error: 'Enter your name first.' };
      if (r.status !== 'lobby') return { error: 'That game has already started.' };
      if (Object.keys(r.players).length >= 10) return { error: 'Room is full (10 players).' };
      r.players[pid] = { name, board: shuffle(r.size), streams: new Set() };
      push(r);
    }
    return { ok: true, code: r.code };
  }
  const me = r.players[pid];
  if (!me) return { error: 'You are not in this room.' };
  const lobby = r.status === 'lobby', host = r.host === pid, T = r.size * r.size;
  if (action === 'exit') { remove(r, pid, 'You left the room.'); return { ok: true }; }
  if (action === 'kick') {
    if (!host) return { error: 'Only the host can remove players.' };
    if (!r.players[b.target] || b.target === pid) return { error: 'Player not found.' };
    remove(r, b.target, 'The host removed you from the room.'); return { ok: true };
  }
  if (action === 'shuffle' && lobby) me.board = shuffle(r.size);
  else if (action === 'swap' && lobby) {
    const { a, b: j } = b;
    if (![a, j].every(x => Number.isInteger(x) && x >= 0 && x < T)) return { error: 'Bad cell' };
    [me.board[a], me.board[j]] = [me.board[j], me.board[a]];
  } else if (action === 'config' && lobby && host) {
    const size = +b.size, need = +b.need;
    if (Number.isInteger(need) && need >= 1 && need <= 10) r.need = need;
    if (Number.isInteger(size) && size >= 5 && size <= 10 && size !== r.size) {
      r.size = size; for (const p of Object.values(r.players)) p.board = shuffle(size);
    }
  } else if (action === 'start' && lobby && host) {
    if (Object.keys(r.players).length < 2) return { error: 'Need at least 2 players.' };
    r.status = 'playing'; r.called = []; r.turn = 0; r.done = 0;
    for (const p of Object.values(r.players)) { p.fin = 0; p.rank = 0; }
    r.order = [r.host, ...Object.keys(r.players).filter(k => k !== r.host)];
  } else if (action === 'pick' && r.status === 'playing') {
    const n = b.n;
    if (r.order[r.turn] !== pid) return { error: 'Not your turn.' };
    if (!Number.isInteger(n) || n < 1 || n > T || r.called.includes(n)) return { error: 'Invalid number.' };
    r.called.push(n);
    // Anyone who reached the target on THIS pick finishes now. Ties are broken by turn order:
    // the player whose turn it is (the picker) ranks first, then the next players in turn order.
    const k = r.order.length;
    for (let s = 0; s < k; s++) {
      const p = r.players[r.order[(r.turn + s) % k]];
      if (!p.fin && raw(p.board, r.called, r.size) >= r.need) { p.fin = r.called.length; p.rank = ++r.done; }
    }
    advance(r, r.turn + 1); checkEnd(r);
  } else if (action === 'again' && r.status === 'finished' && host) {
    r.status = 'lobby'; r.called = []; r.done = 0; r.order = []; r.turn = 0;
    for (const p of Object.values(r.players)) { p.fin = 0; p.rank = 0; }
  } else return { error: 'Not allowed now.' };
  push(r);
  return { ok: true };
}

const PAGE = fs.readFileSync(require('path').join(__dirname, 'public', 'index.html'), 'utf8');

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (req.method === 'GET' && u.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(PAGE);
  }
  if (req.method === 'GET' && u.pathname === '/events') {
    const r = rooms[(u.searchParams.get('code') || '').toUpperCase()], p = r && r.players[u.searchParams.get('pid')];
    if (!p) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    p.streams.add(res); res.write('data: ' + JSON.stringify(view(r, u.searchParams.get('pid'))) + '\n\n');
    return req.on('close', () => p.streams.delete(res));
  }
  if (req.method === 'POST' && u.pathname === '/api') {
    let body = '';
    req.on('data', d => { body += d; if (body.length > 2000) req.destroy(); });
    req.on('end', () => {
      let out; try { out = act(JSON.parse(body)); } catch (e) { out = { error: 'Bad request' }; }
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(out));
    });
    return;
  }
  res.writeHead(404); res.end();
}).listen(PORT, '0.0.0.0', () => console.log('Number Bingo running: http://localhost:' + PORT));

setInterval(() => {
  for (const [c, r] of Object.entries(rooms)) {
    if (Date.now() - r.t > 6 * 3600e3) delete rooms[c];
    else for (const p of Object.values(r.players)) for (const s of p.streams) s.write(':\n\n');
  }
}, 25000);

