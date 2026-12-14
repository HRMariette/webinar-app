// Beheer: webinars plannen, aanmeldingen, aanwezigheid en bedankmail.
import { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';
import { Shell } from './Shell.jsx';
import { fmtDate, euro } from './Pages.jsx';

const toLocalInput = (ms) => {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

export default function AdminPage({ brand }) {
  const [key, setKey] = useState(sessionStorage.getItem('adminKey') || '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  if (!key) {
    return (
      <Shell brand={brand}>
        <p>Beheer: log in met je host-wachtwoord</p>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const r = await api('/api/host/login', { method: 'POST', body: { password, name: 'Beheer' } });
              sessionStorage.setItem('adminKey', r.hostKey);
              setKey(r.hostKey);
            } catch (err) {
              setError(err.message);
            }
          }}
        >
          <input type="password" placeholder="Wachtwoord" value={password} onChange={(e) => setPassword(e.target.value)} />
          <button type="submit">Inloggen</button>
          {error && <p className="error">{error}</p>}
        </form>
      </Shell>
    );
  }
  return <Dashboard brand={brand} hostKey={key} onLogout={() => { sessionStorage.removeItem('adminKey'); setKey(''); }} />;
}

function Dashboard({ brand, hostKey, onLogout }) {
  const call = useCallback(
    (path, method = 'GET', body) =>
      api('/api/admin' + path, { method, body, hostKey }).catch((e) => {
        if (/ingelogd/.test(e.message)) onLogout();
        throw e;
      }),
    [hostKey, onLogout],
  );
  const [status, setStatus] = useState(null);
  const [list, setList] = useState([]);
  const [editing, setEditing] = useState(null); // null | 'new' | webinar
  const [open, setOpen] = useState(null); // id van webinar met details
  const [msg, setMsg] = useState('');

  const load = useCallback(() => call('/webinars').then((r) => setList(r.webinars)).catch(() => {}), [call]);
  useEffect(() => {
    call('/status').then(setStatus).catch(() => {});
    load();
  }, [call, load]);

  const upcoming = list.filter((w) => w.starts_at + w.duration_min * 60000 > Date.now()).reverse();
  const past = list.filter((w) => w.starts_at + w.duration_min * 60000 <= Date.now());
  const origin = window.location.origin;

  return (
    <div className="page admin">
      <header className="page-head">
        <span className="brand-name">{brand.name} · Beheer</span>
        <a href="/host" className="btn small">Naar de webinarruimte</a>
        <a href="/agenda" target="_blank" rel="noreferrer">Agenda bekijken</a>
        <button className="link" onClick={onLogout}>uitloggen</button>
      </header>
      <main className="page-body wide">
        {status && (!status.mail || !status.payments) && (
          <div className="note warn">
            {!status.mail && <p>📧 <b>Mails staan nog uit.</b> Aanmelden werkt wel, maar er gaan nog geen bevestigingen of herinneringen de deur uit. Dit zetten we aan met je Brevo-account.</p>}
            {!status.payments && <p>💶 <b>Betalen staat nog uit.</b> Gratis webinars werken al. Voor betaalde tickets koppelen we je Mollie-account.</p>}
          </div>
        )}
        {msg && <p className="note">{msg}</p>}

        <div className="row-head">
          <h1>Webinars</h1>
          <button onClick={() => setEditing('new')}>+ Nieuw webinar</button>
        </div>
        {editing && (
          <WebinarForm
            w={editing === 'new' ? null : editing}
            onCancel={() => setEditing(null)}
            onSave={async (data) => {
              if (editing === 'new') await call('/webinars', 'POST', data);
              else await call('/webinars/' + editing.id, 'PUT', data);
              setEditing(null);
              load();
            }}
          />
        )}

        <h2>Gepland</h2>
        {upcoming.length === 0 && <p className="muted">Nog niets gepland.</p>}
        {[...upcoming, ...(past.length ? [null] : []), ...past].map((w) =>
          w === null ? (
            <h2 key="past">Afgelopen</h2>
          ) : (
            <div key={w.id} className="event admin-event">
              <div className="event-date">{fmtDate(w.starts_at)}{!w.published && ' · niet zichtbaar in agenda'}</div>
              <div className="row-head">
                <h3>{w.title}</h3>
                <span>{euro(w.price_cents)} · {w.registered} aangemeld{w.capacity ? ` van ${w.capacity}` : ''}</span>
              </div>
              <div className="muted small">
                Aanmeldlink: <a href={`/aanmelden/${w.id}`} target="_blank" rel="noreferrer">{`${origin}/aanmelden/${w.id}`}</a>
              </div>
              <div className="actions">
                <button onClick={() => setOpen(open === w.id ? null : w.id)}>{open === w.id ? 'Sluiten' : 'Aanmeldingen & aanwezigheid'}</button>
                <button className="link" onClick={() => setEditing(w)}>bewerken</button>
                <button className="link" onClick={() => { navigator.clipboard?.writeText(`${origin}/aanmelden/${w.id}`); setMsg('Aanmeldlink gekopieerd: ' + `${origin}/aanmelden/${w.id}`); }}>
                  aanmeldlink kopiëren
                </button>
                <button
                  className="link danger"
                  onClick={async () => {
                    if (!window.confirm(`"${w.title}" verwijderen?`)) return;
                    try { await call('/webinars/' + w.id, 'DELETE'); load(); } catch (e) { setMsg(e.message); }
                  }}
                >
                  verwijderen
                </button>
              </div>
              {open === w.id && <Details w={w} call={call} mailOn={status?.mail} />}
            </div>
          ),
        )}
      </main>
    </div>
  );
}

