// Chat, vragen en handen. De host is de "baas" over deze gegevens:
// deelnemers sturen alles naar de host, de host deelt door wat iedereen mag zien.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ConnectionState, RoomEvent } from 'livekit-client';

const HOST = 'host';
const TOPIC = 'app';
const enc = new TextEncoder();
const dec = new TextDecoder();
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const cut = (s, n) => String(s ?? '').trim().slice(0, n);

// Mag deze deelnemer dit chatbericht zien?
const visibleTo = (m, identity) => m.public || m.from === identity || m.to === identity;

export function useWebinarData(room, isHost) {
  const me = room.localParticipant;
  const [chatMode, setChatMode] = useState('shared');
  const [chat, setChat] = useState([]);
  const [questions, setQuestions] = useState([]);
  const [hands, setHands] = useState([]);
  const [unread, setUnread] = useState(0);

  // De host houdt de echte stand bij in refs (zodat callbacks altijd actueel zijn)
  const st = useRef({ chatMode: 'shared', chat: [], questions: [], hands: [] });

  // Versturen; wacht zo nodig tot de verbinding klaar is
  const send = useCallback(
    async (msg, to) => {
      if (room.state !== ConnectionState.Connected) {
        await new Promise((r) => room.once(RoomEvent.Connected, r));
      }
      try {
        await me.publishData(enc.encode(JSON.stringify(msg)), {
          reliable: true,
          topic: TOPIC,
          destinationIdentities: to ? [].concat(to) : undefined,
        });
      } catch (e) {
        console.warn('Versturen mislukt', e);
      }
    },
    [room, me],
  );
  const gotState = useRef(false);

  const publicState = () => ({
    t: 'state',
    chatMode: st.current.chatMode,
    questions: st.current.questions,
    hands: st.current.hands,
  });

  const commit = useCallback(() => {
    const s = st.current;
    setChatMode(s.chatMode);
    setChat([...s.chat]);
    setQuestions([...s.questions]);
    setHands([...s.hands]);
  }, []);

  const broadcastState = useCallback(() => {
    commit();
    send(publicState());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commit, send]);

  const syncTo = useCallback(
    (identity) => {
      send(publicState(), identity);
      send({ t: 'history', chat: st.current.chat.filter((m) => visibleTo(m, identity)) }, identity);
      // eslint-disable-next-line react-hooks/exhaustive-deps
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

      if (isHost) {
        const s = st.current;
        switch (msg.t) {
          case 'hello':
            syncTo(from);
            break;
          case 'chat': {
            const text = cut(msg.text, 1000);
            if (!text) return;
            const m = { id: cut(msg.id, 40) || uid(), from, name, text, ts: Date.now(), public: s.chatMode === 'shared' };
            s.chat.push(m);
            commit();
            setUnread((n) => n + 1);
            if (m.public) send({ t: 'chat', msg: m });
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
        }
        return;
      }

      // Deelnemer: alleen berichten van de host vertrouwen
      if (from !== HOST) return;
      switch (msg.t) {
        case 'state':
          gotState.current = true;
          setChatMode(msg.chatMode);
          setQuestions(msg.questions || []);
          setHands(msg.hands || []);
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
    else {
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
  }, [room, isHost, me, send, syncTo, commit, broadcastState]);

  // ---------- acties ----------
  const sendChat = useCallback(
    (text, privateTo) => {
      text = cut(text, 1000);
      if (!text) return;
      const m = { id: uid(), from: me.identity, name: me.name || 'Ik', text, ts: Date.now() };
      if (isHost) {
        m.public = !privateTo;
        if (privateTo) { m.to = privateTo.identity; m.toName = privateTo.name; }
        st.current.chat.push(m);
        commit();
        send({ t: 'chat', msg: m }, privateTo ? privateTo.identity : undefined);
      } else {
        m.public = chatMode === 'shared';
        setChat((prev) => mergeChat(prev, [m]));
        send({ t: 'chat', text, id: m.id, name: me.name }, HOST);
      }
    },
    [isHost, me, send, commit, chatMode],
  );

  const ask = useCallback((text) => { if (cut(text, 500)) send({ t: 'ask', text, name: me.name }, HOST); }, [send]);
  const vote = useCallback((qid) => send({ t: 'vote', qid }, HOST), [send]);
  const setHand = useCallback((up) => send({ t: 'hand', up, name: me.name }, HOST), [send]);

  // Alleen voor de host
  const host = {
    setChatMode: (mode) => { st.current.chatMode = mode; broadcastState(); },
    markAnswered: (qid) => {
      const q = st.current.questions.find((x) => x.id === qid);
      if (q) { q.answered = !q.answered; broadcastState(); }
    },
    deleteQuestion: (qid) => {
      st.current.questions = st.current.questions.filter((x) => x.id !== qid);
      broadcastState();
    },
    lowerHand: (identity) => {
      st.current.hands = st.current.hands.filter((h) => h.identity !== identity);
      broadcastState();
    },
  };

  return {
    chatMode, chat, questions, hands, unread,
    clearUnread: () => setUnread(0),
    sendChat, ask, vote, setHand, host,
    myHandUp: hands.some((h) => h.identity === me.identity),
  };
}

function mergeChat(prev, add) {
  const ids = new Set(prev.map((m) => m.id));
  const out = [...prev];
  for (const m of add) if (m && !ids.has(m.id)) out.push(m);
  return out.sort((a, b) => a.ts - b.ts);
}
