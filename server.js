// Number Bingo - complete multiplayer game in ONE file.
// Run:  node server.js     then open http://localhost:3000
// Needs only Node.js 16+ (no npm install). Server decides everything; clients only display.
const http = require('http');
const fs = require('fs');
const path = require('path');
const PORT = process.env.PORT || 3000;
const rooms = {};

// ---------------------------------------------------------------------------
// Persistence: a tiny zero-dependency JSON "database" file. Rooms (and every
// player's board/progress) are written to disk on every change, so a server
// restart or crash does NOT kick anyone out of their room - on reconnect the
// client simply re-joins the same room code and the saved state is there.
// ---------------------------------------------------------------------------
const DB_FILE = process.env.DB_FILE || path.join(__dirname, 'rooms.db.json');
let saveTimer = null;
function loadDB() {
  try {
    const raw = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    for (const [code, r] of Object.entries(raw)) {
      rooms[code] = {
        ...r,
        size: r.size || 5,
        winnerIds: r.winnerIds || [],
        players: Object.fromEntries(Object.entries(r.players || {}).map(([id, p]) => [id, { ...p, streams: new Set() }])),
      };
    }
  } catch (e) { /* no file yet, or unreadable - start fresh */ }
}
function saveDBNow() {
  const out = {};
  for (const [code, r] of Object.entries(rooms)) {
    out[code] = {
      code: r.code, host: r.host, status: r.status, called: r.called, winners: r.winners, winnerIds: r.winnerIds,
      need: r.need, size: r.size, order: r.order, turn: r.turn, t: r.t,
      players: Object.fromEntries(Object.entries(r.players).map(([id, p]) => [id, { name: p.name, board: p.board }])),
    };
  }
  try { fs.writeFileSync(DB_FILE, JSON.stringify(out)); } catch (e) { /* best-effort */ }
}
// Debounce writes slightly so a burst of actions doesn't thrash the disk.
function saveDB() { clearTimeout(saveTimer); saveTimer = setTimeout(saveDBNow, 150); }
loadDB();

