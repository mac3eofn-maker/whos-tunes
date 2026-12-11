const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.static(__dirname + '/public'));

const rooms = {};
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
// Wacky avatars: a random mix of skin color, eyes (0-5), eyebrows (0-5), mouth (0-6) and background.
// The pages draw them as little SVG faces.
const SKINS = ['#ffdbb4', '#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#5c3a21', '#a8e6a1', '#9ad0ff', '#f4a6d7', '#d0b3ff'];
const BGS = ['#ff4d6d', '#ffb703', '#06d6a0', '#4cc9f0', '#9b5de5', '#f15bb5', '#fb8500', '#80ed99', '#3a86ff', '#e5383b'];
const pick = a => a[Math.floor(Math.random() * a.length)];
const rnd = n => Math.floor(Math.random() * n);
// Avatar sent from a phone: only accept simple, safe values.
function cleanAvatar(a) {
  if (!a || typeof a !== 'object') return null;
  const hex = v => /^#[0-9a-fA-F]{6}$/.test(String(v)) ? String(v) : null;
  const num = (v, n) => Math.max(0, Math.min(n - 1, parseInt(v, 10) || 0));
  return { skin: hex(a.skin) || SKINS[0], bg: hex(a.bg) || pick(BGS), eyes: num(a.eyes, 6), brows: num(a.brows, 6), mouth: num(a.mouth, 7), hair: num(a.hair, 11) };
}
function makeAvatar(r) {
  let a, tries = 0;
  do {
    a = { skin: pick(SKINS), eyes: rnd(6), brows: rnd(6), mouth: rnd(7), hair: rnd(11), bg: pick(BGS) };
    tries++;
  } while (tries < 50 && Object.values(r.players).some(p => p.avatar &&
    p.avatar.eyes === a.eyes && p.avatar.brows === a.brows && p.avatar.mouth === a.mouth && p.avatar.skin === a.skin));
  return a;
}
function newCode() {
  let c;
  do { c = Array.from({ length: 4 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join(''); } while (rooms[c]);
  return c;
}
function ytId(u) {
  const m = String(u).match(/(?:v=|youtu\.be\/|embed\/|shorts\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}
// Asks YouTube about a video. status: 'ok' = fine, 'embed' = embedding blocked, 'missing' = private/deleted.
// Also returns the video's title (used to catch duplicate songs).
// If YouTube can't be reached we let it through so the game never gets stuck.
async function checkVideo(id) {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 4000);
    const res = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id), { signal: ctl.signal });
    clearTimeout(t);
    if (res.status === 401 || res.status === 403) return { status: 'embed', title: null };
    if (res.status === 404) return { status: 'missing', title: null };
    let title = null;
    try { title = (await res.json()).title; } catch (e) {}
    return { status: 'ok', title };
  } catch (e) { return { status: 'ok', title: null }; }
}
// Duplicate detection: compare video titles with the junk words removed
// ("(Official Video)", "[HD]", "ft. ...", etc.).
const NOISE = new Set(['official', 'video', 'music', 'audio', 'lyrics', 'lyric', 'hd', 'hq', '4k', 'remastered', 'remaster',
  'visualizer', 'explicit', 'clean', 'version', 'the', 'a', 'an', 'feat', 'ft', 'featuring', 'with', 'and', 'of', 'topic', 'vevo', 'mv']);
function titleTokens(t) {
  return String(t || '').toLowerCase()
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/).filter(w => w && !NOISE.has(w));
}
function similarTitles(a, b) {
  if (!a.length || !b.length) return false;
  const A = new Set(a), B = new Set(b);
  const inter = [...A].filter(x => B.has(x)).length;
  const union = new Set([...A, ...B]).size;
  if (A.size === 1 || B.size === 1) return inter === A.size && inter === B.size;
  if (inter / union >= 0.75) return true;
  const small = A.size <= B.size ? A : B;
  return small.size >= 3 && inter === small.size;
}
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const online = r => Object.values(r.players).filter(p => p.socketId);

