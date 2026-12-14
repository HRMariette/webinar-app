// Webinar-server: geeft toegangssleutels uit, beheert de wachtkamer
// en regelt wie mag spreken. De video zelf loopt via LiveKit.
import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AccessToken, RoomServiceClient, TrackSource } from 'livekit-server-sdk';
import { setupAgenda } from './agenda.js';

const env = (k, d) => process.env[k] ?? d;
const cfg = {
  port: Number(env('PORT', 3000)),
  livekitUrl: env('LIVEKIT_URL', 'ws://localhost:7880'), // adres voor de browser
  livekitApiUrl: env('LIVEKIT_API_URL', env('LIVEKIT_URL', 'ws://localhost:7880').replace(/^ws/, 'http')),
  apiKey: env('LIVEKIT_API_KEY', 'devkey'),
  apiSecret: env('LIVEKIT_API_SECRET', 'secret'),
  hostPassword: env('HOST_PASSWORD', 'welkom'),
  room: env('ROOM_NAME', 'webinar'),
  brand: {
    name: env('BRAND_NAME', 'Mijn Webinar'),
    color: env('BRAND_COLOR', '#7c3aed'),
    logo: env('BRAND_LOGO', ''),
  },
};

const rooms = new RoomServiceClient(cfg.livekitApiUrl, cfg.apiKey, cfg.apiSecret);
const app = express();
app.use(express.json({ limit: '20kb' }));

// ---- staat in het geheugen (per webinar is dat genoeg) ----
const hostSessions = new Map(); // sleutel -> { role: 'host' | 'cohost', identity }
const guests = new Map(); // id -> { id, name, status, at }
const cohosts = new Set(); // identities van co-hosts
let waitingRoomOn = true;
let breakout = null; // { rooms: [{ name, label, members: [] }], endsAt, message }

const clean = (s, max = 60) => String(s ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, max);
const ALL_SOURCES = [TrackSource.MICROPHONE, TrackSource.CAMERA, TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO];

// level: 'host' (alles + beheer), 'speaker' (mag praten), 'guest' (alleen camera)
async function makeToken({ identity, name, room = cfg.room, level = 'guest' }) {
  const at = new AccessToken(cfg.apiKey, cfg.apiSecret, {
    identity,
    name,
    ttl: '8h',
    metadata: JSON.stringify({ role: identity === 'host' ? 'host' : cohosts.has(identity) ? 'cohost' : 'guest' }),
  });
  at.addGrant({
    room,
    roomJoin: true,
    roomAdmin: level === 'host',
    canSubscribe: true,
    canPublish: true,
    canPublishSources: level === 'guest' ? [TrackSource.CAMERA] : ALL_SOURCES,
    canPublishData: true,
  });
  return at.toJwt();
}

function requireHost(req, res, next) {
  const s = hostSessions.get(req.get('x-host-key') || '');
  if (!s) return res.status(401).json({ error: 'Niet ingelogd als host' });
  req.mod = s;
  next();
}
const requireMainHost = (req, res, next) =>
  req.mod.role === 'host' ? next() : res.status(403).json({ error: 'Alleen de host kan dit' });

app.get('/api/config', (_req, res) => res.json({ brand: cfg.brand, livekitUrl: cfg.livekitUrl }));

const agenda = setupAgenda(app, { cfg, requireHost, requireMainHost });

// ---- host ----
app.post('/api/host/login', async (req, res) => {
  const pw = String(req.body?.password ?? '');
  const a = crypto.createHash('sha256').update(pw).digest();
  const b = crypto.createHash('sha256').update(cfg.hostPassword).digest();
  if (!crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: 'Onjuist wachtwoord' });
  const hostKey = crypto.randomBytes(24).toString('hex');
  hostSessions.set(hostKey, { role: 'host', identity: 'host' });
  const name = clean(req.body?.name) || 'Host';
  res.json({ hostKey, name, token: await makeToken({ identity: 'host', name, level: 'host' }), livekitUrl: cfg.livekitUrl });
});

