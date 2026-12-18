from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from app.core.config import get_settings
from app.db.postgres import AsyncSessionLocal, init_postgres
from app.db.qdrant import get_qdrant_client, init_qdrant
from app.routers import copilot, receipts
from app.services.llm_service import check_ollama_health

settings = get_settings()


@asynccontextmanager
async def lifespan(_: FastAPI):
    try:
        await init_postgres()
    except Exception as exc:
        print(f"PostgreSQL initialization deferred: {exc}")

    try:
        await init_qdrant()
    except Exception as exc:
        print(f"Qdrant initialization deferred: {exc}")

    yield


app = FastAPI(
    title=settings.app_name,
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(receipts.router)
app.include_router(copilot.router)


@app.get("/api/health")
async def health_check() -> dict:
    postgres_ok = False
    qdrant_ok = False

    try:
        async with AsyncSessionLocal() as session:
            await session.execute(text("SELECT 1"))
            postgres_ok = True
    except Exception:
        postgres_ok = False

    try:
        await get_qdrant_client().get_collections()
        qdrant_ok = True
    except Exception:
        qdrant_ok = False

    ollama_ok = await check_ollama_health()

    return {
        "status": "ok" if (postgres_ok and qdrant_ok and ollama_ok) else "degraded",
        "services": {
            "postgres": postgres_ok,
            "qdrant": qdrant_ok,
            "ollama": ollama_ok,
        },
        "models": {
            "llm": settings.ollama_llm_model,
            "embedding": settings.ollama_embed_model,
        },
    }
