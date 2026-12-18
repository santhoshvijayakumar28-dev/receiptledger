import uuid
from qdrant_client.models import FieldCondition, Filter, MatchAny, MatchValue, PointStruct
from app.core.config import get_settings
from app.db.qdrant import get_qdrant_client
from app.models.expense import ReceiptExpense
from app.services.llm_service import embed_text

settings = get_settings()


def chunk_receipt_text(text: str, chunk_size: int = 450, overlap: int = 80) -> list[str]:
    cleaned = " ".join(text.split())
    if not cleaned:
        return []
    if len(cleaned) <= chunk_size:
        return [cleaned]

    chunks: list[str] = []
    start = 0
    while start < len(cleaned):
        end = min(start + chunk_size, len(cleaned))
        chunks.append(cleaned[start:end])
        if end == len(cleaned):
            break
        start = max(end - overlap, start + 1)
    return chunks


async def index_receipt_vectors(expense: ReceiptExpense) -> int:
    header_context = (
        f"Merchant: {expense.merchant} | Category: {expense.category} | "
        f"Date: {expense.purchase_date.isoformat()} | Amount: {expense.currency} {float(expense.amount):.2f}"
    )
    full_document = f"{header_context}\n{expense.raw_text}"
    if expense.notes:
        full_document += f"\nNotes: {expense.notes}"

    chunks = chunk_receipt_text(full_document)
    if not chunks:
        return 0

    points: list[PointStruct] = []
    for idx, chunk in enumerate(chunks):
        vector = await embed_text(chunk)
        point_id = str(uuid.uuid5(uuid.NAMESPACE_DNS, f"{expense.id}:{idx}"))
        points.append(
            PointStruct(
                id=point_id,
                vector=vector,
                payload={
                    "receipt_id": str(expense.id),
                    "merchant": expense.merchant,
                    "category": expense.category,
                    "purchase_date": expense.purchase_date.isoformat(),
                    "amount": float(expense.amount),
                    "currency": expense.currency,
                    "chunk_index": idx,
                    "chunk_text": chunk,
                },
            )
        )

    client = get_qdrant_client()
    await client.upsert(collection_name=settings.qdrant_collection, points=points)
    return len(points)


async def delete_receipt_vectors(receipt_id: str) -> None:
    client = get_qdrant_client()
    await client.delete(
        collection_name=settings.qdrant_collection,
        points_selector=Filter(
            must=[FieldCondition(key="receipt_id", match=MatchValue(value=receipt_id))]
        ),
    )


async def search_receipt_chunks(
    query: str,
    limit: int = 5,
    receipt_ids: list[str] | None = None,
    category: str | None = None,
) -> list[dict]:
    query_vector = await embed_text(query)
    conditions: list[FieldCondition] = []

    if receipt_ids is not None:
        if len(receipt_ids) == 0:
            return []
        conditions.append(FieldCondition(key="receipt_id", match=MatchAny(any=receipt_ids)))
    if category:
        conditions.append(FieldCondition(key="category", match=MatchValue(value=category)))

    search_filter = Filter(must=conditions) if conditions else None
    client = get_qdrant_client()

    hits = await client.query_points(
        collection_name=settings.qdrant_collection,
        query=query_vector,
        query_filter=search_filter,
        limit=limit,
        with_payload=True,
    )

    results: list[dict] = []
    for point in hits.points:
        payload = point.payload or {}
        results.append(
            {
                "receipt_id": str(payload.get("receipt_id", "")),
                "merchant": str(payload.get("merchant", "Unknown")),
                "category": str(payload.get("category", "Other")),
                "purchase_date": str(payload.get("purchase_date", "")),
                "amount": float(payload.get("amount", 0.0)),
                "currency": str(payload.get("currency", "INR")),
                "score": round(float(point.score or 0.0), 4),
                "excerpt": str(payload.get("chunk_text", "")),
            }
        )
    return results