app.get('/api/host/waiting', requireHost, (_req, res) => {
  res.json({
    waitingRoomOn,
    waiting: [...guests.values()].filter((g) => g.status === 'waiting').map(({ id, name, at, regId }) => ({ id, name, at, registered: !!regId })),
  });
});

app.post('/api/host/waitingroom', requireHost, (req, res) => {
  waitingRoomOn = !!req.body?.enabled;
  if (!waitingRoomOn) for (const g of guests.values()) if (g.status === 'waiting') g.status = 'admitted';
  res.json({ waitingRoomOn });
});

app.post('/api/host/admit', requireHost, (req, res) => {
  for (const g of guests.values()) {
    if (g.status === 'waiting' && (req.body?.all || g.id === req.body?.id)) g.status = 'admitted';
  }
  res.json({ ok: true });
});

app.post('/api/host/deny', requireHost, (req, res) => {
  const g = guests.get(req.body?.id);
  if (g) g.status = 'denied';
  res.json({ ok: true });
});

async function setPublish(identity, all) {
  await rooms.updateParticipant(cfg.room, identity, undefined, {
    canSubscribe: true,
    canPublishData: true,
    canPublish: true,
    canPublishSources: all ? ALL_SOURCES : [TrackSource.CAMERA],
  });
}

// Het woord geven of terugnemen: microfoon/scherm aan- of uitzetten voor iemand.
app.post('/api/host/floor', requireHost, async (req, res) => {
  const identity = clean(req.body?.identity, 80);
  try {
    await setPublish(identity, !!req.body?.allow || cohosts.has(identity));
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: 'Kon rechten niet aanpassen: ' + e.message });
  }
});

// Co-host maken of terugzetten naar deelnemer
app.post('/api/host/cohost', requireHost, requireMainHost, async (req, res) => {
  const identity = clean(req.body?.identity, 80);
  const allow = !!req.body?.allow;
  if (!guests.has(identity)) return res.status(404).json({ error: 'Deelnemer niet gevonden' });
  if (allow) cohosts.add(identity);
  else {
    cohosts.delete(identity);
    for (const [k, s] of hostSessions) if (s.identity === identity) hostSessions.delete(k);
  }
  try {
    await setPublish(identity, allow);
  } catch { /* niet in de hoofdzaal: rechten gelden bij terugkomst */ }
  res.json({ ok: true });
});

app.post('/api/host/remove', requireHost, async (req, res) => {
  const identity = clean(req.body?.identity, 80);
  const g = guests.get(identity);
  if (g) g.status = 'denied';
  cohosts.delete(identity);
  try {
    await rooms.removeParticipant(currentRoomOf(identity), identity);
  } catch { /* al weg */ }
  res.json({ ok: true });
});

// ---- breakout rooms ----
function checkBreakoutEnd() {
  if (breakout?.endsAt && Date.now() > breakout.endsAt) breakout = null;
}
function currentRoomOf(identity) {
  checkBreakoutEnd();
  const r = breakout?.rooms.find((x) => x.members.includes(identity));
  return r ? r.name : cfg.room;
}
const breakoutInfo = () => {
  checkBreakoutEnd();
  if (!breakout) return null;
  return {
    endsAt: breakout.endsAt,
    message: breakout.message,
    rooms: breakout.rooms.map((r) => ({
      label: r.label,
      members: r.members.map((id) => ({ identity: id, name: guests.get(id)?.name || id })),
    })),
  };
};

app.get('/api/host/breakout', requireHost, (_req, res) => res.json({ breakout: breakoutInfo() }));