function WebinarForm({ w, onSave, onCancel }) {
  const [f, setF] = useState({
    title: w?.title || '',
    description: w?.description || '',
    starts_at: w ? toLocalInput(w.starts_at) : '',
    duration_min: w?.duration_min || 60,
    price: w ? (w.price_cents / 100).toFixed(2).replace('.', ',') : '0',
    capacity: w?.capacity || 0,
    replay_url: w?.replay_url || '',
    handouts_url: w?.handouts_url || '',
    published: w ? !!w.published : true,
  });
  const [error, setError] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  return (
    <form
      className="form card-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setError('');
        try {
          await onSave({ ...f, starts_at: f.starts_at ? new Date(f.starts_at).toISOString() : '' });
        } catch (err) {
          setError(err.message);
        }
      }}
    >
      <h3>{w ? 'Webinar bewerken' : 'Nieuw webinar'}</h3>
      <label>Titel<input value={f.title} onChange={set('title')} /></label>
      <label>Omschrijving<textarea rows="4" value={f.description} onChange={set('description')} /></label>
      <div className="grid2">
        <label>Datum en tijd<input type="datetime-local" value={f.starts_at} onChange={set('starts_at')} /></label>
        <label>Duur (minuten)<input type="number" min="5" value={f.duration_min} onChange={set('duration_min')} /></label>
        <label>Prijs in euro (0 = gratis)<input value={f.price} onChange={set('price')} /></label>
        <label>Max. deelnemers (0 = onbeperkt)<input type="number" min="0" value={f.capacity} onChange={set('capacity')} /></label>
      </div>
      <label>Link naar opname (YouTube, Vimeo of andere link), voor terugkijken<input value={f.replay_url} onChange={set('replay_url')} placeholder="https://…" /></label>
      <label>Link naar handouts (bijv. Google Drive of Dropbox)<input value={f.handouts_url} onChange={set('handouts_url')} placeholder="https://…" /></label>
      <label className="toggle"><input type="checkbox" checked={f.published} onChange={set('published')} /> Zichtbaar in de agenda</label>
      {error && <p className="error">{error}</p>}
      <div className="actions">
        <button type="submit">Opslaan</button>
        <button type="button" className="link" onClick={onCancel}>annuleren</button>
      </div>
    </form>
  );
}

