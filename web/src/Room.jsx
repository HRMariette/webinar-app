import { useEffect, useMemo, useRef, useState } from 'react';
import {
  LiveKitRoom,
  RoomAudioRenderer,
  StartAudio,
  GridLayout,
  FocusLayout,
  CarouselLayout,
  ParticipantTile,
  TrackToggle,
  MediaDeviceMenu,
  ConnectionStateToast,
  useTracks,
  useParticipants,
  useRoomContext,
  useLocalParticipantPermissions,
  useConnectionState,
} from '@livekit/components-react';
import { DisconnectReason, Track } from 'livekit-client';
import { api } from './api.js';
import { HOST, useWebinarData } from './useWebinarData.js';
import { PollsPanel } from './Polls.jsx';
import { BreakoutPanel } from './Breakout.jsx';
import Recorder from './Recorder.jsx';
import Whiteboard from './Whiteboard.jsx';
import BackgroundMenu from './BackgroundMenu.jsx';

// Iemand "heeft het woord" als hij zijn microfoon mag gebruiken (2 = microfoon)
const MIC = 2;
export const isSpeaker = (p) =>
  p.identity === 'host' || !!p.permissions?.canPublishSources?.includes(MIC);

export default function Room({ token, livekitUrl, role, hostKey, brand, breakout, onVisit, onLeave }) {
  return (
    <LiveKitRoom
      serverUrl={livekitUrl}
      token={token}
      connect
      audio={false}
      video={false}
      onDisconnected={(reason) => {
        // Zelf weggaan of wisselen van zaal is geen "verlaten"; verwijderd worden wel
        if (reason !== DisconnectReason.CLIENT_INITIATED) onLeave();
      }}
      data-lk-theme="default"
      className="room"
    >
      <Inner role={role} hostKey={hostKey} brand={brand} breakout={breakout} onVisit={onVisit} onLeave={onLeave} />
      <RoomAudioRenderer />
      <ConnectionStateToast />
    </LiveKitRoom>
  );
}

