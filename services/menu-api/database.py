import os
from datetime import datetime
from pathlib import Path

from sqlalchemy import (
    Boolean, CheckConstraint, DateTime, ForeignKey, Index, Integer, String,
    UniqueConstraint, create_engine, event, func,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, relationship


ROOT = Path(__file__).resolve().parent
LOCAL = ROOT / ".menu-local"
LOCAL.mkdir(exist_ok=True)
DATABASE_URL = os.environ.get("DATABASE_URL", f"sqlite:///{(LOCAL / 'menu.db').as_posix()}")
engine = create_engine(DATABASE_URL, pool_pre_ping=True)

if engine.dialect.name == "sqlite":
    @event.listens_for(engine, "connect")
    def configure_sqlite(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")
        connection.execute("PRAGMA busy_timeout=5000")
        # Python sqlite3's legacy mode otherwise skips BEGIN for SELECT.
        connection.isolation_level = None

    @event.listens_for(engine, "begin")
    def begin_sqlite(connection):
        connection.exec_driver_sql("BEGIN")


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"
    __table_args__ = (CheckConstraint("role IN ('customer','admin')"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(40), unique=True)
    display_name: Mapped[str] = mapped_column(String(60))
    password_hash: Mapped[str] = mapped_column(String(200))
    role: Mapped[str] = mapped_column(String(12), default="customer")
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class Category(Base):
    __tablename__ = "categories"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(40), unique=True)


class Dish(Base):
    __tablename__ = "dishes"
    __table_args__ = (
        CheckConstraint("price_cents BETWEEN 1 AND 1000000"),
        Index("ix_menu_category", "category_id", "available"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    category_id: Mapped[int] = mapped_column(ForeignKey("categories.id"))
    name: Mapped[str] = mapped_column(String(80))
    description: Mapped[str] = mapped_column(String(600), default="")
    image_url: Mapped[str | None] = mapped_column(String(2048))
    price_cents: Mapped[int] = mapped_column(Integer)
    available: Mapped[bool] = mapped_column(Boolean, default=True)


class Order(Base):
    __tablename__ = "orders"
    __table_args__ = (
        UniqueConstraint("user_id", "request_id"),
        CheckConstraint("status IN ('placed','confirmed','cancelled')"),
        CheckConstraint("total_cents > 0"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    request_id: Mapped[str] = mapped_column(String(36))
    total_cents: Mapped[int]
    status: Mapped[str] = mapped_column(String(12), default="placed")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    items: Mapped[list["OrderItem"]] = relationship(order_by="OrderItem.id", lazy="selectin")


class OrderItem(Base):
    __tablename__ = "order_items"
    __table_args__ = (
        UniqueConstraint("order_id", "dish_id"),
        CheckConstraint("quantity BETWEEN 1 AND 20"),
        CheckConstraint("unit_price_cents > 0"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id"))
    dish_id: Mapped[int] = mapped_column(ForeignKey("dishes.id"))
    dish_name: Mapped[str] = mapped_column(String(80))
    unit_price_cents: Mapped[int]
    quantity: Mapped[int]

    @property
    def subtotal_cents(self):
        return self.unit_price_cents * self.quantity


def get_db():
    with Session(engine, expire_on_commit=False) as session:
        yield session
