// Opname: neemt dit browsertabblad op (beeld + geluid van iedereen) plus jouw
// eigen microfoon, en slaat het na afloop op als videobestand op je computer.
import { useEffect, useRef, useState } from 'react';
import { Track } from 'livekit-client';
import { useRoomContext } from '@livekit/components-react';

const pickType = () =>
  ['video/mp4;codecs=avc1,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(
    (t) => window.MediaRecorder?.isTypeSupported(t),
  );

export default function Recorder({ onChange }) {
  const room = useRoomContext();
  const [state, setState] = useState('idle'); // idle | recording
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState('');
  const rec = useRef(null);

  useEffect(() => {
    if (state !== 'recording') return;
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [state]);

  async function start() {
    setError('');
    const type = pickType();
    if (!type || !navigator.mediaDevices?.getDisplayMedia) {
      setError('Opnemen kan alleen in Chrome of Edge op een computer.');
      return;
    }
    let display;
    try {
      display = await navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: 'browser', frameRate: 30 },
        audio: true,
        preferCurrentTab: true,
        selfBrowserSurface: 'include',
      });
    } catch {
      return; // geannuleerd
    }
    if (!display.getAudioTracks().length) {
      setError('Let op: zet bij het kiezen "Ook tabbladaudio delen" aan, anders hoor je de anderen niet in de opname.');
    }

    // Geluid mengen: tabblad (de anderen) + je eigen microfoon
    const ctx = new AudioContext();
    const mix = ctx.createMediaStreamDestination();
    if (display.getAudioTracks().length) ctx.createMediaStreamSource(new MediaStream(display.getAudioTracks())).connect(mix);
    const connected = new Set();
    const addMic = () => {
      const mt = room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track?.mediaStreamTrack;
      if (mt && !connected.has(mt.id)) {
        connected.add(mt.id);
        ctx.createMediaStreamSource(new MediaStream([mt])).connect(mix);
      }
    };
    addMic();
    room.localParticipant.on('localTrackPublished', addMic);

    const stream = new MediaStream([...display.getVideoTracks(), ...mix.stream.getAudioTracks()]);
    const mr = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 2_500_000 });
    const chunks = [];
    mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    mr.onstop = () => {
      room.localParticipant.off('localTrackPublished', addMic);
      display.getTracks().forEach((t) => t.stop());
      ctx.close();
      const blob = new Blob(chunks, { type });
      const a = document.createElement('a');
      const d = new Date();
      a.href = URL.createObjectURL(blob);
      a.download = `webinar-${d.toISOString().slice(0, 10)}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}.${type.startsWith('video/mp4') ? 'mp4' : 'webm'}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      setState('idle');
      onChange(false);
    };
    // Stopt iemand het delen via de browserbalk? Dan stopt de opname ook.
    display.getVideoTracks()[0].addEventListener('ended', () => mr.state !== 'inactive' && mr.stop());
    mr.start(5000);
    rec.current = mr;
    setSeconds(0);
    setState('recording');
    onChange(true);
  }

  function stop() {
    if (rec.current && rec.current.state !== 'inactive') rec.current.stop();
  }

  const mm = Math.floor(seconds / 60);
  const ss = String(seconds % 60).padStart(2, '0');
  return (
    <>
      {state === 'recording' ? (
        <button className="lk-button rec-btn" onClick={stop}>■ Stop opname ({mm}:{ss})</button>
      ) : (
        <button className="lk-button" onClick={start}>● Opnemen</button>
      )}
      {error && <span className="error small rec-error">{error}</span>}
    </>
  );
}
