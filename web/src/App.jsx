import { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';
import Room from './Room.jsx';
import { Shell } from './Shell.jsx';
import { AgendaPage, RegisterPage, MyPage } from './Pages.jsx';
import AdminPage from './Admin.jsx';

const path = () => window.location.pathname.replace(/\/+$/, '') || '/';
const isHostPage = () => path() === '/host';

export default function App() {
  const [config, setConfig] = useState(null);
  // host: { isHost, hostKey, token, livekitUrl, name }  |  deelnemer: { guestId }
  const [session, setSession] = useState(null);
  const [left, setLeft] = useState(false);
  const onLeave = useCallback(() => {
    sessionStorage.removeItem('guestId');
    setLeft(true);
  }, []);

  useEffect(() => {
    api('/api/config').then((c) => {
      setConfig(c);
      document.documentElement.style.setProperty('--brand', c.brand.color);
      document.title = c.brand.name;
    });
  }, []);

  if (!config) return <div className="center">Laden…</div>;

  if (left) {
    return (
      <Shell brand={config.brand}>
        <h2>Bedankt voor je deelname!</h2>
        <p>Je hebt het webinar verlaten.</p>
        <button onClick={() => { setLeft(false); setSession(null); }}>Opnieuw deelnemen</button>
      </Shell>
    );
  }

  const p = path();
  if (p === '/agenda') return <AgendaPage brand={config.brand} />;
  if (p.startsWith('/aanmelden/')) return <RegisterPage brand={config.brand} id={p.split('/')[2]} />;
  if (p.startsWith('/mijn/')) return <MyPage brand={config.brand} token={p.split('/')[2]} />;
  if (p === '/beheer') return <AdminPage brand={config.brand} />;

  if (session?.isHost) return <HostSession session={session} brand={config.brand} onLeave={onLeave} />;
  if (session?.guestId) return <GuestSession guestId={session.guestId} brand={config.brand} onLeave={onLeave} />;

  return isHostPage() ? (
    <HostLogin brand={config.brand} onDone={setSession} />
  ) : (
    <GuestJoin brand={config.brand} onDone={setSession} />
  );
}


function HostLogin({ brand, onDone }) {
  const [name, setName] = useState(localStorage.getItem('hostName') || '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  async function submit(e) {
    e.preventDefault();
    setError('');
    try {
      const r = await api('/api/host/login', { method: 'POST', body: { name, password } });
      localStorage.setItem('hostName', name);
      onDone({ token: r.token, livekitUrl: r.livekitUrl, isHost: true, hostKey: r.hostKey, name: r.name });
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <Shell brand={brand}>
      <p>Inloggen als host</p>
      <form onSubmit={submit}>
        <input placeholder="Jouw naam" value={name} onChange={(e) => setName(e.target.value)} />
        <input type="password" placeholder="Wachtwoord" value={password} onChange={(e) => setPassword(e.target.value)} />
        <button type="submit">Start webinar</button>
        {error && <p className="error">{error}</p>}
      </form>
    </Shell>
  );
}

function GuestJoin({ brand, onDone }) {
  const regToken = new URLSearchParams(window.location.search).get('t') || '';
  const [name, setName] = useState(localStorage.getItem('guestName') || '');
  useEffect(() => {
    if (regToken) api('/api/registration/' + regToken).then((r) => setName(r.name)).catch(() => {});
  }, [regToken]);
  const [guestId, setGuestId] = useState(sessionStorage.getItem('guestId'));
  const [status, setStatus] = useState(guestId ? 'waiting' : 'form');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!guestId) return;
    let stop = false;
    async function poll() {
      try {
        const r = await api('/api/join/' + guestId);
        if (stop) return;
        if (r.status === 'admitted') {
          onDone({ guestId });
          return;
        }
        if (r.status === 'denied') {
          sessionStorage.removeItem('guestId');
          setStatus('denied');
          return;
        }
      } catch {
        // id onbekend (bijv. server herstart): opnieuw aanmelden
        sessionStorage.removeItem('guestId');
        setGuestId(null);
        setStatus('form');
        return;
      }
      setTimeout(poll, 2000);
    }
    poll();
    return () => { stop = true; };
  }, [guestId, onDone]);

  async function submit(e) {
    e.preventDefault();
    setError('');
    try {
      const r = await api('/api/join', { method: 'POST', body: { name, token: regToken } });
      localStorage.setItem('guestName', name);
      sessionStorage.setItem('guestId', r.id);
      setGuestId(r.id);
      setStatus('waiting');
    } catch (err) {
      setError(err.message);
    }
  }

  if (status === 'waiting') {
    return (
      <Shell brand={brand}>
        <div className="spinner" />
        <h2>Je bent in de wachtkamer</h2>
        <p>De host laat je zo binnen. Laat deze pagina open.</p>
      </Shell>
    );
  }
  if (status === 'denied') {
    return (
      <Shell brand={brand}>
        <h2>Geen toegang</h2>
        <p>De host heeft je niet toegelaten tot dit webinar.</p>
      </Shell>
    );
  }
  return (
    <Shell brand={brand}>
      <p>Welkom! Vul je naam in om deel te nemen.</p>
      <form onSubmit={submit}>
        <input placeholder="Jouw naam" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        <button type="submit">Deelnemen</button>
        {error && <p className="error">{error}</p>}
      </form>
    </Shell>
  );
}

// Host: hoofdzaal, of even op bezoek in een breakout room
function HostSession({ session, brand, onLeave }) {
  const [current, setCurrent] = useState({ room: 'main', label: null, token: session.token });

  async function visit(index) {
    const r = await api('/api/host/breakout/visit', {
      method: 'POST',
      body: { index, name: session.name },
      hostKey: session.hostKey,
    });
    setCurrent({ room: r.room, label: r.label, token: index == null ? session.token : r.token });
  }

  return (
    <Room
      key={current.room}
      token={current.token}
      livekitUrl={session.livekitUrl}
      role="host"
      hostKey={session.hostKey}
      brand={brand}
      breakout={current.label ? { label: current.label, visiting: true } : null}
      onVisit={visit}
      onLeave={onLeave}
    />
  );
}

// Deelnemer: vraagt regelmatig op in welke zaal hij hoort (hoofdzaal of groep)
function GuestSession({ guestId, brand, onLeave }) {
  const [info, setInfo] = useState(null);

  useEffect(() => {
    let stop = false;
    let t;
    async function poll() {
      try {
        const r = await api('/api/join/' + guestId);
        if (stop) return;
        if (r.status !== 'admitted') return onLeave();
        setInfo((prev) =>
          prev && prev.room === r.room && prev.token === r.token && prev.cohostKey === r.cohostKey &&
          JSON.stringify(prev.breakout) === JSON.stringify(r.breakout)
            ? prev
            : r,
        );
      } catch { /* even geen verbinding: opnieuw proberen */ }
      if (!stop) t = setTimeout(poll, 3000);
    }
    poll();
    return () => { stop = true; clearTimeout(t); };
  }, [guestId, onLeave]);

  if (!info) return <div className="center">Verbinden…</div>;
  return (
    <Room
      key={info.room + (info.cohostKey ? '-co' : '')}
      token={info.token}
      livekitUrl={info.livekitUrl}
      role={info.cohostKey ? 'cohost' : 'guest'}
      hostKey={info.cohostKey}
      brand={brand}
      breakout={info.breakout ? { ...info.breakout, label: info.roomLabel } : null}
      onLeave={onLeave}
    />
  );
}
