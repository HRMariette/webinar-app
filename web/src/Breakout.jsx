// Breakout rooms: deelnemers in groepjes verdelen, langsgaan, en iedereen terughalen.
import { useEffect, useState } from 'react';
import { api } from './api.js';
import { HOST } from './useWebinarData.js';

export function BreakoutPanel({ hostKey, callHost, participants, cohosts, onVisit }) {
  const [running, setRunning] = useState(null);
  const [count, setCount] = useState(2);
  const [minutes, setMinutes] = useState(10);
  const [assign, setAssign] = useState({}); // identity -> groepsnummer (0-based)
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let stop = false;
    let t;
    async function poll() {
      try {
        const r = await api('/api/host/breakout', { hostKey });
        if (!stop) setRunning(r.breakout);
      } catch { /* opnieuw */ }
      if (!stop) t = setTimeout(poll, 3000);
    }
    poll();
    return () => { stop = true; clearTimeout(t); };
  }, [hostKey]);

  const people = participants.filter((p) => p.identity !== HOST && !p.isLocal && !cohosts.includes(p.identity));

  function shuffle() {
    const ids = people.map((p) => p.identity).sort(() => Math.random() - 0.5);
    const a = {};
    ids.forEach((id, i) => { a[id] = i % count; });
    setAssign(a);
  }

  async function start() {
    setError('');
    const rooms = Array.from({ length: count }, (_, i) => ({
      label: `Groep ${i + 1}`,
      members: people.filter((p) => assign[p.identity] === i).map((p) => p.identity),
    }));
    try {
      const r = await callHost('/api/host/breakout/start', { rooms, minutes });
      setRunning(r.breakout);
    } catch (e) {
      setError(e.message);
    }
  }

  async function stop() {
    if (!window.confirm('Iedereen terug naar de hoofdzaal halen?')) return;
    await callHost('/api/host/breakout/stop', {});
    setRunning(null);
  }

  if (running) {
    const left = running.endsAt ? Math.max(0, Math.round((running.endsAt - Date.now()) / 60000)) : null;
    return (
      <div className="breakout">
        <p>
          <b>De groepen zijn bezig.</b>
          {left !== null && ` Nog ongeveer ${left} min.`}
        </p>
        {running.rooms.map((r, i) => (
          <div key={i} className="group">
            <div className="group-head">
              <b>{r.label}</b>
              <button onClick={() => onVisit(i)}>Ga langs</button>
            </div>
            <div className="muted small">{r.members.map((m) => m.name).join(', ') || 'leeg'}</div>
          </div>
        ))}
        <form
          className="composer"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!message.trim()) return;
            await callHost('/api/host/breakout/message', { text: message });
            setMessage('');
          }}
        >
          <input value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Bericht aan alle groepen…" />
          <button type="submit">Stuur</button>
        </form>
        <button className="danger-btn" onClick={stop}>Iedereen terughalen</button>
      </div>
    );
  }

  return (
    <div className="breakout">
      <p className="muted small">Verdeel deelnemers in groepjes die even apart met elkaar praten.</p>
      <label className="row">
        Aantal groepen
        <input type="number" min="1" max="20" value={count} onChange={(e) => setCount(Math.max(1, Math.min(20, Number(e.target.value) || 1)))} />
      </label>
      <label className="row">
        Tijd (minuten, 0 = geen limiet)
        <input type="number" min="0" max="240" value={minutes} onChange={(e) => setMinutes(Math.max(0, Number(e.target.value) || 0))} />
      </label>
      <button onClick={shuffle} disabled={!people.length}>Verdeel automatisch</button>
      {people.length === 0 && <p className="muted">Er zijn nog geen deelnemers om te verdelen.</p>}
      {people.map((p) => (
        <div key={p.identity} className="person">
          <span>{p.name}</span>
          <select
            value={assign[p.identity] ?? ''}
            onChange={(e) => setAssign({ ...assign, [p.identity]: e.target.value === '' ? undefined : Number(e.target.value) })}
          >
            <option value="">Blijft in hoofdzaal</option>
            {Array.from({ length: count }, (_, i) => (
              <option key={i} value={i}>Groep {i + 1}</option>
            ))}
          </select>
        </div>
      ))}
      {error && <p className="error">{error}</p>}
      <button onClick={start} disabled={!people.some((p) => assign[p.identity] !== undefined && assign[p.identity] < count)}>
        Start groepen
      </button>
    </div>
  );
}
