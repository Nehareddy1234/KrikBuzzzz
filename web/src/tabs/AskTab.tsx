import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError } from '../lib/api';
import { Button, Card, cx } from '../components/ui';

interface QA { id: number; q: string; a?: string; source?: string; error?: string }

const SUGGESTIONS = ['Who is the top scorer?', "What's the score?", 'Who has the most wickets?', 'What is the required rate?', 'How many sixes so far?', 'Biggest over?'];

// Web Speech API (Chrome/Edge/Safari); absent elsewhere, in which case the mic button is hidden.
const SpeechRecognition: any = typeof window !== 'undefined' && ((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);

export function AskTab({ matchId }: { matchId: string }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState<QA[]>([]);
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const recRef = useRef<any>(null);
  const nextId = useRef(1);

  useEffect(() => () => recRef.current?.abort?.(), []);

  const ask = async (question: string) => {
    const text = question.trim();
    if (!text || busy) return;
    const id = nextId.current++;
    setItems((xs) => [{ id, q: text }, ...xs]);
    setQ('');
    setBusy(true);
    try {
      const r = await api<{ answer: string; source: string }>(`/matches/${matchId}/ask`, { body: { question: text } });
      setItems((xs) => xs.map((x) => (x.id === id ? { ...x, a: r.answer, source: r.source } : x)));
    } catch (e) {
      const err = e as ApiError;
      const msg = err.status === 429 ? 'Too many questions: wait a minute and try again.' : err.message;
      setItems((xs) => xs.map((x) => (x.id === id ? { ...x, error: msg } : x)));
    } finally { setBusy(false); }
  };

  const listen = () => {
    if (listening) { recRef.current?.stop(); return; }
    const rec = new SpeechRecognition();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.onresult = (e: any) => { const t = e.results[0][0].transcript; setQ(t); void ask(t); };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  };

  const submit = (e: FormEvent) => { e.preventDefault(); void ask(q); };

  return (
    <div className="space-y-4">
      <Card>
        <form onSubmit={submit} className="flex gap-2">
          <label htmlFor="ask-input" className="sr-only">Ask a question about this match</label>
          <input
            id="ask-input"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            maxLength={300}
            placeholder="Ask about this match…"
            className="min-w-0 flex-1 rounded-xl bg-pitch-700 px-3 py-2.5 text-sm placeholder:text-slate-500"
          />
          {SpeechRecognition && (
            <Button type="button" variant="subtle" onClick={listen} aria-pressed={listening} aria-label={listening ? 'Stop listening' : 'Ask by voice'}>
              <span aria-hidden>{listening ? '⏹' : '🎙️'}</span>
            </Button>
          )}
          <Button type="submit" disabled={!q.trim() || busy}>Ask</Button>
        </form>
        <div className="mt-3 flex flex-wrap gap-2" aria-label="Suggested questions">
          {SUGGESTIONS.map((s) => (
            <button key={s} onClick={() => ask(s)} disabled={busy} className="rounded-full bg-pitch-700 px-3 py-1 text-xs text-slate-200 hover:bg-pitch-600 disabled:opacity-50">{s}</button>
          ))}
        </div>
        <p className="mt-3 text-xs text-slate-500">Answers come only from this match's recorded balls. If the data can't answer, it says so instead of guessing.</p>
      </Card>

      <ol className="space-y-3" aria-live="polite" aria-label="Answers">
        {items.map((x) => (
          <li key={x.id} className="animate-fade-in space-y-1">
            <p className="text-sm font-medium text-slate-200">Q: {x.q}</p>
            {x.error ? <p role="alert" className="text-sm text-red-300">{x.error}</p>
              : x.a === undefined ? <p className="text-sm text-slate-500">Thinking…</p>
              : <p className={cx('rounded-xl px-3 py-2 text-sm', x.source === 'refusal' ? 'bg-pitch-700 text-slate-300' : 'bg-emerald-500/10 text-emerald-100')}>{x.a}</p>}
          </li>
        ))}
      </ol>
    </div>
  );
}
