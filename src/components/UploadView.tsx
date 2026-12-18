import { useState, type ChangeEvent, type FormEvent } from 'react';
import { Upload, FileText, Check, Plus, Trash2 } from 'lucide-react';
import { extractReceiptFile, extractReceiptText, saveReceipt } from '../api/client';
import { EXPENSE_CATEGORIES, type ExtractedReceiptDraft } from '../types';

interface UploadViewProps {
  backendOnline: boolean;
  onSaved: () => Promise<void>;
}

const SAMPLE_RECEIPTS: { label: string; text: string }[] = [
  {
    label: 'Apple Store Invoice',
    text: `APPLE INDIA PVT LTD
Invoice #APL-2026-55210
Date: 2026-12-14
Payment: Corporate Visa

Items:
1. MacBook Pro 14-inch M4 (16GB / 512GB) x1 - 169900.00
2. AppleCare+ 3-Year Protection Plan x1 - 24900.00

GST (18% included)
Total Paid: INR 194800.00
Terms: 3-year AppleCare+ covers accidental damage protection and battery service if capacity drops below 80%.`,
  },
  {
    label: 'AWS Cloud Billing',
    text: `AMAZON WEB SERVICES INDIA
Invoice #AWS-IN-2026-9081
Billing Period: 2026-11-01 to 2026-11-30
Date: 2026-12-01
Payment: Auto-Debit Credit Card

1. Amazon RDS PostgreSQL (db.t4g.medium) - 3420.00
2. Amazon EC2 Compute Instances - 4180.00
3. S3 Object Storage & Data Transfer - 640.00

Total Charged: INR 8240.00
Notes: Production cloud hosting for client API services.`,
  },
];

