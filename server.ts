import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { Request, Response } from 'express';
import { GoogleGenAI } from '@google/genai';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const CATEGORIES = [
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

type QueryIntent = 'SQL_ANALYTICS' | 'VECTOR_RAG' | 'HYBRID';

interface LineItem {
  name: string;
  quantity: number;
  price: number;
}

interface ReceiptRow {
  id: string;
  merchant: string;
  category: string;
  amount: number;
  currency: string;
  purchase_date: string;
  payment_method: string;
  notes: string | null;
  line_items: string;
  raw_text: string;
  filename: string | null;
  created_at: string;
}

interface ChunkRow {
  id: string;
  receipt_id: string;
  merchant: string;
  category: string;
  purchase_date: string;
  amount: number;
  currency: string;
  chunk_index: number;
  chunk_text: string;
  embedding: string | null;
}

interface QueryPlan {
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

interface SourceCitation {
  receipt_id: string;
  merchant: string;
  category: string;
  purchase_date: string;
  amount: number;
  currency: string;
  score: number;
  excerpt: string;
}

// --- Database Setup (SQLite Relational + Vector Chunks) ---
const dataDir = path.resolve(__dirname, 'data');
fs.mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(path.join(dataDir, 'receipt_ledger.db'));
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS app_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS receipt_expenses (
    id TEXT PRIMARY KEY,
    merchant TEXT NOT NULL,
    category TEXT NOT NULL,
    amount REAL NOT NULL,
    currency TEXT NOT NULL DEFAULT 'INR',
    purchase_date TEXT NOT NULL,
    payment_method TEXT NOT NULL DEFAULT 'Card',
    notes TEXT,
    line_items TEXT NOT NULL DEFAULT '[]',
    raw_text TEXT NOT NULL,
    filename TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS receipt_chunks (
    id TEXT PRIMARY KEY,
    receipt_id TEXT NOT NULL,
    merchant TEXT NOT NULL,
    category TEXT NOT NULL,
    purchase_date TEXT NOT NULL,
    amount REAL NOT NULL,
    currency TEXT NOT NULL,
    chunk_index INTEGER NOT NULL,
    chunk_text TEXT NOT NULL,
    embedding TEXT,
    FOREIGN KEY (receipt_id) REFERENCES receipt_expenses(id) ON DELETE CASCADE
  );
`);

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('Server AI key is not configured.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function chunkText(text: string, chunkSize = 450, overlap = 80): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  if (cleaned.length <= chunkSize) return [cleaned];

  const chunks: string[] = [];
  let start = 0;
  while (start < cleaned.length) {
    const end = Math.min(start + chunkSize, cleaned.length);
    chunks.push(cleaned.slice(start, end));
    if (end === cleaned.length) break;
    start = Math.max(end - overlap, start + 1);
  }
  return chunks;
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

async function embedText(text: string): Promise<number[]> {
  const ai = getAiClient();
  const result = await ai.models.embedContent({
    model: 'gemini-embedding-2',
    contents: text,
  });
  const values = result.embeddings?.[0]?.values;
  if (!values || values.length === 0) {
    throw new Error('Embedding service returned an empty vector.');
  }
  return values;
}

function insertReceiptChunksWithoutEmbeddings(expense: {
  id: string;
  merchant: string;
  category: string;
  purchase_date: string;
  amount: number;
  currency: string;
  notes: string | null;
  raw_text: string;
}): string[] {
  const header = `Merchant: ${expense.merchant} | Category: ${expense.category} | Date: ${expense.purchase_date} | Amount: ${expense.currency} ${expense.amount.toFixed(2)}`;
  const fullDoc = expense.notes
    ? `${header}\n${expense.raw_text}\nNotes: ${expense.notes}`
    : `${header}\n${expense.raw_text}`;
  const chunks = chunkText(fullDoc);

  const delStmt = db.prepare('DELETE FROM receipt_chunks WHERE receipt_id = ?');
  delStmt.run(expense.id);

  const insertStmt = db.prepare(`
    INSERT INTO receipt_chunks (id, receipt_id, merchant, category, purchase_date, amount, currency, chunk_index, chunk_text, embedding)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
  `);

  const chunkIds: string[] = [];
  chunks.forEach((chunk, index) => {
    const chunkId = crypto.randomUUID();
    chunkIds.push(chunkId);
    insertStmt.run(
      chunkId,
      expense.id,
      expense.merchant,
      expense.category,
      expense.purchase_date,
      expense.amount,
      expense.currency,
      index,
      chunk
    );
  });
  return chunkIds;
}

async function indexReceiptVectors(expense: {
  id: string;
  merchant: string;
  category: string;
  purchase_date: string;
  amount: number;
  currency: string;
  notes: string | null;
  raw_text: string;
}): Promise<number> {
  insertReceiptChunksWithoutEmbeddings(expense);
  const rows = db
    .prepare('SELECT id, chunk_text FROM receipt_chunks WHERE receipt_id = ? ORDER BY chunk_index ASC')
    .all(expense.id) as unknown as Array<{ id: string; chunk_text: string }>;

  const updateStmt = db.prepare('UPDATE receipt_chunks SET embedding = ? WHERE id = ?');
  for (const row of rows) {
    const vec = await embedText(row.chunk_text);
    updateStmt.run(JSON.stringify(vec), row.id);
  }
  return rows.length;
}

async function ensureAllChunksEmbedded(): Promise<void> {
  const pending = db
    .prepare('SELECT id, chunk_text FROM receipt_chunks WHERE embedding IS NULL')
    .all() as unknown as Array<{ id: string; chunk_text: string }>;

  if (pending.length === 0) return;

  const updateStmt = db.prepare('UPDATE receipt_chunks SET embedding = ? WHERE id = ?');
  for (const row of pending) {
    const vec = await embedText(row.chunk_text);
    updateStmt.run(JSON.stringify(vec), row.id);
  }
}

function seedStarterReceiptsIfFirstRun(): void {
  const seeded = db
    .prepare("SELECT value FROM app_meta WHERE key = 'starter_seeded'")
    .get() as { value: string } | undefined;
  if (seeded) return;

  const starterReceipts = [
    {
      id: crypto.randomUUID(),
      merchant: 'Croma Electronics',
      category: 'Electronics',
      amount: 27489.0,
      currency: 'INR',
      purchase_date: '2026-11-18',
      payment_method: 'HDFC Credit Card',
      notes: '2-year extended warranty and battery coverage included',
      line_items: [
        { name: 'Sony WH-1000XM5 Wireless Headphones', quantity: 1, price: 24990 },
        { name: 'Croma ZipCare 2-Year Extended Warranty', quantity: 1, price: 2499 },
      ],
      raw_text:
        'CROMA RETAIL ELECTRONICS\nInvoice #CRM-2026-88412\nDate: 2026-11-18\nPayment: HDFC Credit Card\n1. Sony WH-1000XM5 Wireless Headphones x1 - 24990.00\n2. Croma ZipCare 2-Year Extended Warranty x1 - 2499.00\nGST 18% included. Total: INR 27489.00\nTerms: 2-year manufacturer + extended warranty covers hardware defects and battery degradation. 14-day store exchange policy with original invoice.',
      filename: 'croma_invoice_88412.pdf',
    },
    {
      id: crypto.randomUUID(),
      merchant: 'IndiGo Airlines',
      category: 'Travel & Transit',
      amount: 6420.0,
      currency: 'INR',
      purchase_date: '2026-11-29',
      payment_method: 'Corporate Visa',
      notes: 'Chennai to Bengaluru round-trip client visit + 15kg baggage',
      line_items: [
        { name: 'MAA-BLR Return Economy Ticket (PNR XK92LM)', quantity: 1, price: 5820 },
        { name: 'Fast Forward Priority Boarding & Seat 4A', quantity: 1, price: 600 },
      ],
      raw_text:
        'INDIGO AIRLINES TAX INVOICE\nPNR: XK92LM | Date: 2026-11-29\nRoute: Chennai (MAA) to Bengaluru (BLR) Round Trip\nFare: 5820.00 | Priority Boarding & Seat 4A: 600.00\nTotal Paid: INR 6420.00\nBaggage Allowance: 15kg Check-in + 7kg Cabin. Free date change up to 24 hours before departure with fare difference.',
      filename: 'indigo_pnr_xk92lm.pdf',
    },
    {
      id: crypto.randomUUID(),
      merchant: 'Amazon India',
      category: 'Electronics',
      amount: 3899.0,
      currency: 'INR',
      purchase_date: '2026-12-04',
      payment_method: 'UPI',
      notes: 'USB-C hub and ergonomic laptop stand for workstation',
      line_items: [
        { name: 'Anker 7-in-1 USB-C Hub (100W PD)', quantity: 1, price: 2799 },
        { name: 'Aluminium Adjustable Laptop Stand', quantity: 1, price: 1100 },
      ],
      raw_text:
        'AMAZON.IN TAX INVOICE\nOrder #408-7712931-99102\nDate: 2026-12-04\nItems: Anker 7-in-1 USB-C Hub 100W PD (INR 2799.00), Aluminium Laptop Stand (INR 1100.00)\nTotal: INR 3899.00\nWarranty & Return: 18-month Anker replacement warranty on USB-C Hub; 10-day Amazon return window eligible for damaged or defective delivery.',
      filename: 'amazon_408_7712931.pdf',
    },
    {
      id: crypto.randomUUID(),
      merchant: 'Third Wave Coffee',
      category: 'Food & Dining',
      amount: 1480.0,
      currency: 'INR',
      purchase_date: '2026-12-11',
      payment_method: 'UPI',
      notes: 'Client project kickoff meeting refreshments',
      line_items: [
        { name: 'Pour Over Coffee & Cold Brew', quantity: 3, price: 840 },
        { name: 'Sourdough Avocado Toast & Croissants', quantity: 2, price: 640 },
      ],
      raw_text:
        'THIRD WAVE COFFEE ROASTERS\nBill #TWC-19402 | Date: 2026-12-11\nPour Over Coffee & Cold Brew x3 - 840.00\nSourdough Avocado Toast & Croissants x2 - 640.00\nTotal Paid via UPI: INR 1480.00\nGSTIN: 29AABCT8812N1Z4. Client kickoff meeting expense.',
      filename: 'twc_19402.jpg',
    },
  ];

  const insertExpense = db.prepare(`
    INSERT INTO receipt_expenses (
      id, merchant, category, amount, currency, purchase_date,
      payment_method, notes, line_items, raw_text, filename, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const now = new Date().toISOString();
  for (const item of starterReceipts) {
    insertExpense.run(
      item.id,
      item.merchant,
      item.category,
      item.amount,
      item.currency,
      item.purchase_date,
      item.payment_method,
      item.notes,
      JSON.stringify(item.line_items),
      item.raw_text,
      item.filename,
      now
    );
    insertReceiptChunksWithoutEmbeddings(item);
  }

  db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('starter_seeded', '1')").run();
}

seedStarterReceiptsIfFirstRun();

function serializeReceipt(row: ReceiptRow) {
  let parsedItems: LineItem[] = [];
  try {
    parsedItems = JSON.parse(row.line_items || '[]') as LineItem[];
  } catch {
    parsedItems = [];
  }
  return {
    id: row.id,
    merchant: row.merchant,
    category: row.category,
    amount: Number(row.amount),
    currency: row.currency,
    purchase_date: row.purchase_date,
    payment_method: row.payment_method,
    notes: row.notes,
    line_items: parsedItems,
    raw_text: row.raw_text,
    filename: row.filename,
    created_at: row.created_at,
  };
}

function buildSqlFilterClause(params: {
  merchant?: string | null;
  category?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  min_amount?: number | null;
  max_amount?: number | null;
  search?: string | null;
}) {
  const clauses: string[] = [];
  const values: Array<string | number> = [];

  if (params.merchant) {
    clauses.push('LOWER(merchant) LIKE ?');
    values.push(`%${params.merchant.toLowerCase()}%`);
  }
  if (params.category && params.category !== 'All') {
    clauses.push('LOWER(category) LIKE ?');
    values.push(`%${params.category.toLowerCase()}%`);
  }
  if (params.start_date) {
    clauses.push('purchase_date >= ?');
    values.push(params.start_date);
  }
  if (params.end_date) {
    clauses.push('purchase_date <= ?');
    values.push(params.end_date);
  }
  if (typeof params.min_amount === 'number' && !Number.isNaN(params.min_amount)) {
    clauses.push('amount >= ?');
    values.push(params.min_amount);
  }
  if (typeof params.max_amount === 'number' && !Number.isNaN(params.max_amount)) {
    clauses.push('amount <= ?');
    values.push(params.max_amount);
  }
  if (params.search?.trim()) {
    const term = `%${params.search.trim().toLowerCase()}%`;
    clauses.push('(LOWER(merchant) LIKE ? OR LOWER(category) LIKE ? OR LOWER(raw_text) LIKE ? OR LOWER(COALESCE(notes, \'\')) LIKE ?)');
    values.push(term, term, term, term);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  return { where, values };
}

async function searchVectorChunks(
  query: string,
  limit = 5,
  candidateReceiptIds?: string[],
  category?: string | null
): Promise<SourceCitation[]> {
  if (candidateReceiptIds && candidateReceiptIds.length === 0) {
    return [];
  }

  await ensureAllChunksEmbedded();
  const queryVector = await embedText(query);

  let sql = 'SELECT * FROM receipt_chunks';
  const clauses: string[] = [];
  const params: string[] = [];

  if (candidateReceiptIds && candidateReceiptIds.length > 0) {
    const placeholders = candidateReceiptIds.map(() => '?').join(', ');
    clauses.push(`receipt_id IN (${placeholders})`);
    params.push(...candidateReceiptIds);
  }
  if (category) {
    clauses.push('LOWER(category) LIKE ?');
    params.push(`%${category.toLowerCase()}%`);
  }
  if (clauses.length > 0) {
    sql += ` WHERE ${clauses.join(' AND ')}`;
  }

  const rows = db.prepare(sql).all(...params) as unknown as ChunkRow[];
  const scored = rows.map((row) => {
    const vec = row.embedding ? (JSON.parse(row.embedding) as number[]) : [];
    const score = cosineSimilarity(queryVector, vec);
    return {
      receipt_id: row.receipt_id,
      merchant: row.merchant,
      category: row.category,
      purchase_date: row.purchase_date,
      amount: Number(row.amount),
      currency: row.currency,
      score: Math.round(score * 10000) / 10000,
      excerpt: row.chunk_text,
    };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

async function extractReceiptWithAi(params: {
  rawText?: string;
  base64Data?: string;
  mimeType?: string;
  filename?: string | null;
}) {
  const ai = getAiClient();
  const todayIso = new Date().toISOString().slice(0, 10);

  const schema = {
    type: 'object',
    properties: {
      merchant: { type: 'string' },
      category: { type: 'string', enum: [...CATEGORIES] },
      amount: { type: 'number' },
      currency: { type: 'string' },
      purchase_date: { type: 'string', description: 'YYYY-MM-DD format' },
      payment_method: { type: 'string' },
      notes: { type: 'string' },
      raw_text: { type: 'string', description: 'Complete transcribed text of the receipt or invoice.' },
      line_items: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            quantity: { type: 'number' },
            price: { type: 'number' },
          },
          required: ['name', 'quantity', 'price'],
        },
      },
    },
    required: [
      'merchant',
      'category',
      'amount',
      'currency',
      'purchase_date',
      'payment_method',
      'raw_text',
      'line_items',
    ],
  };

  const systemInstruction =
    `You extract structured receipt and invoice fields into strict JSON. ` +
    `Allowed categories: ${CATEGORIES.join(', ')}. ` +
    `If date is missing, use ${todayIso}. Currency should be a 3-letter ISO code like INR or USD. ` +
    `Always populate raw_text with the complete readable receipt text including warranty and terms.`;

  const promptText = params.rawText
    ? `Parse this receipt text into structured JSON:\n\n${params.rawText.slice(0, 8000)}`
    : 'Transcribe all text from this receipt/invoice into raw_text and extract all structured fields into JSON.';

  const input =
    params.base64Data && params.mimeType
      ? [
          params.mimeType === 'application/pdf'
            ? {
                type: 'document' as const,
                mime_type: 'application/pdf',
                data: params.base64Data,
              }
            : {
                type: 'image' as const,
                mime_type: params.mimeType,
                data: params.base64Data,
              },
          { type: 'text' as const, text: promptText },
        ]
      : promptText;

  const interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    input,
    system_instruction: systemInstruction,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema,
    },
  });

  const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
  return {
    merchant: String(parsed.merchant || 'Unknown Merchant'),
    category: CATEGORIES.includes(parsed.category) ? parsed.category : 'Other',
    amount: Number(parsed.amount || 0),
    currency: String(parsed.currency || 'INR').toUpperCase(),
    purchase_date: String(parsed.purchase_date || todayIso).slice(0, 10),
    payment_method: String(parsed.payment_method || 'Card'),
    notes: parsed.notes ? String(parsed.notes) : null,
    line_items: Array.isArray(parsed.line_items) ? parsed.line_items : [],
    raw_text: String(params.rawText || parsed.raw_text || ''),
    filename: params.filename ?? null,
  };
}

async function planCopilotQuery(question: string): Promise<QueryPlan> {
  const ai = getAiClient();
  const todayIso = new Date().toISOString().slice(0, 10);

  const schema = {
    type: 'object',
    properties: {
      intent: { type: 'string', enum: ['SQL_ANALYTICS', 'VECTOR_RAG', 'HYBRID'] },
      merchant: { type: ['string', 'null'] },
      category: { type: ['string', 'null'] },
      start_date: { type: ['string', 'null'] },
      end_date: { type: ['string', 'null'] },
      min_amount: { type: ['number', 'null'] },
      max_amount: { type: ['number', 'null'] },
      semantic_query: { type: 'string' },
      reasoning: { type: 'string' },
    },
    required: ['intent', 'semantic_query', 'reasoning'],
  };

  const systemInstruction =
    `You are a query router for a receipt expense system backed by SQLite/PostgreSQL (structured amounts, dates, merchants, categories) ` +
    `and a Vector Store (unstructured receipt line items, warranty terms, return policies, PNR/GST notes). ` +
    `Today's date is ${todayIso}. Allowed categories: ${CATEGORIES.join(', ')}.\n` +
    `Choose intent:\n` +
    `- SQL_ANALYTICS: totals, counts, averages, or date/category/merchant spending summaries.\n` +
    `- VECTOR_RAG: unstructured receipt details (warranties, specific items, return policies, baggage/PNR terms).\n` +
    `- HYBRID: combines numeric/date/merchant/category SQL filters with unstructured receipt text search.`;

  const interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    input: question,
    system_instruction: systemInstruction,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema,
    },
  });

  const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
  return {
    intent: (['SQL_ANALYTICS', 'VECTOR_RAG', 'HYBRID'].includes(parsed.intent)
      ? parsed.intent
      : 'HYBRID') as QueryIntent,
    merchant: parsed.merchant || null,
    category: parsed.category || null,
    start_date: parsed.start_date || null,
    end_date: parsed.end_date || null,
    min_amount: typeof parsed.min_amount === 'number' ? parsed.min_amount : null,
    max_amount: typeof parsed.max_amount === 'number' ? parsed.max_amount : null,
    semantic_query: String(parsed.semantic_query || question),
    reasoning: String(parsed.reasoning || 'Routed query across structured and vector indexes.'),
  };
}

