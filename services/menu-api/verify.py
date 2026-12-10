"""Run the API over HTTP with an isolated, disposable database."""
import concurrent.futures
import json
import os
from pathlib import Path
import secrets
import socket
import tempfile
import threading
import time
import urllib.error
import urllib.request
import uuid


def verify(url):
    def call(method, path, body=None, token=None, expected=200):
        headers = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = "Bearer " + token
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(url + path, data=data, headers=headers, method=method)
        try:
            response = urllib.request.urlopen(req, timeout=15)
        except urllib.error.HTTPError as exc:
            response = exc
        with response:
            raw = response.read()
            assert response.status == expected, (method, path, response.status, raw[:600])
            return json.loads(raw) if raw else None

    with urllib.request.urlopen(url + "/docs") as page:
        assert b"/swagger-assets/swagger-ui-bundle.js" in page.read()
    with urllib.request.urlopen(url + "/swagger-assets/swagger-ui-bundle.js") as js:
        assert js.status == 200
    spec = call("GET", "/openapi.json")
    assert "HTTPBearer" in spec["components"]["securitySchemes"]
    pwd = os.environ["MENU_TEST_PASSWORD"]
    def login(name):
        return call("POST", "/auth/login", {"username": name, "password": pwd})["access_token"]
    admin = login("test_admin")
    for name in ("guest_one", "guest_two"):
        call("POST", "/users", {"username": name, "password": pwd, "display_name": name}, expected=201)
    guest, other = login("guest_one"), login("guest_two")
    call("GET", "/users/me", expected=401)
    assert call("PATCH", "/users/me", {"display_name": "顾客甲"}, guest)["display_name"] == "顾客甲"
    call("POST", "/categories", {"name": "凉菜"}, guest, 403)
    cat = call("POST", "/categories", {"name": "热菜"}, admin, 201)["id"]
    cold = call("POST", "/categories", {"name": "凉菜"}, admin, 201)["id"]
    call("PUT", f"/categories/{cold}", {"name": "冷盘"}, admin)
    payload = {"name": "小煎鸡", "category_id": cat, "price_cents": 3880}
    d1 = call("POST", "/dishes", payload, admin, 201)["id"]
    d2 = call("POST", "/dishes", {"name": "拌笋", "category_id": cold, "price_cents": 1800}, admin, 201)["id"]
    assert [i["id"] for i in call("GET", f"/dishes?category_id={cat}")] == [d1]
    call("DELETE", f"/categories/{cat}", token=admin, expected=409)
    body = {"request_id": str(uuid.uuid4()), "items": [{"dish_id": d1, "quantity": 2}, {"dish_id": d2, "quantity": 1}]}
    call("POST", "/orders", dict(body, total_cents=1), guest, 422)
    order = call("POST", "/orders", body, guest)
    order_id = order["id"]
    assert order["total_cents"] == 9560 and order["items"][0]["subtotal_cents"] == 7760
    assert call("POST", "/orders", body, guest)["id"] == order_id
    call("POST", "/orders", dict(body, items=body["items"][:1]), guest, 409)
    assert call("GET", "/orders", token=other) == []
    call("GET", f"/orders/{order_id}", token=other, expected=404)
    call("DELETE", f"/orders/{order_id}", token=other, expected=404)
    call("PUT", f"/dishes/{d1}", dict(payload, price_cents=4500, name="新版小煎鸡"), admin)
    call("DELETE", f"/dishes/{d2}", token=admin, expected=204)
    assert len(call("GET", "/admin/dishes", token=admin)) == 2
    call("GET", f"/dishes/{d2}", expected=404)
    call("POST", "/orders", dict(body, request_id=str(uuid.uuid4())), guest, 409)
    assert len(call("GET", "/orders", token=guest)) == 1
    old = call("GET", f"/orders/{order_id}", token=guest)
    assert old["total_cents"] == 9560 and old["items"][0]["dish_name"] == "小煎鸡"
    assert call("POST", f"/orders/{order_id}/confirm", token=admin)["status"] == "confirmed"
    call("DELETE", f"/orders/{order_id}", token=guest, expected=409)
    single = dict(body, request_id=str(uuid.uuid4()), items=body["items"][:1])
    if os.environ.get("MENU_TEST_POSTGRES_URL"):
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            replay = list(pool.map(lambda _: call("POST", "/orders", single, guest), range(4)))
        assert len({o["id"] for o in replay}) == 1
    second = call("POST", "/orders", single, guest)
    assert second["total_cents"] == 9000
    assert call("DELETE", f"/orders/{second['id']}", token=guest)["status"] == "cancelled"
    # A newly placed order must not displace the next page of an existing traversal.
    first_page = call("GET", "/orders?limit=1", token=guest)
    cursor = first_page[-1]["id"]
    assert cursor == second["id"]
    third = call("POST", "/orders", dict(single, request_id=str(uuid.uuid4())), guest)
    assert third["id"] > cursor
    page = call("GET", f"/orders?limit=1&before_id={cursor}", token=guest)
    assert [o["id"] for o in page] == [order_id]
    assert call("GET", f"/orders?before_id={order_id}", token=guest) == []
    assert call("GET", f"/orders?before_id={cursor}", token=other) == []
    assert call("GET", f"/orders?before_id={cursor}", token=admin) == page
    assert call("GET", "/orders?limit=1&offset=1", token=guest)[0]["id"] == cursor
    call("GET", f"/orders?before_id={cursor}&offset=1", token=guest, expected=422)
    call("GET", "/orders?before_id=0", token=guest, expected=422)
    call("DELETE", "/users/me", token=other, expected=204)
    call("GET", "/users/me", token=other, expected=401)
    print("通过：Swagger、账号权限、分类筛选、上下架、重复提交、订单归属、计价快照、整单回滚、确认与取消")


