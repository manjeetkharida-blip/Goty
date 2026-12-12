const http = require('http');

let state = {
  username: 'MyBot',
  host: '',
  godMode: false,
  stage: 'Starting...',
  hp: null,
  food: null,
  xyz: 'loading...',
  hand: 'empty',
  effects: [],
  slotsUsed: 0,
  inventory: [],
  logs: []
};

function updateHudState(next) {
  state = { ...state, ...next, updatedAt: Date.now() };
}

const HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>MC Bot HUD</title>
<style>
  :root { color-scheme: dark; }
  body { margin:0; padding:14px; background:#000; color:#e6e6eb; font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:13px; }
  .wrap { max-width:560px; margin:0 auto; display:grid; gap:10px; }
  .card { background:#0b0b0f; border:1px solid #1e1e28; border-radius:8px; padding:12px; }
  .row { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px; }
  .title { font-size:15px; font-weight:700; color:#38bdf8; }
  .badge { background:#3b0764; color:#f0abfc; padding:2px 7px; border-radius:4px; font-size:11px; font-weight:700; }
  .dim { color:#71717a; }
  .green { color:#4ade80; }
  .red { color:#f87171; }
  .yellow { color:#facc15; }
  .mag { color:#e879f9; font-weight:700; }
  .label { font-size:11px; letter-spacing:.08em; text-transform:uppercase; margin-bottom:6px; }
  .grid { display:grid; grid-template-columns:1fr 1fr; gap:4px 12px; }
  .log { font-size:12px; line-height:1.5; color:#d4d4d8; word-break:break-word; }
</style>
</head>
<body>
<div class="wrap">
  <div class="card">
    <div class="row">
      <div><span class="title" id="user">MyBot</span> <span id="god"></span></div>
      <span class="dim" id="host"></span>
    </div>
    <div style="margin-top:8px">Stage: <span class="green" id="stage">...</span></div>
    <div style="margin-top:4px">
      <span class="red">HP:</span> <span id="hp">--</span>/20 &nbsp;
      <span class="yellow">Food:</span> <span id="food">--</span>/20 &nbsp;
      <span style="color:#38bdf8">XYZ:</span> <span id="xyz">--</span>
    </div>
    <div style="margin-top:4px">Hand: <span id="hand">empty</span></div>
  </div>

  <div class="card">
    <div class="label mag">Active Effects (<span id="ecount">0</span>)</div>
    <div id="effects" class="dim">None</div>
  </div>

  <div class="card">
    <div class="label" style="color:#38bdf8;font-weight:700">Inventory (<span id="slots">0</span>/36 slots)</div>
    <div id="inv" class="grid dim">Empty</div>
  </div>

  <div class="card">
    <div class="label dim">Recent Activity</div>
    <div id="logs" class="log"></div>
  </div>
</div>
<script>
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function refresh() {
  try {
    const r = await fetch('/api/state');
    const d = await r.json();
    document.getElementById('user').textContent = d.username;
    document.getElementById('host').textContent = d.host;
    document.getElementById('god').innerHTML = d.godMode ? '<span class="badge">GOD MODE</span>' : '';
    document.getElementById('stage').textContent = d.stage;
    document.getElementById('hp').textContent = d.hp ?? '--';
    document.getElementById('food').textContent = d.food ?? '--';
    document.getElementById('xyz').textContent = d.xyz;
    document.getElementById('hand').textContent = d.hand;
    document.getElementById('ecount').textContent = d.effects.length;
    document.getElementById('effects').innerHTML = d.effects.length
      ? d.effects.map((e) => '<div>• ' + esc(e.name) + ' <span class="yellow">Lvl ' + e.level + '</span> <span class="dim">[' + esc(e.duration) + ']</span></div>').join('')
      : '<span class="dim">None</span>';
    document.getElementById('slots').textContent = d.slotsUsed;
    document.getElementById('inv').innerHTML = d.inventory.length
      ? d.inventory.slice(0, 16).map(([n, c]) => '<div>' + esc(n) + ' <span class="dim">x' + c + '</span></div>').join('')
      : '<span class="dim">Empty</span>';
    document.getElementById('logs').innerHTML = d.logs.map((l) => '<div>' + esc(l) + '</div>').join('');
  } catch (_) {}
}
refresh();
setInterval(refresh, 2000);
</script>
</body>
</html>`;

let started = false;
function startHudServer(port = process.env.PORT || 3000) {
  if (started) return;
  started = true;
  http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('ok');
      return;
    }
    if (req.url === '/api/state') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(state));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(HTML);
  }).listen(port, '0.0.0.0', () => {
    console.log(`[HUD] Live dashboard listening on port ${port}`);
  });
}

module.exports = { startHudServer, updateHudState };