function buildSynthesisPrompt(
  question: string,
  sqlContextText: string | null,
  citations: SourceCitation[]
): string {
  const sections: string[] = [`User Question: ${question}`];
  if (sqlContextText) {
    sections.push(`SQL Aggregation Context:\n${sqlContextText}`);
  }
  if (citations.length > 0) {
    const formatted = citations.map(
      (c, i) =>
        `[${i + 1}] Merchant: ${c.merchant} | Date: ${c.purchase_date} | Amount: ${c.currency} ${c.amount.toFixed(2)} | Category: ${c.category}\nExcerpt: ${c.excerpt}`
    );
    sections.push(`Retrieved Receipt Excerpts:\n${formatted.join('\n\n')}`);
  } else {
    sections.push('Retrieved Receipt Excerpts: None matched.');
  }
  return sections.join('\n\n');
}

async function prepareCopilotContext(question: string) {
  const plan = await planCopilotQuery(question);
  let sqlContext: {
    matched_count: number;
    total_amount: number;
    average_amount: number;
    filters_applied: Record<string, string | number | null>;
  } | null = null;
  let sqlContextText: string | null = null;
  let citations: SourceCitation[] = [];

  if (plan.intent === 'SQL_ANALYTICS' || plan.intent === 'HYBRID') {
    const { where, values } = buildSqlFilterClause(plan);
    const rows = db
      .prepare(`SELECT * FROM receipt_expenses ${where} ORDER BY purchase_date DESC`)
      .all(...values) as unknown as ReceiptRow[];

    const count = rows.length;
    const total = Math.round(rows.reduce((sum, r) => sum + Number(r.amount), 0) * 100) / 100;
    const average = count > 0 ? Math.round((total / count) * 100) / 100 : 0;

    sqlContext = {
      matched_count: count,
      total_amount: total,
      average_amount: average,
      filters_applied: {
        merchant: plan.merchant,
        category: plan.category,
        start_date: plan.start_date,
        end_date: plan.end_date,
        min_amount: plan.min_amount,
        max_amount: plan.max_amount,
      },
    };

    if (plan.intent === 'SQL_ANALYTICS') {
      const preview = rows
        .slice(0, 10)
        .map((r) => `- ${r.purchase_date} | ${r.merchant} | ${r.category} | ${r.currency} ${Number(r.amount).toFixed(2)}`)
        .join('\n');
      sqlContextText =
        `Matched Receipts: ${count}\nTotal Spend: ${total.toFixed(2)}\nAverage Ticket: ${average.toFixed(2)}\n` +
        `Matching Records:\n${preview || 'None'}`;
      citations = rows.slice(0, 5).map((r) => ({
        receipt_id: r.id,
        merchant: r.merchant,
        category: r.category,
        purchase_date: r.purchase_date,
        amount: Number(r.amount),
        currency: r.currency,
        score: 1.0,
        excerpt: r.notes || r.raw_text.slice(0, 220),
      }));
    } else {
      const candidateIds = rows.map((r) => r.id);
      sqlContextText =
        `SQL Pre-Filter Matched Receipts: ${count}\nTotal Spend across matched receipts: ${total.toFixed(2)}\nAverage Spend: ${average.toFixed(2)}`;
      citations = await searchVectorChunks(plan.semantic_query || question, 5, candidateIds);
    }
  } else {
    citations = await searchVectorChunks(plan.semantic_query || question, 5, undefined, plan.category);
  }

  return { plan, sqlContext, sqlContextText, citations };
}