function stateFor(r, kind, pid) {
  const s = {
    code: r.code, phase: r.phase, round: r.round, endsAt: r.endsAt,
    settings: r.settings, wheels: r.wheels, results: r.results,
    songIndex: r.songIndex, songTotal: r.songTotal,
    players: Object.values(r.players).map(p => ({
      id: p.id, name: p.name, drinks: p.drinks, roundDrinks: p.roundDrinks || 0, avatar: p.avatar,
      pickable: r.pool.includes(p.id), submitted: !!r.songs[p.id], online: !!p.socketId
    }))
  };
  const cur = r.current;
  const playing = r.phase === 'guess' || r.phase === 'discuss';
  if (kind === 'host') {
    if (cur && playing) {
      s.vid = cur.vid;
      s.votes = cur.votes;
      s.voted = Object.keys(cur.votes).filter(id => id !== cur.owner).length;
      s.voterTotal = online(r).filter(p => p.id !== cur.owner).length;
    }
  } else {
    s.me = { id: pid, submitted: !!r.songs[pid], vote: cur && playing ? cur.votes[pid] : null, isOwner: !!cur && playing && cur.owner === pid };
  }
  if (r.phase === 'reveal') s.reveal = r.reveal;
  if (r.phase === 'roundEnd' && r.final) {
    s.final = { owner: r.final.owner, ownerName: r.final.ownerName };
    if (kind === 'host') s.final.vid = r.final.vid;
    s.finalPlaying = r.finalPlaying;
  }
  return s;
}
function send(r) {
  if (r.hostSocket) io.to(r.hostSocket).emit('state', stateFor(r, 'host'));
  for (const p of Object.values(r.players)) if (p.socketId) io.to(p.socketId).emit('state', stateFor(r, 'player', p.id));
}
function setPhase(r, phase, secs) {
  clearTimeout(r.timer);
  r.phase = phase;
  r.endsAt = secs ? Date.now() + secs * 1000 : null;
  send(r);
}
function startRound(r) {
  r.round++;
  r.songs = {}; r.queue = []; r.current = null; r.songIndex = 0; r.songTotal = 0; r.reveal = null;
  r.final = null; r.finalPlaying = false; r.titles = {};
  Object.values(r.players).forEach(p => { p.roundDrinks = 0; });
  r.pool = online(r).map(p => p.id);
  r.results = r.wheels.filter(w => w.options.length).map(w => {
    const i = Math.floor(Math.random() * w.options.length);
    return { name: w.name, options: w.options, index: i, value: w.options[i] };
  });
  setPhase(r, 'spin', 8);
  r.timer = setTimeout(() => setPhase(r, 'submit'), 8000);
}
function startPlaying(r) {
  if (r.phase !== 'submit') return;
  const ids = Object.keys(r.songs);
  if (ids.length < 2) return;
  r.queue = shuffle(ids.slice());
  r.songTotal = r.queue.length;
  r.songIndex = 0;
  r.pool = ids.slice();
  nextSong(r);
}
// Only one song left = only one possible person, so no guessing. Play their song for a bit
// while the round's drink stats show, then the host decides what happens next.
function finalSong(r) {
  const owner = r.queue.shift();
  r.songIndex++;
  r.current = null;
  r.final = { owner, ownerName: r.players[owner].name, vid: r.songs[owner] };
  r.finalPlaying = true;
  setPhase(r, 'roundEnd', 40);
  r.timer = setTimeout(() => { r.finalPlaying = false; r.endsAt = null; send(r); }, 40000);
}
function nextSong(r) {
  if (!r.queue.length) return setPhase(r, 'roundEnd');
  if (r.queue.length === 1) return finalSong(r);
  const owner = r.queue.shift();
  r.songIndex++;
  r.current = { owner, vid: r.songs[owner], votes: {} };
  setPhase(r, 'guess', r.settings.guessSecs);
  r.timer = setTimeout(() => toDiscuss(r), r.settings.guessSecs * 1000);
}
function toDiscuss(r) {
  if (r.phase !== 'guess') return;
  setPhase(r, 'discuss', r.settings.discussSecs);
  r.timer = setTimeout(() => reveal(r), r.settings.discussSecs * 1000);
}
// Everyone except the song's owner has voted -> go straight to discussion.
// The owner (the "ghost") is not required to vote.
function checkAllVoted(r) {
  if (r.phase !== 'guess' || !r.current) return false;
  const voters = online(r).filter(p => p.id !== r.current.owner);
  if (voters.length && voters.every(p => r.current.votes[p.id])) { toDiscuss(r); return true; }
  return false;
}
function reveal(r) {
  if (r.phase !== 'guess' && r.phase !== 'discuss') return;
  clearTimeout(r.timer);
  const cur = r.current, owner = cur.owner;
  const delta = {};
  let correct = 0;
  for (const p of online(r)) {
    if (p.id === owner) continue;
    if (cur.votes[p.id] === owner) correct++;
    else delta[p.id] = 1;
  }
  delta[owner] = correct;
  for (const id in delta) if (r.players[id]) {
    r.players[id].drinks += delta[id];
    r.players[id].roundDrinks = (r.players[id].roundDrinks || 0) + delta[id];
  }
  // How long the TV's slow reveal takes, so phones can show their result at the same moment.
  const rowCount = Object.keys(r.players).filter(id => id !== owner && (id in cur.votes || id in delta)).length + (owner in cur.votes ? 1 : 0);
  const revealMs = rowCount * 800 + 900 + 4300 + 300;
  r.reveal = { owner, ownerName: r.players[owner].name, vid: cur.vid, votes: cur.votes, correct, delta, revealMs };
  r.pool = r.pool.filter(id => id !== owner);
  setPhase(r, 'reveal');
}

