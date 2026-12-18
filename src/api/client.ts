import type {
  CopilotAskResponse,
  ExpenseSummary,
  ExtractedReceiptDraft,
  HealthResponse,
  QueryIntent,
  QueryPlan,
  ReceiptRecord,
  SourceCitation,
  SqlSummaryContext,
} from '../types';

async function parseJsonOrThrow<T>(response: Response): Promise<T> {
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const data = await response.json();
      if (typeof data?.detail === 'string') {
        message = data.detail;
      }
    } catch {
      // Ignore non-JSON error body
    }
    throw new Error(message);
  }
  return response.json() as Promise<T>;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIndex = result.indexOf(',');
      resolve(commaIndex >= 0 ? result.slice(commaIndex + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch('/api/health');
  return parseJsonOrThrow<HealthResponse>(res);
}

export async function fetchReceipts(params?: {
  category?: string;
  search?: string;
  startDate?: string;
  endDate?: string;
}): Promise<ReceiptRecord[]> {
  const query = new URLSearchParams();
  if (params?.category && params.category !== 'All') {
    query.set('category', params.category);
  }
  if (params?.search?.trim()) {
    query.set('search', params.search.trim());
  }
  if (params?.startDate) {
    query.set('start_date', params.startDate);
  }
  if (params?.endDate) {
    query.set('end_date', params.endDate);
  }
  const suffix = query.toString() ? `?${query.toString()}` : '';
  const res = await fetch(`/api/receipts${suffix}`);
  return parseJsonOrThrow<ReceiptRecord[]>(res);
}

export async function fetchSummary(): Promise<ExpenseSummary> {
  const res = await fetch('/api/receipts/summary');
  return parseJsonOrThrow<ExpenseSummary>(res);
}

export async function extractReceiptFile(file: File): Promise<ExtractedReceiptDraft> {
  const base64Data = await fileToBase64(file);
  const res = await fetch('/api/receipts/extract-file', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filename: file.name,
      mimeType: file.type || 'application/octet-stream',
      base64Data,
    }),
  });
  return parseJsonOrThrow<ExtractedReceiptDraft>(res);
}

export async function extractReceiptText(
  rawText: string,
  filename?: string
): Promise<ExtractedReceiptDraft> {
  const res = await fetch('/api/receipts/extract-text', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw_text: rawText, filename: filename ?? null }),
  });
  return parseJsonOrThrow<ExtractedReceiptDraft>(res);
}

export async function saveReceipt(draft: ExtractedReceiptDraft): Promise<ReceiptRecord> {
  const res = await fetch('/api/receipts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(draft),
  });
  return parseJsonOrThrow<ReceiptRecord>(res);
}

export async function updateReceipt(
  receiptId: string,
  draft: Partial<ExtractedReceiptDraft>
): Promise<ReceiptRecord> {
  const res = await fetch(`/api/receipts/${encodeURIComponent(receiptId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(draft),
  });
  return parseJsonOrThrow<ReceiptRecord>(res);
}

export async function deleteReceipt(receiptId: string): Promise<void> {
  const res = await fetch(`/api/receipts/${encodeURIComponent(receiptId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    throw new Error(`Failed to delete receipt (${res.status})`);
  }
}

export async function askCopilot(question: string): Promise<CopilotAskResponse> {
  const res = await fetch('/api/copilot/ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question }),
  });
  return parseJsonOrThrow<CopilotAskResponse>(res);
}

export async function askCopilotStream(
  question: string,
  handlers: {
    onStage?: (stage: string) => void;
    onContext?: (context: {
      intent: QueryIntent;
      plan: QueryPlan;
      sql_context: SqlSummaryContext | null;
      citations: SourceCitation[];
    }) => void;
    onDelta?: (text: string) => void;
  }
): Promise<void> {
  const res = await fetch('/api/copilot/ask-stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question }),
  });

  if (!res.ok || !res.body) {
    let message = `Streaming request failed (${res.status})`;
    try {
      const data = await res.json();
      if (typeof data?.detail === 'string') message = data.detail;
    } catch {
      // ignore
    }
    throw new Error(message);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const frames = buffer.split('\n\n');
    buffer = frames.pop() ?? '';

    for (const frame of frames) {
      if (!frame.trim()) continue;
      let eventName = 'message';
      let dataLine = '';

      for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLine += line.slice(5).trim();
        }
      }

      if (!dataLine) continue;
      const payload = JSON.parse(dataLine);

      if (eventName === 'stage') {
        handlers.onStage?.(String(payload.stage || ''));
      } else if (eventName === 'context') {
        handlers.onContext?.(payload);
      } else if (eventName === 'delta') {
        handlers.onDelta?.(String(payload.text || ''));
      } else if (eventName === 'error') {
        throw new Error(String(payload.detail || 'Copilot streaming error.'));
      }
    }
  }
}
