"""Optional local integration suite. Put a trusted Bridge checkout's src/ on PYTHONPATH."""
import asyncio
import base64
import http.client
import os
import re
import secrets
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from playwright.async_api import async_playwright
from agy_tg_bridge import webapp

HTML = (Path(__file__).resolve().parents[1] / "index.html").read_text(encoding="utf-8")
TEMPLATE = re.sub(r'(<script id="agy-boot"[^>]*>).*?(</script>)', r'\1__BOOT_JSON__\2', HTML)


class BridgeContract(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.payload = dict(conversations=[dict(id="sample", title="Тест", status="running")],
                            settings={}, projects=[])
        self.actions = []
        self.saved = []
        self.errors = []
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        png = Path(temp.name) / "sample.png"
        png.write_bytes(base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="))

        async def state():
            return self.payload

        async def detail(key):
            return dict(id=key, status="done", turns=[dict(role="assistant", text="Тест",
                        media=[dict(url="/api/media?id=sample")])])

        async def action(command):
            self.actions.append(command)
            return {"ok": True}

        async def save(settings):
            self.saved.append(settings)
            self.payload["settings"] = settings
            return dict(ok=True, settings=settings)

        async def media(key):
            return png if key == "sample" else None

        # Only the rendered shell is substituted. Keep the actual HTTP, auth, SSE,
        # URL codec, origin validation and media handlers from the imported module.
        tpl = patch.object(webapp, "_WEBAPP_HTML_TEMPLATE", TEMPLATE)
        tpl.start()
        self.addCleanup(tpl.stop)
        self.session = secrets.token_urlsafe()
        cfg = SimpleNamespace(webapp_enabled=True, webapp_port=0, webapp_url="",
                              webapp_local_token=self.session, has_token=lambda: False)
        self.server = webapp.WebAppServer(cfg, get_state_fn=state, get_conv_fn=detail,
                                         handle_action_fn=action, apply_settings_fn=save, get_media_fn=media)
        self.origin = "http://127.0.0.1:" + str(await self.server.start())
        self.addAsyncCleanup(self.server.close)
        pw = await async_playwright().start()
        self.addAsyncCleanup(pw.stop)
        browser = await pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"), args=["--disable-gpu"])
        self.addAsyncCleanup(browser.close)
        self.page = await browser.new_page(viewport={"width": 360, "height": 720})
        self.page.set_default_timeout(4500)
        self.page.on("pageerror", lambda err: self.errors.append(type(err).__name__))
        self.page.on("console", lambda msg: self.errors.append("console error") if msg.type == "error" else None)
        await self.page.route("https://telegram.org/**", lambda route: route.fulfill(body="", content_type="text/javascript"))

    async def asyncTearDown(self):
        self.assertEqual(self.errors, [])

    async def live(self):
        await self.page.goto(self.origin + "/?t=" + self.session)
        await self.page.wait_for_selector("#home-recent-box .chat-row")
        self.assertTrue(self.page.url == self.origin + "/")
        self.assertFalse(self.session in await self.page.content())

    async def test_compressed_query(self):
        url = webapp.encode_webapp_query_url(self.origin, self.payload)
        await self.page.goto(url)
        await self.page.wait_for_selector("#home-recent-box .chat-row")
        self.assertIn("Снимок", await self.page.text_content("#live-pill"))
        self.assertTrue(self.page.url == self.origin + "/")

    async def test_authenticated_sse_media(self):
        await self.live()
        await self.page.wait_for_selector("#live-pill .ok")
        self.server.publish_event(dict(type="reply", conv_id="sample", preview="Тест"))
        await self.page.click("#live-banner-open")
        image = await self.page.wait_for_selector('.media-thumb img[src^="blob:"]')
        self.assertEqual(await image.evaluate("async el => { await el.decode(); return el.naturalWidth; }"), 1)

    async def test_dynamic_tunnel_origin_rotation(self):
        # Simulate the forwarded Host and Origin locally. Never contact an external tunnel.
        def dispatch(host):
            conn = http.client.HTTPConnection("127.0.0.1", self.server.bound_port, timeout=3)
            try:
                conn.request("POST", "/api/dispatch", b'{"action":"triage","prompt":"sample"}', {
                    "Host": host, "Origin": "https://" + host,
                    "Content-Type": "application/json", "X-Bridge-Token": self.session,
                })
                response = conn.getresponse()
                response.read()
                return response.status
            finally:
                conn.close()

        old, new = (secrets.token_hex(8) + ".trycloudflare.com" for _ in range(2))
        self.server.set_dynamic_public_origin("https://" + old)
        self.assertEqual(await asyncio.to_thread(dispatch, old), 200)
        self.server.set_dynamic_public_origin("https://" + new)
        self.assertEqual(await asyncio.to_thread(dispatch, old), 403)
        self.assertEqual(await asyncio.to_thread(dispatch, new), 200)
        self.assertEqual(len(self.actions), 2)

    async def test_origin_checked_dispatch(self):
        await self.live()
        await self.page.fill("#chat-input", "Проверка")
        await self.page.click("#btn-send")
        await self.page.wait_for_selector("#toast.show")
        self.assertEqual(self.actions, [dict(action="triage", prompt="Проверка")])

    async def test_origin_checked_settings(self):
        await self.live()
        await self.page.click("#nav-settings")
        await self.page.click("#sw-quiet")
        await self.page.wait_for_selector("#toast.show")
        self.assertTrue(self.saved and self.saved[-1]["quiet_mode"])


if __name__ == "__main__":
    unittest.main()
