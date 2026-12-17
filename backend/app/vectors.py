"""CPU-only local embedding, one encoder per process."""

from functools import lru_cache
from threading import Lock

from .db import config

lock = Lock()
WINDOW = 400


@lru_cache(maxsize=1)
def encoder(name):
    import torch
    from sentence_transformers import SentenceTransformer

    torch.set_num_threads(min(4, torch.get_num_threads()))
    model = SentenceTransformer(name, device="cpu", trust_remote_code=False)
    if model.get_embedding_dimension() != 1024:
        raise ValueError("expected 1024-dimensional sentence vectors")
    return model


def encode(texts):
    with lock:
        return (
            encoder(config.embedding_model)
            .encode(
                texts, batch_size=3, normalize_embeddings=True, show_progress_bar=False
            )
            .tolist()
        )


def chunks(text):
    if config.embedding_model == "off":
        return []
    offsets = [0]
    while offsets[-1] + WINDOW < len(text):
        offsets.append(offsets[-1] + WINDOW - 64)
    return list(zip(offsets, encode([text[i : i + WINDOW] for i in offsets])))
