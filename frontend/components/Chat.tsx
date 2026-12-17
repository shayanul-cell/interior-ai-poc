'use client';

import { Fragment, useEffect, useRef, useState } from 'react';

export interface ChatMsg {
  role: 'user' | 'assistant';
  text: string;
  changes?: number; // design changes this reply made (one undo step)
  error?: boolean;
}

const SUGGEST = [
  'Explain my floor plan',
  'Which details are missing?',
  'Is a false ceiling shown?',
  'Size of the master bedroom',
  'Lighting points in the kitchen',
  'Change the TV unit to a marble finish',
  'Paint the master bedroom sage',
  'Add a plant to bedroom 2',
  'Move the sofa 30 cm forward',
  'Suggest a colour palette for the kitchen',
];

/** **bold**, "- " bullets and line breaks: enough for the assistant's replies, with no HTML injection. */
function Rich({ text }: { text: string }) {
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith('**') && p.endsWith('**') ? <b key={i}>{p.slice(2, -2)}</b> : <Fragment key={i}>{p}</Fragment>));
  const blocks = text.split(/\n{2,}/);
  return (
    <>
      {blocks.map((b, i) => {
        const lines = b.split('\n');
        const items = lines.filter((l) => l.startsWith('- '));
        const head = lines.filter((l) => !l.startsWith('- '));
        return (
          <div key={i} className="blk">
            {head.map((l, j) => <p key={j}>{inline(l)}</p>)}
            {items.length > 0 && <ul>{items.map((l, j) => <li key={j}>{inline(l.slice(2))}</li>)}</ul>}
          </div>
        );
      })}
    </>
  );
}

export default function Chat({ messages, busy, onSend, onClear }: { messages: ChatMsg[]; busy: boolean; onSend: (t: string) => void; onClear: () => void }) {
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [messages, busy]);
  const send = (t: string) => {
    if (!t.trim() || busy) return;
    onSend(t.trim());
    setText('');
  };
  return (
    <div className="chat">
      <p className="note engine">Built-in assistant: answers come from your plan&apos;s extracted data, and every change is size-checked before it is made. You can plug in an AI model later.</p>
      <div className="msgs" aria-live="polite">
        {messages.length === 0 && (
          <div className="chips-wrap">
            {SUGGEST.map((s) => <button key={s} className="chip sm" onClick={() => send(s)}>{s}</button>)}
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`msg ${m.role}${m.error ? ' err' : ''}`}>
            {m.role === 'assistant' ? <Rich text={m.text} /> : m.text}
            {m.changes ? <small className="undo-hint">{m.changes} change{m.changes > 1 ? 's' : ''} made · Ctrl/⌘ Z undoes</small> : null}
          </div>
        ))}
        {busy && <div className="msg assistant typing">Working…</div>}
        <div ref={end} />
      </div>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); send(text); }}>
        <textarea
          value={text} rows={2} placeholder="Ask about the plan or describe a change…" aria-label="Message"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(text); } }}
        />
        <div className="row">
          {messages.length > 0 && <button type="button" className="btn sm" onClick={onClear}>Clear</button>}
          <button className="btn sm pri" type="submit" disabled={busy || !text.trim()}>Send</button>
        </div>
      </form>
    </div>
  );
}
