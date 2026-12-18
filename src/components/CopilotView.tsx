import { useState, type FormEvent } from 'react';
import { Send, ArrowUpRight, FileText, X } from 'lucide-react';
import { askCopilotStream } from '../api/client';
import type { SourceCitation } from '../types';

interface CopilotViewProps {
  backendOnline: boolean;
}

interface ChatTurn {
  id: string;
  question: string;
  stage?: string;
  streaming: boolean;
  answer: string;
  citations: SourceCitation[];
  error?: string;
}

const STARTER_PROMPTS = [
  'How much did I spend on Electronics in total?',
  'Which receipt includes a 2-year warranty or battery degradation coverage?',
  'Check my Amazon purchases over 2,000 INR — what is the return or warranty window?',
  'What is my baggage allowance for the Bengaluru flight?',
];

function formatAmount(amount: number, currency = 'INR'): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: currency || 'INR',
    maximumFractionDigits: 2,
  }).format(amount);
}

export function CopilotView({ backendOnline }: CopilotViewProps) {
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [activeCitation, setActiveCitation] = useState<SourceCitation | null>(null);

  async function submitQuestion(text: string) {
    const trimmed = text.trim();
    if (!trimmed || asking) return;

    const id = `${Date.now()}`;
    setTurns((prev) => [
      ...prev,
      {
        id,
        question: trimmed,
        stage: 'Analyzing receipts...',
        streaming: true,
        answer: '',
        citations: [],
      },
    ]);
    setQuestion('');
    setAsking(true);

    try {
      await askCopilotStream(trimmed, {
        onStage: () => {
          setTurns((prev) =>
            prev.map((t) => (t.id === id ? { ...t, stage: 'Reviewing matching receipts...' } : t))
          );
        },
        onContext: (ctx) => {
          setTurns((prev) =>
            prev.map((t) => (t.id === id ? { ...t, citations: ctx.citations } : t))
          );
        },
        onDelta: (deltaText) => {
          setTurns((prev) =>
            prev.map((t) =>
              t.id === id ? { ...t, stage: undefined, answer: t.answer + deltaText } : t
            )
          );
        },
      });

      setTurns((prev) =>
        prev.map((t) => (t.id === id ? { ...t, streaming: false, stage: undefined } : t))
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to answer right now.';
      setTurns((prev) =>
        prev.map((t) =>
          t.id === id ? { ...t, streaming: false, stage: undefined, error: message } : t
        )
      );
    } finally {
      setAsking(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void submitQuestion(question);
  }

  return (
    <div className="max-w-4xl mx-auto">
      <section className="bg-white border border-slate-200 rounded-lg flex flex-col min-h-[580px]">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">Expense Assistant</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Ask questions about spending totals, warranty coverage, return policies, or individual receipt line items.
          </p>
        </div>

        <div className="flex-1 p-6 space-y-6 overflow-y-auto">
          {turns.length === 0 ? (
            <div className="py-8 space-y-6">
              <p className="text-sm text-slate-600">
                Try one of these questions or ask anything about your uploaded receipts and invoices.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={!backendOnline}
                    onClick={() => void submitQuestion(prompt)}
                    className="text-left px-4 py-3 text-sm text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md flex items-center justify-between gap-3 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <span>{prompt}</span>
                    <ArrowUpRight className="w-4 h-4 text-slate-400 shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          ) : (
            turns.map((turn) => (
              <div key={turn.id} className="space-y-3 pb-5 border-b border-slate-100 last:border-b-0">
                <div className="text-sm font-semibold text-slate-900">{turn.question}</div>

                {turn.stage && !turn.answer && (
                  <p className="text-xs text-teal-700">{turn.stage}</p>
                )}

                {turn.error && <p className="text-xs text-red-600">{turn.error}</p>}

                {turn.answer && (
                  <p className="text-sm text-slate-700 whitespace-pre-line leading-relaxed">
                    {turn.answer}
                  </p>
                )}

                {!turn.streaming && turn.citations.length > 0 && (
                  <div className="pt-1 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-500">
                    <span className="font-medium text-slate-600">Sources:</span>
                    {turn.citations.map((cite, idx) => (
                      <button
                        key={`${cite.receipt_id}-${idx}`}
                        type="button"
                        onClick={() => setActiveCitation(cite)}
                        className="inline-flex items-center gap-1 text-teal-700 hover:text-teal-800 hover:underline cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>
                          {cite.merchant} ({cite.purchase_date})
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        <form onSubmit={handleSubmit} className="p-4 border-t border-slate-200 flex items-center gap-2">
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            disabled={!backendOnline || asking}
            placeholder={
              backendOnline
                ? 'Ask about totals, warranties, merchants, or items...'
                : 'Service unavailable...'
            }
            className="flex-1 px-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700 disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={!backendOnline || asking || !question.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Send className="w-4 h-4" />
            Ask
          </button>
        </form>
      </section>

      {/* Clean Source Receipt Modal when clicking a citation */}
      {activeCitation && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/30 flex items-center justify-center p-4"
          onClick={() => setActiveCitation(null)}
        >
          <div
            className="w-full max-w-lg bg-white border border-slate-200 rounded-lg overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900">{activeCitation.merchant}</h3>
                <p className="text-xs text-slate-500">
                  {activeCitation.purchase_date} · {activeCitation.category} ·{' '}
                  <span className="font-mono tabular-nums">
                    {formatAmount(activeCitation.amount, activeCitation.currency)}
                  </span>
                </p>
              </div>
              <button
                type="button"
                aria-label="Close source preview"
                onClick={() => setActiveCitation(null)}
                className="p-1.5 text-slate-400 hover:text-slate-900 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5">
              <p className="text-xs font-medium text-slate-500 mb-2">Matched Receipt Excerpt</p>
              <p className="text-sm text-slate-700 leading-relaxed bg-slate-50 border border-slate-200 rounded-md p-3.5">
                {activeCitation.excerpt}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
