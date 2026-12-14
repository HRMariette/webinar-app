// Agenda, aanmelden, betalen, mails, aanwezigheid en terugkijken.
import crypto from 'node:crypto';
import express from 'express';
import { db } from './db.js';
import { sendMail, mailEnabled, confirmationMail, reminderMail, thanksMail } from './mail.js';
import { paymentsEnabled, createPayment, getPayment } from './mollie.js';

const clean = (s, max = 200) => String(s ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, max);
const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const now = () => Date.now();

export function setupAgenda(app, { cfg, requireHost, requireMainHost }) {
  const publicUrl = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
  const link = (token) => `${publicUrl}/mijn/${token}`;
  const brand = { brand: cfg.brand.name, color: cfg.brand.color };

  const getWebinar = (id) => db.prepare('SELECT * FROM webinars WHERE id = ?').get(Number(id));
  const confirmedCount = (id) =>
    db.prepare("SELECT COUNT(*) AS n FROM registrations WHERE webinar_id = ? AND status = 'confirmed'").get(id).n;
  // Plaatsen die bezet zijn: bevestigd, plus wie nog aan het betalen is (max 30 min)
  const takenCount = (id) =>
    db.prepare("SELECT COUNT(*) AS n FROM registrations WHERE webinar_id = ? AND (status = 'confirmed' OR (status = 'pending' AND created_at > ?))")
      .get(id, now() - 30 * 60000).n;

  const publicWebinar = (w) => ({
    id: w.id,
    title: w.title,
    description: w.description,
    starts_at: w.starts_at,
    duration_min: w.duration_min,
    price_cents: w.price_cents,
    seats_left: w.capacity ? Math.max(0, w.capacity - takenCount(w.id)) : null,
  });

  // Het webinar dat nu bezig is (vanaf een uur ervoor tot twee uur erna)
  const liveWebinar = () =>
    db.prepare('SELECT * FROM webinars WHERE starts_at - 3600000 <= ? AND starts_at + duration_min * 60000 + 7200000 >= ? ORDER BY ABS(starts_at - ?) LIMIT 1')
      .get(now(), now(), now());

  async function confirm(reg) {
    db.prepare("UPDATE registrations SET status = 'confirmed' WHERE id = ?").run(reg.id);
    const webinar = getWebinar(reg.webinar_id);
    try {
      await sendMail({ to: reg.email, name: reg.name, ...confirmationMail({ ...brand, reg, webinar, link: link(reg.token) }) });
    } catch { /* staat in het logboek */ }
  }

  // ---------- openbaar ----------
  app.get('/api/webinars', (_req, res) => {
    const rows = db.prepare('SELECT * FROM webinars WHERE published = 1 AND starts_at + duration_min * 60000 > ? ORDER BY starts_at').all(now());
    res.json({ webinars: rows.map(publicWebinar), payments: paymentsEnabled() });
  });

  app.get('/api/webinars/:id', (req, res) => {
    const w = getWebinar(req.params.id);
    if (!w || !w.published) return res.status(404).json({ error: 'Webinar niet gevonden' });
    res.json({ webinar: publicWebinar(w) });
  });

  app.post('/api/webinars/:id/register', async (req, res) => {
    const w = getWebinar(req.params.id);
    if (!w || !w.published) return res.status(404).json({ error: 'Webinar niet gevonden' });
    if (w.starts_at + w.duration_min * 60000 < now()) return res.status(400).json({ error: 'Dit webinar is al voorbij' });
    const name = clean(req.body?.name, 80);
    const email = clean(req.body?.email, 200).toLowerCase();
    if (!name) return res.status(400).json({ error: 'Vul je naam in' });
    if (!isEmail(email)) return res.status(400).json({ error: 'Vul een geldig e-mailadres in' });

    const existing = db.prepare("SELECT * FROM registrations WHERE webinar_id = ? AND email = ? AND status = 'confirmed'").get(w.id, email);
    if (existing) {
      // Al aangemeld: stuur de mail nog een keer
      await confirm(existing);
      return res.json({ status: 'confirmed', token: existing.token, again: true });
    }
    if (w.capacity && takenCount(w.id) >= w.capacity) return res.status(400).json({ error: 'Helaas, dit webinar is vol' });

    const token = crypto.randomBytes(16).toString('hex');
    const info = db
      .prepare('INSERT INTO registrations (webinar_id, name, email, token, status, amount_cents, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(w.id, name, email, token, 'pending', w.price_cents, now());
    const reg = db.prepare('SELECT * FROM registrations WHERE id = ?').get(info.lastInsertRowid);

    if (!w.price_cents) {
      await confirm(reg);
      return res.json({ status: 'confirmed', token });
    }
    if (!paymentsEnabled()) return res.status(400).json({ error: 'Betalen is nog niet ingesteld' });
    try {
      const p = await createPayment({
        cents: w.price_cents,
        description: `${w.title} – ${name}`.slice(0, 250),
        redirectUrl: `${publicUrl}/mijn/${token}?betaald=1`,
        webhookUrl: `${publicUrl}/api/mollie/webhook`,
        metadata: { registration: reg.id },
      });
      db.prepare('UPDATE registrations SET payment_id = ? WHERE id = ?').run(p.id, reg.id);
      res.json({ status: 'pending', token, checkoutUrl: p._links?.checkout?.href });
    } catch (e) {
      db.prepare("UPDATE registrations SET status = 'cancelled' WHERE id = ?").run(reg.id);
      res.status(400).json({ error: e.message });
    }
  });

  // Mollie meldt hier dat een betaling is veranderd; wij vragen zelf de echte status op
  app.post('/api/mollie/webhook', express.urlencoded({ extended: false }), async (req, res) => {
    const id = clean(req.body?.id, 60);
    const reg = id && db.prepare('SELECT * FROM registrations WHERE payment_id = ?').get(id);
    if (!reg) return res.sendStatus(200);
    try {
      const p = await getPayment(id);
      if (p.status === 'paid' && reg.status !== 'confirmed') await confirm(reg);
      else if (['failed', 'canceled', 'expired'].includes(p.status) && reg.status === 'pending')
        db.prepare("UPDATE registrations SET status = 'cancelled' WHERE id = ?").run(reg.id);
    } catch (e) {
      console.error('Webhook', e.message);
    }
    res.sendStatus(200);
  });

  // Persoonlijke pagina van een deelnemer (link uit de mail)
  app.get('/api/registration/:token', async (req, res) => {
    let reg = db.prepare('SELECT * FROM registrations WHERE token = ?').get(clean(req.params.token, 64));
    if (!reg) return res.status(404).json({ error: 'Aanmelding niet gevonden' });
    // Net terug van betalen en de webhook was er nog niet? Zelf even kijken.
    if (reg.status === 'pending' && reg.payment_id && paymentsEnabled()) {
      try {
        const p = await getPayment(reg.payment_id);
        if (p.status === 'paid') { await confirm(reg); reg = { ...reg, status: 'confirmed' }; }
        else if (['failed', 'canceled', 'expired'].includes(p.status)) {
          db.prepare("UPDATE registrations SET status = 'cancelled' WHERE id = ?").run(reg.id);
          reg = { ...reg, status: 'cancelled' };
        }
      } catch { /* later nog eens */ }
    }
    const w = getWebinar(reg.webinar_id);
    const ended = w.starts_at + w.duration_min * 60000 < now();
    res.json({
      name: reg.name,
      status: reg.status,
      webinar: publicWebinar(w),
      canJoin: reg.status === 'confirmed' && w.starts_at - 30 * 60000 <= now() && !ended,
      ended,
      replay_url: reg.status === 'confirmed' && ended ? w.replay_url : '',
      handouts_url: reg.status === 'confirmed' && ended ? w.handouts_url : '',
    });
  });

  // ---------- aanwezigheid (aangeroepen vanuit de wachtkamer/zaal) ----------
  const findReg = (token) => (token ? db.prepare("SELECT * FROM registrations WHERE token = ? AND status = 'confirmed'").get(clean(token, 64)) : null);

  function trackPresence(g) {
    const t = now();
    if (!g.attId) {
      const live = liveWebinar();
      const info = db
        .prepare('INSERT INTO attendance (webinar_id, registration_id, guest_id, name, joined_at, last_seen) VALUES (?, ?, ?, ?, ?, ?)')
        .run(g.regWebinarId || live?.id || null, g.regId || null, g.id, g.name, t, t);
      g.attId = Number(info.lastInsertRowid);
      g.seenAt = t;
    } else if (t - (g.seenAt || 0) > 30000) {
      db.prepare('UPDATE attendance SET last_seen = ? WHERE id = ?').run(t, g.attId);
      g.seenAt = t;
    }
  }

  // ---------- beheer (alleen host) ----------
  const admin = express.Router();
  admin.use(requireHost, requireMainHost);

  admin.get('/status', (_req, res) => res.json({ mail: mailEnabled(), payments: paymentsEnabled(), publicUrl }));

  admin.get('/webinars', (_req, res) => {
    const rows = db.prepare('SELECT * FROM webinars ORDER BY starts_at DESC').all();
    res.json({ webinars: rows.map((w) => ({ ...w, registered: confirmedCount(w.id) })) });
  });

  const webinarFields = (b) => {
    const starts = Date.parse(b.starts_at);
    if (!clean(b.title)) throw new Error('Vul een titel in');
    if (!starts) throw new Error('Vul een datum en tijd in');
    return {
      title: clean(b.title, 200),
      description: clean(b.description, 5000),
      starts_at: starts,
      duration_min: Math.max(5, Math.min(600, Number(b.duration_min) || 60)),
      price_cents: Math.max(0, Math.round((Number(String(b.price ?? 0).replace(',', '.')) || 0) * 100)),
      capacity: Math.max(0, Number(b.capacity) || 0),
      replay_url: clean(b.replay_url, 500),
      handouts_url: clean(b.handouts_url, 500),
      published: b.published === false ? 0 : 1,
    };
  };

  admin.post('/webinars', (req, res) => {
    try {
      const f = webinarFields(req.body || {});
      const info = db
        .prepare('INSERT INTO webinars (title, description, starts_at, duration_min, price_cents, capacity, replay_url, handouts_url, published, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(f.title, f.description, f.starts_at, f.duration_min, f.price_cents, f.capacity, f.replay_url, f.handouts_url, f.published, now());
      res.json({ id: Number(info.lastInsertRowid) });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  admin.put('/webinars/:id', (req, res) => {
    try {
      const f = webinarFields(req.body || {});
      const old = getWebinar(req.params.id);
      if (!old) return res.status(404).json({ error: 'Niet gevonden' });
      db.prepare('UPDATE webinars SET title=?, description=?, starts_at=?, duration_min=?, price_cents=?, capacity=?, replay_url=?, handouts_url=?, published=? WHERE id=?')
        .run(f.title, f.description, f.starts_at, f.duration_min, f.price_cents, f.capacity, f.replay_url, f.handouts_url, f.published, old.id);
      // Tijd verschoven? Dan opnieuw herinneren
      if (old.starts_at !== f.starts_at) db.prepare('UPDATE registrations SET reminded_24 = 0, reminded_1 = 0 WHERE webinar_id = ?').run(old.id);
      res.json({ ok: true });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  admin.delete('/webinars/:id', (req, res) => {
    const id = Number(req.params.id);
    if (confirmedCount(id)) return res.status(400).json({ error: 'Er zijn al aanmeldingen. Zet het webinar liever op "niet zichtbaar".' });
    db.prepare('DELETE FROM registrations WHERE webinar_id = ?').run(id);
    db.prepare('DELETE FROM webinars WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  admin.get('/webinars/:id/registrations', (req, res) => {
    const rows = db
      .prepare("SELECT id, name, email, status, amount_cents, created_at, thanked, token FROM registrations WHERE webinar_id = ? AND status != 'cancelled' ORDER BY created_at")
      .all(Number(req.params.id));
    res.json({ registrations: rows.map((r) => ({ ...r, link: link(r.token), token: undefined })) });
  });

  admin.post('/webinars/:id/registrations', async (req, res) => {
    const w = getWebinar(req.params.id);
    const name = clean(req.body?.name, 80);
    const email = clean(req.body?.email, 200).toLowerCase();
    if (!w || !name || !isEmail(email)) return res.status(400).json({ error: 'Vul naam en e-mailadres in' });
    const token = crypto.randomBytes(16).toString('hex');
    const info = db
      .prepare('INSERT INTO registrations (webinar_id, name, email, token, status, amount_cents, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)')
      .run(w.id, name, email, token, 'pending', now());
    await confirm(db.prepare('SELECT * FROM registrations WHERE id = ?').get(info.lastInsertRowid));
    res.json({ ok: true });
  });

  admin.post('/registrations/:id/cancel', (req, res) => {
    db.prepare("UPDATE registrations SET status = 'cancelled' WHERE id = ?").run(Number(req.params.id));
    res.json({ ok: true });
  });

  admin.get('/webinars/:id/attendance', (req, res) => {
    const id = Number(req.params.id);
    const rows = db
      .prepare(`SELECT a.name, r.email, MIN(a.joined_at) AS joined_at, MAX(a.last_seen) AS last_seen,
                SUM(a.last_seen - a.joined_at) AS ms, a.registration_id
                FROM attendance a LEFT JOIN registrations r ON r.id = a.registration_id
                WHERE a.webinar_id = ? GROUP BY COALESCE(CAST(a.registration_id AS TEXT), a.guest_id) ORDER BY joined_at`)
      .all(id);
    const regs = db.prepare("SELECT id, name, email FROM registrations WHERE webinar_id = ? AND status = 'confirmed'").all(id);
    const came = new Set(rows.map((r) => r.registration_id).filter(Boolean));
    res.json({
      present: rows.map((r) => ({ name: r.name, email: r.email || '', joined_at: r.joined_at, minutes: Math.round((r.ms || 0) / 60000), registered: !!r.registration_id })),
      absent: regs.filter((r) => !came.has(r.id)).map((r) => ({ name: r.name, email: r.email })),
    });
  });

  admin.post('/webinars/:id/thanks', async (req, res) => {
    const w = getWebinar(req.params.id);
    if (!w) return res.status(404).json({ error: 'Niet gevonden' });
    if (!mailEnabled()) return res.json({ sent: 0, mail: false });
    const onlyPresent = req.body?.who === 'present';
    const text = clean(req.body?.text, 3000);
    let regs = db.prepare("SELECT * FROM registrations WHERE webinar_id = ? AND status = 'confirmed' AND thanked = 0").all(w.id);
    if (onlyPresent) {
      const came = new Set(db.prepare('SELECT DISTINCT registration_id AS id FROM attendance WHERE webinar_id = ?').all(w.id).map((r) => r.id));
      regs = regs.filter((r) => came.has(r.id));
    }
    let sent = 0;
    for (const reg of regs) {
      try {
        await sendMail({ to: reg.email, name: reg.name, ...thanksMail({ ...brand, reg, webinar: w, link: link(reg.token), text }) });
        db.prepare('UPDATE registrations SET thanked = 1 WHERE id = ?').run(reg.id);
        sent++;
      } catch { /* volgende */ }
    }
    res.json({ sent, mail: mailEnabled() });
  });

  app.use('/api/admin', admin);

  // ---------- herinneringen: elke minuut kijken ----------
  async function reminders() {
    const t = now();
    for (const [col, before, when] of [['reminded_24', 24 * 3600000, '24'], ['reminded_1', 3600000, '1']]) {
      const due = db
        .prepare(`SELECT r.*, w.starts_at AS w_start FROM registrations r JOIN webinars w ON w.id = r.webinar_id
                  WHERE r.status = 'confirmed' AND r.${col} = 0 AND w.starts_at - ? <= ? AND w.starts_at > ?`)
        .all(before, t, t);
      for (const reg of due) {
        db.prepare(`UPDATE registrations SET ${col} = 1 WHERE id = ?`).run(reg.id);
        // Wie zich pas kort van tevoren aanmeldt, heeft net de bevestiging gehad: geen dubbele mail
        if (reg.created_at > reg.w_start - before - 15 * 60000) continue;
        const webinar = getWebinar(reg.webinar_id);
        try {
          await sendMail({ to: reg.email, name: reg.name, ...reminderMail({ ...brand, reg, webinar, link: link(reg.token), when }) });
        } catch { /* in logboek */ }
      }
    }
  }
  setInterval(() => reminders().catch((e) => console.error('Herinneringen', e.message)), 60000);

  return { findReg, trackPresence };
}
