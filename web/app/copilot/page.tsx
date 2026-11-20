"use client";
import { Send } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button, Card, ErrorNote, inputClass, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { title } from "@/lib/utils";

interface Answer {
  answer: string;
  tools_used: string[];
  sources: string[];
}

const EXAMPLES = ["What is the SEBI fee cap per family?", "How is Priya doing?", "Which proposals are waiting?", "Do I have to disclose my AI use to clients?"];

export default function CopilotPage() {
  const [question, setQuestion] = useState("");
  const [history, setHistory] = useState<{ q: string; a: Answer }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const ask = async (q: string) => {
    setBusy(true);
    setError("");
    try {
      const a = await api<Answer>("/copilot/ask", { body: { question: q } });
      setHistory((h) => [{ q, a }, ...h]);
      setQuestion("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (question.trim()) void ask(question.trim());
  };

  return (
    <>
      <PageHeader title="Copilot" subtitle="Answers from your firm's data and the rulebook, using read-only tools. You make the final decision." />
      <Card>
        <form onSubmit={submit} className="flex gap-2">
          <input aria-label="Your question" className={inputClass} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Ask about a client, a rule or your queue" />
          <Button type="submit" busy={busy} aria-label="Ask" disabled={!question.trim()}><Send className="size-4" aria-hidden /></Button>
        </form>
        <div className="mt-3 flex flex-wrap gap-2">
          {EXAMPLES.map((e) => <button key={e} disabled={busy} onClick={() => ask(e)} className="rounded-full border border-line px-3 py-1 text-[13px] text-ink-2 hover:bg-surface-2 disabled:opacity-50">{e}</button>)}
        </div>
      </Card>
      {error && <div className="mt-4"><ErrorNote message={error} /></div>}
      <div className="mt-4 space-y-3">
        {history.map(({ q, a }, i) => (
          <Card key={i} title={q}>
            <p className="text-sm leading-relaxed">{a.answer}</p>
            <p className="mt-2 text-xs text-ink-3">Tools: {a.tools_used.map(title).join(", ") || "none"}{a.sources.length > 0 && ` · Sources: ${a.sources.join("; ")}`}</p>
          </Card>
        ))}
      </div>
    </>
  );
}
