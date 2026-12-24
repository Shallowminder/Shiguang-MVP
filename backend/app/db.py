from datetime import datetime, timezone
from pathlib import Path
from typing import Literal
from uuid import uuid4

from pgvector.sqlalchemy import Vector
from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import (
    Column,
    Date,
    DateTime,
    Float,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    LargeBinary,
    JSON,
    Integer,
    String,
    Text,
    UniqueConstraint,
    create_engine,
)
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
    media_base_url: str = ""
    media_api_key: SecretStr = SecretStr("")
    vision_model: str = ""
    transcription_model: str = ""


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


class Record(Base):
    __tablename__ = "records"
    user_id = Column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    content = Column(Text, nullable=False)
    updated_at = Column(DateTime(timezone=True), nullable=False, default=now)
    record_date = Column(Date, nullable=False)
    processing_status = Column(String(20), default="pending", nullable=False)
    version = Column(String(32), default=uid, nullable=False)
    indexed_model = Column(Text)
    event_start = Column(DateTime)
    event_end = Column(DateTime)
    markdown = Column(String(8))
    draft_digest = Column(String(64))
    body_bindings = Column(JSON)
    __table_args__ = (
        UniqueConstraint("id", "user_id"),
        Index("ix_timeline", "user_id", "record_date"),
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
    media_id = Column(String(64), index=True)
    source_kind = Column(String(12))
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


class Tag(Base):
    __tablename__ = "tags"
    user_id = Column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    name = Column(Text, nullable=False)
    normalized = Column(Text, nullable=False)
    kind = Column(String(24), nullable=False)
    __table_args__ = (
        UniqueConstraint("id", "user_id"),
        UniqueConstraint("user_id", "normalized", "kind"),
    )


class TagLink(Base):
    __tablename__ = "record_tags"
    user_id = Column(String(64), nullable=False)
    record_id = Column(String(64), nullable=False, index=True)
    tag_id = Column(String(64), nullable=False, index=True)
    source = Column(String(16), nullable=False)
    ref = Column(Text, nullable=False, default="")
    note = Column(Text)
    __table_args__ = (
        ownership(),
        ForeignKeyConstraint(
            ["tag_id", "user_id"], ["tags.id", "tags.user_id"], ondelete="CASCADE"
        ),
        UniqueConstraint("record_id", "tag_id", "source", "ref"),
    )


class Media(Base):
    __tablename__ = "record_media"
    record_id = Column(String(64), nullable=False, index=True)
    user_id = Column(String(64), nullable=False)
    kind = Column(String(12), nullable=False)
    mime = Column(String(64), nullable=False)
    payload = Column(LargeBinary, nullable=False)
    transcript = Column(Text, nullable=False, default="")
    status = Column(String(16), nullable=False, default="stored")
    __table_args__ = (ownership(),)