app.post('/api/host/breakout/start', requireHost, (req, res) => {
  const list = Array.isArray(req.body?.rooms) ? req.body.rooms.slice(0, 50) : [];
  const seen = new Set();
  const roomsOut = list.map((r, i) => ({
    name: `${cfg.room}-groep-${i + 1}`,
    label: clean(r.label) || `Groep ${i + 1}`,
    members: (Array.isArray(r.members) ? r.members : [])
      .map((m) => clean(m, 80))
      .filter((m) => guests.has(m) && !seen.has(m) && seen.add(m)),
  }));
  if (!roomsOut.some((r) => r.members.length)) return res.status(400).json({ error: 'Er zit nog niemand in een groep' });
  const minutes = Number(req.body?.minutes) || 0;
  breakout = { rooms: roomsOut, endsAt: minutes > 0 ? Date.now() + minutes * 60000 : null, message: null };
  res.json({ breakout: breakoutInfo() });
});

app.post('/api/host/breakout/stop', requireHost, (_req, res) => {
  breakout = null;
  res.json({ ok: true });
});

app.post('/api/host/breakout/message', requireHost, (req, res) => {
  if (breakout) breakout.message = { text: clean(req.body?.text, 300), ts: Date.now() };
  res.json({ ok: true });
});

// Host of co-host stapt een groep binnen (index) of gaat terug naar de hoofdzaal (null)
app.post('/api/host/breakout/visit', requireHost, async (req, res) => {
  checkBreakoutEnd();
  const i = req.body?.index;
  const r = breakout && Number.isInteger(i) ? breakout.rooms[i] : null;
  const identity = req.mod.identity;
  const name = clean(req.body?.name) || (identity === 'host' ? 'Host' : guests.get(identity)?.name);
  res.json({
    room: r ? r.name : cfg.room,
    label: r ? r.label : null,
    token: await makeToken({ identity, name, room: r ? r.name : cfg.room, level: identity === 'host' || r ? 'host' : 'speaker' }),
  });
});

// ---- deelnemers ----
app.post('/api/join', (req, res) => {
  const name = clean(req.body?.name);
  if (!name) return res.status(400).json({ error: 'Vul je naam in' });
  if (guests.size > 2000) return res.status(429).json({ error: 'Het webinar is vol' });
  const id = 'g-' + crypto.randomBytes(8).toString('hex');
  const reg = agenda.findReg(req.body?.token);
  guests.set(id, {
    id,
    name,
    status: waitingRoomOn ? 'waiting' : 'admitted',
    at: Date.now(),
    regId: reg?.id,
    regWebinarId: reg?.webinar_id,
  });
  res.json({ id });
});

// Deelnemers vragen hier regelmatig op: mag ik erin, in welke zaal zit ik, ben ik co-host?
const tokenCache = new Map(); // id -> { key, token }
app.get('/api/join/:id', async (req, res) => {
  const g = guests.get(req.params.id);
  if (!g) return res.status(404).json({ status: 'unknown' });
  if (g.status !== 'admitted') return res.json({ status: g.status });
  try { agenda.trackPresence(g); } catch (e) { console.error('Aanwezigheid', e.message); }

  const room = currentRoomOf(g.id);
  const isCo = cohosts.has(g.id);
  const level = room !== cfg.room || isCo ? 'speaker' : 'guest';
  const key = `${room}|${level}`;
  let cached = tokenCache.get(g.id);
  if (!cached || cached.key !== key) {
    cached = { key, token: await makeToken({ identity: g.id, name: g.name, room, level }) };
    tokenCache.set(g.id, cached);
  }

  let cohostKey;
  if (isCo) {
    cohostKey = [...hostSessions].find(([, s]) => s.identity === g.id)?.[0];
    if (!cohostKey) {
      cohostKey = crypto.randomBytes(24).toString('hex');
      hostSessions.set(cohostKey, { role: 'cohost', identity: g.id });
    }
  }

  const r = breakout?.rooms.find((x) => x.name === room);
  res.json({
    status: 'admitted',
    room,
    roomLabel: r?.label || null,
    breakout: r ? { endsAt: breakout.endsAt, message: breakout.message } : null,
    token: cached.token,
    livekitUrl: cfg.livekitUrl,
    cohostKey,
  });
});

// ---- website ----
const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web/dist');
app.use(express.static(dist));
app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));

app.listen(cfg.port, () => console.log(`Webinar-app draait op http://localhost:${cfg.port}`));
