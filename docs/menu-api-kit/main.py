import os
from contextlib import asynccontextmanager
from typing import Annotated

import jwt
from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.openapi.docs import get_swagger_ui_html
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.staticfiles import StaticFiles
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session

from database import Base, Category, Dish, Order, OrderItem, ROOT, User, engine, get_db
from schemas import (
    CategoryInput, CategoryView, DishInput, DishView, ErrorView, Login, OrderInput,
    OrderView, PositiveID, Profile, Register, Token, UserView,
)
from security import issue_token, password_hash, password_matches, token_user_id


@asynccontextmanager
async def lifespan(_):
    Base.metadata.create_all(engine)
    yield


app = FastAPI(title="盐之晟 · 菜单联调接口", version="1.0.0", lifespan=lifespan,
              description="金额统一使用人民币分。注册并登录后，把 access_token 粘贴到 Authorize。"
                          "分类和上架菜单支持公开浏览。",
              docs_url=None, redoc_url=None)
origins = os.getenv("MENU_UI_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",")
app.add_middleware(CORSMiddleware, allow_origins=[s.strip() for s in origins],
                   allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
                   allow_headers=["Authorization", "Content-Type"])

_LOCAL_SWAGGER_DIR = ROOT / "static" / "swagger"
_USE_LOCAL_SWAGGER = (_LOCAL_SWAGGER_DIR / "swagger-ui-bundle.js").is_file()
if _USE_LOCAL_SWAGGER:
    app.mount("/swagger-assets", StaticFiles(directory=_LOCAL_SWAGGER_DIR), name="swagger-assets")


@app.get("/docs", include_in_schema=False)
def docs():
    if _USE_LOCAL_SWAGGER:
        return get_swagger_ui_html(
            openapi_url="/openapi.json",
            title="菜单接口 · Swagger",
            swagger_js_url="/swagger-assets/swagger-ui-bundle.js",
            swagger_css_url="/swagger-assets/swagger-ui.css",
            swagger_favicon_url="/swagger-assets/favicon-32x32.png",
        )
    # Default: load Swagger UI from standard FastAPI jsDelivr CDN (avoids vendoring 2 MB static bundles in Git).
    # For fully offline environments, drop swagger-ui-bundle.js & swagger-ui.css into static/swagger/.
    return get_swagger_ui_html(
        openapi_url="/openapi.json",
        title="菜单接口 · Swagger",
    )


@app.exception_handler(OperationalError)
async def database_busy(request: Request, exc: OperationalError):
    if "database is locked" in str(exc.orig).lower():
        return JSONResponse({"detail": "数据库忙，请使用原请求重试"}, status_code=503,
                            headers={"Retry-After": "1"})
    raise exc


DB = Annotated[Session, Depends(get_db)]
bearer = HTTPBearer(auto_error=False, description="只粘贴登录返回的 access_token")


def current_user(db: DB, auth: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]):
    unauthorized = HTTPException(401, "请重新登录", headers={"WWW-Authenticate": "Bearer"})
    if auth is None:
        raise unauthorized
    try:
        uid = token_user_id(auth.credentials)
    except (jwt.InvalidTokenError, ValueError):
        raise unauthorized
    user = db.get(User, uid)
    if not user or not user.active:
        raise unauthorized
    return user


Member = Annotated[User, Depends(current_user)]


def admin_only(user: Member):
    if user.role != "admin":
        raise HTTPException(403, "需要管理员权限")
    return user


Admin = Annotated[User, Depends(admin_only)]
AUTH = {401: {"model": ErrorView, "description": "登录失效或缺少令牌"}}
ADMIN = {**AUTH, 403: {"model": ErrorView, "description": "需要管理员权限"}}
MISSING = {404: {"model": ErrorView, "description": "资源不存在或不可见"}}
CONFLICT = {409: {"model": ErrorView, "description": "名称重复、数据被引用或业务状态冲突"}}


def get_record(db, model, key):
    record = db.get(model, key)
    if record is None:
        raise HTTPException(404, "记录不存在")
    return record


def commit(db, conflict_message):
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, conflict_message)


