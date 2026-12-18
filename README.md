# ReceiptLedger — Receipt & Invoice Hybrid RAG Copilot

A full-stack expense ledger, multimodal receipt extractor, and real-time Hybrid RAG (Retrieval-Augmented Generation) copilot.

Instead of relying purely on SQL (which fails on unstructured receipt notes and warranty clauses) or purely on vector search (which hallucinates arithmetic), ReceiptLedger routes natural-language questions across **relational SQL** and **semantic vector chunks** based on query intent.

## Architecture

```text
React Frontend (Vite + TypeScript + Tailwind CSS)
        │
        ▼
Backend API (/api/receipts, /api/copilot)
  ├── Multimodal Receipt Ingestion
  │     ├── PDF / Image / Text Parsing
  │     ├── Structured Field & Line-Item Extraction
  │     ├── Relational Ledger Storage (SQL)
  │     └── Chunk Embeddings & Vector Indexing
  │
  └── Real-Time Hybrid Query Router (/api/copilot/ask-stream)
        ├── SQL_ANALYTICS ──▶ Parameterized SQL aggregations
        ├── VECTOR_RAG    ──▶ Cosine similarity search over receipt chunks
        └── HYBRID        ──▶ SQL pre-filter (receipt_ids) ──▶ Filtered vector search
```

## Included Runtimes

1. **Full-Stack Web App (`server.ts` + `src/`):** Self-contained Express + SQLite + SSE streaming server serving both the API and React SPA on port `3000`.
2. **Self-Hosted Python Stack (`backend/` + `docker-compose.yml`):** Modular Python 3.11 + FastAPI + PostgreSQL + Qdrant + Ollama backend for local Docker deployment.

## Quick Start (Full-Stack Web App)

```bash
npm install
npm run dev
```

Open `http://localhost:3000` for the live dashboard, receipt ingestion, CSV export, and real-time streaming Copilot.

For production:

```bash
npm run build
NODE_ENV=production npm start
```

## Self-Hosted Python + PostgreSQL + Qdrant + Ollama Setup

```bash
docker compose up -d --build
docker exec -it receiptledger_ollama ollama pull llama3.1:8b
docker exec -it receiptledger_ollama ollama pull nomic-embed-text
```

FastAPI interactive API docs are exposed at `http://localhost:8000/docs`.
