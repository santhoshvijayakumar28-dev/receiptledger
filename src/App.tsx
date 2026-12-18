import { useCallback, useEffect, useState } from 'react';
import { Receipt, Upload, MessageSquare, Plus, RefreshCw } from 'lucide-react';
import {
  deleteReceipt,
  fetchHealth,
  fetchReceipts,
  fetchSummary,
  updateReceipt,
} from './api/client';
import { CopilotView } from './components/CopilotView';
import { LedgerView } from './components/LedgerView';
import { UploadView } from './components/UploadView';
import type {
  ExpenseSummary,
  ExtractedReceiptDraft,
  HealthResponse,
  ReceiptRecord,
} from './types';

type ActiveTab = 'ledger' | 'upload' | 'copilot';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('ledger');
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [backendOnline, setBackendOnline] = useState(true);
  const [receipts, setReceipts] = useState<ReceiptRecord[]>([]);
  const [summary, setSummary] = useState<ExpenseSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const healthData = await fetchHealth();
      setHealth(healthData);
      setBackendOnline(true);

      const [receiptRows, summaryData] = await Promise.all([
        fetchReceipts({
          category: selectedCategory,
          search: searchQuery,
          startDate: startDate || undefined,
          endDate: endDate || undefined,
        }),
        fetchSummary(),
      ]);
      setReceipts(receiptRows);
      setSummary(summaryData);
    } catch {
      setBackendOnline(false);
      setHealth(null);
    } finally {
      setLoading(false);
    }
  }, [selectedCategory, searchQuery, startDate, endDate]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleUpdateReceipt(id: string, draft: Partial<ExtractedReceiptDraft>) {
    const updated = await updateReceipt(id, draft);
    await loadData();
    return updated;
  }

  async function handleDeleteReceipt(id: string) {
    await deleteReceipt(id);
    await loadData();
  }

  const navItems: { id: ActiveTab; label: string; icon: typeof Receipt }[] = [
    { id: 'ledger', label: 'Expense Ledger', icon: Receipt },
    { id: 'upload', label: 'Upload Receipt', icon: Upload },
    { id: 'copilot', label: 'Expense Assistant', icon: MessageSquare },
  ];

  const pageTitle =
    activeTab === 'ledger'
      ? 'Expense Ledger'
      : activeTab === 'upload'
      ? 'Upload Receipt'
      : 'Expense Assistant';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col md:flex-row">
      {/* Sidebar */}
      <aside className="w-full md:w-64 bg-white border-b md:border-b-0 md:border-r border-slate-200 flex flex-col shrink-0">
        <div className="px-6 py-5 border-b border-slate-200">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
            ReceiptLedger
          </span>
        </div>

        <nav className="p-3 flex md:flex-col gap-1 overflow-x-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="mt-auto p-4 border-t border-slate-200 hidden md:block text-xs text-slate-500">
          {health?.counts ? (
            <div className="flex items-center justify-between tabular-nums">
              <span>Saved Receipts</span>
              <span className="font-mono font-medium text-slate-800">{health.counts.receipts}</span>
            </div>
          ) : (
            <div className="flex items-center justify-between">
              <span>Status</span>
              <span className={backendOnline ? 'font-medium text-emerald-700' : 'font-medium text-amber-700'}>
                {backendOnline ? 'Ready' : 'Offline'}
              </span>
            </div>
          )}
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between gap-8">
          <h1 className="text-base font-semibold text-slate-900 truncate">
            Expenses / {pageTitle}
          </h1>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('upload')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Receipt
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-[1200px] w-full mx-auto space-y-6">
          {!loading && !backendOnline && (
            <div className="bg-white border border-amber-200 rounded-lg p-4 flex items-center justify-between gap-4">
              <p className="text-sm text-amber-800">
                Unable to reach the backend API service. Check that the server is running and retry.
              </p>
              <button
                type="button"
                onClick={() => void loadData()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 hover:bg-slate-50 rounded-md text-slate-700 cursor-pointer shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry
              </button>
            </div>
          )}

          {activeTab === 'ledger' && (
            <LedgerView
              receipts={receipts}
              summary={summary}
              loading={loading}
              selectedCategory={selectedCategory}
              searchQuery={searchQuery}
              startDate={startDate}
              endDate={endDate}
              onCategoryChange={setSelectedCategory}
              onSearchChange={setSearchQuery}
              onStartDateChange={setStartDate}
              onEndDateChange={setEndDate}
              onUpdateReceipt={handleUpdateReceipt}
              onDeleteReceipt={handleDeleteReceipt}
              onNavigateUpload={() => setActiveTab('upload')}
            />
          )}

          {activeTab === 'upload' && (
            <UploadView
              backendOnline={backendOnline}
              onSaved={async () => {
                await loadData();
                setActiveTab('ledger');
              }}
            />
          )}

          {activeTab === 'copilot' && <CopilotView backendOnline={backendOnline} />}
        </main>
      </div>
    </div>
  );
}
