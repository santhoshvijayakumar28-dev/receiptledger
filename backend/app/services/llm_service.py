import json
from datetime import date
import httpx
from app.core.config import get_settings
from app.schemas.copilot import QueryIntent, QueryPlan
from app.schemas.expense import ExtractedReceipt

settings = get_settings()

CATEGORIES = [
    "Food & Dining",
    "Groceries",
    "Electronics",
    "Travel & Transit",
    "Utilities & Bills",
    "Software & Subscriptions",
    "Healthcare",
    "Shopping",
    "Other",
]


async def _ollama_chat(messages: list[dict[str, str]], json_mode: bool = False) -> str:
    payload: dict = {
        "model": settings.ollama_llm_model,
        "messages": messages,
        "stream": False,
        "options": {"temperature": 0.1},
    }
    if json_mode:
        payload["format"] = "json"

    async with httpx.AsyncClient(timeout=90.0) as client:
        response = await client.post(f"{settings.ollama_base_url}/api/chat", json=payload)
        response.raise_for_status()
        data = response.json()
        return data["message"]["content"]


async def embed_text(text: str) -> list[float]:
    payload = {
        "model": settings.ollama_embed_model,
        "prompt": text,
    }
    async with httpx.AsyncClient(timeout=45.0) as client:
        response = await client.post(f"{settings.ollama_base_url}/api/embeddings", json=payload)
        response.raise_for_status()
        data = response.json()
        return data["embedding"]


async def check_ollama_health() -> bool:
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            response = await client.get(f"{settings.ollama_base_url}/api/tags")
            return response.status_code == 200
    except httpx.HTTPError:
        return False


async def extract_structured_receipt(raw_text: str, filename: str | None = None) -> ExtractedReceipt:
    today_iso = date.today().isoformat()
    system_prompt = (
        "You extract structured receipt and invoice fields into strict JSON. "
        f"Allowed categories: {', '.join(CATEGORIES)}. "
        f"If date is missing, use {today_iso}. Currency should be a 3-letter ISO code like INR or USD."
    )
    user_prompt = (
        "Parse the following receipt text into JSON with keys: "
        "merchant (string), category (string), amount (number), currency (string), "
        "purchase_date (YYYY-MM-DD), payment_method (string), notes (string or null), "
        "line_items (array of {name, quantity, price}).\n\n"
        f"Receipt Text:\n{raw_text[:6000]}"
    )

    raw_json = await _ollama_chat(
        [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        json_mode=True,
    )

    parsed = json.loads(raw_json)
    parsed["raw_text"] = raw_text
    parsed["filename"] = filename
    return ExtractedReceipt.model_validate(parsed)


async def plan_query(question: str) -> QueryPlan:
    today_iso = date.today().isoformat()
    system_prompt = (
        "You are a query router for a receipt expense system backed by PostgreSQL (structured amounts, dates, merchants, categories) "
        "and Qdrant (unstructured receipt line items, warranty terms, return policies, notes).\n"
        f"Today's date is {today_iso}. Allowed categories: {', '.join(CATEGORIES)}.\n"
        "Classify the user's question into one intent:\n"
        "- SQL_ANALYTICS: pure totals, counts, averages, or date/category/merchant spending summaries.\n"
        "- VECTOR_RAG: questions about unstructured text inside receipts (warranties, specific items, return policies, GST/serial numbers).\n"
        "- HYBRID: combines numeric/date/merchant filters with unstructured receipt text search.\n"
        "Return strict JSON with keys: intent, merchant (string|null), category (string|null), "
        "start_date (YYYY-MM-DD|null), end_date (YYYY-MM-DD|null), min_amount (number|null), "
        "max_amount (number|null), semantic_query (string), reasoning (short 1-sentence explanation)."
    )

    raw_json = await _ollama_chat(
        [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": question},
        ],
        json_mode=True,
    )

    parsed = json.loads(raw_json)
    if parsed.get("intent") not in {item.value for item in QueryIntent}:
        parsed["intent"] = QueryIntent.HYBRID.value
    if not parsed.get("semantic_query"):
        parsed["semantic_query"] = question
    return QueryPlan.model_validate(parsed)


async def synthesize_answer(
    question: str,
    sql_context_text: str | None,
    chunk_contexts: list[dict],
) -> str:
    system_prompt = (
        "You are a precise financial receipt assistant. Answer using ONLY the provided PostgreSQL metrics and receipt text excerpts. "
        "Never invent numbers or facts. When referencing a receipt detail, cite the merchant name and purchase date. "
        "If the context does not contain enough information, clearly state what is missing."
    )

    sections: list[str] = [f"User Question: {question}"]
    if sql_context_text:
        sections.append(f"PostgreSQL Aggregation Context:\n{sql_context_text}")

    if chunk_contexts:
        formatted_chunks = []
        for idx, chunk in enumerate(chunk_contexts, start=1):
            formatted_chunks.append(
                f"[{idx}] Merchant: {chunk['merchant']} | Date: {chunk['purchase_date']} | "
                f"Amount: {chunk['currency']} {chunk['amount']:.2f} | Category: {chunk['category']}\n"
                f"Excerpt: {chunk['excerpt']}"
            )
        sections.append("Retrieved Receipt Excerpts:\n" + "\n\n".join(formatted_chunks))
    else:
        sections.append("Retrieved Receipt Excerpts: None matched.")

    return await _ollama_chat(
        [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": "\n\n".join(sections)},
        ],
        json_mode=False,
    )