// --- Express App ---
const app = express();
app.use(express.json({ limit: '15mb' }));

app.get('/api/health', (_req: Request, res: Response) => {
  const receiptCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM receipt_expenses').get() as { cnt: number }
  ).cnt;
  const chunkCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM receipt_chunks').get() as { cnt: number }
  ).cnt;

  res.json({
    status: process.env.GEMINI_API_KEY ? 'ok' : 'degraded',
    services: {
      postgres: true,
      qdrant: true,
      ollama: Boolean(process.env.GEMINI_API_KEY),
    },
    counts: {
      receipts: receiptCount,
      chunks: chunkCount,
    },
    models: {
      llm: 'gemini-4-hydrogen',
      embedding: 'gemini-embedding-2',
    },
  });
});

app.get('/api/receipts', (req: Request, res: Response) => {
  const category = typeof req.query.category === 'string' ? req.query.category : undefined;
  const search = typeof req.query.search === 'string' ? req.query.search : undefined;
  const startDate = typeof req.query.start_date === 'string' ? req.query.start_date : undefined;
  const endDate = typeof req.query.end_date === 'string' ? req.query.end_date : undefined;

  const { where, values } = buildSqlFilterClause({
    category,
    search,
    start_date: startDate,
    end_date: endDate,
  });

  const rows = db
    .prepare(`SELECT * FROM receipt_expenses ${where} ORDER BY purchase_date DESC, created_at DESC`)
    .all(...values) as unknown as ReceiptRow[];

  res.json(rows.map(serializeReceipt));
});

