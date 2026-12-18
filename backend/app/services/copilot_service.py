from sqlalchemy import and_, select
from sqlalchemy.ext.asyncio import AsyncSession
from app.models.expense import ReceiptExpense
from app.schemas.copilot import (
    CopilotAskResponse,
    QueryIntent,
    QueryPlan,
    SourceCitation,
    SqlSummaryContext,
)
from app.services.llm_service import plan_query, synthesize_answer
from app.services.vector_service import search_receipt_chunks


async def _run_filtered_sql(db: AsyncSession, plan: QueryPlan) -> tuple[list[ReceiptExpense], SqlSummaryContext]:
    filters = []
    if plan.merchant:
        filters.append(ReceiptExpense.merchant.ilike(f"%{plan.merchant}%"))
    if plan.category:
        filters.append(ReceiptExpense.category.ilike(f"%{plan.category}%"))
    if plan.start_date:
        filters.append(ReceiptExpense.purchase_date >= plan.start_date)
    if plan.end_date:
        filters.append(ReceiptExpense.purchase_date <= plan.end_date)
    if plan.min_amount is not None:
        filters.append(ReceiptExpense.amount >= plan.min_amount)
    if plan.max_amount is not None:
        filters.append(ReceiptExpense.amount <= plan.max_amount)

    stmt = select(ReceiptExpense)
    if filters:
        stmt = stmt.where(and_(*filters))
    stmt = stmt.order_by(ReceiptExpense.purchase_date.desc())

    result = await db.execute(stmt)
    rows = list(result.scalars().all())

    count = len(rows)
    total = round(sum(float(row.amount) for row in rows), 2)
    average = round(total / count, 2) if count > 0 else 0.0

    sql_summary = SqlSummaryContext(
        matched_count=count,
        total_amount=total,
        average_amount=average,
        filters_applied={
            "merchant": plan.merchant,
            "category": plan.category,
            "start_date": plan.start_date.isoformat() if plan.start_date else None,
            "end_date": plan.end_date.isoformat() if plan.end_date else None,
            "min_amount": plan.min_amount,
            "max_amount": plan.max_amount,
        },
    )
    return rows, sql_summary


async def ask_copilot(db: AsyncSession, question: str) -> CopilotAskResponse:
    plan = await plan_query(question)
    sql_context: SqlSummaryContext | None = None
    sql_context_text: str | None = None
    chunk_hits: list[dict] = []

    if plan.intent == QueryIntent.SQL_ANALYTICS:
        rows, sql_context = await _run_filtered_sql(db, plan)
        top_rows_preview = "\n".join(
            f"- {r.purchase_date.isoformat()} | {r.merchant} | {r.category} | {r.currency} {float(r.amount):.2f}"
            for r in rows[:10]
        )
        sql_context_text = (
            f"Matched Receipts: {sql_context.matched_count}\n"
            f"Total Spend: {sql_context.total_amount:.2f}\n"
            f"Average Ticket: {sql_context.average_amount:.2f}\n"
            f"Matching Records (up to 10):\n{top_rows_preview or 'None'}"
        )
        citations = [
            SourceCitation(
                receipt_id=str(r.id),
                merchant=r.merchant,
                category=r.category,
                purchase_date=r.purchase_date.isoformat(),
                amount=float(r.amount),
                currency=r.currency,
                score=1.0,
                excerpt=r.notes or r.raw_text[:220],
            )
            for r in rows[:5]
        ]

    elif plan.intent == QueryIntent.VECTOR_RAG:
        chunk_hits = await search_receipt_chunks(
            query=plan.semantic_query or question,
            limit=5,
            category=plan.category,
        )
        citations = [SourceCitation(**hit) for hit in chunk_hits]

    else:  # HYBRID: SQL narrows candidate receipt_ids, Qdrant ranks unstructured evidence
        rows, sql_context = await _run_filtered_sql(db, plan)
        candidate_ids = [str(r.id) for r in rows]
        sql_context_text = (
            f"SQL Pre-Filter Matched Receipts: {sql_context.matched_count}\n"
            f"Total Spend across matched receipts: {sql_context.total_amount:.2f}\n"
            f"Average Spend: {sql_context.average_amount:.2f}"
        )
        chunk_hits = await search_receipt_chunks(
            query=plan.semantic_query or question,
            limit=5,
            receipt_ids=candidate_ids,
        )
        citations = [SourceCitation(**hit) for hit in chunk_hits]

    answer = await synthesize_answer(
        question=question,
        sql_context_text=sql_context_text,
        chunk_contexts=chunk_hits,
    )

    return CopilotAskResponse(
        answer=answer,
        intent=plan.intent,
        plan=plan,
        sql_context=sql_context,
        citations=citations,
    )
