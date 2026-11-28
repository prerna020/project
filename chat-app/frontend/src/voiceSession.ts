import type { Member, VoiceEvent, VoiceRequest } from "./chatTypes";

export interface VoiceTransport {
  peerId: string;
  users: Member[];
  send: (event: VoiceRequest) => boolean;
  subscribe: (listener: (event: VoiceEvent) => void) => () => void;
}

export type CallPhase = "idle" | "permission" | "joining" | "active";
type Peer = {
  connection: RTCPeerConnection;
  pending: RTCIceCandidateInit[];
  operations: Promise<void>;
};

interface VoiceBindings {
  peerId: string;
  send: VoiceTransport["send"];
  setPhase: (phase: CallPhase) => void;
  setError: (message: string) => void;
  setAudio: (id: string, stream?: MediaStream) => void;
}

function iceServers(): RTCIceServer[] {
  const configured = import.meta.env.VITE_ICE_SERVERS;
  if (configured) {
    const servers: unknown = JSON.parse(configured);
    if (!Array.isArray(servers)) throw new Error("Invalid ICE server configuration.");
    return servers;
  }
  return [{ urls: "stun:stun.l.google.com:19302" }];
}

export class VoiceSession {
  private stream?: MediaStream;
  private phase: CallPhase = "idle";
  private generation = 0;
  private timer?: number;
  private peers = new Map<string, Peer>();
  private configuration?: RTCConfiguration;
  private bindings: VoiceBindings;

  constructor(bindings: VoiceBindings) {
    this.bindings = bindings;
  }

  private changePhase(phase: CallPhase) {
    this.phase = phase;
    this.bindings.setPhase(phase);
  }

  async join() {
    if (!this.bindings.peerId || this.phase !== "idle") return;
    if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === "undefined") {
      this.bindings.setError("Voice needs a supported browser on HTTPS or localhost.");
      return;
    }

    this.bindings.setError("");
    try {
      this.configuration = { iceServers: iceServers() };
    } catch {
      this.bindings.setError("Check the voice server configuration.");
      return;
    }
    const generation = ++this.generation;
    this.changePhase("permission");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    } catch (error) {
      if (generation !== this.generation) return;
      this.stop(false, error instanceof DOMException && error.name === "NotAllowedError"
        ? "Allow microphone access in your browser and try again."
        : "No microphone is available. Check your audio device and try again.");
      return;
    }

    if (generation !== this.generation) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    this.stream = stream;
    this.changePhase("joining");
    if (!this.bindings.send({ type: "voice-join" })) {
      this.stop(false, "The connection changed. Try joining the call again.");
      return;
    }
    this.timer = window.setTimeout(() => this.stop(true, "The call didn’t respond. Try again."), 8000);
  }

  mute(muted: boolean) {
    this.stream?.getAudioTracks().forEach((track) => { track.enabled = !muted; });
  }

  stop(notify: boolean, message = "", dispose = false) {
    if (this.phase !== "idle" && notify) this.bindings.send({ type: "voice-leave" });
    const wasCalling = this.phase !== "idle";
    this.generation++;
    window.clearTimeout(this.timer);
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = undefined;
    for (const [id, peer] of this.peers) {
      peer.connection.close();
      if (!dispose) this.bindings.setAudio(id);
    }
    this.peers.clear();
    if (dispose) {
      this.phase = "idle";
    } else {
      this.changePhase("idle");
      if (wasCalling || !message) this.bindings.setError(message);
    }
  }

  receive = (event: VoiceEvent) => {
    if (event.type === "voice-reset") {
      this.stop(false, event.message);
      return;
    }
    if (!this.stream) return;
    if (event.type === "voice-roster") {
      const ids = new Set(event.users.map(({ id }) => id));
      if (!ids.has(this.bindings.peerId)) {
        if (this.phase === "active") this.stop(false, "You left the call. Join again to reconnect.");
        return;
      }
      window.clearTimeout(this.timer);
      this.changePhase("active");
      for (const [id, peer] of this.peers) {
        if (ids.has(id)) continue;
        peer.connection.close();
        this.peers.delete(id);
        this.bindings.setAudio(id);
      }
      for (const { id } of event.users) {
        if (id === this.bindings.peerId || this.peers.has(id)) continue;
        try {
          const peer = this.createPeer(id);
          if (this.bindings.peerId < id) this.enqueue(id, peer, async () => {
            await peer.connection.setLocalDescription(await peer.connection.createOffer());
            this.sendDescription(id, peer);
          });
        } catch {
          this.bindings.setError("Could not start an audio connection.");
        }
      }
      return;
    }

    const { from, description, candidate } = event;
    const peer = this.peers.get(from);
    if (!peer) return;
    this.enqueue(from, peer, async () => {
      const { connection } = peer;
      if (description) {
        await connection.setRemoteDescription(description);
        for (const next of peer.pending.splice(0)) await connection.addIceCandidate(next);
        if (description.type === "offer") {
          await connection.setLocalDescription(await connection.createAnswer());
          this.sendDescription(from, peer);
        }
      } else if (candidate) {
        if (connection.remoteDescription) await connection.addIceCandidate(candidate);
        else if (peer.pending.length < 64) peer.pending.push(candidate);
      }
    });
  };

  private createPeer(id: string): Peer {
    const connection = new RTCPeerConnection(this.configuration);
    const peer = { connection, operations: Promise.resolve(), pending: [] };
    this.peers.set(id, peer);
    for (const track of this.stream?.getAudioTracks() ?? []) connection.addTrack(track, this.stream!);
    connection.onicecandidate = ({ candidate }) => {
      if (candidate && this.peers.get(id) === peer) this.bindings.send({ type: "voice-signal", to: id, candidate: candidate.toJSON() });
    };
    connection.ontrack = ({ streams, track }) => {
      if (this.peers.get(id) === peer) this.bindings.setAudio(id, streams[0] ?? new MediaStream([track]));
    };
    connection.onconnectionstatechange = () => {
      if (connection.connectionState === "failed" && this.peers.get(id) === peer) {
        this.bindings.setError("One audio connection failed. Leave and rejoin to retry.");
      }
    };
    return peer;
  }

  private sendDescription(to: string, peer: Peer) {
    const description = peer.connection.localDescription;
    if (description && this.peers.get(to) === peer) this.bindings.send({ type: "voice-signal", to, description: description.toJSON() });
  }

  private enqueue(id: string, peer: Peer, work: () => Promise<void>) {
    peer.operations = peer.operations.then(async () => {
      if (this.peers.get(id) === peer) await work();
    }).catch(() => {
      if (this.peers.get(id) === peer) this.bindings.setError("Could not negotiate audio. Leave and rejoin to retry.");
    });
  }
}
