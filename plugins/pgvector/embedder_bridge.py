"""Tiered ONNX Int8 embedding bridge and PG19 hybrid RRF query helpers."""

from __future__ import annotations

import asyncio
import concurrent.futures
import logging
import os
import sys
from typing import Any

for _extra_lib in (os.getenv("HERMES_EXTRA_LIB_DIR", "").strip(), "/opt/data/lib"):
    if _extra_lib and os.path.isdir(_extra_lib) and _extra_lib not in sys.path:
        sys.path.insert(0, _extra_lib)

from faserf_ai_core.vector.embedder import EmbeddingResult, TieredOnnxEmbedder  # noqa: E402
from faserf_ai_core.vector.hybrid_store import HybridPgVectorStore, HybridSearchHit, reciprocal_rank_fusion  # noqa: E402

logger = logging.getLogger("hermes.plugins.pgvector.embedder")

DEFAULT_ONNX_EMBED_URL = "http://onnx-embeddings:8088/v1/embeddings"
DEFAULT_ONNX_MODEL = "local-onnx-int8"
EMBED_DIMS = 384


def _run_coro_sync(coro: Any) -> Any:
    """Execute a coroutine safely whether or not an event loop is already running."""
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(coro)
    with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
        return pool.submit(asyncio.run, coro).result(timeout=10.0)


