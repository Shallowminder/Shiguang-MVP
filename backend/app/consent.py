"""One-shot, scope-bound authorization for external model calls.

Grants are in-memory only: they never contain private text, attachments or keys.
A grant is consumed exactly once and bound to a desensitized descriptor derived
from the *actual* outgoing request (content, record version, attachment bytes,
recognition purposes, history citations and the real recipient services). Any
change to the content or scope invalidates the confirmation.
"""

import hashlib
import secrets
import threading
import time

from .db import config

_TTL = 300
_GRANTS: dict[str, dict] = {}
# Descriptors observed by a real /consent/preview call. Issuing a grant for a
# forged descriptor is refused, so a client cannot mint its own authorization.
_PENDING: dict[tuple[str, str], dict] = {}
_LOCK = threading.Lock()

# Purpose names describe what leaves the process; they are safe to log.
PURPOSES = ("analyze", "vision", "transcription", "answer")


def recipient_digest() -> str:
    """Stable digest of the actual receiving services; no keys or endpoints secrets."""
    raw = "|".join(
        (
            config.ai_provider,
            config.deepseek_model,
            config.media_base_url,
            config.vision_model,
            config.transcription_model,
        )
    )
    return hashlib.sha256(raw.encode()).hexdigest()[:32]


def fingerprint(provider: str, operation: str, parts: list[str]) -> str:
    """Stable, desensitized scope digest: ids/digests/counts only, never content."""
    raw = provider + "|" + operation + "|" + "|".join(sorted(set(parts)))
    return hashlib.sha256(raw.encode()).hexdigest()[:32]


def _prune(now: float) -> None:
    """Drop expired previews/grants so stale entries never accumulate."""
    for key, value in list(_PENDING.items()):
        if value["expires"] < now:
            del _PENDING[key]
    for key, value in list(_GRANTS.items()):
        if value["expires"] < now:
            del _GRANTS[key]


def note_preview(owner: str, descriptor: str, provider: str, purposes: set[str]) -> None:
    now = time.time()
    with _LOCK:
        _prune(now)
        # Account-scoped key: another account's identical descriptor cannot
        # overwrite (or consume) this preview.
        _PENDING[(owner, descriptor)] = {
            "owner": owner,
            "provider": provider,
            "recipient": recipient_digest(),
            "purposes": frozenset(purposes),
            "expires": now + _TTL,
        }


def take_preview(owner: str, descriptor: str) -> dict | None:
    """Atomically consume a preview: exactly one token per preview, even under
    concurrent /consent calls. Expired, cross-account or stale-service previews
    are refused and removed."""
    now = time.time()
    with _LOCK:
        _prune(now)
        p = _PENDING.pop((owner, descriptor), None)
        if (
            not p
            or p["owner"] != owner
            or p["provider"] != config.ai_provider
            or p["recipient"] != recipient_digest()
        ):
            return None
        return p


def issue(
    owner: str,
    provider: str,
    descriptor: str,
    purposes: set[str],
    recipient: str | None = None,
) -> str:
    token = secrets.token_urlsafe(18)
    with _LOCK:
        _prune(time.time())
        _GRANTS[token] = {
            "owner": owner,
            "provider": provider,
            "descriptor": descriptor,
            "purposes": frozenset(purposes),
            "recipient": recipient or recipient_digest(),
            "expires": time.time() + _TTL,
        }
    return token


def consume(owner: str, token: str | None, descriptor: str) -> dict | None:
    # pop = one-shot, so duplicate submissions / retries cannot be billed twice.
    if not token:
        return None
    with _LOCK:
        _prune(time.time())
        grant = _GRANTS.pop(token, None)
    if not grant or grant["expires"] < time.time():
        return None
    if grant["owner"] != owner or grant["descriptor"] != descriptor:
        return None
    if (
        config.ai_provider == "mock"
        or grant["provider"] != config.ai_provider
        or grant["recipient"] != recipient_digest()
    ):
        return None
    return grant


def revoke(owner: str, token: str) -> None:
    """Drop an unconsumed grant when its outbound request never completed."""
    with _LOCK:
        g = _GRANTS.get(token)
        if g and g["owner"] == owner:
            _GRANTS.pop(token, None)


def allows(grant: dict | None, purpose: str) -> bool:
    return (
        grant is not None
        and config.ai_provider != "mock"
        and grant.get("provider") == config.ai_provider
        and grant.get("recipient") == recipient_digest()
        and purpose in grant.get("purposes", ())
    )
