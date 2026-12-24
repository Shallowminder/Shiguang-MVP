"""journal tags and media

Revision ID: 5c6e85d4e8e6
Revises: 814559f4d8b9
Create Date: 2026-12-23 22:33:56.214953

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from unicodedata import normalize
from uuid import uuid4


# revision identifiers, used by Alembic.
revision: str = "5c6e85d4e8e6"
down_revision: Union[str, Sequence[str], None] = "814559f4d8b9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "tags",
        sa.Column("user_id", sa.String(length=64), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("normalized", sa.Text(), nullable=False),
        sa.Column("kind", sa.String(length=24), nullable=False),
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("id", "user_id"),
        sa.UniqueConstraint("user_id", "normalized", "kind"),
    )
    op.create_table(
        "record_media",
        sa.Column("record_id", sa.String(length=64), nullable=False),
        sa.Column("user_id", sa.String(length=64), nullable=False),
        sa.Column("kind", sa.String(length=12), nullable=False),
        sa.Column("mime", sa.String(length=64), nullable=False),
        sa.Column("payload", sa.LargeBinary(), nullable=False),
        sa.Column("transcript", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["record_id", "user_id"],
            ["records.id", "records.user_id"],
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_record_media_record_id"), "record_media", ["record_id"], unique=False
    )
    op.create_table(
        "record_tags",
        sa.Column("user_id", sa.String(length=64), nullable=False),
        sa.Column("record_id", sa.String(length=64), nullable=False),
        sa.Column("tag_id", sa.String(length=64), nullable=False),
        sa.Column("source", sa.String(length=16), nullable=False),
        sa.Column("ref", sa.Text(), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["record_id", "user_id"],
            ["records.id", "records.user_id"],
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["tag_id", "user_id"], ["tags.id", "tags.user_id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("record_id", "tag_id", "source", "ref"),
    )
    op.create_index(
        op.f("ix_record_tags_record_id"), "record_tags", ["record_id"], unique=False
    )
    op.create_index(
        op.f("ix_record_tags_tag_id"), "record_tags", ["tag_id"], unique=False
    )
    op.add_column(
        "extracted_facts", sa.Column("media_id", sa.String(length=64), nullable=True)
    )
    op.add_column(
        "extracted_facts", sa.Column("source_kind", sa.String(length=12), nullable=True)
    )
    op.create_index(
        op.f("ix_extracted_facts_media_id"),
        "extracted_facts",
        ["media_id"],
        unique=False,
    )
    op.add_column("records", sa.Column("event_start", sa.DateTime(), nullable=True))
    op.add_column("records", sa.Column("event_end", sa.DateTime(), nullable=True))
    op.add_column("records", sa.Column("markdown", sa.String(length=8), nullable=True))
    op.add_column(
        "records", sa.Column("draft_digest", sa.String(length=64), nullable=True)
    )
    op.add_column("records", sa.Column("body_bindings", sa.JSON(), nullable=True))
    # Index only explicit approvals from older releases. Never rewrite old text.
    connection = op.get_bind()
    approved = connection.execute(
        sa.text("""
        SELECT id, user_id, record_id, created_at, fact_type, fact_content
        FROM extracted_facts WHERE confirmation_status='confirmed'
        ORDER BY created_at, id
    """)
    ).mappings()
    for fact in approved:
        name = fact["fact_content"].strip()
        if not name:
            continue
        kind = {"goal": "topic", "event": "activity", "preference": "custom"}.get(
            fact["fact_type"], fact["fact_type"]
        )
        values = dict(
            owner=fact["user_id"],
            name=name,
            key=normalize("NFKC", name).casefold(),
            kind=kind,
            stamp=fact["created_at"],
            tid=uuid4().hex,
            lid=uuid4().hex,
            rid=fact["record_id"],
            fid=fact["id"],
        )
        connection.execute(
            sa.text("""
            INSERT INTO tags (id,user_id,name,normalized,kind,created_at)
            VALUES (:tid,:owner,:name,:key,:kind,:stamp)
            ON CONFLICT (user_id,normalized,kind) DO NOTHING
        """),
            values,
        )
        connection.execute(
            sa.text("""
            INSERT INTO record_tags (id,user_id,record_id,tag_id,source,ref,created_at)
            SELECT :lid,user_id,:rid,id,'ai',:fid,:stamp FROM tags
            WHERE user_id=:owner AND normalized=:key AND kind=:kind
        """),
            values,
        )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column("records", "body_bindings")
    op.drop_column("records", "draft_digest")
    op.drop_column("records", "markdown")
    op.drop_column("records", "event_end")
    op.drop_column("records", "event_start")
    op.drop_index(op.f("ix_extracted_facts_media_id"), table_name="extracted_facts")
    op.drop_column("extracted_facts", "source_kind")
    op.drop_column("extracted_facts", "media_id")
    op.drop_index(op.f("ix_record_tags_tag_id"), table_name="record_tags")
    op.drop_index(op.f("ix_record_tags_record_id"), table_name="record_tags")
    op.drop_table("record_tags")
    op.drop_index(op.f("ix_record_media_record_id"), table_name="record_media")
    op.drop_table("record_media")
    op.drop_table("tags")