def run():
    pg_url = os.environ.get("MENU_TEST_POSTGRES_URL")
    with tempfile.TemporaryDirectory() as temp:
        schema = "menu_test_" + uuid.uuid4().hex
        os.environ["DATABASE_URL"] = pg_url or f"sqlite:///{(Path(temp) / 'verify.db').as_posix()}"
        os.environ["MENU_JWT_SECRET"] = secrets.token_hex(32)
        os.environ["MENU_TEST_PASSWORD"] = secrets.token_urlsafe(16)
        if pg_url:
            from sqlalchemy import create_engine
            setup = create_engine(pg_url)
            with setup.begin() as conn:
                conn.exec_driver_sql(f"CREATE SCHEMA {schema}")
            os.environ["PGOPTIONS"] = f"-c search_path={schema}"
        from database import Base, User, engine
        from security import password_hash
        from sqlalchemy.orm import Session
        try:
            Base.metadata.create_all(engine)
            with Session(engine) as db:
                db.add(User(username="test_admin", display_name="店长", role="admin",
                            password_hash=password_hash(os.environ["MENU_TEST_PASSWORD"])))
                db.commit()
            from main import app
            import uvicorn
            with socket.socket() as sock:
                sock.bind(("127.0.0.1", 0))
                port = sock.getsockname()[1]
                server = uvicorn.Server(uvicorn.Config(app, access_log=False))
                thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]})
                thread.start()
                try:
                    for _ in range(100):
                        if server.started:
                            break
                        if not thread.is_alive():
                            raise RuntimeError("接口服务启动失败")
                        time.sleep(0.1)
                    verify(f"http://127.0.0.1:{port}")
                finally:
                    server.should_exit = True
                    thread.join()
        finally:
            engine.dispose()
            if pg_url:
                with setup.begin() as conn:
                    conn.exec_driver_sql(f"DROP SCHEMA {schema} CASCADE")
                setup.dispose()


if __name__ == "__main__":
    run()