@app.post("/users", tags=["账号"], summary="注册顾客", response_model=UserView,
          status_code=201, responses=CONFLICT)
def register(body: Register, db: DB):
    user = User(username=body.username, display_name=body.display_name,
                password_hash=password_hash(body.password))
    db.add(user)
    commit(db, "用户名已被使用")
    return user


@app.post("/auth/login", tags=["账号"], summary="登录并领取 JWT", response_model=Token, responses=AUTH)
def login(body: Login, db: DB):
    user = db.scalar(select(User).where(User.username == body.username, User.active.is_(True)))
    if not user or not password_matches(body.password, user.password_hash):
        raise HTTPException(401, "用户名或密码错误")
    return Token(access_token=issue_token(user.id))


@app.get("/users/me", tags=["账号"], summary="读取我的资料", response_model=UserView, responses=AUTH)
def my_profile(user: Member):
    return user


@app.patch("/users/me", tags=["账号"], summary="修改我的显示名", response_model=UserView, responses=AUTH)
def edit_profile(body: Profile, user: Member, db: DB):
    user.display_name = body.display_name
    db.commit()
    return user


@app.delete("/users/me", tags=["账号"], summary="停用我的顾客账号", status_code=204, responses=ADMIN)
def deactivate(user: Member, db: DB):
    if user.role == "admin":
        raise HTTPException(403, "此入口仅供顾客注销")
    user.active = False
    db.commit()


@app.get("/categories", tags=["分类"], summary="读取分类", response_model=list[CategoryView])
def categories(db: DB):
    return db.scalars(select(Category).order_by(Category.id)).all()


@app.post("/categories", tags=["分类"], summary="新增分类", response_model=CategoryView,
          status_code=201, responses=ADMIN | CONFLICT)
def add_category(body: CategoryInput, db: DB, admin: Admin):
    category = Category(name=body.name)
    db.add(category)
    commit(db, "分类名称已存在")
    return category


@app.put("/categories/{category_id}", tags=["分类"], summary="修改分类名称", response_model=CategoryView,
         responses=ADMIN | MISSING | CONFLICT)
def rename_category(category_id: PositiveID, body: CategoryInput, db: DB, admin: Admin):
    category = get_record(db, Category, category_id)
    category.name = body.name
    commit(db, "分类名称已存在")
    return category


@app.delete("/categories/{category_id}", tags=["分类"], summary="删除空分类", status_code=204,
            responses=ADMIN | MISSING | CONFLICT)
def delete_category(category_id: PositiveID, db: DB, admin: Admin):
    db.delete(get_record(db, Category, category_id))
    commit(db, "该分类仍有关联菜品")


@app.get("/dishes", tags=["菜单"], summary="浏览上架菜品，可按分类筛选", response_model=list[DishView])
def menu(db: DB, category_id: PositiveID | None = None):
    query = select(Dish).where(Dish.available.is_(True))
    if category_id is not None:
        query = query.where(Dish.category_id == category_id)
    return db.scalars(query.order_by(Dish.id)).all()


@app.get("/admin/dishes", tags=["菜单"], summary="管理端读取含下架菜的完整菜单",
         response_model=list[DishView], responses=ADMIN)
def full_menu(db: DB, admin: Admin):
    return db.scalars(select(Dish).order_by(Dish.id)).all()


@app.get("/dishes/{dish_id}", tags=["菜单"], summary="查看上架菜品详情", response_model=DishView,
         responses=MISSING)
def dish_detail(dish_id: PositiveID, db: DB):
    dish = get_record(db, Dish, dish_id)
    if not dish.available:
        raise HTTPException(404, "菜品未上架")
    return dish


def save_dish(db, dish, body):
    get_record(db, Category, body.category_id)
    for field, value in body.model_dump(mode="json").items():
        setattr(dish, field, value)
    db.add(dish)
    commit(db, "保存失败，分类可能已变更")
    return dish


@app.post("/dishes", tags=["菜单"], summary="新增菜品", status_code=201, response_model=DishView,
          responses=ADMIN | MISSING | CONFLICT)
def add_dish(body: DishInput, db: DB, admin: Admin):
    return save_dish(db, Dish(), body)


