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
  DisconnectButton,
  MediaDeviceMenu,
  ConnectionStateToast,
  useTracks,
  useParticipants,
  useRoomContext,
  useLocalParticipantPermissions,
  useConnectionState,
} from '@livekit/components-react';
import { Track } from 'livekit-client';
import { api } from './api.js';
import { useWebinarData } from './useWebinarData.js';
import BackgroundMenu from './BackgroundMenu.jsx';

// Iemand "heeft het woord" als hij zijn microfoon mag gebruiken (2 = microfoon)
const MIC = 2;
export const isSpeaker = (p) =>
  p.identity === 'host' || !!p.permissions?.canPublishSources?.includes(MIC);

export default function Room({ token, livekitUrl, isHost, hostKey, brand, onLeave }) {
  return (
    <LiveKitRoom
      serverUrl={livekitUrl}
      token={token}
      connect
      audio={false}
      video={false}
      onDisconnected={onLeave}
      data-lk-theme="default"
      className="room"
    >
      <Inner isHost={isHost} hostKey={hostKey} brand={brand} />
      <RoomAudioRenderer />
      <ConnectionStateToast />
    </LiveKitRoom>
  );
}

function Inner({ isHost, hostKey, brand }) {
  const room = useRoomContext();
  const data = useWebinarData(room, isHost);
  const participants = useParticipants();
  const perms = useLocalParticipantPermissions();
  const canSpeak = isHost || !!perms?.canPublishSources?.includes(MIC);

  // Camerabeeld van een deelnemer is alleen zichtbaar voor de host,
  // tenzij de deelnemer het woord heeft: dan ziet iedereen hem.
  const connState = useConnectionState();
  useEffect(() => {
    if (isHost || connState !== 'connected') return;
    const lp = room.localParticipant;
    if (canSpeak) lp.setTrackSubscriptionPermissions(true);
    else lp.setTrackSubscriptionPermissions(false, [{ participantIdentity: 'host', allowAll: true }]);
  }, [room, isHost, canSpeak, connState]);
  const [tab, setTab] = useState('chat');
  const [waitingCount, setWaitingCount] = useState(0);

  const callHost = (path, body) => api(path, { method: 'POST', body, hostKey });

  // Als je het woord kwijtraakt, je hand niet meer tonen
  const prevSpeak = useRef(canSpeak);
  useEffect(() => {
    if (!isHost && canSpeak && !prevSpeak.current && data.myHandUp) data.setHand(false);
    prevSpeak.current = canSpeak;
  }, [canSpeak, isHost, data]);

  const tabs = [
    ['chat', `Chat${data.unread && tab !== 'chat' ? ` (${data.unread})` : ''}`],
    ['qa', `Vragen (${data.questions.filter((q) => !q.answered).length})`],
    ...(isHost
      ? [
          ['people', `Deelnemers (${participants.length})${data.hands.length ? ` ✋${data.hands.length}` : ''}`],
          ['waiting', `Wachtkamer${waitingCount ? ` (${waitingCount})` : ''}`],
        ]
      : []),
  ];

  return (
    <div className="layout">
      <header className="topbar">
        <span className="brand-name">{brand.name}</span>
        <span className="muted">{participants.length} aanwezig</span>
        {isHost && <span className="badge">Host</span>}
        {!isHost && canSpeak && <span className="badge live">Je hebt het woord</span>}
      </header>

      <main className="stage">
        <Stage isHost={isHost} />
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
          {tab === 'chat' && <ChatPanel data={data} isHost={isHost} />}
          {tab === 'qa' && <QAPanel data={data} isHost={isHost} me={room.localParticipant.identity} />}
          {isHost && (
            <div style={{ display: tab === 'people' ? 'block' : 'none' }}>
              <PeoplePanel data={data} participants={participants} callHost={callHost} />
            </div>
          )}
          {isHost && (
            <div style={{ display: tab === 'waiting' ? 'block' : 'none' }}>
              <WaitingPanel hostKey={hostKey} callHost={callHost} onCount={setWaitingCount} />
            </div>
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
        {!isHost && !canSpeak && (
          <button className={data.myHandUp ? 'hand up' : 'hand'} onClick={() => data.setHand(!data.myHandUp)}>
            {data.myHandUp ? '✋ Hand laten zakken' : '✋ Hand opsteken'}
          </button>
        )}
        <MediaDeviceMenu kind="audiooutput" title="Kies je luidspreker of koptelefoon">🔊 Geluid via</MediaDeviceMenu>
        <StartAudio label="Klik om geluid aan te zetten" />
        <DisconnectButton>{isHost ? 'Webinar verlaten' : 'Verlaten'}</DisconnectButton>
      </footer>
    </div>
  );
}

// ---------- beeld ----------
function Stage({ isHost }) {
  const all = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: false },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { onlySubscribed: false },
  );
  // Host ziet iedereen; deelnemers zien de host, sprekers en zichzelf
  const tracks = isHost ? all : all.filter((t) => isSpeaker(t.participant) || t.participant.isLocal);
  const screen = tracks.find((t) => t.source === Track.Source.ScreenShare);
  const cams = tracks.filter((t) => t.source === Track.Source.Camera);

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
function ChatPanel({ data, isHost }) {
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
      {isHost ? (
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
          <div key={m.id} className={'msg' + (m.from === 'host' ? ' from-host' : '')}>
            <div className="meta">
              <b>{m.name}</b>
              {!m.public && <span className="private">{m.to ? `privé aan ${m.toName || 'jou'}` : 'privé'}</span>}
              {isHost && m.from !== 'host' && (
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
          placeholder={isHost ? (replyTo ? 'Privébericht…' : 'Bericht aan iedereen…') : 'Typ een bericht…'}
        />
        <button type="submit">Stuur</button>
      </form>
    </div>
  );
}

// ---------- vragen ----------
function QAPanel({ data, isHost, me }) {
  const [text, setText] = useState('');
  const sorted = useMemo(
    () => [...data.questions].sort((a, b) => a.answered - b.answered || b.votes.length - a.votes.length || a.ts - b.ts),
    [data.questions],
  );

  return (
    <div className="qa">
      {!isHost && (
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
              disabled={isHost || q.from === me}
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
              {isHost && (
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

// ---------- deelnemers (host) ----------
function PeoplePanel({ data, participants, callHost }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  async function floor(p, allow) {
    setBusy(p.identity);
    setError('');
    try {
      await callHost('/api/host/floor', { identity: p.identity, allow });
      if (allow) data.host.lowerHand(p.identity);
    } catch (e) {
      setError(e.message);
    }
    setBusy('');
  }

  async function remove(p) {
    if (!window.confirm(`${p.name || p.identity} uit het webinar verwijderen?`)) return;
    await callHost('/api/host/remove', { identity: p.identity }).catch((e) => setError(e.message));
  }

  const others = participants.filter((p) => p.identity !== 'host');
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
        const speaking = isSpeaker(p);
        return (
          <div key={p.identity} className="person">
            <span>
              {handIds.has(p.identity) && '✋ '}
              {p.name || p.identity}
              {speaking && <span className="badge live small">spreekt</span>}
            </span>
            <span className="actions">
              {speaking ? (
                <button disabled={busy === p.identity} onClick={() => floor(p, false)}>Woord terugnemen</button>
              ) : (
                <button disabled={busy === p.identity} onClick={() => floor(p, true)}>Geef het woord</button>
              )}
              {handIds.has(p.identity) && !speaking && (
                <button className="link" onClick={() => data.host.lowerHand(p.identity)}>hand omlaag</button>
              )}
              <button className="link danger" onClick={() => remove(p)}>verwijder</button>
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
          <span>{g.name}</span>
          <span className="actions">
            <button onClick={() => act('/api/host/admit', { id: g.id })}>Toelaten</button>
            <button className="link danger" onClick={() => act('/api/host/deny', { id: g.id })}>weigeren</button>
          </span>
        </div>
      ))}
    </div>
  );
}