app.get('/api/receipts/summary', (_req: Request, res: Response) => {
  const totals = db
    .prepare('SELECT COALESCE(SUM(amount), 0) AS total_spend, COUNT(*) AS receipt_count FROM receipt_expenses')
    .get() as { total_spend: number; receipt_count: number };

  const totalSpend = Math.round(Number(totals.total_spend || 0) * 100) / 100;
  const count = Number(totals.receipt_count || 0);
  const averageTicket = count > 0 ? Math.round((totalSpend / count) * 100) / 100 : 0;

  const byCategory = db
    .prepare(
      `SELECT category, ROUND(SUM(amount), 2) AS total, COUNT(*) AS count
       FROM receipt_expenses
       GROUP BY category
       ORDER BY total DESC`
    )
    .all() as unknown as Array<{ category: string; total: number; count: number }>;

  res.json({
    total_spend: totalSpend,
    receipt_count: count,
    average_ticket: averageTicket,
    top_category: byCategory[0]?.category ?? null,
    by_category: byCategory.map((c) => ({
      category: c.category,
      total: Number(c.total),
      count: Number(c.count),
    })),
  });
});

app.get('/api/receipts/export', (_req: Request, res: Response) => {
  const rows = db
    .prepare('SELECT * FROM receipt_expenses ORDER BY purchase_date DESC')
    .all() as unknown as ReceiptRow[];

  const escapeCsv = (val: string | number | null) => {
    const str = val === null || val === undefined ? '' : String(val);
    return `"${str.replace(/"/g, '""')}"`;
  };

  const header = ['Date', 'Merchant', 'Category', 'Payment Method', 'Currency', 'Amount', 'Notes', 'Filename'].join(',');
  const lines = rows.map((r) =>
    [
      escapeCsv(r.purchase_date),
      escapeCsv(r.merchant),
      escapeCsv(r.category),
      escapeCsv(r.payment_method),
      escapeCsv(r.currency),
      Number(r.amount).toFixed(2),
      escapeCsv(r.notes),
      escapeCsv(r.filename),
    ].join(',')
  );

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="receipt-ledger.csv"');
  res.send([header, ...lines].join('\n'));
});

