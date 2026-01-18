"""Database connection and session management for Equipment module v2.

Security Note (2026-01-17): SQL injection audit completed. All database queries
in this module use SQLAlchemy ORM with parameterized queries. No raw SQL string
concatenation, f-strings, or .format() calls are used in query construction.
Files reviewed: database.py, api.py, seed.py, models.py.
"""

import os

from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker

# Database URL from environment variable or default to local Docker PostgreSQL
#
# IMPORTANT: The default value below is for LOCAL DEVELOPMENT ONLY.
# - These credentials are intentionally simple for local Docker dev environments
# - In production, ALWAYS set the DATABASE_URL environment variable
# - Never commit production credentials to version control
#
DATABASE_URL = os.environ.get(
    "DATABASE_URL",
    "postgresql://inspirehub:inspirehub_dev@localhost:5432/inspirehub"
)

engine = create_engine(DATABASE_URL, echo=False)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


class Base(DeclarativeBase):
    """Base class for all SQLAlchemy models."""
    pass


def get_db():
    """Dependency for FastAPI to get database session."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
