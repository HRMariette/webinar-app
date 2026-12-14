// Peilingen: host/co-host maakt ze, deelnemers stemmen.
import { useState } from 'react';

export function PollsPanel({ data, isMod }) {
  const polls = [...data.polls].filter((p) => isMod || p.status !== 'draft').sort((a, b) => b.ts - a.ts);
  return (
    <div className="polls">
      {isMod && <NewPoll onCreate={data.host.pollCreate} />}
      {polls.length === 0 && <p className="muted">Nog geen peilingen.</p>}
      {polls.map((p) => (isMod ? <ModPoll key={p.id} p={p} host={data.host} /> : <GuestPoll key={p.id} p={p} data={data} />))}
    </div>
  );
}

function NewPoll({ onCreate }) {
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);

  if (!open) return <button onClick={() => setOpen(true)}>+ Nieuwe peiling</button>;

  const setOpt = (i, v) => setOptions(options.map((o, j) => (i === j ? v : o)));
  const filled = options.filter((o) => o.trim());

  return (
    <form
      className="poll new"
      onSubmit={(e) => {
        e.preventDefault();
        onCreate(question, filled);
        setQuestion('');
        setOptions(['', '']);
        setOpen(false);
      }}
    >
      <input placeholder="Vraag, bijv. Hoe vond je dit onderdeel?" value={question} onChange={(e) => setQuestion(e.target.value)} />
      {options.map((o, i) => (
        <input key={i} placeholder={`Antwoord ${i + 1}`} value={o} onChange={(e) => setOpt(i, e.target.value)} />
      ))}
      {options.length < 8 && (
        <button type="button" className="link" onClick={() => setOptions([...options, ''])}>+ antwoord toevoegen</button>
      )}
      <div className="actions">
        <button type="submit" disabled={!question.trim() || filled.length < 2}>Opslaan</button>
        <button type="button" className="link" onClick={() => setOpen(false)}>annuleren</button>
      </div>
    </form>
  );
}

function Results({ p }) {
  const total = p.counts.reduce((a, b) => a + b, 0);
  return (
    <div className="results">
      {p.options.map((o, i) => {
        const pct = total ? Math.round((p.counts[i] / total) * 100) : 0;
        return (
          <div key={i} className="bar">
            <div className="fill" style={{ width: pct + '%' }} />
            <span>{o}</span>
            <b>{pct}% ({p.counts[i]})</b>
          </div>
        );
      })}
      <div className="muted small">{total} {total === 1 ? 'stem' : 'stemmen'}</div>
    </div>
  );
}

const STATUS = { draft: 'Nog niet gestart', open: 'Loopt', closed: 'Gesloten' };

function ModPoll({ p, host }) {
  return (
    <div className="poll">
      <div className="meta">{STATUS[p.status]}{p.shared && ' · resultaten zichtbaar voor iedereen'}</div>
      <b>{p.question}</b>
      <Results p={p} />
      <div className="actions">
        {p.status === 'draft' && <button onClick={() => host.pollOpen(p.id)}>Start peiling</button>}
        {p.status === 'open' && <button onClick={() => host.pollClose(p.id)}>Sluit peiling</button>}
        {p.status === 'closed' && <button className="link" onClick={() => host.pollOpen(p.id)}>heropenen</button>}
        {p.status !== 'draft' && (
          <button className="link" onClick={() => host.pollShare(p.id)}>
            {p.shared ? 'resultaten verbergen' : 'resultaten delen'}
          </button>
        )}
        <button className="link danger" onClick={() => host.pollDelete(p.id)}>verwijder</button>
      </div>
    </div>
  );
}

function GuestPoll({ p, data }) {
  const mine = data.myVotes[p.id];
  return (
    <div className="poll">
      <b>{p.question}</b>
      {p.status === 'open' && (
        <div className="choices">
          {p.options.map((o, i) => (
            <label key={i} className={mine === i ? 'chosen' : ''}>
              <input type="radio" name={p.id} checked={mine === i} onChange={() => data.pollVote(p.id, i)} />
              {o}
            </label>
          ))}
          {mine !== undefined && <div className="muted small">Je stem is ontvangen. Je kunt hem nog wijzigen.</div>}
        </div>
      )}
      {p.status === 'closed' && !p.shared && <div className="muted small">Deze peiling is gesloten.</div>}
      {p.shared && <Results p={p} />}
    </div>
  );
}