function Inner({ role, hostKey, brand, breakout, onVisit, onLeave }) {
  const room = useRoomContext();
  const inBreakout = !!breakout;
  const data = useWebinarData(room, role, { breakout: inBreakout });
  const isHost = role === 'host' && !inBreakout;
  const isMod = !inBreakout && (role === 'host' || (role === 'cohost' && data.amCohost));
  const participants = useParticipants();
  const perms = useLocalParticipantPermissions();
  const canSpeak = role === 'host' || !!perms?.canPublishSources?.includes(MIC);

  // Camerabeeld van een deelnemer is alleen zichtbaar voor host en co-hosts,
  // tenzij de deelnemer het woord heeft: dan ziet iedereen hem.
  const connState = useConnectionState();
  const cohostKey = data.cohosts.join(',');
  useEffect(() => {
    if (role === 'host' || connState !== 'connected') return;
    const lp = room.localParticipant;
    if (canSpeak || inBreakout) lp.setTrackSubscriptionPermissions(true);
    else
      lp.setTrackSubscriptionPermissions(
        false,
        [HOST, ...cohostKey.split(',').filter(Boolean)].map((id) => ({ participantIdentity: id, allowAll: true })),
      );
  }, [room, role, canSpeak, connState, inBreakout, cohostKey]);

  const [tab, setTab] = useState('chat');
  const [waitingCount, setWaitingCount] = useState(0);
  const callHost = (path, body) => api(path, { method: 'POST', body, hostKey });

  // Als je het woord krijgt, je hand niet meer tonen
  const prevSpeak = useRef(canSpeak);
  useEffect(() => {
    if (!isMod && canSpeak && !prevSpeak.current && data.myHandUp) data.setHand(false);
    prevSpeak.current = canSpeak;
  }, [canSpeak, isMod, data]);

  // Nieuwe peiling? Deelnemers krijgen hem meteen te zien
  const openPolls = data.polls.filter((p) => p.status === 'open').map((p) => p.id).join(',');
  const seenPolls = useRef('');
  useEffect(() => {
    if (!isMod && openPolls && openPolls !== seenPolls.current) setTab('polls');
    seenPolls.current = openPolls;
  }, [openPolls, isMod]);

  const visiblePolls = data.polls.filter((p) => isMod || p.status !== 'draft');
  const tabs = inBreakout
    ? [['chat', 'Groepschat']]
    : [
        ['chat', `Chat${data.unread && tab !== 'chat' ? ` (${data.unread})` : ''}`],
        ['qa', `Vragen (${data.questions.filter((q) => !q.answered).length})`],
        ...(isMod || visiblePolls.length ? [['polls', `Peilingen${openPolls ? ' •' : ''}`]] : []),
        ...(isMod
          ? [
              ['people', `Deelnemers (${participants.length})${data.hands.length ? ` ✋${data.hands.length}` : ''}`],
              ['waiting', `Wachtkamer${waitingCount ? ` (${waitingCount})` : ''}`],
              ['breakout', 'Groepen'],
            ]
          : []),
      ];

  const roleBadge = role === 'host' ? 'Host' : data.amCohost ? 'Co-host' : null;

  return (
    <div className="layout">
      <header className="topbar">
        <span className="brand-name">{brand.name}</span>
        <span className="muted">{participants.length} aanwezig</span>
        {roleBadge && <span className="badge">{roleBadge}</span>}
        {!roleBadge && canSpeak && !inBreakout && <span className="badge live">Je hebt het woord</span>}
        {data.recording && !inBreakout && <span className="badge rec">● Opname loopt</span>}
        {isHost && <a className="topbar-link" href="/beheer" target="_blank" rel="noreferrer">Beheer ↗</a>}
      </header>

      {inBreakout && <BreakoutBanner breakout={breakout} onBack={breakout.visiting ? () => onVisit(null) : null} />}

      <main className="stage">
        <Stage
          isMod={isMod || role === 'host'}
          breakout={inBreakout}
          whiteboard={
            data.wbOn && !inBreakout ? (
              <Whiteboard
                strokes={data.strokes}
                canDraw={isMod || canSpeak}
                isMod={isMod}
                onDraw={data.draw}
                onClear={data.host.clearWhiteboard}
              />
            ) : null
          }
        />
      </main>

      <aside className="side">
        <nav className="tabs">
          {tabs.map(([k, label]) => (
            <button
              key={k}
              className={tab === k ? 'active' : ''}
              onClick={() => { setTab(k); if (k === 'chat') data.clearUnread(); }}
            >
              {label}
            </button>
          ))}
        </nav>
        <div className="panel">
          {tab === 'chat' && <ChatPanel data={data} isMod={isMod} breakout={inBreakout} />}
          {tab === 'qa' && !inBreakout && <QAPanel data={data} isMod={isMod} me={room.localParticipant.identity} />}
          {tab === 'polls' && !inBreakout && <PollsPanel data={data} isMod={isMod} />}
          {isMod && (
            <>
              <div style={{ display: tab === 'people' ? 'block' : 'none' }}>
                <PeoplePanel data={data} participants={participants} callHost={callHost} isHost={isHost} />
              </div>
              <div style={{ display: tab === 'waiting' ? 'block' : 'none' }}>
                <WaitingPanel hostKey={hostKey} callHost={callHost} onCount={setWaitingCount} />
              </div>
              {tab === 'breakout' && (
                <BreakoutPanel
                  hostKey={hostKey}
                  callHost={callHost}
                  participants={participants}
                  cohosts={data.cohosts}
                  onVisit={onVisit}
                />
              )}
            </>
          )}
        </div>
      </aside>

      <footer className="controls">
        {canSpeak && (
          <div className="lk-button-group">
            <TrackToggle source={Track.Source.Microphone}>Microfoon</TrackToggle>
            <div className="lk-button-group-menu">
              <MediaDeviceMenu kind="audioinput" title="Kies je microfoon" />
            </div>
          </div>
        )}
        <div className="lk-button-group">
          <TrackToggle source={Track.Source.Camera}>Camera</TrackToggle>
          <div className="lk-button-group-menu">
            <MediaDeviceMenu kind="videoinput" title="Kies je camera" />
          </div>
        </div>
        <BackgroundMenu />
        {canSpeak && <TrackToggle source={Track.Source.ScreenShare}>Scherm delen</TrackToggle>}
        {!isMod && !canSpeak && !inBreakout && (
          <button className={data.myHandUp ? 'hand up' : 'hand'} onClick={() => data.setHand(!data.myHandUp)}>
            {data.myHandUp ? '✋ Hand laten zakken' : '✋ Hand opsteken'}
          </button>
        )}
        {isMod && (
          <button className={'lk-button' + (data.wbOn ? ' on' : '')} onClick={() => data.host.setWhiteboard(!data.wbOn)}>
            ✏️ {data.wbOn ? 'Whiteboard sluiten' : 'Whiteboard'}
          </button>
        )}
        {isHost && <Recorder onChange={data.host.setRecording} />}
        <MediaDeviceMenu kind="audiooutput" title="Kies je luidspreker of koptelefoon">🔊 Geluid via</MediaDeviceMenu>
        <StartAudio label="Klik om geluid aan te zetten" />
        <button className="lk-button leave" onClick={onLeave}>{role === 'host' ? 'Webinar verlaten' : 'Verlaten'}</button>
      </footer>
    </div>
  );
}

