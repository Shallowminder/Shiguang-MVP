from datetime import datetime, timezone
from pathlib import Path
from typing import Literal
from uuid import uuid4

from pgvector.sqlalchemy import Vector
from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Column,
    Date,
    DateTime,
    Float,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    create_engine,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.engine import URL
from sqlalchemy.orm import DeclarativeBase, sessionmaker


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parents[2] / ".env", extra="ignore"
    )
    database_url: str = ""
    postgres_password: SecretStr = SecretStr("")
    ai_provider: Literal["mock", "deepseek"] = "mock"
    deepseek_api_key: SecretStr = SecretStr("")
    deepseek_base_url: str = "https://api.deepseek.com"
    deepseek_model: str = "deepseek-flash"
    embedding_model: str = "BAAI/bge-m3"
    cookie_secure: bool = False


config = Settings()
engine = create_engine(
    config.database_url
    or URL.create(
        "postgresql+psycopg",
        username="slowly",
        password=config.postgres_password.get_secret_value(),
        host="127.0.0.1",
        port=5432,
        database="slowly",
    ),
    hide_parameters=True,
    pool_pre_ping=True,
)
Session = sessionmaker(engine, expire_on_commit=False)


def session():
    with Session() as db:
        yield db


def now():
    return datetime.now(timezone.utc)


def uid():
    return uuid4().hex


class Base(DeclarativeBase):
    id = Column(String(64), primary_key=True, default=uid)
    created_at = Column(DateTime(timezone=True), nullable=False, default=now)


class User(Base):
    __tablename__ = "users"
    name = Column(String(40), unique=True, nullable=False)
    password_hash = Column(Text, nullable=False)


class Login(Base):
    __tablename__ = "sessions"
    user_id = Column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    expires = Column(DateTime(timezone=True), nullable=False)


WEATHER = ("sunny", "cloudy", "overcast", "rain", "snow", "fog", "other")


class Context:
    """Optional circumstances shared by diary records and ideas."""

    place_name = Column(String(80))
    place_lat = Column(Float)
    place_lng = Column(Float)
    weather = Column(String(12))
    temperature = Column(Float)
    # [{"name": str, "intensity": 1-5 | null}], written only by the user.
    emotions = Column(JSONB, nullable=False, default=list, server_default=text("'[]'"))
    occurred_at = Column(DateTime(timezone=True))
    timezone = Column(String(64))


def context_checks(table):
    return (
        CheckConstraint(
            "weather IN (%s)" % ", ".join(f"'{w}'" for w in WEATHER),
            name=f"ck_{table}_weather",
        ),
        CheckConstraint(
            "(place_lat IS NULL) = (place_lng IS NULL)", name=f"ck_{table}_coords"
        ),
    )


class Record(Context, Base):
    __tablename__ = "records"
    user_id = Column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    content = Column(Text, nullable=False)
    updated_at = Column(DateTime(timezone=True), nullable=False, default=now)
    record_date = Column(Date, nullable=False)
    processing_status = Column(String(20), default="pending", nullable=False)
    version = Column(String(32), default=uid, nullable=False)
    indexed_model = Column(Text)
    __table_args__ = (
        UniqueConstraint("id", "user_id"),
        Index("ix_timeline", "user_id", "record_date"),
        *context_checks("records"),
    )


def ownership():
    return ForeignKeyConstraint(
        ["record_id", "user_id"], ["records.id", "records.user_id"], ondelete="CASCADE"
    )


class Fact(Base):
    __tablename__ = "extracted_facts"
    record_id = Column(String(64), nullable=False, index=True)
    user_id = Column(String(64), nullable=False, index=True)
    provider = Column(String(16), nullable=False)
    fact_type = Column(String(24), nullable=False)
    fact_content = Column(Text, nullable=False)
    source_quote = Column(Text, nullable=False)
    confidence = Column(Float, nullable=False)
    confirmation_status = Column(String(16), nullable=False, default="pending")
    __table_args__ = (ownership(),)


class Embedding(Base):
    __tablename__ = "record_embeddings"
    user_id = Column(String(64), nullable=False, index=True)
    record_id = Column(String(64), nullable=False, index=True)
    model = Column(Text, nullable=False)
    offset = Column(Integer, nullable=False)
    embedding = Column(Vector(1024), nullable=False)
    __table_args__ = (
        ownership(),
        Index(
            "ix_cosine",
            "embedding",
            postgresql_using="hnsw",
            postgresql_ops={"embedding": "vector_cosine_ops"},
        ),
    )


class Feedback(Base):
    __tablename__ = "feedback"
    user_id = Column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    record_id = Column(String(64), index=True)
    target = Column(String(64), nullable=False)
    action = Column(String(24), nullable=False)
    __table_args__ = (ownership(),)


def owned_by(table, column="record_id"):
    return ForeignKeyConstraint(
        [column, "user_id"], [table + ".id", table + ".user_id"], ondelete="CASCADE"
    )


