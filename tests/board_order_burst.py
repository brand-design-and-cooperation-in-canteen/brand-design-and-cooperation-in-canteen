"""Check a disposable local board with real HTTP orders and SSE.

Install Python Playwright and its Chromium browser. Run, for example:
python tests/board_order_burst.py http://127.0.0.1:3000
This creates twelve orders. Set BROWSER_CHANNEL=msedge to use installed Edge.
"""
import argparse
import os
import re
from urllib.parse import urlsplit
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright


def open_board(page, prefix):
    page.get_by_role("button", name="订单", exact=True).filter(visible=True).first.click()
    page.get_by_role("button", name="切换门店").click()
    page.get_by_role("dialog").get_by_role("button", name=re.compile("自贡宴")).click()
    page.get_by_placeholder("搜单号 / 桌号 / 菜名").fill(prefix)


def verify(base_url, natural):
    prefix = "连单-" + uuid4().hex[:8]
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=os.environ.get("BROWSER_CHANNEL"))
        page = browser.new_page(viewport={"width": 1440, "height": 950})
        page.add_init_script("""
            window.receivedOrders = [];
            window.holdOrders = false;
            const pending = [];
            window.EventSource = class extends EventSource {
                constructor(...args) {
                    super(...args);
                    window.boardEvents = this;
                    this.addEventListener('snapshot', event => {
                        const id = JSON.parse(event.data).patch?.orderUpsert?.id;
                        if (event.isTrusted && id) {
                            window.receivedOrders.push(id);
                            if (window.holdOrders) {
                                event.stopImmediatePropagation();
                                pending.push(event.data);
                            }
                        }
                    });
                }
            };
            window.deliverOrders = () => {
                for (const data of pending.splice(0)) {
                    window.boardEvents.dispatchEvent(new MessageEvent('snapshot', {data}));
                }
            };
        """)
        page.goto(base_url, wait_until="domcontentloaded")
        open_board(page, prefix)
        page.wait_for_function("window.boardEvents?.readyState === EventSource.OPEN")
        page.evaluate("hold => { window.holdOrders = hold; }", not natural)
        ids = []
        for i in range(12):
            response = page.request.post(base_url + "/api/v1/orders", data={
                "storeId": "zigong-yan", "tableOrCode": f"{prefix}-{i}",
                "guestName": "回归测试", "items": [{"name": "测试菜", "price": 4, "qty": 1}],
            })
            assert response.ok, response.text()
            ids.append(response.json()["order"]["id"])
        page.wait_for_function("window.receivedOrders.length >= 12")
        assert page.evaluate("window.receivedOrders") == ids
        page.evaluate("window.deliverOrders()")

        cards = page.locator('[data-testid^="order-card-"]')
        def check_ids():
            expect(cards).to_have_count(len(ids))
            assert sorted(cards.evaluate_all("(els) => els.map(e => e.dataset.testid)")) == sorted(
                "order-card-" + order_id for order_id in ids
            )

        check_ids()
        page.reload(wait_until="domcontentloaded")
        open_board(page, prefix)
        check_ids()
        print("12/12 order IDs matched HTTP and SSE before and after reload")
        browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base_url", help="URL of a disposable local test server")
    parser.add_argument("--natural", action="store_true", help="deliver each event as it arrives")
    args = parser.parse_args()
    if urlsplit(args.base_url).hostname not in ("localhost", "127.0.0.1", "::1"):
        parser.error("use a disposable local test server")
    verify(args.base_url.rstrip("/"), args.natural)
