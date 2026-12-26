import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, type ChatMessage, type User } from '../lib/api';
import { Icon } from '../components/Icon';
import { Button, Empty, cx } from '../components/ui';

const MAX = 280;
/** One-tap messages. The server knows these four, so they skip the AI check but not the rate limit. */
const REACTIONS = [['🔥', 'fire'], ['👏', 'applause'], ['😂', 'laughing'], ['😢', 'sad']] as const;
const isReaction = (t: string) => REACTIONS.some(([e]) => e === t);
const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export function ChatTab({ matchId, user, messages, onSent, onSignIn }: {
  matchId: string; user: User | null; messages: ChatMessage[]; onSent: (m: ChatMessage) => void; onSignIn: () => void;
}) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<{ msg: string; kind: 'blocked' | 'rate' | 'other' } | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const listRef = useRef<HTMLOListElement>(null);
  const stick = useRef(true);

  // Keep the view pinned to the newest message unless the fan scrolled up to read.
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const send = async (message: string) => {
    if (!message.trim() || sending || cooldown) return;
    setSending(true); setError(null);
    try {
      const r = await api<{ message: ChatMessage }>(`/matches/${matchId}/chat`, { body: { text: message } });
      onSent(r.message);
      if (message === text) setText(''); // a reaction leaves the draft alone
      stick.current = true;
    } catch (err) {
      const e2 = err as ApiError;
      if (e2.status === 422) setError({ kind: 'blocked', msg: `Not sent: ${e2.body?.reason ?? 'this message breaks the chat rules'}. Keep it about the cricket.` });
      else if (e2.status === 429) {
        const s = e2.body?.retryAfterSec ?? 5;
        setCooldown(s);
        setError({ kind: 'rate', msg: 'Easy there! Max 5 messages every 10 seconds.' });
      } else setError({ kind: 'other', msg: e2.message });
    } finally { setSending(false); }
  };

  return (
    <div className="flex h-[calc(100dvh-13.5rem)] min-h-80 flex-col overflow-hidden rounded-2xl bg-pitch-900 lg:h-[calc(100dvh-10rem)]">
      <ol
        ref={listRef}
        role="log"
        aria-live="polite"
        aria-label="Fan chat"
        onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}
        className="flex-1 space-y-2 overflow-y-auto p-3"
      >
        {!messages.length && <li><Empty icon="chat" title="No messages yet" hint="Start the conversation about this match." /></li>}
        {messages.map((m) => {
          const mine = m.userId === user?.id;
          return (
            <li key={m.id} className={cx('flex flex-col', mine ? 'items-end' : 'items-start')}>
              <span className="px-1 text-xs text-slate-400">{mine ? 'You' : m.name} · {time(m.createdAt)}</span>
              <p className={isReaction(m.text) ? 'px-1 text-4xl leading-tight' : cx('max-w-[85%] rounded-2xl px-3.5 py-2 text-[15px] break-words', mine ? 'rounded-br-sm bg-amber-400 text-pitch-950' : 'rounded-bl-sm bg-pitch-700')}>{m.text}</p>
            </li>
          );
        })}
      </ol>

      {user ? (
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); void send(text); }} className="bg-pitch-800 p-3">
          {error && (
            <p role="alert" className={cx('mb-2 rounded-lg px-3 py-2 text-sm', error.kind === 'blocked' ? 'bg-red-500/15 text-red-200' : 'bg-amber-500/15 text-amber-200')}>
              {error.msg}{cooldown > 0 && ` Try again in ${cooldown}s.`}
            </p>
          )}
          <div role="group" aria-label="Quick reactions" className="mb-2 flex gap-2">
            {REACTIONS.map(([emoji, name]) => (
              <button key={emoji} type="button" aria-label={`Send ${name} reaction`} disabled={sending || cooldown > 0} onClick={() => void send(emoji)}
                className="grid h-11 flex-1 place-items-center rounded-xl bg-pitch-700 text-xl transition hover:bg-pitch-600 active:scale-95 disabled:opacity-50 sm:max-w-16">{emoji}</button>
            ))}
          </div>
          <div className="flex gap-2">
            <label htmlFor="chat-input" className="sr-only">Message</label>
            <input
              id="chat-input"
              value={text}
              maxLength={MAX}
              onChange={(e) => setText(e.target.value)}
              placeholder="Say something about the match…"
              autoComplete="off"
              aria-describedby="chat-count"
              className="min-w-0 flex-1 rounded-xl bg-pitch-700 px-3 py-2.5 text-base placeholder:text-slate-500"
            />
            <Button type="submit" disabled={!text.trim() || sending || cooldown > 0}>{cooldown ? `${cooldown}s` : <><Icon name="send" />{sending ? 'Sending…' : 'Send'}</>}</Button>
          </div>
          <p id="chat-count" className={cx('mt-1 text-right text-xs', text.length > MAX - 60 ? 'text-amber-300' : 'sr-only')}>{text.length}/{MAX}</p>
        </form>
      ) : (
        <div className="flex items-center justify-between gap-3 bg-pitch-800 p-3 text-sm text-slate-300">
          <span>Sign in to join the chat.</span>
          <Button onClick={onSignIn}>Sign in</Button>
        </div>
      )}
    </div>
  );
}
