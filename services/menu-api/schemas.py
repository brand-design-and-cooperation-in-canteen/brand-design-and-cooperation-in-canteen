from datetime import datetime, timezone
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, HttpUrl, StringConstraints, field_validator, model_validator


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Output(BaseModel):
    model_config = ConfigDict(from_attributes=True)


def short_text(limit):
    return StringConstraints(strip_whitespace=True, min_length=1, max_length=limit)


Username = Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9_]{3,40}$")]
DisplayName = Annotated[str, short_text(60)]
DishName = Annotated[str, short_text(80)]
Price = Annotated[int, Field(strict=True, ge=1, le=1_000_000, description="人民币分，3880 表示 38.80 元")]
PositiveID = Annotated[int, Field(gt=0, le=2_147_483_647)]


class Login(Input):
    username: Username
    password: str = Field(min_length=8, max_length=128, json_schema_extra={"format": "password"})


class Register(Login):
    display_name: DisplayName


class Profile(Input):
    display_name: DisplayName


class UserView(Output):
    id: int
    username: str
    display_name: str
    role: Literal["admin", "customer"]


class Token(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    expires_in: int = 7200


class CategoryInput(Input):
    name: Annotated[str, short_text(40)]


class CategoryView(Output):
    id: int
    name: str


class DishInput(Input):
    name: DishName
    category_id: PositiveID
    price_cents: Price
    description: str = Field(default="", max_length=600)
    image_url: HttpUrl | None = None
    available: bool = True


class DishView(Output):
    id: int
    name: str
    category_id: int
    price_cents: int
    description: str
    image_url: str | None
    available: bool


class ItemInput(Input):
    dish_id: PositiveID
    quantity: int = Field(strict=True, ge=1, le=20)


class OrderInput(Input):
    request_id: UUID = Field(description="每次新订单生成一个 UUID。同一订单重试时沿用原值。")
    items: list[ItemInput] = Field(min_length=1, max_length=50)

    @model_validator(mode="after")
    def no_duplicate_dishes(self):
        if len({item.dish_id for item in self.items}) != len(self.items):
            raise ValueError("同一道菜请合并数量后提交")
        return self


class ItemView(Output):
    dish_id: int
    dish_name: str
    unit_price_cents: int
    quantity: int
    subtotal_cents: int


class OrderView(Output):
    id: int
    user_id: int
    request_id: UUID
    status: Literal["placed", "confirmed", "cancelled"]
    total_cents: int
    created_at: datetime
    items: list[ItemView]

    @field_validator("created_at")
    @classmethod
    def created_at_utc(cls, value: datetime) -> datetime:
        # SQLite's CURRENT_TIMESTAMP stores UTC without an offset.
        if value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)


class ErrorView(BaseModel):
    detail: str
