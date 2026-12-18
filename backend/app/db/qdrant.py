from qdrant_client import AsyncQdrantClient
from qdrant_client.models import Distance, PayloadSchemaType, VectorParams
from app.core.config import get_settings

settings = get_settings()
_qdrant_client: AsyncQdrantClient | None = None


def get_qdrant_client() -> AsyncQdrantClient:
    global _qdrant_client
    if _qdrant_client is None:
        _qdrant_client = AsyncQdrantClient(url=settings.qdrant_url)
    return _qdrant_client


async def init_qdrant() -> None:
    client = get_qdrant_client()
    collections = await client.get_collections()
    existing_names = {col.name for col in collections.collections}

    if settings.qdrant_collection not in existing_names:
        await client.create_collection(
            collection_name=settings.qdrant_collection,
            vectors_config=VectorParams(
                size=settings.ollama_embed_dim,
                distance=Distance.COSINE,
            ),
        )
        for field_name in ("receipt_id", "category", "merchant"):
            await client.create_payload_index(
                collection_name=settings.qdrant_collection,
                field_name=field_name,
                field_schema=PayloadSchemaType.KEYWORD,
            )
