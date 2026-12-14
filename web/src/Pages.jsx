// Openbare pagina's: agenda, aanmelden en de persoonlijke pagina van een deelnemer.
import { useEffect, useState } from 'react';
import { api } from './api.js';
import { Shell } from './Shell.jsx';

export const fmtDate = (ms) =>
  new Date(ms).toLocaleString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
export const euro = (cents) => (cents ? '€ ' + (cents / 100).toFixed(2).replace('.', ',') : 'Gratis');

function Page({ brand, children }) {
  return (
    <div className="page">
      <header className="page-head">
        {brand.logo ? <img className="logo" src={brand.logo} alt="" /> : null}
        <a href="/agenda" className="brand-name">{brand.name}</a>
      </header>
      <main className="page-body">{children}</main>
    </div>
  );
}

export function AgendaPage({ brand }) {
  const [list, setList] = useState(null);
  useEffect(() => {
    api('/api/webinars').then((r) => setList(r.webinars)).catch(() => setList([]));
  }, []);
  return (
    <Page brand={brand}>
      <h1>Agenda</h1>
      {!list && <p className="muted">Laden…</p>}
      {list?.length === 0 && <p className="muted">Er staan op dit moment geen webinars gepland.</p>}
      {list?.map((w) => (
        <article key={w.id} className="event">
          <div className="event-date">{fmtDate(w.starts_at)}</div>
          <h2>{w.title}</h2>
          {w.description && <p className="desc">{w.description}</p>}
          <div className="event-foot">
            <span>{euro(w.price_cents)} · {w.duration_min} min{w.seats_left !== null && ` · nog ${w.seats_left} plekken`}</span>
            {w.seats_left === 0 ? <span className="muted">Vol</span> : <a className="btn" href={`/aanmelden/${w.id}`}>Aanmelden</a>}
          </div>
        </article>
      ))}
    </Page>
  );
}

export function RegisterPage({ brand, id }) {
  const [w, setW] = useState(null);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);

  useEffect(() => {
    api('/api/webinars/' + id).then((r) => setW(r.webinar)).catch((e) => setError(e.message));
  }, [id]);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api(`/api/webinars/${id}/register`, { method: 'POST', body: { name, email } });
      if (r.checkoutUrl) window.location.href = r.checkoutUrl;
      else setDone(r);
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }

  if (done) {
    return (
      <Shell brand={brand}>
        <h2>Je bent aangemeld! 🎉</h2>
        <p>{done.again ? 'Je was al aangemeld. We hebben de bevestiging nog een keer gestuurd.' : 'Je krijgt een bevestiging per e-mail met de link om deel te nemen.'}</p>
        <a className="btn" href={`/mijn/${done.token}`}>Naar mijn aanmelding</a>
      </Shell>
    );
  }

  return (
    <Page brand={brand}>
      {!w && !error && <p className="muted">Laden…</p>}
      {w && (
        <>
          <div className="event-date">{fmtDate(w.starts_at)}</div>
          <h1>{w.title}</h1>
          {w.description && <p className="desc">{w.description}</p>}
          <p><b>{euro(w.price_cents)}</b> · {w.duration_min} minuten{w.seats_left !== null && ` · nog ${w.seats_left} plekken`}</p>
          {w.seats_left === 0 ? (
            <p className="error">Dit webinar is vol.</p>
          ) : (
            <form className="form" onSubmit={submit}>
              <input placeholder="Je naam" value={name} onChange={(e) => setName(e.target.value)} />
              <input type="email" placeholder="Je e-mailadres" value={email} onChange={(e) => setEmail(e.target.value)} />
              <button type="submit" disabled={busy}>
                {w.price_cents ? `Aanmelden en betalen (${euro(w.price_cents)})` : 'Aanmelden'}
              </button>
              {w.price_cents > 0 && <p className="muted small">Je betaalt veilig met iDEAL via Mollie.</p>}
            </form>
          )}
        </>
      )}
      {error && <p className="error">{error}</p>}
    </Page>
  );
}

export function MyPage({ brand, token }) {
  const [r, setR] = useState(null);
  const [error, setError] = useState('');
  const justPaid = new URLSearchParams(window.location.search).has('betaald');

  useEffect(() => {
    let stop = false;
    let t;
    async function load() {
      try {
        const x = await api('/api/registration/' + token);
        if (stop) return;
        setR(x);
        // Wachten op de betaling, of op het moment dat je erin mag
        if (x.status === 'pending' || (x.status === 'confirmed' && !x.canJoin && !x.ended)) t = setTimeout(load, x.status === 'pending' ? 3000 : 30000);
      } catch (e) {
        setError(e.message);
      }
    }
    load();
    return () => { stop = true; clearTimeout(t); };
  }, [token]);

  if (error) return <Shell brand={brand}><p className="error">{error}</p></Shell>;
  if (!r) return <Shell brand={brand}><p className="muted">Laden…</p></Shell>;
  const w = r.webinar;

  return (
    <Shell brand={brand}>
      <h2>{w.title}</h2>
      <p>{fmtDate(w.starts_at)}</p>
      {r.status === 'pending' && (
        <>
          <div className="spinner" />
          <p>{justPaid ? 'We wachten op de bevestiging van je betaling…' : 'Je aanmelding is nog niet betaald.'}</p>
        </>
      )}
      {r.status === 'cancelled' && <p className="error">Deze aanmelding is geannuleerd of de betaling is niet gelukt. Je kunt je opnieuw aanmelden via de agenda.</p>}
      {r.status === 'confirmed' && (
        <>
          <p>Hoi {r.name}, je bent aangemeld. ✅</p>
          {r.canJoin && <a className="btn big" href={`/?t=${token}`}>Deelnemen aan het webinar</a>}
          {!r.canJoin && !r.ended && <p className="muted">Een half uur voor de start verschijnt hier de knop om deel te nemen. Je kunt deze pagina openlaten.</p>}
          {r.ended && (
            <>
              <p>Dit webinar is voorbij. Bedankt voor je deelname!</p>
              {r.replay_url ? <Replay url={r.replay_url} /> : <p className="muted">De opname is (nog) niet beschikbaar.</p>}
              {r.handouts_url && <p><a href={r.handouts_url} target="_blank" rel="noreferrer">📄 Handouts bekijken</a></p>}
            </>
          )}
        </>
      )}
    </Shell>
  );
}

// YouTube/Vimeo-link als speler tonen, anders als gewone link
function Replay({ url }) {
  let embed = null;
  try {
    const u = new URL(url);
    if (/youtube\.com$|youtu\.be$/.test(u.hostname.replace(/^www\./, ''))) {
      const id = u.hostname.includes('youtu.be') ? u.pathname.slice(1) : u.searchParams.get('v');
      if (id) embed = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}`;
    } else if (u.hostname.replace(/^www\./, '') === 'vimeo.com') {
      const id = u.pathname.split('/').filter(Boolean)[0];
      if (/^\d+$/.test(id || '')) embed = `https://player.vimeo.com/video/${id}`;
    }
  } catch { /* geen geldige link */ }
  if (!embed) return <p><a className="btn" href={url} target="_blank" rel="noreferrer">▶ Terugkijken</a></p>;
  return (
    <div className="replay">
      <iframe src={embed} title="Terugkijken" allow="fullscreen; picture-in-picture" allowFullScreen />
    </div>
  );
}
