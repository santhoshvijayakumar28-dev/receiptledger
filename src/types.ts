export interface LineItem {
  name: string;
  quantity: number;
  price: number;
}

export interface ReceiptRecord {
  id: string;
  merchant: string;
  category: string;
  amount: number;
  currency: string;
  purchase_date: string;
  payment_method: string;
  notes: string | null;
  line_items: LineItem[];
  raw_text: string;
  filename: string | null;
  created_at: string;
}

export interface ExtractedReceiptDraft {
  merchant: string;
  category: string;
  amount: number;
  currency: string;
  purchase_date: string;
  payment_method: string;
  notes: string | null;
  line_items: LineItem[];
  raw_text: string;
  filename: string | null;
}

export interface CategoryTotal {
  category: string;
  total: number;
  count: number;
}

export interface ExpenseSummary {
  total_spend: number;
  receipt_count: number;
  average_ticket: number;
  top_category: string | null;
  by_category: CategoryTotal[];
}

export type QueryIntent = 'SQL_ANALYTICS' | 'VECTOR_RAG' | 'HYBRID';

export interface QueryPlan {
  intent: QueryIntent;
  merchant: string | null;
  category: string | null;
  start_date: string | null;
  end_date: string | null;
  min_amount: number | null;
  max_amount: number | null;
  semantic_query: string;
  reasoning: string;
}

export interface SourceCitation {
  receipt_id: string;
  merchant: string;
  category: string;
  purchase_date: string;
  amount: number;
  currency: string;
  score: number;
  excerpt: string;
}

export interface SqlSummaryContext {
  matched_count: number;
  total_amount: number;
  average_amount: number;
  filters_applied: Record<string, string | number | null>;
}

export interface CopilotAskResponse {
  answer: string;
  intent: QueryIntent;
  plan: QueryPlan;
  sql_context: SqlSummaryContext | null;
  citations: SourceCitation[];
}

export interface HealthResponse {
  status: 'ok' | 'degraded';
  services: {
    postgres: boolean;
    qdrant: boolean;
    ollama: boolean;
  };
  counts?: {
    receipts: number;
    chunks: number;
  };
  models: {
    llm: string;
    embedding: string;
  };
}

export const EXPENSE_CATEGORIES = [
  'Food & Dining',
  'Groceries',
  'Electronics',
  'Travel & Transit',
  'Utilities & Bills',
  'Software & Subscriptions',
  'Healthcare',
  'Shopping',
  'Other',
] as const;
