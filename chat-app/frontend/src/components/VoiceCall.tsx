import { useEffect, useRef, useState } from "react";
import { VoiceSession, type CallPhase, type VoiceTransport } from "../voiceSession";
import { Avatar, Icon } from "./Icons";

export default function VoiceCall({ voice }: { voice: VoiceTransport }) {
  const { peerId, users, send, subscribe } = voice;
  const [phase, setPhase] = useState<CallPhase>("idle");
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState("");
  const [audio, setAudio] = useState<Record<string, MediaStream>>({});
  const [blockedAudio, setBlockedAudio] = useState(false);
  const session = useRef<VoiceSession>(null);
  const outputs = useRef(new Map<string, HTMLAudioElement>());

  useEffect(() => {
    const voiceSession = new VoiceSession({
      peerId, send, setPhase, setError,
      setAudio(id, stream) {
        setAudio((previous) => {
          const next = { ...previous };
          if (stream) next[id] = stream;
          else delete next[id];
          return next;
        });
      },
    });
    session.current = voiceSession;
    const unsubscribe = subscribe(voiceSession.receive);
    return () => {
      unsubscribe();
      voiceSession.stop(true, "", true);
      session.current = null;
    };
  }, [peerId, send, subscribe]);

  useEffect(() => {
    for (const [id, stream] of Object.entries(audio)) {
      const element = outputs.current.get(id);
      if (element && element.srcObject !== stream) {
        element.srcObject = stream;
        void element.play().catch(() => setBlockedAudio(true));
      }
    }
  }, [audio]);

  function enableAudio() {
    setBlockedAudio(false);
    for (const element of outputs.current.values()) void element.play().catch(() => setBlockedAudio(true));
  }

  return <section className="voice-bar" aria-label="Channel voice call">
    <span className={`room-symbol voice-symbol ${phase === "active" ? "voice-active" : ""}`}><Icon name="phone" size={17} /></span>
    <div className="voice-summary">
      <strong>Voice call</strong>
      <span>{phase === "permission" ? "Waiting for microphone permission" : phase === "joining" ? "Joining…" : users.length ? `${users.length} in call` : "No one in call"}</span>
    </div>
    {!!users.length && <div className="voice-avatars" aria-label={`In call: ${users.map(({ username }) => username).join(", ")}`}>
      {users.map((person) => <span key={person.id} title={person.username}><Avatar person={person} size="small" /></span>)}
    </div>}
    <div className="voice-controls">
      {phase === "active" && <>
        <button className="outline-button" aria-pressed={muted} onClick={() => {
          session.current?.mute(!muted);
          setMuted(!muted);
        }}>{muted ? "Unmute" : "Mute"}</button>
        {blockedAudio && !!Object.keys(audio).length && <button className="outline-button" onClick={enableAudio}>Enable audio</button>}
      </>}
      {phase === "idle" ? <button className="outline-button" disabled={!peerId || users.length >= 6} onClick={() => {
        setMuted(false);
        setBlockedAudio(false);
        void session.current?.join();
      }}>{users.length >= 6 ? "Call full" : "Join call"}</button> : <button className="outline-button voice-leave" onClick={() => session.current?.stop(true)}>
        {phase === "active" ? "Leave call" : "Cancel"}
      </button>}
    </div>
    {error && <p className="voice-error" role="status">{error}</p>}
    {Object.keys(audio).map((id) => <audio key={id} autoPlay ref={(element) => {
      if (element) outputs.current.set(id, element);
      else outputs.current.delete(id);
    }} />)}
  </section>;
}
