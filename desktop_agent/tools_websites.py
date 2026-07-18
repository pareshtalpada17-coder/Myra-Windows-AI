"""
Website control: open named sites or arbitrary URLs in the default browser.

Uses the OS default-browser handler so the user's real Chrome/Edge/Firefox
opens at the requested destination (independent of the Playwright automation
browser and the in-app holographic BrowserAgent).

V2: respects the ``preferredBrowser`` field in settings.json so the user can
pin a specific browser from the Settings panel.
"""

from __future__ import annotations

import json
import os
import subprocess
import webbrowser
from typing import Any, Dict
from urllib.parse import quote

from .registry import ToolError, register

# Named shortcuts the model can request by friendly name.
SITE_URLS: Dict[str, str] = {
    "youtube": "https://www.youtube.com",
    "gmail": "https://mail.google.com",
    "chatgpt": "https://chatgpt.com",
    "openai": "https://chat.openai.com",
    "google": "https://www.google.com",
    "github": "https://github.com",
    "wikipedia": "https://www.wikipedia.org",
    "reddit": "https://www.reddit.com",
    "twitter": "https://twitter.com",
    "x": "https://x.com",
    "instagram": "https://www.instagram.com",
    "facebook": "https://www.facebook.com",
    "linkedin": "https://www.linkedin.com",
    "maps": "https://maps.google.com",
    "translate": "https://translate.google.com",
    "drive": "https://drive.google.com",
    "calendar": "https://calendar.google.com",
    "amazon": "https://www.amazon.com",
    "netflix": "https://www.netflix.com",
    "spotify": "https://open.spotify.com",
    "stack overflow": "https://stackoverflow.com",
    "stackoverflow": "https://stackoverflow.com",
    "huggingface": "https://huggingface.co",
}

# ---------------------------------------------------------------------------
# Browser-aware URL opener
# ---------------------------------------------------------------------------

# Executable names for each preferred-browser value.
_BROWSER_EXES: Dict[str, list] = {
    "chrome":  ["chrome.exe", "google-chrome", "chromium-browser", "chromium"],
    "edge":    ["msedge.exe", "microsoft-edge"],
    "firefox": ["firefox.exe", "firefox"],
    "opera":   ["opera.exe", "opera"],
}

# Path to settings.json (two levels up from this file: desktop_agent/../settings.json)
_SETTINGS_PATH = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    "settings.json",
)


def _get_preferred_browser() -> str:
    """Read preferredBrowser from settings.json. Returns 'default' on any error."""
    try:
        with open(_SETTINGS_PATH, "r", encoding="utf-8") as fh:
            data = json.load(fh)
        return str(data.get("preferredBrowser", "default")).lower().strip()
    except Exception:
        return "default"


def _launch_in_specific_browser(browser_key: str, url: str) -> bool:
    """
    Try to open *url* in the browser identified by *browser_key*.
    Returns True on success, False if the executable could not be found.
    """
    import shutil
    exes = _BROWSER_EXES.get(browser_key, [])
    for exe in exes:
        if shutil.which(exe):
            try:
                subprocess.Popen(
                    [exe, url],
                    close_fds=True,
                    creationflags=getattr(subprocess, "DETACHED_PROCESS", 0)
                    | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0),
                )
                return True
            except Exception:
                continue
    return False


def _normalize_url(raw: str) -> str:
    url = raw.strip()
    if not url:
        raise ToolError("Empty URL.")
    if "://" not in url:
        # Treat bare "youtube.com" as https://youtube.com
        url = "https://" + url
    return url


def open_url(url: str) -> str:
    """
    Open a URL respecting the user's preferred browser from settings.json.
    Falls back to the OS default if the selected browser cannot be found.
    Returns the resolved URL.
    """
    url = _normalize_url(url)
    preferred = _get_preferred_browser()

    if preferred != "default" and preferred in _BROWSER_EXES:
        if _launch_in_specific_browser(preferred, url):
            return url
        # Browser not found — fall through to OS default
        print(f"[tools_websites] Preferred browser '{preferred}' not found. Falling back to OS default.")

    # OS default browser (python webbrowser module)
    ok = webbrowser.open(url, new=2)
    if not ok:
        raise ToolError(f"Failed to open default browser for {url}.")
    return url


@register("openWebsite")
def open_website(args: Dict[str, Any]) -> Dict[str, Any]:
    name = args.get("name")
    url = args.get("url")
    if name and not url:
        key = str(name).strip().lower()
        if key in SITE_URLS:
            url = SITE_URLS[key]
        else:
            # Treat the name itself as a domain if it looks like one.
            url = str(name)
    if not url and not name:
        raise ToolError("Provide 'name' (e.g. 'youtube') or 'url'.")
    resolved = open_url(url or str(name))
    preferred = _get_preferred_browser()
    browser_label = preferred.title() if preferred != "default" else "default browser"
    return {"result": f"Opened {resolved} in {browser_label}."}


# Expose for sibling modules (tools_search).
def _build_search_url(engine: str, query: str) -> str:
    q = quote(query)
    base = {
        "google": f"https://www.google.com/search?q={q}",
        "youtube": f"https://www.youtube.com/results?search_query={q}",
        "github": f"https://github.com/search?q={q}&type=repositories",
        "chatgpt": f"https://www.google.com/search?q={q}",  # no search API
        "duckduckgo": f"https://duckduckgo.com/?q={q}",
        "bing": f"https://www.bing.com/search?q={q}",
        "amazon": f"https://www.amazon.com/s?k={q}",
        "wikipedia": f"https://en.wikipedia.org/w/index.php?search={q}",
    }
    if engine not in base:
        raise ToolError(
            f"Unsupported search engine '{engine}'. Choose from "
            f"{', '.join(sorted(base))}."
        )
    return base[engine]


__all__ = ["open_website", "open_url", "SITE_URLS", "_build_search_url"]

