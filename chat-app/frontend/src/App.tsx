import { useCallback, useEffect, useRef, useState } from "react";
import Chat from "./components/Chat";
import { Avatar, Icon } from "./components/Icons";
import NameDialog from "./components/ChannelDialog";
import Landing from "./components/Landing";
import VoiceCall from "./components/VoiceCall";
import { ApiError, apiRequest, parseDestination, readLocal, roomUrl, writeLocal, type Destination, type Message, type Profile, type Room } from "./chatTypes";
import { useLiveChat } from "./useLiveChat";

interface RoomViewProps {
  profile: Profile;
  room: Room;
  channel: string;
  roomKey: string;
  conversation: ReturnType<typeof useLiveChat>;
  rooms: Room[];
  onChannel: (channel: string) => void;
  onCreate: () => void;
  onJoin: () => void;
  onSignOut: () => void;
  onSwitch: (room: Room) => void;
  onAddChannel: (name: string) => Promise<void>;
  getInvite: () => Promise<string>;
}

function RoomView({ profile, channel, roomKey, room, conversation, rooms, onChannel, onCreate, onJoin, onSignOut, onSwitch, onAddChannel, getInvite }: RoomViewProps) {
  const { messages, users, status } = conversation;
  const [showDetails, setShowDetails] = useState(true);
  const [drawer, setDrawer] = useState<"rooms" | "details">();
  const [searchOpen, setSearchOpen] = useState(false);
  const [jumpId, setJumpId] = useState<string>();
  const [feedback, setFeedback] = useState("");
  const [invite, setInvite] = useState("");
  const [inviteError, setInviteError] = useState("");
  const [loadingInvite, setLoadingInvite] = useState(false);
  const [channelDialog, setChannelDialog] = useState(false);
  const draftsKey = `nexus:drafts:${profile.id}`;
  const savedKey = `nexus:saved:${profile.id}`;
  const [drafts, setDrafts] = useState(() => readLocal<Record<string, string>>(draftsKey, {}));
  const [saved, setSaved] = useState(() => readLocal<Record<string, Message[]>>(savedKey, {}));
  const bookmarks = Object.hasOwn(saved, roomKey) ? saved[roomKey] : [];

  useEffect(() => {
    function shortcuts(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k" && !document.querySelector("dialog[open]")) {
        event.preventDefault();
        setSearchOpen(true);
      }
      if (event.key === "Escape") setDrawer(undefined);
    }
    window.addEventListener("keydown", shortcuts);
    return () => window.removeEventListener("keydown", shortcuts);
  }, []);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(""), 3000);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  function selectChannel(next: string) {
    setSearchOpen(false);
    setDrawer(undefined);
    setJumpId(undefined);
    setInvite("");
    setInviteError("");
    onChannel(next);
  }

  function changeDraft(draft: string) {
    const next = { ...drafts, [roomKey]: draft };
    setDrafts(next);
    writeLocal(draftsKey, next);
  }

  function toggleSaved(message: Message) {
    const exists = bookmarks.some((item) => item.id === message.id);
    const next = { ...saved, [roomKey]: exists ? bookmarks.filter((item) => item.id !== message.id) : [message, ...bookmarks] };
    setSaved(next);
    writeLocal(savedKey, next);
    setFeedback(exists ? "Removed from saved messages" : "Message saved");
  }

  async function copyInvite() {
    setLoadingInvite(true);
    setInviteError("");
    try {
      const code = await getInvite();
      const url = roomUrl(room.id, channel, code);
      setInvite(url.href);
      try {
        await navigator.clipboard.writeText(url.href);
        setFeedback("Invite link copied");
      } catch {
        // The link stays visible for manual copying.
      }
    } catch (cause) {
      setInviteError(errorMessage(cause));
    } finally {
      setLoadingInvite(false);
    }
  }

  return (
    <div className={`workspace ${showDetails ? "with-details" : ""}`}>
      {drawer && <button className="drawer-backdrop" aria-label="Close panel" onClick={() => setDrawer(undefined)} />}
      <aside className={`sidebar ${drawer === "rooms" ? "open" : ""}`} aria-label="Room navigation">
        <div className="sidebar-brand">
          <span className="brand-mark"><Icon name="logo" size={22} /></span>
          <div><strong>Nexus</strong><span>{profile.username}</span></div>
          <button className="icon-button mobile-close" aria-label="Close rooms" onClick={() => setDrawer(undefined)}><Icon name="close" /></button>
        </div>
        <div className="sidebar-content">
          <div className="room-list-heading">
            <h2>Rooms <span>{rooms.length}</span></h2>
            <button onClick={onCreate} className="icon-button" aria-label="Create room" title="Create room"><Icon name="plus" size={19} /></button>
          </div>
          <nav className="room-directory-nav" aria-label="Rooms">
            {rooms.map((item) => <button key={item.id} className={`room-link directory-link ${item.id === room.id ? "active" : ""}`}
              title={item.name} aria-current={item.id === room.id ? "true" : undefined} onClick={() => {
                setDrawer(undefined);
                onSwitch(item);
              }}><span aria-hidden="true" className="room-initial">{Array.from(item.name)[0]?.toUpperCase()}</span><span>{item.name}</span></button>)}
          </nav>
          <button className="join-room-link" onClick={onJoin}>Join by invite</button>
          <div className="channel-section-heading">
            <h2 title={room.name}>{room.name}</h2>
            <span>Channels</span>
          </div>
          <button className="channel-add" onClick={() => setChannelDialog(true)}>Add channel</button>
          <nav aria-label="Channels">
            {room.channels.map((item) => (
              <button key={item} className={`room-link ${item === channel ? "active" : ""}`} aria-current={item === channel ? "page" : undefined} onClick={() => selectChannel(item)}>
                <Icon name="hash" size={17} /><span>{item}</span>{item === channel && <Icon name="chevron" size={13} />}
              </button>
            ))}
          </nav>
        </div>
        <div className="sidebar-footer">
          <div className="profile-row"><Avatar person={profile} size="small" /><div><strong>{profile.username}</strong></div>
            <button className="icon-button" title="Sign out" aria-label="Sign out" onClick={onSignOut}><Icon name="logout" /></button>
          </div>
        </div>
      </aside>

      <header className="topbar">
        <button className="icon-button menu-button" aria-label="Open rooms" aria-expanded={drawer === "rooms"} onClick={() => setDrawer("rooms")}><Icon name="menu" /></button>
        <div className="breadcrumb"><span>{room.name}</span><Icon name="chevron" size={13} /><strong>{channel}</strong></div>
        <div className="topbar-actions">
          <span className={`status-pill ${!conversation.connected ? "waiting" : ""}`} role="status"><i />{status}</span>
          <button className="outline-button" disabled={loadingInvite} onClick={copyInvite}><Icon name="link" size={16} />Invite</button>
        </div>
      </header>

      <main className="channel">
        <div className="channel-header">
          <span className="room-symbol"><Icon name="hash" size={23} /></span>
          <div className="channel-title"><h1>{channel}</h1><p>{room.name}</p></div>
          <div className="channel-actions">
            <button className="outline-button mobile-add-channel" onClick={() => setChannelDialog(true)}>Add channel</button>
            <button className={`icon-button ${searchOpen ? "selected" : ""}`} aria-label="Search messages" aria-expanded={searchOpen} title="Search messages (Ctrl or Cmd + K)" onClick={() => setSearchOpen(!searchOpen)}><Icon name="search" size={20} /></button>
            <button className={`icon-button desktop-details ${showDetails ? "selected" : ""}`} aria-label="Room details" aria-expanded={showDetails} onClick={() => setShowDetails(!showDetails)}><Icon name="panel" size={20} /></button>
            <button className="icon-button mobile-details" aria-label="Open room details" aria-expanded={drawer === "details"} onClick={() => setDrawer("details")}><Icon name="panel" size={20} /></button>
          </div>
        </div>
        {inviteError && <div className="connection-notice" role="alert">{inviteError}</div>}
        {invite && <div className="invite-box">
          <div className="invite-line"><input aria-label="Channel invite link" readOnly value={invite} onFocus={(event) => event.target.select()} /><button className="icon-button" aria-label="Close invite" onClick={() => setInvite("")}><Icon name="close" size={16} /></button></div>
          {["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) && <p>This localhost invite works on this computer. Use a shared address to invite someone on another device.</p>}
        </div>}
        <VoiceCall key={`voice-${roomKey}`} voice={conversation.voice} />
        <Chat key={roomKey} roomId={channel} profile={profile} conversation={conversation} saved={bookmarks} onSave={toggleSaved}
          draft={Object.hasOwn(drafts, roomKey) ? drafts[roomKey] : ""} onDraft={changeDraft}
          searchOpen={searchOpen} setSearchOpen={setSearchOpen} jumpId={jumpId} />
      </main>

      <aside className={`details ${drawer === "details" ? "open" : ""}`} aria-label="Room details">
        <div className="details-header"><h2>Room details</h2><button className="icon-button mobile-close" aria-label="Close room details" onClick={() => setDrawer(undefined)}><Icon name="close" /></button></div>
        <section className="details-section">
          <h3><Icon name="users" size={17} /> Online in room <span className="count">{users.length}</span></h3>
          {users.length ? <ul className="member-list">{users.map((user) => <li key={user.id}>
            <span className="member-avatar"><Avatar person={user} size="small" /><i /></span>
            <span>{user.username}</span>{user.id === profile.id && <span className="member-you">You</span>}
          </li>)}</ul> : <p className="detail-empty">{conversation.connected ? "No members online." : "Members appear after connecting."}</p>}
        </section>
        <section className="details-section">
          <h3><Icon name="bookmark" size={17} /> Saved messages <span className="count">{bookmarks.length}</span></h3>
          {bookmarks.length ? <ul className="saved-list">{bookmarks.map((message) => {
            const loaded = messages.some(({ id }) => id === message.id);
            return <li key={message.id} className="saved-card">
              {loaded ? <button className="saved-preview" onClick={() => {
                setSearchOpen(false);
                setDrawer(undefined);
                setJumpId(undefined);
                requestAnimationFrame(() => setJumpId(message.id));
              }}><strong>{message.username}</strong><span>{message.message}</span></button> : <div className="saved-preview"><strong>{message.username}</strong><span>{message.message}</span></div>}
              <button className="icon-button" title="Remove saved message" aria-label="Remove saved message" onClick={() => toggleSaved(message)}><Icon name="close" size={14} /></button>
            </li>;
          })}</ul> : <p className="detail-empty">Save a message to find it here later.</p>}
        </section>
      </aside>
      {channelDialog && <NameDialog title="Add a channel" label="Channel name" action="Create channel" placeholder="e.g. release-planning"
        maxLength={32} onClose={() => setChannelDialog(false)} onSubmit={(name) => onAddChannel(name.toLowerCase())} />}
      {feedback && <div className="toast" role="status"><Icon name="check" size={16} />{feedback}</div>}
    </div>
  );
}

interface Session {
  account: Profile;
  token: string;
}

const sessionKey = "nexus:account-session";

function errorMessage(cause: unknown) {
  return cause instanceof Error ? cause.message : "The request failed. Try again.";
}

function selectionFor(room: Room, channel?: string): Destination {
  return { id: room.id, channel: channel && room.channels.includes(channel) ? channel : room.channels[0] };
}

function ActiveRoom({ account, token, onRoomUpdate, onExpired, ...view }: Omit<RoomViewProps, "profile" | "conversation" | "roomKey"> & {
  account: Profile;
  token: string;
  onRoomUpdate: (room: Room) => void;
  onExpired: () => void;
}) {
  const roomKey = `workspace/${view.room.id}/${view.channel}`;
  const conversation = useLiveChat(account, token, roomKey, onRoomUpdate, onExpired);
  return <RoomView key={view.room.id} {...view} profile={account} roomKey={roomKey} conversation={conversation} />;
}

export default function App() {
  const [session, setSession] = useState<Session>();
  const [rooms, setRooms] = useState<Room[]>([]);
  const [target, setTarget] = useState(() => parseDestination(new URL(location.href)));
  const [restoring, setRestoring] = useState(() => Boolean(readLocal<string | null>(sessionKey, null)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dialog, setDialog] = useState<"create" | "join">();
  const lastChannels = useRef(new Map<string, string>());

  useEffect(() => {
    const token = readLocal<string | null>(sessionKey, null);
    const controller = new AbortController();
    if (token) {
      const options = { token, signal: controller.signal };
      void Promise.all([apiRequest<{ account: Profile }>("/session", options), apiRequest<Room[]>("/rooms", options)])
        .then(([{ account }, membership]) => {
          if (controller.signal.aborted) return;
          setSession({ account, token });
          setRooms(membership);
        }).catch((cause: unknown) => {
          if (controller.signal.aborted) return;
          if (cause instanceof ApiError && cause.status === 401) writeLocal(sessionKey, null);
          else setError(errorMessage(cause));
        }).finally(() => {
          if (!controller.signal.aborted) setRestoring(false);
        });
    }
    function popState() {
      setTarget(parseDestination(new URL(location.href)));
      setError("");
    }
    window.addEventListener("popstate", popState);
    return () => {
      controller.abort();
      window.removeEventListener("popstate", popState);
    };
  }, []);

  const onRoomUpdate = useCallback((room: Room) => {
    setRooms((previous) => {
      const existing = previous.find((item) => item.id === room.id);
      if (!existing) return [...previous, room];
      const channels = [...new Set([...existing.channels, ...room.channels])];
      if (existing.name === room.name && channels.length === existing.channels.length) return previous;
      return previous.map((item) => item.id === room.id ? { ...room, channels } : item);
    });
  }, []);

  const expire = useCallback(() => {
    writeLocal(sessionKey, null);
    setSession(undefined);
    setRooms([]);
    setDialog(undefined);
    setError("Your session ended. Sign in again.");
    lastChannels.current.clear();
  }, []);

  async function authenticate(mode: "login" | "register", username: string, password: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const next = await apiRequest<Session>("/session", { body: { mode, username, password } });
      const membership = await apiRequest<Room[]>("/rooms", { token: next.token });
      writeLocal(sessionKey, next.token);
      setSession(next);
      setRooms(membership);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  function selectRoom(room: Room, channel?: string) {
    const next = selectionFor(room, channel ?? lastChannels.current.get(room.id));
    if (next.channel) lastChannels.current.set(room.id, next.channel);
    const url = roomUrl(next.id, next.channel);
    if (location.href !== url.href) history.pushState(null, "", url);
    setTarget(next);
    setError("");
  }

  async function signOut() {
    if (!session) return;
    const { token } = session;
    expire();
    history.replaceState(null, "", roomUrl());
    setTarget(undefined);
    setError("");
    try {
      await apiRequest<void>("/session", { token, method: "DELETE" });
    } catch {
      // Local sign-out still succeeds when the server can't be reached.
    }
  }

  async function joinRoom(destination: Destination) {
    if (!session || !destination.invite) throw new Error("Paste a room invite link.");
    const room = await apiRequest<Room>(`/rooms/${destination.id}/join`, { token: session.token, body: { code: destination.invite } });
    onRoomUpdate(room);
    selectRoom(room, destination.channel);
  }

  if (restoring) return <main className="lobby-main"><p role="status">Loading your rooms…</p></main>;
  if (!session) return <Landing invited={Boolean(target?.invite)} busy={busy} error={error} onAuthenticate={authenticate} />;

  const selected = rooms.find((room) => room.id === target?.id);
  const channel = selected ? selectionFor(selected, target?.channel).channel : undefined;
  const openCreate = () => setDialog("create");
  const openJoin = () => setDialog("join");

  return <>
    {selected && channel ? <ActiveRoom account={session.account} token={session.token}
      room={selected} channel={channel} rooms={rooms} onRoomUpdate={onRoomUpdate} onExpired={expire}
      onChannel={(name) => selectRoom(selected, name)} onSwitch={selectRoom} onCreate={openCreate} onJoin={openJoin} onSignOut={signOut}
      getInvite={async () => (await apiRequest<{ code: string }>(`/rooms/${selected.id}/invite`, { token: session.token })).code}
      onAddChannel={async (name) => {
        const updated = await apiRequest<Room>(`/rooms/${selected.id}/channels`, { token: session.token, body: { name } });
        onRoomUpdate(updated);
        selectRoom(updated, name);
      }} /> : <div className="workspace-lobby">
      <header className="lobby-top">
        <span className="brand-mark"><Icon name="logo" size={22} /></span><strong>Nexus</strong>
        <div className="lobby-account"><Avatar person={session.account} size="small" /><span>{session.account.username}</span>
          <button className="outline-button" onClick={signOut}>Sign out</button></div>
      </header>
      <main className="lobby-main">
        <section className="lobby-intro">
          <h1>Your rooms</h1>
          <p>Choose a room to see its channels, or create a room for your group.</p>
        </section>
        {target?.invite && <section className="lobby-card invite-card">
          <h2>Room invitation</h2>
          <button className="primary-button" disabled={busy} onClick={async () => {
            setBusy(true);
            setError("");
            try { await joinRoom(target); } catch (cause) { setError(errorMessage(cause)); }
            finally { setBusy(false); }
          }}>{busy ? "Joining…" : "Accept invite"}</button>
        </section>}
        {error && <p className="lobby-error directory-error" role="alert">{error}</p>}
        <section className="lobby-card recent-card">
          <div className="directory-heading"><h2>Rooms <span>{rooms.length}</span></h2>
            <button className="outline-button" onClick={openJoin}>Join by invite</button>
            <button className="primary-button" onClick={openCreate}><Icon name="plus" size={17} />Create room</button>
          </div>
          {rooms.length ? <ul>{rooms.map((room) => <li key={room.id}>
            <button onClick={() => selectRoom(room)}><span className="room-symbol">{Array.from(room.name)[0]?.toUpperCase()}</span>
              <strong>{room.name}</strong><Icon name="chevron" size={17} /></button>
          </li>)}</ul> : <p>You haven’t joined any rooms yet.</p>}
        </section>
      </main>
    </div>}
    {dialog === "create" && <NameDialog title="Create a room" label="Room name" action="Create room" placeholder="e.g. Studio North"
      maxLength={50} onClose={() => setDialog(undefined)} onSubmit={async (name) => {
        const room = await apiRequest<Room>("/rooms", { token: session.token, body: { name } });
        onRoomUpdate(room);
        selectRoom(room);
      }} />}
    {dialog === "join" && <NameDialog title="Join a room" label="Invite link" action="Join room" placeholder="Paste a Nexus invite link"
      maxLength={2048} onClose={() => setDialog(undefined)} onSubmit={async (value) => {
        let destination: Destination | undefined;
        try { destination = parseDestination(new URL(value)); } catch { /* Report invalid URLs below. */ }
        if (!destination?.invite) throw new Error("Paste a valid Nexus invite link.");
        await joinRoom(destination);
      }} />}
  </>;
}