// ---------------------------------------------------------------------------
// Board / line helpers - now size-aware (any N where N is a multiple of 5,
// minimum 5), instead of a hardcoded 5x5.
// ---------------------------------------------------------------------------
const MIN_SIZE = 5, MAX_SIZE = 10, SIZE_STEP = 1;
const linesCache = {};
function linesFor(size) {
  if (linesCache[size]) return linesCache[size];
  const L = [];
  for (let i = 0; i < size; i++) {
    L.push(Array.from({ length: size }, (_, j) => i * size + j));       // rows
    L.push(Array.from({ length: size }, (_, j) => j * size + i));       // columns
  }
  L.push(Array.from({ length: size }, (_, j) => j * size + j));                     // diagonal \
  L.push(Array.from({ length: size }, (_, j) => j * size + (size - 1 - j)));        // diagonal /
  return (linesCache[size] = L);
}
const lines = (board, called, size) => linesFor(size).filter(l => l.every(i => called.includes(board[i]))).length;
function shuffle(size) {
  const n = size * size;
  const a = Array.from({ length: n }, (_, i) => i + 1);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function validSize(n) { return Number.isInteger(n) && n >= MIN_SIZE && n <= MAX_SIZE && n % SIZE_STEP === 0; }
function validNeed(n) { return Number.isInteger(n) && n >= 1 && n <= 10; }
function view(r, pid) {
  return {
    code: r.code, host: r.host, status: r.status, called: r.called, winners: r.winners, need: r.need, size: r.size,
    order: r.order, turn: r.turn, board: r.players[pid].board,
    players: Object.entries(r.players).map(([id, p]) => ({ id, name: p.name })),
  };
}
function push(r) {
  r.t = Date.now();
  for (const [id, p] of Object.entries(r.players)) {
    const d = 'data: ' + JSON.stringify(view(r, id)) + '\n\n';
    for (const s of p.streams) s.write(d);
  }
  saveDB();
}
function act(b) {
  const { action, pid } = b;
  let name = String(b.name || '').trim().slice(0, 14);
  if (!pid || typeof pid !== 'string') return { error: 'Bad request' };
  if (action === 'create') {
    if (!name) return { error: 'Enter your name first.' };
    const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; let code;
    do { code = Array.from({ length: 5 }, () => A[Math.floor(Math.random() * A.length)]).join(''); } while (rooms[code]);
    rooms[code] = {
      code, host: pid, status: 'lobby', called: [], winners: [], winnerIds: [], need: 5, size: MIN_SIZE, order: [], turn: 0, t: Date.now(),
      players: { [pid]: { name, board: shuffle(MIN_SIZE), streams: new Set() } },
    };
    saveDB();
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
  const lobby = r.status === 'lobby';
  if (action === 'shuffle' && lobby) me.board = shuffle(r.size);
  else if (action === 'swap' && lobby) {
    const { a, b: j } = b;
    const max = r.size * r.size;
    if (![a, j].every(x => Number.isInteger(x) && x >= 0 && x < max)) return { error: 'Bad cell' };
    [me.board[a], me.board[j]] = [me.board[j], me.board[a]];
  } else if (action === 'size' && lobby && r.host === pid) {
    const sz = Number(b.size);
    if (!validSize(sz)) return { error: `Grid size must be ${MIN_SIZE}, ${MIN_SIZE + SIZE_STEP}, ${MIN_SIZE + 2 * SIZE_STEP}... up to ${MAX_SIZE}.` };
    r.size = sz;
    for (const p of Object.values(r.players)) p.board = shuffle(sz);
  } else if (action === 'need' && lobby && r.host === pid) {
    const need = Number(b.need);
    if (!validNeed(need)) return { error: 'Lines needed to win must be between 1 and 5.' };
    r.need = need;
  }
  else if (action === 'start' && lobby && r.host === pid) {
    const n = Object.keys(r.players).length;
    if (n < 2) return { error: 'Need at least 2 players.' };
    const need = Number(b.need);
    r.need = validNeed(need) ? need : 5; r.status = 'playing'; r.called = []; r.winners = []; r.winnerIds = []; r.turn = 0;
    r.order = [r.host, ...Object.keys(r.players).filter(k => k !== r.host)];
  } else if (action === 'pick' && r.status === 'playing') {
    const n = b.n;
    if (r.order[r.turn] !== pid) return { error: 'Not your turn.' };
    if (!Number.isInteger(n) || n < 1 || n > r.size * r.size || r.called.includes(n)) return { error: 'Invalid number.' };
    const playerId = r.order[r.turn];
    r.called.push(n);
    r.turn = (r.turn + 1) % r.order.length;
    if (!r.winnerIds.includes(playerId) && lines(me.board, r.called, r.size) >= r.need) {
      r.winnerIds.push(playerId);
      r.winners.push(me.name);
    }
    if (r.winnerIds.length >= 3 || r.winnerIds.length === Object.keys(r.players).length || r.called.length === r.size * r.size) {
      r.status = 'finished';
    }
  } else if (action === 'again' && r.status === 'finished' && r.host === pid) {
    r.status = 'lobby'; r.called = []; r.winners = []; r.winnerIds = [];
  } else if (action === 'leave') {
    if (r.host === pid) {
      // Host leaves: disband room
      delete rooms[r.code];
      saveDB();
      return { ok: true, left: true };
    } else {
      // Regular player leaves
      delete r.players[pid];
      if (r.status === 'playing' && r.order.includes(pid)) {
        // Remove from turn order
        r.order = r.order.filter(id => id !== pid);
        if (r.turn >= r.order.length) r.turn = 0;
      }
      if (r.winnerIds.includes(pid)) {
        r.winnerIds = r.winnerIds.filter(id => id !== pid);
        r.winners = r.winners.filter((_, i) => r.winnerIds[i] !== undefined);
      }
      push(r);
      return { ok: true, left: true };
    }
  } else return { error: 'Not allowed now.' };
  push(r);
  return { ok: true };
}

const SRC = fs.readFileSync(__filename, 'utf8');
const PAGE = SRC.split('/*' + 'PAGE')[1].split('PAGE' + '*/')[0];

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
  let changed = false;
  for (const [c, r] of Object.entries(rooms)) {
    if (Date.now() - r.t > 6 * 3600e3) { delete rooms[c]; changed = true; }
    else for (const p of Object.values(r.players)) for (const s of p.streams) s.write(':\n\n');
  }
  if (changed) saveDB();
}, 25000);