class Idea(Context, Base):
    __tablename__ = "ideas"
    user_id = Column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    content = Column(Text, nullable=False)
    updated_at = Column(DateTime(timezone=True), nullable=False, default=now)
    version = Column(String(32), default=uid, nullable=False)
    source = Column(String(12), nullable=False, default="manual")
    starred = Column(Boolean, nullable=False, default=False)
    archived_at = Column(DateTime(timezone=True))
    indexed_model = Column(Text)
    __table_args__ = (
        UniqueConstraint("id", "user_id"),
        Index("ix_ideas_updated", "user_id", "updated_at"),
        CheckConstraint(
            "source IN ('manual', 'excerpt', 'explore', 'distill')",
            name="ck_ideas_source",
        ),
        *context_checks("ideas"),
    )


class IdeaNote(Base):
    """An append-only addition to an idea; each keeps its own time."""

    __tablename__ = "idea_notes"
    user_id = Column(String(64), nullable=False)
    idea_id = Column(String(64), nullable=False, index=True)
    content = Column(Text, nullable=False)
    __table_args__ = (owned_by("ideas", "idea_id"),)


class IdeaSource(Base):
    """A verbatim excerpt an idea came from. Emptied when the record is deleted."""

    __tablename__ = "idea_sources"
    user_id = Column(String(64), nullable=False)
    idea_id = Column(String(64), nullable=False, index=True)
    record_id = Column(String(64), index=True)
    record_date = Column(Date, nullable=False)
    quote = Column(Text, nullable=False)
    __table_args__ = (owned_by("ideas", "idea_id"), owned_by("records"))


class Tag(Base):
    __tablename__ = "tags"
    user_id = Column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    name = Column(String(40), nullable=False)
    key = Column(String(40), nullable=False)
    __table_args__ = (UniqueConstraint("user_id", "key"), UniqueConstraint("id", "user_id"))


class Tagging(Base):
    __tablename__ = "taggings"
    user_id = Column(String(64), nullable=False)
    tag_id = Column(String(64), nullable=False, index=True)
    record_id = Column(String(64), index=True)
    idea_id = Column(String(64), index=True)
    __table_args__ = (
        owned_by("tags", "tag_id"),
        owned_by("records"),
        owned_by("ideas", "idea_id"),
        CheckConstraint("num_nonnulls(record_id, idea_id) = 1", name="ck_taggings_one"),
        UniqueConstraint("tag_id", "record_id"),
        UniqueConstraint("tag_id", "idea_id"),
    )


class Link(Base):
    """A user-made (or user-ignored) relation between two records or ideas."""

    __tablename__ = "links"
    user_id = Column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    status = Column(String(12), nullable=False, default="confirmed")
    label = Column(String(40))
    updated_at = Column(DateTime(timezone=True), nullable=False, default=now)
    a_record = Column(String(64), index=True)
    a_idea = Column(String(64), index=True)
    b_record = Column(String(64), index=True)
    b_idea = Column(String(64), index=True)
    __table_args__ = (
        owned_by("records", "a_record"),
        owned_by("ideas", "a_idea"),
        owned_by("records", "b_record"),
        owned_by("ideas", "b_idea"),
        CheckConstraint("num_nonnulls(a_record, a_idea) = 1", name="ck_links_a"),
        CheckConstraint("num_nonnulls(b_record, b_idea) = 1", name="ck_links_b"),
        CheckConstraint(
            "coalesce(a_record, a_idea) <> coalesce(b_record, b_idea)",
            name="ck_links_distinct",
        ),
        CheckConstraint(
            "status IN ('confirmed', 'ignored')", name="ck_links_status"
        ),
    )


class Deleted(Base):
    """Ids of deleted records, ideas and links, so replays and imports never revive them."""

    __tablename__ = "deleted_items"
    user_id = Column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )


class IdeaEmbedding(Base):
    __tablename__ = "idea_embeddings"
    user_id = Column(String(64), nullable=False, index=True)
    idea_id = Column(String(64), nullable=False, index=True)
    model = Column(Text, nullable=False)
    offset = Column(Integer, nullable=False)
    embedding = Column(Vector(1024), nullable=False)
    __table_args__ = (
        owned_by("ideas", "idea_id"),
        Index(
            "ix_idea_cosine",
            "embedding",
            postgresql_using="hnsw",
            postgresql_ops={"embedding": "vector_cosine_ops"},
        ),
    )


class AIResult(Base):
    """One user-triggered cloud call, reused while its sources are unchanged."""

    __tablename__ = "ai_results"
    user_id = Column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    key = Column(String(64), nullable=False)
    task = Column(String(12), nullable=False)
    status = Column(String(8), nullable=False)
    lease = Column(String(32), nullable=False)
    updated_at = Column(DateTime(timezone=True), nullable=False, default=now)
    output = Column(JSONB)
    record_ids = Column(ARRAY(String(64)), nullable=False)
    idea_ids = Column(ARRAY(String(64)), nullable=False)
    __table_args__ = (UniqueConstraint("user_id", "key"),)
