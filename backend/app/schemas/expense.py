from datetime import date, datetime
from uuid import UUID
from pydantic import BaseModel, Field


class LineItem(BaseModel):
    name: str = Field(..., min_length=1)
    quantity: float = Field(default=1.0, ge=0)
    price: float = Field(default=0.0, ge=0)


class ExtractedReceipt(BaseModel):
    merchant: str = Field(default="Unknown Merchant", max_length=200)
    category: str = Field(default="Other", max_length=100)
    amount: float = Field(default=0.0, ge=0)
    currency: str = Field(default="INR", max_length=10)
    purchase_date: date = Field(default_factory=date.today)
    payment_method: str = Field(default="Card", max_length=80)
    notes: str | None = None
    line_items: list[LineItem] = Field(default_factory=list)
    raw_text: str = ""
    filename: str | None = None


class ReceiptCreate(BaseModel):
    merchant: str = Field(..., min_length=1, max_length=200)
    category: str = Field(..., min_length=1, max_length=100)
    amount: float = Field(..., ge=0)
    currency: str = Field(default="INR", max_length=10)
    purchase_date: date
    payment_method: str = Field(default="Card", max_length=80)
    notes: str | None = None
    line_items: list[LineItem] = Field(default_factory=list)
    raw_text: str = Field(..., min_length=1)
    filename: str | None = None


class ReceiptResponse(BaseModel):
    id: UUID
    merchant: str
    category: str
    amount: float
    currency: str
    purchase_date: date
    payment_method: str
    notes: str | None
    line_items: list[LineItem]
    raw_text: str
    filename: str | None
    created_at: datetime

    model_config = {"from_attributes": True}


class CategoryTotal(BaseModel):
    category: str
    total: float
    count: int


class ExpenseSummary(BaseModel):
    total_spend: float
    receipt_count: int
    average_ticket: float
    top_category: str | None
    by_category: list[CategoryTotal]
