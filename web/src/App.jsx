import { useEffect, useState } from 'react';
import { api } from './api.js';
import Room from './Room.jsx';

const isHostPage = () => window.location.pathname.replace(/\/+$/, '') === '/host';

export default function App() {
  const [config, setConfig] = useState(null);
  const [session, setSession] = useState(null); // { token, livekitUrl, isHost, hostKey }
  const [left, setLeft] = useState(false);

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

  if (session) {
    return (
      <Room
        {...session}
        brand={config.brand}
        onLeave={() => {
          sessionStorage.removeItem('guestId');
          setLeft(true);
        }}
      />
    );
  }

  return isHostPage() ? (
    <HostLogin brand={config.brand} onDone={setSession} />
  ) : (
    <GuestJoin brand={config.brand} onDone={setSession} />
  );
}

function Shell({ brand, children }) {
  return (
    <div className="center">
      <div className="card">
        {brand.logo ? <img className="logo" src={brand.logo} alt="" /> : null}
        <h1 className="brand">{brand.name}</h1>
        {children}
      </div>
    </div>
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
      onDone({ token: r.token, livekitUrl: r.livekitUrl, isHost: true, hostKey: r.hostKey });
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
  const [name, setName] = useState(localStorage.getItem('guestName') || '');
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
          onDone({ token: r.token, livekitUrl: r.livekitUrl, isHost: false });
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
      const r = await api('/api/join', { method: 'POST', body: { name } });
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