export function UploadView({ backendOnline, onSaved }: UploadViewProps) {
  const [inputMode, setInputMode] = useState<'file' | 'text'>('file');
  const [rawTextInput, setRawTextInput] = useState('');
  const [extracting, setExtracting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [draft, setDraft] = useState<ExtractedReceiptDraft | null>(null);

  async function handleFileSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setSuccessMsg(null);
    setExtracting(true);
    try {
      const extracted = await extractReceiptFile(file);
      setDraft(extracted);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to extract receipt file.');
    } finally {
      setExtracting(false);
      e.target.value = '';
    }
  }

  async function handleTextExtract() {
    if (!rawTextInput.trim()) return;
    setError(null);
    setSuccessMsg(null);
    setExtracting(true);
    try {
      const extracted = await extractReceiptText(rawTextInput.trim(), 'pasted_receipt.txt');
      setDraft(extracted);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to extract receipt text.');
    } finally {
      setExtracting(false);
    }
  }

  function handleStartManualDraft() {
    setError(null);
    setSuccessMsg(null);
    setDraft({
      merchant: '',
      category: 'Electronics',
      amount: 0,
      currency: 'INR',
      purchase_date: new Date().toISOString().slice(0, 10),
      payment_method: 'Card',
      notes: '',
      line_items: [],
      raw_text: rawTextInput.trim() || '',
      filename: null,
    });
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!draft) return;
    setError(null);
    setSuccessMsg(null);
    setSaving(true);
    try {
      await saveReceipt(draft);
      setSuccessMsg(`Saved ${draft.merchant} to your expense ledger.`);
      setDraft(null);
      setRawTextInput('');
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save receipt.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left: Ingestion Input */}
      <section className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-base font-semibold text-slate-900">Ingest Receipt</h2>
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
            <button
              type="button"
              onClick={() => setInputMode('file')}
              className={`px-3 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                inputMode === 'file' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Upload File
            </button>
            <button
              type="button"
              onClick={() => setInputMode('text')}
              className={`px-3 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                inputMode === 'text' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Paste Text
            </button>
          </div>
        </div>

        {inputMode === 'file' ? (
          <label className="block border border-dashed border-slate-300 hover:border-teal-700 rounded-lg p-8 text-center cursor-pointer transition-colors bg-slate-50/50">
            <Upload className="w-7 h-7 text-slate-400 mx-auto" />
            <p className="mt-3 text-sm font-medium text-slate-900">
              {extracting ? 'Extracting fields & line items...' : 'Select PDF, PNG, JPG, or TXT receipt'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Multimodal OCR extracts merchant, totals, and terms for review
            </p>
            <input
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.md"
              disabled={extracting || !backendOnline}
              onChange={handleFileSelect}
              className="sr-only"
            />
          </label>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <label htmlFor="raw-receipt-text" className="text-xs font-medium text-slate-600">
                Raw Invoice or Receipt Text
              </label>
              <div className="flex items-center gap-3">
                {SAMPLE_RECEIPTS.map((sample) => (
                  <button
                    key={sample.label}
                    type="button"
                    onClick={() => setRawTextInput(sample.text)}
                    className="text-xs font-medium text-teal-700 hover:text-teal-800 cursor-pointer"
                  >
                    {sample.label}
                  </button>
                ))}
              </div>
            </div>
            <textarea
              id="raw-receipt-text"
              rows={9}
              value={rawTextInput}
              onChange={(e) => setRawTextInput(e.target.value)}
              placeholder="Paste receipt text, line items, and warranty notes..."
              className="w-full p-3 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={extracting || !rawTextInput.trim() || !backendOnline}
                onClick={handleTextExtract}
                className="flex-1 px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                {extracting ? 'Extracting Fields...' : 'Extract Fields'}
              </button>
              <button
                type="button"
                onClick={handleStartManualDraft}
                className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-md transition-colors cursor-pointer whitespace-nowrap"
              >
                Fill Manually
              </button>
            </div>
          </div>
        )}

        {error && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
            Error: {error}
          </div>
        )}

        {successMsg && (
          <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-800 flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}
      </section>

      {/* Right: Human-in-the-Loop Confirmation Form */}
      <section className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-6">
        <h2 className="text-base font-semibold text-slate-900">Review & Confirm Details</h2>
        <p className="mt-1 text-xs text-slate-500">
          Review and edit the extracted invoice details before saving to your expense ledger.
        </p>

        {!draft ? (
          <div className="py-16 text-center">
            <FileText className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="mt-3 text-sm text-slate-500">
              Upload a receipt or extract text on the left to preview structured fields here.
            </p>
          </div>
        ) : (
          <form onSubmit={handleSave} className="mt-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Merchant</label>
                <input
                  type="text"
                  required
                  value={draft.merchant}
                  onChange={(e) => setDraft({ ...draft, merchant: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:outline-none focus:border-teal-700"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Category</label>
                <select
                  value={draft.category}
                  onChange={(e) => setDraft({ ...draft, category: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:border-teal-700"
                >
                  {EXPENSE_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Total Amount</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={draft.amount}
                  onChange={(e) => setDraft({ ...draft, amount: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-md focus:outline-none focus:border-teal-700"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Currency</label>
                  <input
                    type="text"
                    maxLength={5}
                    required
                    value={draft.currency}
                    onChange={(e) => setDraft({ ...draft, currency: e.target.value.toUpperCase() })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-md focus:outline-none focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Date</label>
                  <input
                    type="date"
                    required
                    value={draft.purchase_date}
                    onChange={(e) => setDraft({ ...draft, purchase_date: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-md focus:outline-none focus:border-teal-700"
                  />
                </div>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-medium text-slate-600">Line Items</label>
                <button
                  type="button"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      line_items: [...draft.line_items, { name: '', quantity: 1, price: 0 }],
                    })
                  }
                  className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-800 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Item
                </button>
              </div>
              {draft.line_items.length > 0 && (
                <div className="space-y-2">
                  {draft.line_items.map((item, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                      <input
                        type="text"
                        placeholder="Item description"
                        value={item.name}
                        onChange={(e) => {
                          const next = [...draft.line_items];
                          next[idx] = { ...next[idx], name: e.target.value };
                          setDraft({ ...draft, line_items: next });
                        }}
                        className="col-span-6 px-2.5 py-1.5 text-xs border border-slate-200 rounded-md"
                      />
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={item.quantity}
                        onChange={(e) => {
                          const next = [...draft.line_items];
                          next[idx] = { ...next[idx], quantity: Number(e.target.value) };
                          setDraft({ ...draft, line_items: next });
                        }}
                        className="col-span-2 px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                      />
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={item.price}
                        onChange={(e) => {
                          const next = [...draft.line_items];
                          next[idx] = { ...next[idx], price: Number(e.target.value) };
                          setDraft({ ...draft, line_items: next });
                        }}
                        className="col-span-3 px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                      />
                      <button
                        type="button"
                        aria-label="Remove line item"
                        onClick={() => {
                          setDraft({
                            ...draft,
                            line_items: draft.line_items.filter((_, i) => i !== idx),
                          });
                        }}
                        className="col-span-1 p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Receipt Text
              </label>
              <textarea
                rows={4}
                required
                value={draft.raw_text}
                onChange={(e) => setDraft({ ...draft, raw_text: e.target.value })}
                className="w-full p-2.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md"
              />
            </div>

            <div className="pt-2 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setDraft(null)}
                className="px-4 py-2 text-sm font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Discard
              </button>
              <button
                type="submit"
                disabled={saving || !backendOnline}
                className="px-4 py-2 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                {saving ? 'Saving...' : 'Save Receipt'}
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
