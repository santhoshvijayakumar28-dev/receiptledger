from datetime import date
from enum import Enum
from pydantic import BaseModel, Field


class QueryIntent(str, Enum):
    SQL_ANALYTICS = "SQL_ANALYTICS"
    VECTOR_RAG = "VECTOR_RAG"
    HYBRID = "HYBRID"


class QueryPlan(BaseModel):
    intent: QueryIntent = QueryIntent.HYBRID
    merchant: str | None = None
    category: str | None = None
    start_date: date | None = None
    end_date: date | None = None
    min_amount: float | None = None
    max_amount: float | None = None
    semantic_query: str = ""
    reasoning: str = ""


class CopilotAskRequest(BaseModel):
    question: str = Field(..., min_length=2, max_length=1000)


class SourceCitation(BaseModel):
    receipt_id: str
    merchant: str
    category: str
    purchase_date: str
    amount: float
    currency: str
    score: float
    excerpt: str


class SqlSummaryContext(BaseModel):
    matched_count: int
    total_amount: float
    average_amount: float
    filters_applied: dict[str, str | float | None]


class CopilotAskResponse(BaseModel):
    answer: str
    intent: QueryIntent
    plan: QueryPlan
    sql_context: SqlSummaryContext | None = None
    citations: list[SourceCitation] = Field(default_factory=list)
