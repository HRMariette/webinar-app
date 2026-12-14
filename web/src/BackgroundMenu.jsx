// Achtergrond achter je camerabeeld: geen, vervagen of een standaardafbeelding.
import { useEffect, useRef, useState } from 'react';
import { RoomEvent, Track } from 'livekit-client';
import { useRoomContext } from '@livekit/components-react';
import { BackgroundProcessor, supportsBackgroundProcessors } from '@livekit/track-processors';

export const BACKGROUNDS = [
  { id: 'none', label: 'Geen' },
  { id: 'blur', label: 'Vervagen' },
  { id: 'paars', label: 'Paars', image: '/achtergronden/paars.jpg' },
  { id: 'licht', label: 'Licht', image: '/achtergronden/licht.jpg' },
  { id: 'groen', label: 'Groen', image: '/achtergronden/groen.jpg' },
];

const optionsFor = (id) => {
  const bg = BACKGROUNDS.find((b) => b.id === id);
  if (!bg || id === 'none') return { mode: 'disabled' };
  if (id === 'blur') return { mode: 'background-blur', blurRadius: 12 };
  return { mode: 'virtual-background', imagePath: bg.image };
};

export default function BackgroundMenu() {
  const room = useRoomContext();
  const [choice, setChoice] = useState(localStorage.getItem('achtergrond') || 'none');
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const processorRef = useRef(null);

  // Pas de keuze toe op de huidige camera (ook als de camera later aangaat)
  useEffect(() => {
    if (!supportsBackgroundProcessors()) return;
    let cancelled = false;

    async function apply() {
      const track = room.localParticipant.getTrackPublication(Track.Source.Camera)?.track;
      if (!track) return;
      const opts = optionsFor(choice);
      try {
        if (track.getProcessor() && processorRef.current && track.getProcessor() === processorRef.current) {
          await processorRef.current.switchTo(opts);
        } else if (opts.mode !== 'disabled') {
          processorRef.current = BackgroundProcessor(opts);
          await track.setProcessor(processorRef.current);
        }
        if (!cancelled) setError('');
      } catch (e) {
        console.warn('Achtergrond mislukt', e);
        if (!cancelled) setError('Achtergrond lukt niet in deze browser');
      }
    }

    apply();
    const onPublished = (pub) => { if (pub.source === Track.Source.Camera) apply(); };
    room.localParticipant.on('localTrackPublished', onPublished);
    return () => {
      cancelled = true;
      room.localParticipant.off('localTrackPublished', onPublished);
    };
  }, [room, choice]);

  // Opruimen bij het verlaten
  useEffect(() => {
    const off = () => { processorRef.current = null; };
    room.on(RoomEvent.Disconnected, off);
    return () => room.off(RoomEvent.Disconnected, off);
  }, [room]);

  if (!supportsBackgroundProcessors()) return null;

  const pick = (id) => {
    localStorage.setItem('achtergrond', id);
    setChoice(id);
    setOpen(false);
  };

  return (
    <div className="bg-menu">
      <button className="lk-button" onClick={() => setOpen(!open)} title="Achtergrond kiezen">
        🖼️ Achtergrond
      </button>
      {open && (
        <div className="bg-popup">
          {BACKGROUNDS.map((b) => (
            <button
              key={b.id}
              className={'bg-option' + (choice === b.id ? ' chosen' : '')}
              onClick={() => pick(b.id)}
            >
              {b.image && <img src={b.image} alt="" />}
              <span>{b.label}</span>
            </button>
          ))}
          <p className="muted small">Zet je camera aan om het effect te zien.</p>
        </div>
      )}
      {error && <span className="error small">{error}</span>}
    </div>
  );
}
