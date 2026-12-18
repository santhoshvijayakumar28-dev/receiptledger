from uuid import UUID
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from app.db.postgres import get_db
from app.models.expense import ReceiptExpense
from app.schemas.expense import (
    CategoryTotal,
    ExpenseSummary,
    ExtractedReceipt,
    ReceiptCreate,
    ReceiptResponse,
)
from app.services.llm_service import extract_structured_receipt
from app.services.ocr_service import extract_text_from_bytes
from app.services.vector_service import delete_receipt_vectors, index_receipt_vectors

router = APIRouter(prefix="/api/receipts", tags=["Receipts"])


class ExtractTextRequest(BaseModel):
    raw_text: str = Field(..., min_length=5)
    filename: str | None = None


@router.post("/extract-file", response_model=ExtractedReceipt)
async def extract_receipt_from_file(file: UploadFile = File(...)) -> ExtractedReceipt:
    content = await file.read()
    if not content:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Uploaded file is empty.")

    try:
        raw_text = extract_text_from_bytes(content, file.filename or "receipt.txt")
        return await extract_structured_receipt(raw_text, filename=file.filename)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Failed to extract receipt via OCR/Ollama: {exc}",
        ) from exc


@router.post("/extract-text", response_model=ExtractedReceipt)
async def extract_receipt_from_text(payload: ExtractTextRequest) -> ExtractedReceipt:
    try:
        return await extract_structured_receipt(payload.raw_text, filename=payload.filename)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Failed to extract receipt via Ollama: {exc}",
        ) from exc


@router.post("", response_model=ReceiptResponse, status_code=status.HTTP_201_CREATED)
async def create_receipt(
    payload: ReceiptCreate,
    db: AsyncSession = Depends(get_db),
) -> ReceiptExpense:
    expense = ReceiptExpense(
        merchant=payload.merchant.strip(),
        category=payload.category.strip(),
        amount=payload.amount,
        currency=payload.currency.upper().strip(),
        purchase_date=payload.purchase_date,
        payment_method=payload.payment_method.strip(),
        notes=payload.notes.strip() if payload.notes else None,
        line_items=[item.model_dump() for item in payload.line_items],
        raw_text=payload.raw_text,
        filename=payload.filename,
    )
    db.add(expense)
    await db.commit()
    await db.refresh(expense)

    try:
        await index_receipt_vectors(expense)
    except Exception as exc:
        await db.delete(expense)
        await db.commit()
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Receipt saved rolled back because Qdrant/Ollama indexing failed: {exc}",
        ) from exc

    return expense


@router.get("", response_model=list[ReceiptResponse])
async def list_receipts(
    category: str | None = Query(default=None),
    search: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
) -> list[ReceiptExpense]:
    stmt = select(ReceiptExpense)
    if category and category != "All":
        stmt = stmt.where(ReceiptExpense.category == category)
    if search:
        term = f"%{search.strip()}%"
        stmt = stmt.where(
            or_(
                ReceiptExpense.merchant.ilike(term),
                ReceiptExpense.category.ilike(term),
                ReceiptExpense.raw_text.ilike(term),
            )
        )
    stmt = stmt.order_by(ReceiptExpense.purchase_date.desc(), ReceiptExpense.created_at.desc())
    result = await db.execute(stmt)
    return list(result.scalars().all())


@router.get("/summary", response_model=ExpenseSummary)
async def get_expense_summary(db: AsyncSession = Depends(get_db)) -> ExpenseSummary:
    totals_stmt = select(
        func.coalesce(func.sum(ReceiptExpense.amount), 0),
        func.count(ReceiptExpense.id),
    )
    total_spend, receipt_count = (await db.execute(totals_stmt)).one()
    total_spend_f = round(float(total_spend or 0), 2)
    count_i = int(receipt_count or 0)
    avg_ticket = round(total_spend_f / count_i, 2) if count_i > 0 else 0.0

    cat_stmt = (
        select(
            ReceiptExpense.category,
            func.sum(ReceiptExpense.amount).label("total"),
            func.count(ReceiptExpense.id).label("count"),
        )
        .group_by(ReceiptExpense.category)
        .order_by(func.sum(ReceiptExpense.amount).desc())
    )
    cat_rows = (await db.execute(cat_stmt)).all()
    by_category = [
        CategoryTotal(category=row.category, total=round(float(row.total), 2), count=int(row.count))
        for row in cat_rows
    ]
    top_category = by_category[0].category if by_category else None

    return ExpenseSummary(
        total_spend=total_spend_f,
        receipt_count=count_i,
        average_ticket=avg_ticket,
        top_category=top_category,
        by_category=by_category,
    )


@router.delete("/{receipt_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_receipt(receipt_id: UUID, db: AsyncSession = Depends(get_db)) -> None:
    expense = await db.get(ReceiptExpense, receipt_id)
    if not expense:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Receipt not found.")

    await delete_receipt_vectors(str(receipt_id))
    await db.delete(expense)
    await db.commit()
