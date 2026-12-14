// Chat, vragen, handen, peilingen en co-hosts.
// De host is de "baas" over deze gegevens: deelnemers sturen alles naar de host,
// de host deelt door wat iedereen mag zien. Co-hosts zien alles wat de host ziet
// en sturen opdrachten naar de host.
// In een breakout room is het eenvoudiger: iedereen chat met iedereen.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ConnectionState, RoomEvent } from 'livekit-client';

export const HOST = 'host';
const TOPIC = 'app';
const enc = new TextEncoder();
const dec = new TextDecoder();
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const cut = (s, n) => String(s ?? '').trim().slice(0, n);

// Mag deze persoon dit chatbericht zien?
const visibleTo = (m, identity, cohosts) =>
  m.public || m.from === identity || m.to === identity || cohosts.includes(identity) || identity === HOST;

// De stand van de host blijft bewaard als de host even een breakout room bezoekt
let hostStore = null;
const newStore = () => ({
  chatMode: 'shared',
  chat: [],
  questions: [],
  hands: [],
  cohosts: [],
  polls: [],
  pollVotes: {},
  recording: false,
  wbOn: false,
  strokes: [],
});
const MIC = 2;

export function useWebinarData(room, role, { breakout = false } = {}) {
  const isHost = role === 'host' && !breakout;
  const me = room.localParticipant;
  const [chatMode, setChatMode] = useState('shared');
  const [chat, setChat] = useState(() => (isHost && hostStore ? [...hostStore.chat] : []));
  const [questions, setQuestions] = useState([]);
  const [hands, setHands] = useState([]);
  const [cohosts, setCohosts] = useState([]);
  const [polls, setPolls] = useState([]);
  const [recording, setRecording] = useState(false);
  const [myVotes, setMyVotes] = useState({});
  const [wbOn, setWbOn] = useState(false);
  const [strokes, setStrokes] = useState(() => (isHost && hostStore ? [...hostStore.strokes] : []));
  const [unread, setUnread] = useState(0);
  const gotState = useRef(false);

  if (isHost && !hostStore) hostStore = newStore();
  const st = useRef(isHost ? hostStore : newStore());

  // Versturen; wacht zo nodig tot de verbinding klaar is
  const send = useCallback(
    async (msg, to) => {
      if (room.state !== ConnectionState.Connected) {
        await new Promise((r) => room.once(RoomEvent.Connected, r));
      }
      const dest = to === undefined ? undefined : [].concat(to);
      if (dest && dest.length === 0) return;
      try {
        await me.publishData(enc.encode(JSON.stringify(msg)), { reliable: true, topic: TOPIC, destinationIdentities: dest });
      } catch (e) {
        console.warn('Versturen mislukt', e);
      }
    },
    [room, me],
  );

  // ---------- host: stand bijhouden en delen ----------
  const publicState = () => {
    const s = st.current;
    return {
      t: 'state',
      chatMode: s.chatMode,
      questions: s.questions,
      hands: s.hands,
      cohosts: s.cohosts,
      polls: s.polls,
      recording: s.recording,
      wbOn: s.wbOn,
    };
  };

  const commit = useCallback(() => {
    const s = st.current;
    setChatMode(s.chatMode);
    setChat([...s.chat]);
    setQuestions([...s.questions]);
    setHands([...s.hands]);
    setCohosts([...s.cohosts]);
    setPolls(s.polls.map((p) => ({ ...p })));
    setRecording(s.recording);
    setWbOn(s.wbOn);
    setStrokes([...s.strokes]);
  }, []);

  const broadcastState = useCallback(() => {
    commit();
    send(publicState());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commit, send]);

  const syncTo = useCallback(
    (identity) => {
      send(publicState(), identity);
      const cs = st.current.cohosts;
      send({ t: 'history', chat: st.current.chat.filter((m) => visibleTo(m, identity, cs)) }, identity);
      // Whiteboard in porties sturen (berichten mogen niet te groot zijn)
      const all = st.current.strokes;
      send({ t: 'wb-reset' }, identity);
      for (let i = 0; i < all.length; i += 10) send({ t: 'wb-add', strokes: all.slice(i, i + 10) }, identity);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    },
    [send],
  );

  // Bericht opslaan en doorsturen naar wie het mag zien
  const deliver = useCallback(
    (m) => {
      const s = st.current;
      s.chat.push(m);
      commit();
      if (m.public) send({ t: 'chat', msg: m });
      else send({ t: 'chat', msg: m }, [...new Set([m.from, m.to, ...s.cohosts].filter((x) => x && x !== HOST))]);
    },
    [commit, send],
  );

  // Opdrachten van host of co-host uitvoeren
  const exec = useCallback(
    (action, a = {}) => {
      const s = st.current;
      const q = a.qid && s.questions.find((x) => x.id === a.qid);
      const p = a.pid && s.polls.find((x) => x.id === a.pid);
      switch (action) {
        case 'chatMode':
          if (a.mode === 'shared' || a.mode === 'private') s.chatMode = a.mode;
          break;
        case 'answered':
          if (q) q.answered = !q.answered;
          break;
        case 'deleteQ':
          s.questions = s.questions.filter((x) => x.id !== a.qid);
          break;
        case 'lowerHand':
          s.hands = s.hands.filter((h) => h.identity !== a.identity);
          break;
        case 'setCohost':
          s.cohosts = s.cohosts.filter((c) => c !== a.identity);
          if (a.allow) s.cohosts.push(a.identity);
          break;
        case 'pollCreate': {
          const options = (a.options || []).map((o) => cut(o, 120)).filter(Boolean).slice(0, 8);
          const question = cut(a.question, 300);
          if (!question || options.length < 2) return;
          s.polls.push({ id: uid(), question, options, counts: options.map(() => 0), status: 'draft', shared: false, ts: Date.now() });
          break;
        }
        case 'pollOpen':
          if (p) p.status = 'open';
          break;
        case 'pollClose':
          if (p) p.status = 'closed';
          break;
        case 'pollShare':
          if (p) p.shared = !p.shared;
          break;
        case 'pollDelete':
          s.polls = s.polls.filter((x) => x.id !== a.pid);
          delete s.pollVotes[a.pid];
          break;
        case 'recording':
          s.recording = !!a.on;
          break;
        case 'whiteboard':
          s.wbOn = !!a.on;
          break;
        case 'wbClear':
          s.strokes = [];
          send({ t: 'wb-reset' });
          break;
        default:
          return;
      }
      broadcastState();
      if (action === 'setCohost' && a.allow) syncTo(a.identity);
    },
    [broadcastState, syncTo, send],
  );

  // Een lijn op het whiteboard: controleren, bewaren en doorsturen
  const addStroke = useCallback(
    (stroke, from) => {
      const pts = Array.isArray(stroke?.points) ? stroke.points.slice(0, 400) : [];
      if (pts.length < 1) return;
      const clean = {
        id: cut(stroke.id, 40) || uid(),
        from,
        color: /^#[0-9a-f]{6}$/i.test(stroke.color) ? stroke.color : '#111111',
        width: Math.max(1, Math.min(40, Number(stroke.width) || 3)),
        points: pts.map((p) => [Math.round(Number(p[0]) * 1000) / 1000, Math.round(Number(p[1]) * 1000) / 1000]),
      };
      const s = st.current;
      if (s.strokes.some((x) => x.id === clean.id)) return;
      s.strokes.push(clean);
      if (s.strokes.length > 3000) s.strokes.shift();
      setStrokes([...s.strokes]);
      send({ t: 'wb-add', strokes: [clean] });
    },
    [send],
  );

  // ---------- berichten ontvangen ----------
  useEffect(() => {
    // senderIdentity wordt door de LiveKit-server ingevuld (niet te vervalsen);
    // participant kan nog leeg zijn als iemand nét binnenkomt.
    function onData(payload, participant, _kind, topic, _enc, senderIdentity) {
      if (topic !== TOPIC) return;
      const from = participant?.identity || senderIdentity;
      if (!from) return;
      let msg;
      try { msg = JSON.parse(dec.decode(payload)); } catch { return; }
      const name = participant?.name || room.remoteParticipants.get(from)?.name || cut(msg.name, 60) || 'Deelnemer';

      // Breakout room: gewone groepschat
      if (breakout) {
        if (msg.t === 'chat' && msg.msg) {
          const m = { ...msg.msg, from, name, public: true, text: cut(msg.msg.text, 1000) };
          setChat((prev) => mergeChat(prev, [m]));
          setUnread((n) => n + 1);
        }
        return;
      }

      if (isHost) {
        const s = st.current;
        const isCo = s.cohosts.includes(from);
        switch (msg.t) {
          case 'hello':
            syncTo(from);
            break;
          case 'chat': {
            const text = cut(msg.text, 1000);
            if (!text) return;
            const m = { id: cut(msg.id, 40) || uid(), from, name, text, ts: Date.now() };
            if (isCo) {
              const to = msg.to && room.remoteParticipants.get(msg.to);
              m.public = !to;
              if (to) { m.to = to.identity; m.toName = to.name; }
              m.cohost = true;
            } else {
              m.public = s.chatMode === 'shared';
            }
            deliver(m);
            setUnread((n) => n + 1);
            break;
          }
          case 'ask': {
            const text = cut(msg.text, 500);
            if (!text) return;
            s.questions.push({ id: uid(), from, name, text, votes: [], answered: false, ts: Date.now() });
            broadcastState();
            break;
          }
          case 'vote': {
            const q = s.questions.find((x) => x.id === msg.qid);
            if (!q || q.from === from) return;
            q.votes = q.votes.includes(from) ? q.votes.filter((v) => v !== from) : [...q.votes, from];
            broadcastState();
            break;
          }
          case 'hand': {
            s.hands = s.hands.filter((h) => h.identity !== from);
            if (msg.up) s.hands.push({ identity: from, name, ts: Date.now() });
            broadcastState();
            break;
          }
          case 'pollvote': {
            const p = s.polls.find((x) => x.id === msg.pid);
            const idx = Number(msg.idx);
            if (!p || p.status !== 'open' || !(idx >= 0 && idx < p.options.length)) return;
            const votes = (s.pollVotes[p.id] ||= {});
            votes[from] = idx;
            p.counts = p.options.map((_, i) => Object.values(votes).filter((v) => v === i).length);
            broadcastState();
            break;
          }
          case 'cmd':
            if (isCo && msg.action !== 'setCohost' && msg.action !== 'recording') exec(msg.action, msg);
            break;
          case 'wb-draw': {
            // Tekenen mag: co-hosts en wie het woord heeft
            const canDraw = isCo || room.remoteParticipants.get(from)?.permissions?.canPublishSources?.includes(MIC);
            if (s.wbOn && canDraw) addStroke(msg.stroke, from);
            break;
          }
        }
        return;
      }

      // Deelnemer of co-host: alleen berichten van de host vertrouwen
      if (from !== HOST) return;
      switch (msg.t) {
        case 'state':
          gotState.current = true;
          setChatMode(msg.chatMode);
          setQuestions(msg.questions || []);
          setHands(msg.hands || []);
          setCohosts(msg.cohosts || []);
          setPolls(msg.polls || []);
          setRecording(!!msg.recording);
          setWbOn(!!msg.wbOn);
          break;
        case 'wb-reset':
          setStrokes([]);
          break;
        case 'wb-add':
          setStrokes((prev) => {
            const ids = new Set(prev.map((x) => x.id));
            return [...prev, ...(msg.strokes || []).filter((x) => !ids.has(x.id))];
          });
          break;
        case 'history':
          setChat((prev) => mergeChat(prev, msg.chat || []));
          break;
        case 'chat':
          setChat((prev) => mergeChat(prev, [msg.msg]));
          if (msg.msg.from !== me.identity) setUnread((n) => n + 1);
          break;
      }
    }

    function onJoin(p) {
      if (breakout) return;
      if (isHost) setTimeout(() => syncTo(p.identity), 800);
      // Host komt (opnieuw) binnen: stand opnieuw opvragen
      else if (p.identity === HOST) { gotState.current = false; send({ t: 'hello', name: me.name }, HOST); }
    }
    function onLeave(p) {
      if (isHost && st.current.hands.some((h) => h.identity === p.identity)) {
        st.current.hands = st.current.hands.filter((h) => h.identity !== p.identity);
        broadcastState();
      }
    }

    room.on(RoomEvent.DataReceived, onData);
    room.on(RoomEvent.ParticipantConnected, onJoin);
    room.on(RoomEvent.ParticipantDisconnected, onLeave);
    // Bij binnenkomst: host deelt de stand met iedereen; deelnemer vraagt
    // de stand op (en blijft dat proberen tot de host antwoordt)
    let t;
    if (isHost) t = setTimeout(broadcastState, 800);
    else if (!breakout) {
      const hello = () => {
        if (gotState.current) return;
        if (room.remoteParticipants.has(HOST)) send({ t: 'hello', name: me.name }, HOST);
        t = setTimeout(hello, 2000);
      };
      t = setTimeout(hello, 500);
    }
    return () => {
      clearTimeout(t);
      room.off(RoomEvent.DataReceived, onData);
      room.off(RoomEvent.ParticipantConnected, onJoin);
      room.off(RoomEvent.ParticipantDisconnected, onLeave);
    };
  }, [room, isHost, breakout, me, send, syncTo, commit, broadcastState, deliver, exec, addStroke]);

  // ---------- acties ----------
  const amCohost = !isHost && cohosts.includes(me.identity);
  const isMod = isHost || amCohost;

  const sendChat = useCallback(
    (text, privateTo) => {
      text = cut(text, 1000);
      if (!text) return;
      const m = { id: uid(), from: me.identity, name: me.name || 'Ik', text, ts: Date.now() };
      if (breakout) {
        m.public = true;
        setChat((prev) => mergeChat(prev, [m]));
        send({ t: 'chat', msg: m });
      } else if (isHost) {
        m.public = !privateTo;
        if (privateTo) { m.to = privateTo.identity; m.toName = privateTo.name; }
        deliver(m);
      } else {
        m.public = amCohost ? !privateTo : chatMode === 'shared';
        if (amCohost && privateTo) { m.to = privateTo.identity; m.toName = privateTo.name; m.cohost = true; }
        setChat((prev) => mergeChat(prev, [m]));
        send({ t: 'chat', text, id: m.id, name: me.name, to: privateTo?.identity }, HOST);
      }
    },
    [breakout, isHost, amCohost, me, send, deliver, chatMode],
  );

  const ask = useCallback((text) => { if (cut(text, 500)) send({ t: 'ask', text, name: me.name }, HOST); }, [send, me]);
  const vote = useCallback((qid) => send({ t: 'vote', qid }, HOST), [send]);
  const setHand = useCallback((up) => send({ t: 'hand', up, name: me.name }, HOST), [send, me]);
  const pollVote = useCallback(
    (pid, idx) => {
      setMyVotes((v) => ({ ...v, [pid]: idx }));
      send({ t: 'pollvote', pid, idx }, HOST);
    },
    [send],
  );

  // Voor host en co-host
  const mod = (action, a = {}) => (isHost ? exec(action, a) : send({ t: 'cmd', action, ...a }, HOST));
  const host = {
    setChatMode: (mode) => mod('chatMode', { mode }),
    markAnswered: (qid) => mod('answered', { qid }),
    deleteQuestion: (qid) => mod('deleteQ', { qid }),
    lowerHand: (identity) => mod('lowerHand', { identity }),
    setCohost: (identity, allow) => mod('setCohost', { identity, allow }),
    pollCreate: (question, options) => mod('pollCreate', { question, options }),
    pollOpen: (pid) => mod('pollOpen', { pid }),
    pollClose: (pid) => mod('pollClose', { pid }),
    pollShare: (pid) => mod('pollShare', { pid }),
    pollDelete: (pid) => mod('pollDelete', { pid }),
    setRecording: (on) => mod('recording', { on }),
    setWhiteboard: (on) => mod('whiteboard', { on }),
    clearWhiteboard: () => mod('wbClear'),
  };

  // Zelf tekenen: meteen tonen, en naar de host sturen
  const draw = useCallback(
    (stroke) => {
      const s2 = { ...stroke, id: uid(), from: me.identity };
      if (isHost) return addStroke(s2, HOST);
      setStrokes((prev) => [...prev, s2]);
      send({ t: 'wb-draw', stroke: s2 }, HOST);
    },
    [isHost, addStroke, send, me],
  );

  return {
    chatMode, chat, questions, hands, cohosts, polls, recording, myVotes, unread, wbOn, strokes, draw,
    isMod, amCohost,
    clearUnread: () => setUnread(0),
    sendChat, ask, vote, setHand, pollVote, host,
    myHandUp: hands.some((h) => h.identity === me.identity),
  };
}

function mergeChat(prev, add) {
  const ids = new Set(prev.map((m) => m.id));
  const out = [...prev];
  for (const m of add) if (m && !ids.has(m.id)) out.push(m);
  return out.sort((a, b) => a.ts - b.ts);
}