function BreakoutBanner({ breakout, onBack }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const left = breakout.endsAt ? Math.max(0, Math.round((breakout.endsAt - Date.now()) / 1000)) : null;
  return (
    <div className="breakout-banner">
      <b>Je zit in {breakout.label}</b>
      {left !== null && <span> · nog {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span>}
      {breakout.message?.text && <span className="bo-msg">📣 {breakout.message.text}</span>}
      {onBack && <button onClick={onBack}>Terug naar hoofdzaal</button>}
    </div>
  );
}

// ---------- beeld ----------
function Stage({ isMod, breakout, whiteboard }) {
  const all = useTracks(
    [
      // In een groepje zie je iedereen, ook zonder camera
      { source: Track.Source.Camera, withPlaceholder: !!breakout },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { onlySubscribed: false },
  );
  // Host ziet iedereen; deelnemers zien de host, sprekers en zichzelf
  const tracks = isMod ? all : all.filter((t) => isSpeaker(t.participant) || t.participant.isLocal);
  const screen = tracks.find((t) => t.source === Track.Source.ScreenShare);
  const cams = tracks.filter((t) => t.source === Track.Source.Camera);

  if (whiteboard) {
    return (
      <div className="focus">
        {whiteboard}
        {cams.length > 0 && (
          <CarouselLayout tracks={cams} orientation="horizontal">
            <ParticipantTile />
          </CarouselLayout>
        )}
      </div>
    );
  }
  if (!tracks.length) {
    return <div className="empty-stage">Het webinar begint zo…</div>;
  }
  if (screen) {
    return (
      <div className="focus">
        <FocusLayout trackRef={screen} />
        {cams.length > 0 && (
          <CarouselLayout tracks={cams} orientation="horizontal">
            <ParticipantTile />
          </CarouselLayout>
        )}
      </div>
    );
  }
  return (
    <GridLayout tracks={cams}>
      <ParticipantTile />
    </GridLayout>
  );
}

// ---------- chat ----------
function ChatPanel({ data, isMod, breakout }) {
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState(null);
  const listRef = useRef(null);

  useEffect(() => {
    listRef.current?.scrollTo(0, listRef.current.scrollHeight);
  }, [data.chat.length]);

  function submit(e) {
    e.preventDefault();
    data.sendChat(text, replyTo);
    setText('');
  }

  return (
    <div className="chat">
      {breakout ? null : isMod ? (
        <div className="mode">
          <span>Chat-stand:</span>
          <label>
            <input type="radio" checked={data.chatMode === 'shared'} onChange={() => data.host.setChatMode('shared')} />
            Iedereen ziet alles
          </label>
          <label>
            <input type="radio" checked={data.chatMode === 'private'} onChange={() => data.host.setChatMode('private')} />
            Alleen naar mij
          </label>
        </div>
      ) : (
        data.chatMode === 'private' && <div className="note">Je berichten zijn alleen zichtbaar voor de host.</div>
      )}

      <div className="messages" ref={listRef}>
        {data.chat.length === 0 && <p className="muted">Nog geen berichten.</p>}
        {data.chat.map((m) => (
          <div key={m.id} className={'msg' + (m.from === HOST || m.cohost ? ' from-host' : '')}>
            <div className="meta">
              <b>{m.name}</b>
              {!m.public && <span className="private">{m.to ? `privé aan ${m.toName || 'jou'}` : 'privé'}</span>}
              {isMod && m.from !== HOST && !m.cohost && !data.cohosts.includes(m.from) && (
                <button className="link" onClick={() => setReplyTo({ identity: m.from, name: m.name })}>
                  privé antwoorden
                </button>
              )}
            </div>
            <div className="text">{m.text}</div>
          </div>
        ))}
      </div>

      {replyTo && (
        <div className="note">
          Privé aan <b>{replyTo.name}</b>{' '}
          <button className="link" onClick={() => setReplyTo(null)}>annuleren</button>
        </div>
      )}
      <form onSubmit={submit} className="composer">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={isMod ? (replyTo ? 'Privébericht…' : 'Bericht aan iedereen…') : 'Typ een bericht…'}
        />
        <button type="submit">Stuur</button>
      </form>
    </div>
  );
}

// ---------- vragen ----------
function QAPanel({ data, isMod, me }) {
  const [text, setText] = useState('');
  const sorted = useMemo(
    () => [...data.questions].sort((a, b) => a.answered - b.answered || b.votes.length - a.votes.length || a.ts - b.ts),
    [data.questions],
  );

  return (
    <div className="qa">
      {!isMod && (
        <form
          onSubmit={(e) => { e.preventDefault(); data.ask(text); setText(''); }}
          className="composer"
        >
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Stel een vraag…" />
          <button type="submit">Vraag</button>
        </form>
      )}
      {sorted.length === 0 && <p className="muted">Nog geen vragen.</p>}
      {sorted.map((q) => {
        const voted = q.votes.includes(me);
        return (
          <div key={q.id} className={'question' + (q.answered ? ' answered' : '')}>
            <button
              className={'vote' + (voted ? ' voted' : '')}
              disabled={isMod || q.from === me}
              onClick={() => data.vote(q.id)}
              title="Ik wil dit ook weten"
            >
              ▲ {q.votes.length}
            </button>
            <div className="qbody">
              <div className="text">{q.text}</div>
              <div className="meta">
                {q.name}
                {q.answered && ' · beantwoord'}
              </div>
              {isMod && (
                <div className="actions">
                  <button className="link" onClick={() => data.host.markAnswered(q.id)}>
                    {q.answered ? 'Terug naar open' : 'Markeer beantwoord'}
                  </button>
                  <button className="link" onClick={() => data.host.deleteQuestion(q.id)}>Verwijder</button>
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ---------- deelnemers (host en co-host) ----------
function PeoplePanel({ data, participants, callHost, isHost }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  async function run(identity, fn) {
    setBusy(identity);
    setError('');
    try { await fn(); } catch (e) { setError(e.message); }
    setBusy('');
  }

  const floor = (p, allow) =>
    run(p.identity, async () => {
      await callHost('/api/host/floor', { identity: p.identity, allow });
      if (allow) data.host.lowerHand(p.identity);
    });

  const cohost = (p, allow) =>
    run(p.identity, async () => {
      if (allow && !window.confirm(`${p.name} co-host maken? Die kan dan alles wat jij kunt, behalve opnemen en co-hosts aanwijzen.`)) return;
      await callHost('/api/host/cohost', { identity: p.identity, allow });
      data.host.setCohost(p.identity, allow);
      if (allow) data.host.lowerHand(p.identity);
    });

  async function remove(p) {
    if (!window.confirm(`${p.name || p.identity} uit het webinar verwijderen?`)) return;
    await callHost('/api/host/remove', { identity: p.identity }).catch((e) => setError(e.message));
  }

  const others = participants.filter((p) => p.identity !== HOST && !p.isLocal);
  const handIds = new Set(data.hands.map((h) => h.identity));
  const ordered = [
    ...data.hands.map((h) => others.find((p) => p.identity === h.identity)).filter(Boolean),
    ...others.filter((p) => !handIds.has(p.identity)),
  ];

  return (
    <div className="people">
      {error && <p className="error">{error}</p>}
      {ordered.length === 0 && <p className="muted">Nog niemand binnen.</p>}
      {ordered.map((p) => {
        const isCo = data.cohosts.includes(p.identity);
        const speaking = isSpeaker(p);
        return (
          <div key={p.identity} className="person">
            <span>
              {handIds.has(p.identity) && '✋ '}
              {p.name || p.identity}
              {isCo ? <span className="badge small">co-host</span> : speaking && <span className="badge live small">spreekt</span>}
            </span>
            <span className="actions">
              {!isCo &&
                (speaking ? (
                  <button disabled={busy === p.identity} onClick={() => floor(p, false)}>Woord terugnemen</button>
                ) : (
                  <button disabled={busy === p.identity} onClick={() => floor(p, true)}>Geef het woord</button>
                ))}
              {isHost && (
                <button className="link" disabled={busy === p.identity} onClick={() => cohost(p, !isCo)}>
                  {isCo ? 'geen co-host meer' : 'maak co-host'}
                </button>
              )}
              {handIds.has(p.identity) && !speaking && (
                <button className="link" onClick={() => data.host.lowerHand(p.identity)}>hand omlaag</button>
              )}
              {!isCo && <button className="link danger" onClick={() => remove(p)}>verwijder</button>}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// ---------- wachtkamer (host) ----------
function WaitingPanel({ hostKey, callHost, onCount }) {
  const [info, setInfo] = useState({ waitingRoomOn: true, waiting: [] });

  useEffect(() => {
    let stop = false;
    async function poll() {
      try {
        const r = await api('/api/host/waiting', { hostKey });
        if (!stop) { setInfo(r); onCount(r.waiting.length); }
      } catch { /* opnieuw proberen */ }
      if (!stop) setTimeout(poll, 2000);
    }
    poll();
    return () => { stop = true; };
  }, [hostKey, onCount]);

  const act = async (path, body) => {
    await callHost(path, body).catch(() => {});
    const r = await api('/api/host/waiting', { hostKey });
    setInfo(r);
    onCount(r.waiting.length);
  };

  return (
    <div className="waiting">
      <label className="toggle">
        <input
          type="checkbox"
          checked={info.waitingRoomOn}
          onChange={(e) => act('/api/host/waitingroom', { enabled: e.target.checked })}
        />
        Wachtkamer aan (jij laat mensen binnen)
      </label>
      {info.waiting.length === 0 && <p className="muted">Niemand in de wachtkamer.</p>}
      {info.waiting.length > 1 && (
        <button onClick={() => act('/api/host/admit', { all: true })}>Iedereen toelaten ({info.waiting.length})</button>
      )}
      {info.waiting.map((g) => (
        <div key={g.id} className="person">
          <span>{g.name}{g.registered && <span className="badge live small">aangemeld</span>}</span>
          <span className="actions">
            <button onClick={() => act('/api/host/admit', { id: g.id })}>Toelaten</button>
            <button className="link danger" onClick={() => act('/api/host/deny', { id: g.id })}>weigeren</button>
          </span>
        </div>
      ))}
    </div>
  );
}
