// Webinar-server: geeft toegangssleutels uit, beheert de wachtkamer
// en regelt wie mag spreken. De video zelf loopt via LiveKit.
import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AccessToken, RoomServiceClient, TrackSource } from 'livekit-server-sdk';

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
const hostSessions = new Set();
const guests = new Map(); // id -> { id, name, status, token, at }
let waitingRoomOn = true;

const clean = (s, max = 60) => String(s ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, max);

async function makeToken({ identity, name, host }) {
  const at = new AccessToken(cfg.apiKey, cfg.apiSecret, {
    identity,
    name,
    ttl: '8h',
    metadata: JSON.stringify({ role: host ? 'host' : 'guest' }),
  });
  at.addGrant({
    room: cfg.room,
    roomJoin: true,
    roomAdmin: !!host,
    canSubscribe: true,
    canPublish: true,
    // Deelnemers mogen alleen hun camera aanzetten; microfoon pas als ze het woord krijgen
    canPublishSources: host ? undefined : [TrackSource.CAMERA],
    canPublishData: true,
  });
  return at.toJwt();
}

function requireHost(req, res, next) {
  const key = req.get('x-host-key');
  if (!key || !hostSessions.has(key)) return res.status(401).json({ error: 'Niet ingelogd als host' });
  next();
}

app.get('/api/config', (_req, res) => res.json({ brand: cfg.brand, livekitUrl: cfg.livekitUrl }));

// ---- host ----
app.post('/api/host/login', async (req, res) => {
  const pw = String(req.body?.password ?? '');
  const a = crypto.createHash('sha256').update(pw).digest();
  const b = crypto.createHash('sha256').update(cfg.hostPassword).digest();
  if (!crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: 'Onjuist wachtwoord' });
  const hostKey = crypto.randomBytes(24).toString('hex');
  hostSessions.add(hostKey);
  const name = clean(req.body?.name) || 'Host';
  res.json({ hostKey, token: await makeToken({ identity: 'host', name, host: true }), livekitUrl: cfg.livekitUrl });
});

app.get('/api/host/waiting', requireHost, (_req, res) => {
  res.json({
    waitingRoomOn,
    waiting: [...guests.values()].filter((g) => g.status === 'waiting').map(({ id, name, at }) => ({ id, name, at })),
  });
});

app.post('/api/host/waitingroom', requireHost, async (req, res) => {
  waitingRoomOn = !!req.body?.enabled;
  if (!waitingRoomOn) for (const g of guests.values()) if (g.status === 'waiting') await admit(g);
  res.json({ waitingRoomOn });
});

async function admit(g) {
  g.token = await makeToken({ identity: g.id, name: g.name, host: false });
  g.status = 'admitted';
}

app.post('/api/host/admit', requireHost, async (req, res) => {
  const ids = req.body?.all
    ? [...guests.values()].filter((g) => g.status === 'waiting').map((g) => g.id)
    : [req.body?.id];
  for (const id of ids) {
    const g = guests.get(id);
    if (g && g.status === 'waiting') await admit(g);
  }
  res.json({ ok: true });
});

app.post('/api/host/deny', requireHost, (req, res) => {
  const g = guests.get(req.body?.id);
  if (g) g.status = 'denied';
  res.json({ ok: true });
});

// Het woord geven of terugnemen: microfoon/camera aan- of uitzetten voor iemand.
app.post('/api/host/floor', requireHost, async (req, res) => {
  const identity = clean(req.body?.identity, 80);
  const allow = !!req.body?.allow;
  try {
    await rooms.updateParticipant(cfg.room, identity, undefined, {
      canSubscribe: true,
      canPublishData: true,
      canPublish: true,
      canPublishSources: allow
        ? [TrackSource.MICROPHONE, TrackSource.CAMERA, TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO]
        : [TrackSource.CAMERA],
    });
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: 'Kon rechten niet aanpassen: ' + e.message });
  }
});

app.post('/api/host/remove', requireHost, async (req, res) => {
  const identity = clean(req.body?.identity, 80);
  try {
    await rooms.removeParticipant(cfg.room, identity);
    const g = guests.get(identity);
    if (g) g.status = 'denied';
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// ---- deelnemers ----
app.post('/api/join', async (req, res) => {
  const name = clean(req.body?.name);
  if (!name) return res.status(400).json({ error: 'Vul je naam in' });
  if (guests.size > 2000) return res.status(429).json({ error: 'Het webinar is vol' });
  const id = 'g-' + crypto.randomBytes(8).toString('hex');
  const g = { id, name, status: 'waiting', token: null, at: Date.now() };
  guests.set(id, g);
  if (!waitingRoomOn) await admit(g);
  res.json({ id });
});

app.get('/api/join/:id', (req, res) => {
  const g = guests.get(req.params.id);
  if (!g) return res.status(404).json({ status: 'unknown' });
  res.json({ status: g.status, token: g.status === 'admitted' ? g.token : undefined, livekitUrl: cfg.livekitUrl });
});

// ---- website ----
const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web/dist');
app.use(express.static(dist));
app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));

app.listen(cfg.port, () => console.log(`Webinar-app draait op http://localhost:${cfg.port}`));