io.on('connection', socket => {
  let room = null, pid = null, isHost = false;

  function createRoom() {
    const r = {
      code: newCode(), hostSocket: socket.id, players: {}, phase: 'lobby', round: 0, endsAt: null,
      settings: { guessSecs: 45, discussSecs: 60 },
      wheels: [
        { name: 'Genre', options: ['Rap', 'R&B', 'Rock', 'Pop', 'Country', 'Dance'] },
        { name: 'Decade', options: ['1980s', '1990s', '2000s', '2010s', '2020s'] }
      ],
      results: [], songs: {}, titles: {}, queue: [], pool: [], current: null, songIndex: 0, songTotal: 0, reveal: null
    };
    rooms[r.code] = r; room = r; isHost = true; send(r);
  }
  socket.on('host:create', createRoom);
  socket.on('host:rejoin', code => {
    const r = rooms[code];
    if (!r) return createRoom();
    r.hostSocket = socket.id; room = r; isHost = true; send(r);
  });

  const hostOnly = fn => (...a) => { if (isHost && room) fn(...a); };

  socket.on('host:config', hostOnly(cfg => {
    if (room.phase !== 'lobby') return;
    if (Array.isArray(cfg.wheels)) {
      room.wheels = cfg.wheels.slice(0, 5).map(w => ({
        name: String(w.name || 'Wheel').slice(0, 30),
        options: (w.options || []).map(o => String(o).trim().slice(0, 40)).filter(Boolean).slice(0, 30)
      }));
    }
    if (cfg.settings) {
      room.settings.guessSecs = Math.max(10, Math.min(300, +cfg.settings.guessSecs || 45));
      room.settings.discussSecs = Math.max(5, Math.min(600, +cfg.settings.discussSecs || 60));
    }
  }));
  socket.on('host:start', hostOnly(() => {
    if ((room.phase === 'lobby' || room.phase === 'roundEnd') && online(room).length >= 2) startRound(room);
  }));
  socket.on('host:begin', hostOnly(() => startPlaying(room)));
  socket.on('host:skip', hostOnly(() => {
    if (room.phase === 'guess') toDiscuss(room);
    else if (room.phase === 'discuss') reveal(room);
  }));
  socket.on('host:next', hostOnly(() => { if (room.phase === 'reveal') nextSong(room); }));
  socket.on('host:lobby', hostOnly(() => { if (room.phase === 'roundEnd') setPhase(room, 'lobby'); }));

  socket.on('player:join', ({ code, name, pid: clientPid, avatar }) => {
    const r = rooms[String(code || '').toUpperCase().trim()];
    if (!r) return socket.emit('err', 'Room not found');
    let p = clientPid && r.players[clientPid];
    if (!p) {
      if (r.phase !== 'lobby' && r.phase !== 'roundEnd') return socket.emit('err', 'Game already started');
      name = String(name || '').trim().slice(0, 16);
      if (!name) return socket.emit('err', 'Enter a name');
      if (Object.values(r.players).some(x => x.name.toLowerCase() === name.toLowerCase())) return socket.emit('err', 'Name taken');
      p = {
        id: Math.random().toString(36).slice(2, 10), name, drinks: 0, roundDrinks: 0,
        avatar: cleanAvatar(avatar) || makeAvatar(r)
      };
      r.players[p.id] = p;
    }
    p.socketId = socket.id; room = r; pid = p.id;
    socket.emit('joined', { pid: p.id, code: r.code });
    send(r);
  });
  socket.on('player:song', async url => {
    if (!room || !pid || room.phase !== 'submit') return;
    const id = ytId(url);
    if (!id) return socket.emit('err', "That doesn't look like a YouTube link");
    const r = room;
    const chk = await checkVideo(id);
    if (r.phase !== 'submit') return;
    if (chk.status === 'embed') return socket.emit('err', "That video can't be played in the game. Try a lyric video or audio version instead.");
    if (chk.status === 'missing') return socket.emit('err', "That video is private or doesn't exist. Pick another one.");
    const toks = titleTokens(chk.title);
    for (const other of Object.keys(r.songs)) {
      if (other === pid) continue;
      if (r.songs[other] === id || similarTitles(toks, r.titles[other] || [])) {
        return socket.emit('err', 'Someone already picked that song. Pick a different one!');
      }
    }
    r.titles[pid] = toks;
    r.songs[pid] = id;
    if (online(r).every(p => r.songs[p.id])) return startPlaying(r);
    send(r);
  });
  socket.on('player:vote', target => {
    if (!room || !pid) return;
    if (room.phase !== 'guess' && room.phase !== 'discuss') return;
    if (target === pid || !room.pool.includes(target)) return;
    room.current.votes[pid] = target;
    if (!checkAllVoted(room)) send(room);
  });
  socket.on('disconnect', () => {
    if (room && pid && room.players[pid] && room.players[pid].socketId === socket.id) {
      room.players[pid].socketId = null;
      if (!checkAllVoted(room)) send(room);
    }
  });
});

server.listen(process.env.PORT || 3000, () => console.log('Running'));
