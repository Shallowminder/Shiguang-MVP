"""One-shot, provider/scope-bound authorization for external model calls.

Grants are in-memory only: they never contain private text, attachments or keys.
A grant is consumed exactly once and bound to a desensitized descriptor, so a
provider switch or a wider data scope cannot reuse an earlier confirmation.
"""

import hashlib
import secrets
import time

from .db import config

_TTL = 300
_GRANTS: dict[str, dict] = {}

# Purpose names describe what leaves the process; they are safe to log.
PURPOSES = ("analyze", "vision", "transcription", "answer")


def fingerprint(provider: str, operation: str, parts: list[str]) -> str:
    """Stable, desensitized scope digest: ids/counts only, never content."""
    raw = provider + "|" + operation + "|" + "|".join(sorted(set(parts)))
    return hashlib.sha256(raw.encode()).hexdigest()[:32]


def issue(owner: str, provider: str, descriptor: str, purposes: set[str]) -> str:
    token = secrets.token_urlsafe(18)
    _GRANTS[token] = {
        "owner": owner,
        "provider": provider,
        "descriptor": descriptor,
        "purposes": frozenset(purposes),
        "expires": time.time() + _TTL,
    }
    return token


def consume(owner: str, token: str | None, descriptor: str) -> dict | None:
    # pop = one-shot, so duplicate submissions / retries cannot be billed twice.
    if not token:
        return None
    grant = _GRANTS.pop(token, None)
    if not grant or grant["expires"] < time.time():
        return None
    if grant["owner"] != owner or grant["descriptor"] != descriptor:
        return None
    if config.ai_provider == "mock" or grant["provider"] != config.ai_provider:
        return None
    return grant


def allows(grant: dict | None, purpose: str) -> bool:
    return (
        grant is not None
        and config.ai_provider != "mock"
        and grant.get("provider") == config.ai_provider
        and purpose in grant.get("purposes", ())
    )
