"""Tests for the SOURCE_URL setting: the page's source link and LRCLIB's user agent."""

import os
import re
import subprocess
import sys
from unittest import mock

from fastapi.testclient import TestClient

from api import settings
from api.main import app


def test_the_page_links_the_configured_source():
    with mock.patch("api.settings.SOURCE_URL", "https://example.test/my_fork"):
        page = TestClient(app).get("/").text

    assert re.search(
        r'<meta name="tuul-source-url" content="https://example.test/my_fork"', page
    )


def test_lrclib_user_agent_names_the_app_and_its_source():
    # USER_AGENT is built at import, so read it from a fresh interpreter with the settings set.
    env = {
        **os.environ,
        "APP_NAME": "My Fork",
        "SOURCE_URL": "https://example.test/my_fork",
    }
    user_agent = subprocess.run(
        [
            sys.executable,
            "-c",
            "from api.lyrics.lrclib import USER_AGENT; print(USER_AGENT)",
        ],
        env=env,
        capture_output=True,
        text=True,
        check=True,
    ).stdout.strip()

    assert user_agent == f"MyFork/{settings.APP_VERSION} (https://example.test/my_fork)"