function Details({ w, call, mailOn }) {
  const [regs, setRegs] = useState([]);
  const [att, setAtt] = useState(null);
  const [add, setAdd] = useState({ name: '', email: '' });
  const [thanks, setThanks] = useState({ text: '', who: 'all' });
  const [msg, setMsg] = useState('');

  const load = useCallback(() => {
    call(`/webinars/${w.id}/registrations`).then((r) => setRegs(r.registrations)).catch(() => {});
    call(`/webinars/${w.id}/attendance`).then(setAtt).catch(() => {});
  }, [call, w.id]);
  useEffect(load, [load]);

  function csv() {
    const rows = [['Naam', 'E-mail', 'Aanwezig', 'Binnengekomen', 'Minuten']];
    att.present.forEach((p) => rows.push([p.name, p.email, 'ja', new Date(p.joined_at).toLocaleString('nl-NL'), p.minutes]));
    att.absent.forEach((p) => rows.push([p.name, p.email, 'nee', '', 0]));
    const text = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + text], { type: 'text/csv' }));
    a.download = `aanwezigheid-${w.title.replace(/[^\w-]+/g, '-')}.csv`;
    a.click();
  }

  return (
    <div className="details">
      {msg && <p className="note">{msg}</p>}
      <h4>Aanmeldingen ({regs.length})</h4>
      <table>
        <tbody>
          {regs.map((r) => (
            <tr key={r.id}>
              <td>{r.name}</td>
              <td>{r.email}</td>
              <td>{r.status === 'pending' ? 'wacht op betaling' : r.amount_cents ? `betaald ${euro(r.amount_cents)}` : 'aangemeld'}</td>
              <td className="actions">
                <button className="link" onClick={() => { navigator.clipboard?.writeText(r.link); setMsg('Persoonlijke link gekopieerd'); }}>link</button>
                <button className="link danger" onClick={async () => { if (window.confirm(`Aanmelding van ${r.name} annuleren?`)) { await call(`/registrations/${r.id}/cancel`, 'POST'); load(); } }}>annuleren</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <form
        className="composer"
        onSubmit={async (e) => {
          e.preventDefault();
          try { await call(`/webinars/${w.id}/registrations`, 'POST', add); setAdd({ name: '', email: '' }); load(); } catch (err) { setMsg(err.message); }
        }}
      >
        <input placeholder="Naam" value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} />
        <input placeholder="E-mail" value={add.email} onChange={(e) => setAdd({ ...add, email: e.target.value })} />
        <button type="submit">Iemand toevoegen</button>
      </form>

      <h4>Aanwezigheid</h4>
      {!att || (att.present.length === 0 && att.absent.length === 0) ? (
        <p className="muted">Nog geen gegevens. Dit vult zich tijdens het webinar.</p>
      ) : (
        <>
          <table>
            <tbody>
              {att.present.map((p, i) => (
                <tr key={'p' + i}>
                  <td>✅ {p.name}</td>
                  <td>{p.email || (p.registered ? '' : 'niet aangemeld')}</td>
                  <td>{new Date(p.joined_at).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' })}</td>
                  <td>{p.minutes} min</td>
                </tr>
              ))}
              {att.absent.map((p, i) => (
                <tr key={'a' + i} className="muted">
                  <td>— {p.name}</td>
                  <td>{p.email}</td>
                  <td colSpan="2">niet geweest</td>
                </tr>
              ))}
            </tbody>
          </table>
          <button className="link" onClick={csv}>Download als Excel-bestand (CSV)</button>
        </>
      )}

      <h4>Bedankmail</h4>
      <p className="muted small">
        Gaat naar aangemelde deelnemers die hem nog niet kregen, met de link om terug te kijken
        {w.replay_url ? '' : ' (vul eerst de link naar de opname in bij "bewerken")'}
        {w.handouts_url ? ' en de handouts' : ''}.
        {!mailOn && ' Let op: mails staan nog uit.'}
      </p>
      <textarea rows="3" placeholder="Eigen tekst (mag leeg blijven)" value={thanks.text} onChange={(e) => setThanks({ ...thanks, text: e.target.value })} />
      <div className="actions">
        <select value={thanks.who} onChange={(e) => setThanks({ ...thanks, who: e.target.value })}>
          <option value="all">Iedereen die aangemeld was</option>
          <option value="present">Alleen wie er was</option>
        </select>
        <button
          onClick={async () => {
            if (!window.confirm('Bedankmail nu versturen?')) return;
            const r = await call(`/webinars/${w.id}/thanks`, 'POST', thanks);
            setMsg(r.mail ? `${r.sent} bedankmail(s) verstuurd.` : 'Mails staan nog uit, er is niets verstuurd.');
            load();
          }}
        >
          Verstuur bedankmail
        </button>
      </div>
    </div>
  );
}
