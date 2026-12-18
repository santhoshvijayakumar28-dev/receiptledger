import { useState, type FormEvent } from 'react';
import { Search, Trash2, X, FileText, Plus, Download, Pencil } from 'lucide-react';
import type { ExpenseSummary, ExtractedReceiptDraft, ReceiptRecord } from '../types';
import { EXPENSE_CATEGORIES } from '../types';

interface LedgerViewProps {
  receipts: ReceiptRecord[];
  summary: ExpenseSummary | null;
  loading: boolean;
  selectedCategory: string;
  searchQuery: string;
  startDate: string;
  endDate: string;
  onCategoryChange: (category: string) => void;
  onSearchChange: (query: string) => void;
  onStartDateChange: (date: string) => void;
  onEndDateChange: (date: string) => void;
  onUpdateReceipt: (id: string, draft: Partial<ExtractedReceiptDraft>) => Promise<ReceiptRecord>;
  onDeleteReceipt: (id: string) => Promise<void>;
  onNavigateUpload: () => void;
}

function formatAmount(amount: number, currency = 'INR'): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: currency || 'INR',
    maximumFractionDigits: 2,
  }).format(amount);
}

export function LedgerView({
  receipts,
  summary,
  loading,
  selectedCategory,
  searchQuery,
  startDate,
  endDate,
  onCategoryChange,
  onSearchChange,
  onStartDateChange,
  onEndDateChange,
  onUpdateReceipt,
  onDeleteReceipt,
  onNavigateUpload,
}: LedgerViewProps) {
  const [selectedReceipt, setSelectedReceipt] = useState<ReceiptRecord | null>(null);
  const [editing, setEditing] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [editForm, setEditForm] = useState<{
    merchant: string;
    category: string;
    amount: number;
    purchase_date: string;
    payment_method: string;
    notes: string;
  }>({
    merchant: '',
    category: 'Other',
    amount: 0,
    purchase_date: '',
    payment_method: 'Card',
    notes: '',
  });

  const filterCategories = ['All', ...EXPENSE_CATEGORIES];

  function openInspector(receipt: ReceiptRecord) {
    setSelectedReceipt(receipt);
    setEditing(false);
    setEditError(null);
    setEditForm({
      merchant: receipt.merchant,
      category: receipt.category,
      amount: receipt.amount,
      purchase_date: receipt.purchase_date,
      payment_method: receipt.payment_method,
      notes: receipt.notes || '',
    });
  }

  async function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!selectedReceipt) return;
    setSavingEdit(true);
    setEditError(null);
    try {
      const updated = await onUpdateReceipt(selectedReceipt.id, {
        merchant: editForm.merchant,
        category: editForm.category,
        amount: editForm.amount,
        purchase_date: editForm.purchase_date,
        payment_method: editForm.payment_method,
        notes: editForm.notes || null,
      });
      setSelectedReceipt(updated);
      setEditing(false);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to update receipt.');
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleDelete(id: string) {
    setDeletingId(id);
    try {
      await onDeleteReceipt(id);
      if (selectedReceipt?.id === id) {
        setSelectedReceipt(null);
      }
    } finally {
      setDeletingId(null);
    }
  }

  const maxCategoryTotal =
    summary && summary.by_category.length > 0
      ? Math.max(...summary.by_category.map((c) => c.total), 1)
      : 1;

  return (
    <div className="space-y-6">
      {/* KPI Metrics Row */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Total Spend</p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {summary ? formatAmount(summary.total_spend) : '₹0.00'}
          </p>
          <p className="mt-1 text-xs text-slate-500">Live SQL ledger sum</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Receipts Indexed</p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {summary ? summary.receipt_count : 0}
          </p>
          <p className="mt-1 text-xs text-slate-500">Synced across SQL & vectors</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Average Ticket</p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {summary ? formatAmount(summary.average_ticket) : '₹0.00'}
          </p>
          <p className="mt-1 text-xs text-slate-500">Mean per invoice</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Top Category</p>
          <p className="mt-2 text-xl font-semibold text-slate-900 truncate">
            {summary?.top_category || 'None yet'}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {summary?.by_category?.[0]
              ? `${summary.by_category[0].count} receipts · ${formatAmount(summary.by_category[0].total)}`
              : 'Upload a receipt to track'}
          </p>
        </div>
      </section>

      {/* Category Spend Distribution */}
      {summary && summary.by_category.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between gap-4 mb-4">
            <h2 className="text-sm font-semibold text-slate-900">Spend Breakdown by Category</h2>
            <a
              href="/api/receipts/export"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </a>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-3">
            {summary.by_category.map((item) => {
              const pct = Math.max(4, Math.round((item.total / maxCategoryTotal) * 100));
              return (
                <div key={item.category} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <span className="font-medium text-slate-700 truncate">{item.category}</span>
                    <span className="font-mono text-slate-900 tabular-nums shrink-0">
                      {formatAmount(item.total)} ({item.count})
                    </span>
                  </div>
                  <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-teal-700 rounded-full"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Filter & Search Toolbar + Table */}
      <section className="bg-white border border-slate-200 rounded-lg">
        <div className="p-4 border-b border-slate-200 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Search merchant, category, or receipt text..."
                aria-label="Search receipts"
                className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                aria-label="Start date"
                value={startDate}
                onChange={(e) => onStartDateChange(e.target.value)}
                className="px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md text-slate-700"
              />
              <span className="text-xs text-slate-400">to</span>
              <input
                type="date"
                aria-label="End date"
                value={endDate}
                onChange={(e) => onEndDateChange(e.target.value)}
                className="px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md text-slate-700"
              />
              {(startDate || endDate) && (
                <button
                  type="button"
                  onClick={() => {
                    onStartDateChange('');
                    onEndDateChange('');
                  }}
                  className="text-xs text-slate-500 hover:text-slate-900 px-2 py-1 cursor-pointer"
                >
                  Clear dates
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1 overflow-x-auto pb-1">
            {filterCategories.slice(0, 7).map((category) => {
              const active = selectedCategory === category;
              return (
                <button
                  key={category}
                  type="button"
                  onClick={() => onCategoryChange(category)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                  }`}
                >
                  {category}
                </button>
              );
            })}
          </div>
        </div>

        {/* Data Table */}
        {loading ? (
          <div className="divide-y divide-slate-200">
            {[1, 2, 3, 4].map((row) => (
              <div key={row} className="px-4 py-3.5 flex items-center justify-between gap-4">
                <div className="h-4 w-40 bg-slate-200 rounded" />
                <div className="h-4 w-28 bg-slate-100 rounded" />
                <div className="h-4 w-24 bg-slate-100 rounded" />
                <div className="h-4 w-20 bg-slate-200 rounded" />
              </div>
            ))}
          </div>
        ) : receipts.length === 0 ? (
          <div className="px-6 py-14 text-center max-w-md mx-auto">
            <FileText className="w-8 h-8 text-slate-400 mx-auto" />
            <h3 className="mt-3 text-base font-semibold text-slate-900">No matching receipts</h3>
            <p className="mt-1.5 text-sm text-slate-500">
              Upload a receipt PDF, image, or text invoice to extract line items and index it for search.
            </p>
            <button
              type="button"
              onClick={onNavigateUpload}
              className="mt-5 inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Upload Receipt
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-4">Merchant</th>
                  <th className="py-2.5 px-4">Category</th>
                  <th className="py-2.5 px-4">Payment</th>
                  <th className="py-2.5 px-4 text-right">Amount</th>
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {receipts.map((receipt) => (
                  <tr
                    key={receipt.id}
                    onClick={() => openInspector(receipt)}
                    className="hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    <td className="py-2.5 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                      {receipt.purchase_date}
                    </td>
                    <td className="py-2.5 px-4 font-medium text-slate-900">
                      <div>{receipt.merchant}</div>
                      {receipt.notes && (
                        <div className="text-xs font-normal text-slate-500 truncate max-w-xs">
                          {receipt.notes}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">
                      {receipt.category}
                    </td>
                    <td className="py-2.5 px-4 text-slate-500 whitespace-nowrap">
                      {receipt.payment_method}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-medium text-slate-900 tabular-nums whitespace-nowrap">
                      {formatAmount(receipt.amount, receipt.currency)}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        aria-label={`Delete ${receipt.merchant} receipt`}
                        disabled={deletingId === receipt.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDelete(receipt.id);
                        }}
                        className="p-1.5 text-slate-400 hover:text-red-600 rounded transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Receipt Slide-Over Inspector & Inline Editor */}
      {selectedReceipt && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/30 flex justify-end"
          onClick={() => setSelectedReceipt(null)}
        >
          <aside
            className="w-full max-w-lg bg-white h-full border-l border-slate-200 flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-slate-900 truncate">
                  {selectedReceipt.merchant}
                </h3>
                <p className="text-xs text-slate-500">
                  {selectedReceipt.purchase_date} · {selectedReceipt.category} · {selectedReceipt.payment_method}
                </p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setEditing((prev) => !prev)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  {editing ? 'Cancel' : 'Edit'}
                </button>
                <button
                  type="button"
                  aria-label="Close inspector"
                  onClick={() => setSelectedReceipt(null)}
                  className="p-2 text-slate-400 hover:text-slate-900 rounded-md cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {editing ? (
                <form onSubmit={handleSaveEdit} className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Merchant</label>
                    <input
                      type="text"
                      required
                      value={editForm.merchant}
                      onChange={(e) => setEditForm({ ...editForm, merchant: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">Category</label>
                      <select
                        value={editForm.category}
                        onChange={(e) => setEditForm({ ...editForm, category: e.target.value })}
                        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-white"
                      >
                        {EXPENSE_CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">Amount</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        required
                        value={editForm.amount}
                        onChange={(e) => setEditForm({ ...editForm, amount: Number(e.target.value) })}
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-md"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">Date</label>
                      <input
                        type="date"
                        required
                        value={editForm.purchase_date}
                        onChange={(e) => setEditForm({ ...editForm, purchase_date: e.target.value })}
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">Payment Method</label>
                      <input
                        type="text"
                        required
                        value={editForm.payment_method}
                        onChange={(e) => setEditForm({ ...editForm, payment_method: e.target.value })}
                        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Notes</label>
                    <input
                      type="text"
                      value={editForm.notes}
                      onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md"
                    />
                  </div>
                  {editError && <p className="text-xs text-red-600">{editError}</p>}
                  <div className="flex justify-end gap-2">
                    <button
                      type="submit"
                      disabled={savingEdit}
                      className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer disabled:opacity-50"
                    >
                      {savingEdit ? 'Re-indexing...' : 'Save & Re-index'}
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <div className="flex items-baseline justify-between pb-4 border-b border-slate-200">
                    <span className="text-sm text-slate-500">Total Amount</span>
                    <span className="text-2xl font-semibold font-mono text-slate-900 tabular-nums">
                      {formatAmount(selectedReceipt.amount, selectedReceipt.currency)}
                    </span>
                  </div>

                  {selectedReceipt.notes && (
                    <div className="text-sm text-slate-700">{selectedReceipt.notes}</div>
                  )}

                  {selectedReceipt.line_items.length > 0 && (
                    <div>
                      <h4 className="text-xs font-semibold text-slate-500 mb-2">Extracted Line Items</h4>
                      <div className="border border-slate-200 rounded-md divide-y divide-slate-200">
                        {selectedReceipt.line_items.map((item, index) => (
                          <div key={index} className="px-3 py-2 flex items-center justify-between text-sm gap-4">
                            <span className="text-slate-800 truncate">
                              {item.name} <span className="text-slate-400">× {item.quantity}</span>
                            </span>
                            <span className="font-mono text-slate-900 tabular-nums shrink-0">
                              {formatAmount(item.price, selectedReceipt.currency)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div>
                    <h4 className="text-xs font-semibold text-slate-500 mb-2">
                      Original Receipt Text
                    </h4>
                    <pre className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-700 whitespace-pre-wrap font-mono leading-relaxed">
                      {selectedReceipt.raw_text}
                    </pre>
                  </div>
                </>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