class TieredEmbedderBridge:
    """Adapter around ``TieredOnnxEmbedder`` and ``HybridPgVectorStore`` (PG19 RRF)."""

    def __init__(
        self,
        http_url: str | None = None,
        model: str | None = None,
        timeout_s: float = 3.0,
        embedder: TieredOnnxEmbedder | None = None,
        store: HybridPgVectorStore | None = None,
    ) -> None:
        self.http_url = http_url or os.getenv("ONNX_EMBED_URL", DEFAULT_ONNX_EMBED_URL)
        self.model = model or os.getenv("ONNX_EMBED_MODEL", DEFAULT_ONNX_MODEL)
        self.embedder = embedder or TieredOnnxEmbedder(
            http_url=self.http_url,
            model=self.model,
            timeout_s=timeout_s,
        )
        self.store = store or HybridPgVectorStore()

    async def embed_text_async(self, text: str) -> EmbeddingResult:
        """Compute a 384-dim embedding asynchronously via tiered ONNX -> fallback."""
        return await self.embedder.embed_text(text)

    async def embed_batch_async(self, texts: list[str]) -> list[EmbeddingResult]:
        """Compute batch 384-dim embeddings asynchronously."""
        return await self.embedder.embed_batch(texts)

    def embed_text(self, text: str) -> list[float]:
        """Synchronously return a 384-dim embedding vector for Hermes sync hooks."""
        result = _run_coro_sync(self.embedder.embed_text(text))
        return list(result.vector)

    def embed_with_meta(self, text: str) -> EmbeddingResult:
        """Synchronously return full ``EmbeddingResult`` including active backend."""
        return _run_coro_sync(self.embedder.embed_text(text))

    @staticmethod
    def cosine_similarity(vec_a: list[float], vec_b: list[float]) -> float:
        """Delegate cosine similarity calculation to ``TieredOnnxEmbedder``."""
        return float(TieredOnnxEmbedder.cosine_similarity(vec_a, vec_b))

    @staticmethod
    def fuse_ranks(
        vector_ranks: list[str],
        lexical_ranks: list[str],
        *,
        k: int = 60,
    ) -> list[tuple[str, float]]:
        """Fuse vector HNSW and lexical tsvector/trigram rankings via RRF."""
        return reciprocal_rank_fusion(vector_ranks, lexical_ranks, k=k)

    def build_pg19_hybrid_sql(
        self,
        *,
        limit: int = 6,
        source_type: str | None = None,
        use_tsv_column: bool = True,
    ) -> str:
        """Build PG19 hybrid SQL combining HNSW ``vector(384)``, ``tsv_simple``, and ``pg_trgm`` RRF."""
        filter_clause = "AND source_type = $4" if source_type else ""
        safe_limit = max(1, min(int(limit), 50))
        fts_expr = "tsv_simple" if use_tsv_column else "to_tsvector('simple', coalesce(content, ''))"
        tsq_expr = "plainto_tsquery('simple', $2)"
        return (
            "WITH vec_hits AS (\n"
            "  SELECT chunk_id, content, metadata,\n"
            "         1 - (embedding <=> $1::vector(384)) AS vec_score,\n"
            "         ROW_NUMBER() OVER (ORDER BY embedding <=> $1::vector(384) ASC) AS vec_rank\n"
            "  FROM rag_chunks\n"
            f"  WHERE embedding IS NOT NULL {filter_clause}\n"
            f"  ORDER BY embedding <=> $1::vector(384) ASC LIMIT {safe_limit * 4}\n"
            "), lex_hits AS (\n"
            "  SELECT chunk_id, content, metadata,\n"
            f"         ts_rank_cd({fts_expr}, {tsq_expr})\n"
            "           + similarity(coalesce(content, ''), $2) AS lex_score,\n"
            "         ROW_NUMBER() OVER (\n"
            f"           ORDER BY (ts_rank_cd({fts_expr}, {tsq_expr})\n"
            "                     + similarity(coalesce(content, ''), $2)) DESC\n"
            "         ) AS lex_rank\n"
            "  FROM rag_chunks\n"
            f"  WHERE ({fts_expr} @@ {tsq_expr}\n"
            "         OR content % $2)\n"
            f"        {filter_clause}\n"
            f"  LIMIT {safe_limit * 4}\n"
            ")\n"
            "SELECT COALESCE(v.chunk_id, l.chunk_id) AS doc_id,\n"
            "       COALESCE(v.content, l.content) AS content,\n"
            "       (COALESCE(1.0 / (60 + v.vec_rank), 0.0) + COALESCE(1.0 / (60 + l.lex_rank), 0.0)) AS rrf_score,\n"
            "       COALESCE(v.vec_score, 0.0) AS vector_score,\n"
            "       COALESCE(l.lex_score, 0.0) AS lexical_score,\n"
            "       COALESCE(v.metadata, l.metadata, '{}'::jsonb) AS metadata\n"
            "FROM vec_hits v\n"
            "FULL OUTER JOIN lex_hits l ON v.chunk_id = l.chunk_id\n"
            f"ORDER BY rrf_score DESC LIMIT $3;"
        )

    async def hybrid_search(
        self,
        pg_conn: Any,
        query: str,
        *,
        limit: int = 6,
        source_type: str | None = None,
    ) -> list[HybridSearchHit]:
        """Execute PG19 hybrid vector + tsv_simple/trigram RRF search via asyncpg connection."""
        clean_q = (query or "").strip()
        if not clean_q or pg_conn is None:
            return []
        emb = await self.embed_text_async(clean_q)
        vec_literal = "[" + ",".join(f"{v:.6f}" for v in emb.vector) + "]"
        sql = self.build_pg19_hybrid_sql(limit=limit, source_type=source_type, use_tsv_column=True)
        params: list[Any] = [vec_literal, clean_q, max(1, min(int(limit), 50))]
        if source_type:
            params.append(source_type)
        try:
            rows = await pg_conn.fetch(sql, *params)
        except Exception as exc:
            if "tsv_simple" in str(exc):
                logger.debug("tsv_simple column absent (%s); falling back to expression FTS", exc)
                fallback_sql = self.build_pg19_hybrid_sql(limit=limit, source_type=source_type, use_tsv_column=False)
                try:
                    rows = await pg_conn.fetch(fallback_sql, *params)
                except Exception as fb_exc:
                    logger.warning("PG19 hybrid_search fallback failed: %s", fb_exc)
                    return []
            else:
                logger.warning("PG19 hybrid_search failed, returning empty hits: %s", exc)
                return []
        hits: list[HybridSearchHit] = []
        for row in rows or []:
            hits.append(
                HybridSearchHit(
                    doc_id=str(row["doc_id"]),
                    content=str(row["content"]),
                    score=float(row["rrf_score"]),
                    vector_score=float(row["vector_score"]),
                    lexical_score=float(row["lexical_score"]),
                    metadata=dict(row["metadata"] or {}),
                )
            )
        return hits


__all__ = [
    "DEFAULT_ONNX_EMBED_URL",
    "DEFAULT_ONNX_MODEL",
    "EMBED_DIMS",
    "HybridSearchHit",
    "TieredEmbedderBridge",
]