/*PAGE<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Number Bingo</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
:root{--bg:#f6f4ee;--card:#fff;--ink:#1d1d1b;--mut:#6b6a63;--line:#dcd8cc;--acc:#d9480f;--accink:#fff;--mark:#2f9e44;--markink:#fff;--win:#f59f00}
@media (prefers-color-scheme:dark){:root{--bg:#17171a;--card:#222226;--ink:#f2f0ea;--mut:#a09f98;--line:#3a3a40;--acc:#ff7a3d;--accink:#17171a;--mark:#37b24d;--markink:#0b1a0e;--win:#fcc419}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:460px;margin:0 auto;padding:16px;position:relative}
h1{font-size:1.6rem;margin:8px 0 2px}.sub{color:var(--mut);margin:0 0 16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px;margin-bottom:12px}
input,select{width:100%;padding:11px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--ink);font:inherit;margin:4px 0 10px}
button{font:inherit;padding:11px 14px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--ink);cursor:pointer}
button.p{background:var(--acc);color:var(--accink);border-color:var(--acc);font-weight:600}
button:disabled{opacity:.45;cursor:default}
.row{display:flex;gap:8px}.row>*{flex:1}
.code{font:700 1.5rem ui-monospace,Menlo,monospace;letter-spacing:.18em;color:var(--acc)}
.bar{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px}
.grid{display:grid;gap:6px;margin:10px 0}
.cell{aspect-ratio:1;display:flex;align-items:center;justify-content:center;font-weight:700;border-radius:10px;border:2px solid var(--line);background:var(--bg);user-select:none}
.cell.m{background:var(--mark);color:var(--markink);border-color:var(--mark)}
.cell.w{border-color:var(--win);box-shadow:0 0 0 2px var(--win)}
.cell.s{border-color:var(--acc);background:var(--card)}
.cell.t{cursor:pointer}
.big{font-size:3.2rem;font-weight:800;text-align:center;color:var(--acc);line-height:1}
.chips{display:flex;flex-wrap:wrap;gap:5px;margin-top:8px}
.chip{background:var(--bg);border:1px solid var(--line);border-radius:999px;padding:1px 9px;font-size:.85rem}
.pl{display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--line)}.pl:last-child{border:0}
.win{background:var(--win);color:#1d1d1b;border-radius:12px;padding:12px;text-align:center;font-weight:700;margin-bottom:12px}
.win .place{display:block;font-size:.95rem;font-weight:600}
.err{color:var(--acc);min-height:1.3em;margin:4px 0}.mut{color:var(--mut);font-size:.9rem}
.toast-wrap{position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:999;display:flex;flex-direction:column;gap:8px;align-items:center;pointer-events:none;max-width:92vw}
.toast{background:var(--ink);color:var(--bg);padding:9px 16px;border-radius:999px;font-weight:600;font-size:.88rem;box-shadow:0 4px 18px rgba(0,0,0,.25);opacity:0;transform:translateY(-10px);animation:toastIn .25s ease forwards,toastOut .4s ease 2.6s forwards;white-space:nowrap}
@keyframes toastIn{to{opacity:1;transform:translateY(0)}}
@keyframes toastOut{to{opacity:0;transform:translateY(-10px)}}
</style>
</head>
<body>
<main>
<div id="toastWrap" class="toast-wrap"></div>
<h1>Number Bingo</h1>
<p class="sub" id="subline">2 to 10 players · 5×5 board · numbers 1 to 25</p>
<div id="home" class="card">
  <label>Your name<input id="nm" maxlength="14" placeholder="e.g. Aman"></label>
  <button class="p" id="mk" style="width:100%">Create room</button>
  <p class="mut" style="text-align:center;margin:12px 0 4px">or join a friend's room</p>
  <div class="row"><input id="cd" maxlength="5" placeholder="Room code" style="text-transform:uppercase;margin:0"><button id="jn">Join</button></div>
  <div class="err" id="msg"></div>
</div>
<div id="exitBtn" class="card" hidden style="position:fixed;top:14px;left:14px;z-index:1000;padding:8px 12px;max-width:200px"><button data-a="leave" style="width:100%">⬅ Exit Room</button></div>
<div id="game" hidden></div>
</main>
<script>
const $=s=>document.querySelector(s);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const linesCache={};
function linesFor(size){
  if(linesCache[size])return linesCache[size];
  const L=[];
  for(let i=0;i<size;i++){L.push(Array.from({length:size},(_,j)=>i*size+j),Array.from({length:size},(_,j)=>j*size+i))}
  L.push(Array.from({length:size},(_,j)=>j*size+j),Array.from({length:size},(_,j)=>j*size+(size-1-j)));
  return linesCache[size]=L;
}
const done=(b,c,size)=>linesFor(size).filter(l=>l.every(i=>c.includes(b[i])));
let S=null,pid,code,sel=null,needSel=null,sizeSel=null,knownIds=null;
try{pid=sessionStorage.getItem('bp');code=sessionStorage.getItem('bc')}catch(e){}
if(!pid){pid=Math.random().toString(36).slice(2,12);try{sessionStorage.setItem('bp',pid)}catch(e){}}
const say=t=>{$('#msg').textContent=t};
function toast(msg){
  const w=$('#toastWrap');if(!w)return;
  const d=document.createElement('div');d.className='toast';d.textContent='👋 '+msg;
  w.appendChild(d);setTimeout(()=>d.remove(),3000);
}
async function post(b){
  try{const r=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...b,code,pid,name:$('#nm')?$('#nm').value:''})});return await r.json()}
  catch(e){return{error:'Network error'}}
}
async function start(action){
  const nm=$('#nm').value.trim();if(!nm){say('Enter your name first.');return}
  if(action==='join')code=$('#cd').value.trim().toUpperCase();
  const r=await post({action});
  if(r.error){say(r.error);return}
  code=r.code;try{sessionStorage.setItem('bc',code)}catch(e){}
  connect();
}
$('#mk').onclick=()=>start('create');
$('#jn').onclick=()=>start('join');
function connect(){
  $('#home').hidden=true;$('#game').hidden=false;
  const es=new EventSource('/events?code='+code+'&pid='+pid);
  es.onmessage=e=>{
    const ns=JSON.parse(e.data);
    // Requirement: announce newly-joined players with a popup toast.
    if(knownIds){
      for(const p of ns.players) if(!knownIds.has(p.id) && p.id!==pid) toast(esc(p.name)+' joined the room!');
    }
    knownIds=new Set(ns.players.map(p=>p.id));
    S=ns;render();
  };
  es.onerror=()=>{if(es.readyState===2){es.close();try{sessionStorage.removeItem('bc')}catch(x){}location.reload()}};
}
// Re-joining on reload/refresh (and after a server restart, thanks to the
// server-side room database) keeps you in the same room automatically.
if(code){fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'join',code,pid,name:''})}).then(r=>r.json()).then(r=>{if(r.ok)connect();else{code=null;try{sessionStorage.removeItem('bc')}catch(e){}}})}
function render(){
  const size=S.size||5,c=S.called,lobby=S.status==='lobby',fin=S.status==='finished',host=S.host===pid;
  const me=S.players.find(p=>p.id===pid),ids=S.players.slice().sort((a,b)=>a.name.localeCompare(b.name));
  const mine=done(S.board,c,size),wc=new Set(mine.flat());
  const turnId=S.order[S.turn],myTurn=S.status==='playing'&&turnId===pid;
  $('#subline').textContent=`2 to 10 players · ${size}×${size} board · numbers 1 to ${size*size}`;
  // Show exit button when in a room
  $('#exitBtn').hidden = false;
  let h=`<div class="bar"><span>Room <span class="code">${esc(S.code)}</span></span><span class="mut">${esc(me.name)}${host?' · host':''}</span></div>`;
  if(fin)h+=`<div class="win">🎉 We have a winner!<span class="place">${S.winners.map((w,i)=>(i===0?'🏆 ':(i+1)+'. ')+esc(w)).join(' &nbsp;·&nbsp; ')}</span></div>`;
  if(!lobby){
    const last=c[c.length-1];
    if(!fin){const tp=S.players.find(p=>p.id===turnId);h+=`<div class="${myTurn?'win':'card'}" style="text-align:center;font-weight:700">${myTurn?'Your turn! Tap a number on your board':'Waiting for '+esc(tp?tp.name:'…')+' to pick'}</div>`}
    h+=`<div class="card"><div class="mut" style="text-align:center">Last number called</div><div class="big">${last??'–'}</div><div class="chips">${c.map(n=>`<span class="chip">${n}</span>`).join('')}</div></div>`;
  }
  const cellFont=Math.max(0.55,1.35*5/size);
  h+=`<div class="card"><div class="bar" style="margin:0"><b>Your board</b><span class="mut">${lobby?'Tap two squares to swap':mine.length+' / '+S.need+' line'+(S.need>1?'s':'')}</span></div><div class="grid" style="grid-template-columns:repeat(${size},1fr)">`+
    S.board.map((n,i)=>`<div class="cell ${lobby||(myTurn&&!c.includes(n))?'t':''} ${c.includes(n)?'m':''} ${wc.has(i)?'w':''} ${sel===i?'s':''}" style="font-size:${cellFont}rem" data-a="cell" data-i="${i}">${n}</div>`).join('')+`</div>`;
  if(lobby)h+=`<button data-a="shuffle" style="width:100%">🔀 Shuffle my board</button><p class="mut" style="margin:8px 0 0">Boards lock when the host starts the game.</p>`;
  h+=`</div>`;
  const ns=needSel||S.need,sz=sizeSel||size;
  if(host&&lobby){
    const sizeOpts=[5,6,7,8,9,10].map(v=>`<option value="${v}" ${sz==v?'selected':''}>${v}×${v}</option>`).join('');
    // Lines needed to win: 1 to 10, default 5
    h+=`<div class="card"><label class="mut">Grid size<select id="size">${sizeOpts}</select></label>`+
      `<label class="mut">Lines needed to win<select id="need">${[1,2,3,4,5,6,7,8,9,10].map(v=>`<option value="${v}" ${ns==v?'selected':''}>${v} ${v===1?'line':'lines'}${v===5?' (default)':''}</option>`).join('')}</select></label>`+
      `<button class="p" data-a="start" style="width:100%" ${ids.length<2?'disabled':''}>${ids.length<2?'Waiting for 2+ players':'Start game'}</button></div>`;
  }
  else if(lobby)h+=`<p class="mut" style="text-align:center">Waiting for the host to start…</p>`;
  if(host&&fin)h+=`<button class="p" data-a="again" style="width:100%;margin-bottom:12px">Play again</button>`;
  // Players list: show only names, not individual line counts. Show "Lines to win: X" once.
  h+=`<div class="card"><b>Players (${ids.length}/10) · Lines to win: ${S.need}</b>`+ids.map(p=>`<div class="pl"><span>${esc(p.name)}${p.id===S.host?' 👑':''}${p.id===pid?' (you)':''}${S.status==='playing'&&p.id===turnId?' ▶':''}</span></div>`).join('')+`</div>`;
  $('#game').innerHTML=h;
}
$('#game').addEventListener('change',e=>{
  if(e.target.id==='need')needSel=+e.target.value;
  if(e.target.id==='size'){sizeSel=+e.target.value;post({action:'size',size:sizeSel});}
});
$('#game').addEventListener('click',async e=>{
  const el=e.target.closest('[data-a]');if(!el||!S)return;
  const a=el.dataset.a,i=+el.dataset.i;
  if(a==='cell'&&S.status==='lobby'){
    if(sel===null){sel=i;render();return}
    const from=sel;sel=null;await post({action:'swap',a:from,b:i});
  }else if(a==='cell'&&S.status==='playing'){await post({action:'pick',n:S.board[i]})}
  else if(a==='shuffle'){sel=null;await post({action:'shuffle'})}
  else if(a==='start'){await post({action:'start',need:needSel||S.need})}
  else if(a==='again'){await post({action:'again'})}
  else if(a==='leave'){
    const r=await post({action:'leave'});
    if(r.left){code=null;try{sessionStorage.removeItem('bc')}catch(e){}location.reload()}
  }
});
</script>
</body>
</html>
PAGE*/
