import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { Member, Message, Profile, Reply } from "../chatTypes";
import { Avatar, Icon } from "./Icons";

export interface Conversation {
  messages: Message[];
  users: Member[];
  status: string;
  connected: boolean;
  hasMore: boolean;
  loadingHistory: boolean;
  error: string;
  send: (text: string, reply?: Reply) => boolean;
  retry?: (requestId: string) => void;
  discard?: (requestId: string) => void;
  loadOlder?: () => void;
}

interface Props {
  roomId: string;
  profile: Profile;
  conversation: Conversation;
  saved: Message[];
  onSave: (message: Message) => void;
  draft: string;
  onDraft: (draft: string) => void;
  searchOpen: boolean;
  setSearchOpen: (open: boolean) => void;
  jumpId?: string;
}

const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const day = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });

export default function Chat({ roomId, profile, conversation, saved, onSave, draft, onDraft, searchOpen, setSearchOpen, jumpId }: Props) {
  const { messages, connected, send, error, hasMore, loadingHistory, loadOlder, retry, discard } = conversation;
  const [reply, setReply] = useState<Reply>();
  const [query, setQuery] = useState("");
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [awayFromLatest, setAwayFromLatest] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const stickToBottom = useRef(true);
  const previous = useRef({ firstId: undefined as string | undefined, lastId: undefined as string | undefined, height: 0 });
  const activeQuery = searchOpen ? query.trim().toLowerCase() : "";
  const readingResults = Boolean(activeQuery);
  const visible = readingResults
    ? messages.filter((message) => `${message.username} ${message.message}`.toLowerCase().includes(activeQuery))
    : messages;
  const firstId = messages[0]?.id;
  const lastId = messages.at(-1)?.id;

  useEffect(() => {
    if (searchOpen) searchInput.current?.focus();
  }, [searchOpen]);

  useLayoutEffect(() => {
    const pane = viewport.current;
    if (!pane) return;
    const old = previous.current;
    if (readingResults) {
      pane.scrollTop = 0;
      return;
    }
    if (stickToBottom.current) pane.scrollTop = pane.scrollHeight;
    else if (old.firstId && firstId !== old.firstId && old.lastId === lastId) {
      pane.scrollTop += pane.scrollHeight - old.height;
    }
    previous.current = { firstId, lastId, height: pane.scrollHeight };
  }, [firstId, lastId, readingResults, activeQuery]);

  useEffect(() => {
    if (!jumpId) return;
    const target = document.getElementById(`message-${jumpId}`);
    target?.scrollIntoView({ block: "center" });
    target?.focus({ preventScroll: true });
  }, [jumpId, readingResults]);

  function submit(event: FormEvent) {
    event.preventDefault();
    const message = draft.trim();
    if (!message || !send(message, reply)) return;
    onDraft("");
    setReply(undefined);
    setEmojiOpen(false);
    if (readingResults) setSearchOpen(false);
    stickToBottom.current = true;
    setAwayFromLatest(false);
    input.current?.focus();
  }

  return (
    <div className="chat-body">
      {searchOpen && (
        <div className="search-bar">
          <Icon name="search" />
          <input ref={searchInput} aria-label="Search loaded messages" placeholder={`Search loaded messages in #${roomId}`} value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") setSearchOpen(false); }} />
          {readingResults && <span className="search-count">{visible.length} found</span>}
          <button className="icon-button" aria-label="Close search" onClick={() => setSearchOpen(false)}><Icon name="close" size={16} /></button>
        </div>
      )}
      {error && <div className="connection-notice" role="status">{error}</div>}
      <div className="transcript" ref={viewport} aria-label="Room messages" onScroll={(event) => {
        if (readingResults) return;
        const pane = event.currentTarget;
        previous.current.height = pane.scrollHeight;
        stickToBottom.current = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 90;
        setAwayFromLatest(!stickToBottom.current);
      }}>
        <div className="transcript-inner">
          {hasMore && !readingResults && <button className="history-button" disabled={!connected || loadingHistory} onClick={loadOlder}>{loadingHistory ? "Loading…" : "Load older messages"}</button>}
          {!visible.length && <div className="empty-state">
            <span className="room-symbol"><Icon name={readingResults ? "search" : "message"} size={24} /></span>
            <h2>{readingResults ? "No matching messages" : connected ? `Welcome to #${roomId}` : "Connecting to the room"}</h2>
            <p>{readingResults ? "Try a different name or phrase." : connected ? "Start the conversation with a message." : "You can compose a message while you wait."}</p>
          </div>}
          {visible.map((message, index) => {
            const date = new Date(message.timestamp);
            const last = visible[index - 1];
            const firstOfDay = !last || new Date(last.timestamp).toDateString() !== date.toDateString();
            const own = message.clientId === profile.id;
            const bookmarked = saved.some((item) => item.id === message.id);
            const person: Member = { id: message.clientId ?? message.username, username: message.username };
            return (
              <div key={message.id}>
                {firstOfDay && <div className="date-divider"><span>{date.toDateString() === new Date().toDateString() ? "Today" : day.format(date)}</span></div>}
                <article className="message-row" id={`message-${message.id}`} tabIndex={-1}>
                  <Avatar person={person} />
                  <div className="message-content">
                    <div className="message-meta">
                      <strong>{message.username}</strong>
                      {own && <span className="you-label">You</span>}
                      <time dateTime={message.timestamp}>{time.format(date)}</time>
                    </div>
                    {message.reply && <blockquote className="reply-quote">
                      <Icon name="reply" size={14} />
                      <div><strong>{message.reply.username}</strong><span>{message.reply.message}</span></div>
                    </blockquote>}
                    <p>{message.message}</p>
                    {message.delivery && <div className="delivery" role="status">
                      {message.delivery === "pending" ? (connected ? "Sending…" : "Queued until connected") : <>
                        <span>Send failed</span>
                        <button onClick={() => retry?.(message.requestId!)}>Retry</button>
                        <button onClick={() => discard?.(message.requestId!)}>Discard</button>
                      </>}
                    </div>}
                  </div>
                  {!message.delivery && <div className="message-actions">
                    <button className="icon-button" title="Reply" aria-label={`Reply to ${message.username}`} onClick={() => { setReply(message); input.current?.focus(); }}><Icon name="reply" size={16} /></button>
                    <button className={`icon-button ${bookmarked ? "selected" : ""}`} title={bookmarked ? "Remove saved message" : "Save message"} aria-label={bookmarked ? "Remove saved message" : "Save message"} aria-pressed={bookmarked} onClick={() => onSave(message)}><Icon name="bookmark" size={16} /></button>
                  </div>}
                </article>
              </div>
            );
          })}
        </div>
      </div>
      <div className="composer-area">
        {awayFromLatest && !readingResults && <button className="jump-latest" onClick={() => {
          if (viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
        }}><Icon name="down" size={14} /> Jump to latest</button>}
        <form className="composer" onSubmit={submit}>
          {reply && <div className="composer-reply">
            <Icon name="reply" size={16} />
            <div><strong>Replying to {reply.username}</strong><span>{reply.message}</span></div>
            <button className="icon-button" type="button" aria-label="Cancel reply" onClick={() => setReply(undefined)}><Icon name="close" size={16} /></button>
          </div>}
          <textarea ref={input} aria-label={`Message #${roomId}`} placeholder={`Message #${roomId}`} value={draft} rows={2} maxLength={2000} onChange={(event) => onDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) submit(event);
            }} />
          <div className="composer-footer">
            <div className="emoji-control">
              <button type="button" className="icon-button" aria-label="Add emoji" aria-expanded={emojiOpen} onClick={() => setEmojiOpen(!emojiOpen)}><Icon name="smile" /></button>
              {emojiOpen && <div className="emoji-menu" aria-label="Emoji">{["👍", "🙌", "❤️", "🎉", "👀", "✨"].map((emoji) => <button type="button" key={emoji} onClick={() => { onDraft((draft + emoji).slice(0, 2000)); setEmojiOpen(false); input.current?.focus(); }}>{emoji}</button>)}</div>}
            </div>
            <div className="composer-submit"><span className="keyboard-hint"><kbd>Shift</kbd> + <kbd>Enter</kbd> for a new line</span>
              <button type="submit" className="primary-button send-button" disabled={!draft.trim()}>{connected ? "Send" : "Queue"} <Icon name="send" size={16} /></button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