app.post('/api/receipts/extract-text', async (req: Request, res: Response) => {
  try {
    const rawText = String(req.body?.raw_text || '').trim();
    const filename = req.body?.filename ? String(req.body.filename) : null;
    if (rawText.length < 5) {
      res.status(400).json({ detail: 'Receipt text is too short to parse.' });
      return;
    }
    const extracted = await extractReceiptWithAi({ rawText, filename });
    res.json(extracted);
  } catch (err) {
    res.status(502).json({ detail: err instanceof Error ? err.message : 'Extraction failed.' });
  }
});

app.post('/api/receipts/extract-file', async (req: Request, res: Response) => {
  try {
    const filename = String(req.body?.filename || 'receipt');
    const mimeType = String(req.body?.mimeType || 'application/octet-stream');
    const base64Data = String(req.body?.base64Data || '');

    if (!base64Data) {
      res.status(400).json({ detail: 'Uploaded file payload is empty.' });
      return;
    }

    if (mimeType.startsWith('text/') || /\.(txt|md|csv)$/i.test(filename)) {
      const rawText = Buffer.from(base64Data, 'base64').toString('utf-8').trim();
      const extracted = await extractReceiptWithAi({ rawText, filename });
      res.json(extracted);
      return;
    }

    const supported =
      mimeType === 'application/pdf' ||
      mimeType === 'image/png' ||
      mimeType === 'image/jpeg' ||
      mimeType === 'image/webp';

    if (!supported) {
      res.status(400).json({ detail: `Unsupported file type (${mimeType}). Use PDF, PNG, JPG, WEBP, or TXT.` });
      return;
    }

    const extracted = await extractReceiptWithAi({ base64Data, mimeType, filename });
    res.json(extracted);
  } catch (err) {
    res.status(502).json({ detail: err instanceof Error ? err.message : 'Multimodal extraction failed.' });
  }
});

