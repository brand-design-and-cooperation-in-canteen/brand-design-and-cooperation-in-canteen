import argparse
import getpass
import json
import secrets

from sqlalchemy import select
from sqlalchemy.orm import Session

from database import Base, Category, Dish, LOCAL, User, engine
from security import password_hash


def create_admin():
    name = input("管理员用户名（3 至 40 位字母、数字或下划线）：").strip()
    password = getpass.getpass("管理员密码（至少 8 位）：")
    from schemas import Login
    Login(username=name, password=password)
    with Session(engine) as db:
        if db.scalar(select(User).where(User.username == name)):
            raise SystemExit("用户名已存在，请另选用户名")
        db.add(User(username=name, display_name=name, role="admin", password_hash=password_hash(password)))
        db.commit()
    print("管理员账号已创建")


def seed_demo():
    if engine.dialect.name != "sqlite":
        raise SystemExit("演示启动器使用本机 SQLite。连接团队数据库时，请按 README 的 PostgreSQL 步骤启动。")
    file = LOCAL / "demo-accounts.json"
    if not file.exists():
        accounts = {name: secrets.token_urlsafe(12) for name in ("demo_admin", "demo_guest")}
        with file.open("x", encoding="utf-8") as out:
            json.dump(accounts, out, indent=2)
    accounts = json.loads(file.read_text(encoding="utf-8"))
    with Session(engine) as db:
        for name, role, display in [("demo_admin", "admin", "演示店长"), ("demo_guest", "customer", "演示顾客")]:
            if not db.scalar(select(User).where(User.username == name)):
                db.add(User(username=name, display_name=display, role=role,
                            password_hash=password_hash(accounts[name])))
        if not db.scalar(select(Category.id).limit(1)):
            for name, dishes in [
                ("热菜", [("小煎鸡", 3880, "鸡丁与鲜椒下锅快炒，趁热上桌。"),
                        ("仔姜肉丝", 2680, "嫩姜切丝，与肉丝同炒，保留姜的清香。")]),
                ("凉菜", [("椒香拌笋", 1800, "脆笋拌花椒油，入口清爽。")]),
            ]:
                category = Category(name=name)
                db.add(category)
                db.flush()
                db.add_all([Dish(category_id=category.id, name=n, price_cents=p, description=d)
                            for n, p, d in dishes])
        db.commit()
    print("以下账号仅用于本机演示。菜名和价格均为模拟数据。")
    for name, password in accounts.items():
        print(f"  {name}    {password}")
    print("接口文档 http://127.0.0.1:8765/docs")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["demo", "admin"])
    action = parser.parse_args().action
    Base.metadata.create_all(engine)
    if action == "demo":
        seed_demo()
    else:
        create_admin()
