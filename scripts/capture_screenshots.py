"""
Capture UI screenshots of the running Order Fulfillment Orchestrator frontend
via Chrome/Chromium headless DevTools protocol.
"""

import asyncio
import base64
import json
import os
import shutil
import subprocess
import time
import urllib.parse
import urllib.request
from pathlib import Path

import websockets


def find_browser_binary() -> str:
    env_path = os.getenv("CHROME_PATH")
    if env_path:
        return env_path
    for candidate in ("google-chrome", "chromium", "chromium-browser", "chrome"):
        found = shutil.which(candidate)
        if found:
            return found
    win_default = Path("C:/Program Files/Google/Chrome/Application/chrome.exe")
    if win_default.exists():
        return str(win_default)
    raise FileNotFoundError(
        "Chrome/Chromium binary not found. Set CHROME_PATH or ensure chromium/google-chrome is in PATH."
    )


PORT = int(os.getenv("CHROME_DEBUG_PORT", "9228"))
BASE_URL = os.getenv("FRONTEND_URL", "http://localhost:5173").rstrip("/")
SCREENSHOT_DIR = Path("docs") / "screenshots"
USER_DATA_DIR = (Path("scratch") / "chrome_user_data_full").resolve()

PAGES = [
    ("01_dashboard.png", f"{BASE_URL}/?page=dashboard"),
    ("02_create_order.png", f"{BASE_URL}/?page=create-order"),
    ("03_order_management.png", f"{BASE_URL}/?page=orders"),
    ("04_agent_monitoring.png", f"{BASE_URL}/?page=agents"),
    ("05_fraud_review.png", f"{BASE_URL}/?page=fraud-review"),
    ("06_order_details.png", f"{BASE_URL}/?page=order-details&id=ORD-B84AF9C7"),
    ("07_order_details_held.png", f"{BASE_URL}/?page=order-details&id=ORD-7200CB9C"),
]


def main() -> None:
    chrome_path = find_browser_binary()
    SCREENSHOT_DIR.mkdir(parents=True, exist_ok=True)
    USER_DATA_DIR.mkdir(parents=True, exist_ok=True)

    cmd = [
        chrome_path,
        "--headless=new",
        "--disable-gpu",
        "--no-sandbox",
        f"--user-data-dir={USER_DATA_DIR}",
        f"--remote-debugging-port={PORT}",
        "--window-size=1440,900",
    ]

    proc = subprocess.Popen(cmd)
    try:
        for _ in range(25):
            time.sleep(0.5)
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json"):
                    break
            except Exception:
                pass

        async def capture_all() -> None:
            for filename, url in PAGES:
                out_path = SCREENSHOT_DIR / filename
                print(f"Capturing {url} -> {out_path}...")

                encoded_target = urllib.parse.quote(url, safe="")
                create_url = f"http://127.0.0.1:{PORT}/json/new?{encoded_target}"
                req = urllib.request.Request(create_url, method="PUT")
                with urllib.request.urlopen(req) as resp:
                    target_info = json.loads(resp.read().decode())

                ws_url = target_info.get("webSocketDebuggerUrl")
                target_id = target_info.get("id")

                async with websockets.connect(ws_url) as ws:
                    await ws.send(json.dumps({"id": 1, "method": "Page.enable"}))
                    await asyncio.sleep(3.5)
                    await ws.send(
                        json.dumps(
                            {
                                "id": 100,
                                "method": "Page.captureScreenshot",
                                "params": {"format": "png"},
                            }
                        )
                    )

                    data_b64 = None
                    while True:
                        res = await ws.recv()
                        msg = json.loads(res)
                        if msg.get("id") == 100:
                            data_b64 = msg["result"]["data"]
                            break

                    img_bytes = base64.b64decode(data_b64)
                    out_path.write_bytes(img_bytes)
                    print(f"Saved {filename} ({len(img_bytes)} bytes)")

                close_url = f"http://127.0.0.1:{PORT}/json/close/{target_id}"
                urllib.request.urlopen(close_url)

        asyncio.run(capture_all())
        print("All screenshots successfully captured!")
    finally:
        try:
            proc.terminate()
            proc.wait(timeout=5)
        except Exception:
            pass


if __name__ == "__main__":
    main()