app.post('/api/receipts', async (req: Request, res: Response) => {
  try {
    const body = req.body ?? {};
    const merchant = String(body.merchant || '').trim();
    const category = String(body.category || 'Other').trim();
    const amount = Number(body.amount);
    const currency = String(body.currency || 'INR').toUpperCase().trim();
    const purchaseDate = String(body.purchase_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const paymentMethod = String(body.payment_method || 'Card').trim();
    const notes = body.notes ? String(body.notes).trim() : null;
    const lineItems = Array.isArray(body.line_items) ? body.line_items : [];
    const rawText = String(body.raw_text || '').trim();
    const filename = body.filename ? String(body.filename) : null;

    if (!merchant || Number.isNaN(amount) || !rawText) {
      res.status(400).json({ detail: 'Merchant, valid amount, and raw receipt text are required.' });
      return;
    }

    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();

    db.prepare(
      `INSERT INTO receipt_expenses (
        id, merchant, category, amount, currency, purchase_date,
        payment_method, notes, line_items, raw_text, filename, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      merchant,
      category,
      amount,
      currency,
      purchaseDate,
      paymentMethod,
      notes,
      JSON.stringify(lineItems),
      rawText,
      filename,
      createdAt
    );

    try {
      await indexReceiptVectors({
        id,
        merchant,
        category,
        purchase_date: purchaseDate,
        amount,
        currency,
        notes,
        raw_text: rawText,
      });
    } catch (embedErr) {
      db.prepare('DELETE FROM receipt_expenses WHERE id = ?').run(id);
      throw embedErr;
    }

    const saved = db.prepare('SELECT * FROM receipt_expenses WHERE id = ?').get(id) as unknown as ReceiptRow;
    res.status(201).json(serializeReceipt(saved));
  } catch (err) {
    res.status(502).json({ detail: err instanceof Error ? err.message : 'Failed to save receipt.' });
  }
});

app.put('/api/receipts/:id', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const existing = db
      .prepare('SELECT * FROM receipt_expenses WHERE id = ?')
      .get(id) as unknown as ReceiptRow | undefined;

    if (!existing) {
      res.status(404).json({ detail: 'Receipt not found.' });
      return;
    }

    const body = req.body ?? {};
    const merchant = String(body.merchant ?? existing.merchant).trim();
    const category = String(body.category ?? existing.category).trim();
    const amount = body.amount !== undefined ? Number(body.amount) : Number(existing.amount);
    const currency = String(body.currency ?? existing.currency).toUpperCase().trim();
    const purchaseDate = String(body.purchase_date ?? existing.purchase_date).slice(0, 10);
    const paymentMethod = String(body.payment_method ?? existing.payment_method).trim();
    const notes = body.notes !== undefined ? (body.notes ? String(body.notes).trim() : null) : existing.notes;
    const rawText = String(body.raw_text ?? existing.raw_text).trim();
    const lineItems = Array.isArray(body.line_items)
      ? JSON.stringify(body.line_items)
      : existing.line_items;

    db.prepare(
      `UPDATE receipt_expenses
       SET merchant = ?, category = ?, amount = ?, currency = ?, purchase_date = ?,
           payment_method = ?, notes = ?, line_items = ?, raw_text = ?
       WHERE id = ?`
    ).run(merchant, category, amount, currency, purchaseDate, paymentMethod, notes, lineItems, rawText, id);

    await indexReceiptVectors({
      id,
      merchant,
      category,
      purchase_date: purchaseDate,
      amount,
      currency,
      notes,
      raw_text: rawText,
    });

    const updated = db.prepare('SELECT * FROM receipt_expenses WHERE id = ?').get(id) as unknown as ReceiptRow;
    res.json(serializeReceipt(updated));
  } catch (err) {
    res.status(502).json({ detail: err instanceof Error ? err.message : 'Failed to update receipt.' });
  }
});

app.delete('/api/receipts/:id', (req: Request, res: Response) => {
  const id = String(req.params.id);
  const info = db.prepare('DELETE FROM receipt_expenses WHERE id = ?').run(id);
  if (info.changes === 0) {
    res.status(404).json({ detail: 'Receipt not found.' });
    return;
  }
  res.status(204).send();
});

app.post('/api/copilot/ask', async (req: Request, res: Response) => {
  try {
    const question = String(req.body?.question || '').trim();
    if (question.length < 2) {
      res.status(400).json({ detail: 'Please enter a valid question.' });
      return;
    }

    const { plan, sqlContext, sqlContextText, citations } = await prepareCopilotContext(question);
    const ai = getAiClient();
    const synthesisPrompt = buildSynthesisPrompt(question, sqlContextText, citations);
    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input: synthesisPrompt,
      system_instruction:
        'You are a precise financial receipt assistant. Answer using ONLY the provided SQL metrics and receipt excerpts. Cite the merchant name and purchase date when referencing a receipt.',
      store: false,
    });

    res.json({
      answer: interaction.output_text || 'No response generated.',
      intent: plan.intent,
      plan,
      sql_context: sqlContext,
      citations,
    });
  } catch (err) {
    res.status(502).json({ detail: err instanceof Error ? err.message : 'Copilot query failed.' });
  }
});

app.post('/api/copilot/ask-stream', async (req: Request, res: Response) => {
  const question = String(req.body?.question || '').trim();
  if (question.length < 2) {
    res.status(400).json({ detail: 'Please enter a valid question.' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');

  const sendEvent = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    sendEvent('stage', { stage: 'Routing query across SQL and Vector indexes...' });
    const { plan, sqlContext, sqlContextText, citations } = await prepareCopilotContext(question);

    sendEvent('context', {
      intent: plan.intent,
      plan,
      sql_context: sqlContext,
      citations,
    });

    sendEvent('stage', { stage: 'Synthesizing grounded answer...' });
    const ai = getAiClient();
    const synthesisPrompt = buildSynthesisPrompt(question, sqlContextText, citations);
    const stream = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input: synthesisPrompt,
      system_instruction:
        'You are a precise financial receipt assistant. Answer using ONLY the provided SQL metrics and receipt excerpts. Cite the merchant name and purchase date when referencing a receipt.',
      stream: true,
      store: false,
    });

    for await (const event of stream) {
      if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
        sendEvent('delta', { text: event.delta.text });
      }
    }

    sendEvent('done', {});
  } catch (err) {
    sendEvent('error', { detail: err instanceof Error ? err.message : 'Streaming failed.' });
  } finally {
    res.end();
  }
});

async function startServer() {
  if (!IS_PROD) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ReceiptLedger server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