@app.put("/dishes/{dish_id}", tags=["菜单"], summary="整体替换菜品资料，也可重新上架",
         response_model=DishView, responses=ADMIN | MISSING | CONFLICT)
def replace_dish(dish_id: PositiveID, body: DishInput, db: DB, admin: Admin):
    return save_dish(db, get_record(db, Dish, dish_id), body)


@app.delete("/dishes/{dish_id}", tags=["菜单"], summary="下架菜品并保留历史记录", status_code=204,
            responses=ADMIN | MISSING)
def remove_dish(dish_id: PositiveID, db: DB, admin: Admin):
    get_record(db, Dish, dish_id).available = False
    db.commit()


def existing_order(db, uid, body):
    order = db.scalar(select(Order).where(Order.user_id == uid, Order.request_id == str(body.request_id)))
    if order and {i.dish_id: i.quantity for i in order.items} != {i.dish_id: i.quantity for i in body.items}:
        raise HTTPException(409, "该请求编号已经用于另一份购物车")
    return order


@app.post("/orders", tags=["订单"], summary="按当前菜单计价并下单，相同请求编号可重试",
          response_model=OrderView, responses=AUTH | CONFLICT)
def place_order(body: OrderInput, db: DB, user: Member):
    uid = user.id
    previous = existing_order(db, uid, body)
    if previous:
        return previous
    ids = [item.dish_id for item in body.items]
    rows = db.scalars(select(Dish).where(Dish.id.in_(ids)).order_by(Dish.id).with_for_update()).all()
    if len(rows) != len(ids) or any(not dish.available for dish in rows):
        raise HTTPException(409, "购物车中有菜品已下架或不存在，请刷新菜单")
    dishes = {dish.id: dish for dish in rows}
    items = [OrderItem(dish_id=i.dish_id, dish_name=dishes[i.dish_id].name, quantity=i.quantity,
                       unit_price_cents=dishes[i.dish_id].price_cents) for i in body.items]
    order = Order(user_id=uid, request_id=str(body.request_id), items=items,
                  total_cents=sum(item.subtotal_cents for item in items))
    db.add(order)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        previous = existing_order(db, uid, body)
        if previous:
            return previous
        raise
    return order


def visible_orders(user):
    query = select(Order)
    return query if user.role == "admin" else query.where(Order.user_id == user.id)


@app.get("/orders", tags=["订单"], summary="读取订单列表，顾客仅查看本人订单",
         response_model=list[OrderView], responses=AUTH)
def list_orders(user: Member, db: DB, limit: Annotated[int, Query(ge=1, le=100)] = 30,
                offset: Annotated[int, Query(ge=0)] = 0):
    return db.scalars(visible_orders(user).order_by(Order.id.desc()).limit(limit).offset(offset)).all()


@app.get("/orders/{order_id}", tags=["订单"], summary="查看订单及成交价明细",
         response_model=OrderView, responses=AUTH | MISSING)
def read_order(order_id: PositiveID, user: Member, db: DB):
    order = db.scalar(visible_orders(user).where(Order.id == order_id))
    if not order:
        raise HTTPException(404, "订单不存在")
    return order


def change_status(db, order, target):
    if order.status != target:
        result = db.execute(update(Order).where(Order.id == order.id, Order.status == "placed")
                            .values(status=target))
        if not result.rowcount:
            raise HTTPException(409, "只有待确认订单可以执行此操作")
        db.commit()
        db.refresh(order)
    return order


@app.post("/orders/{order_id}/confirm", tags=["订单"], summary="管理员确认订单",
          response_model=OrderView, responses=ADMIN | MISSING | CONFLICT)
def confirm_order(order_id: PositiveID, db: DB, admin: Admin):
    return change_status(db, get_record(db, Order, order_id), "confirmed")


@app.delete("/orders/{order_id}", tags=["订单"], summary="取消待确认订单并保留明细",
            response_model=OrderView, responses=AUTH | MISSING | CONFLICT)
def cancel_order(order_id: PositiveID, db: DB, user: Member):
    return change_status(db, read_order(order_id, user, db), "cancelled")
