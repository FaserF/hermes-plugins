"""Smoke tests for scripts/sync_hermes_plugins.sh and public-repo privacy hygiene."""

from __future__ import annotations

import subprocess

from tests.conftest import ROOT

SYNC_SCRIPT = ROOT / "scripts" / "sync_hermes_plugins.sh"


def test_sync_script_syntax_and_no_private_hosts() -> None:
    assert SYNC_SCRIPT.is_file()
    res = subprocess.run(["bash", "-n", str(SYNC_SCRIPT)], capture_output=True, text=True, check=False)
    assert res.returncode == 0, res.stderr
    content = SYNC_SCRIPT.read_text(encoding="utf-8")
    assert "set -euo pipefail" in content
    assert "fabiseitz.de" not in content
    assert "100.64." not in content
    assert "192.168." not in content
    assert "649657901" not in content


def test_public_repo_privacy_clean_on_readme_and_openwiki() -> None:
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    assert "fabiseitz.de" not in readme
    assert "scripts/sync_hermes_plugins.sh" in readme
    for rel in (
        "plugins/openwiki-hub/src/config.js",
        "plugins/openwiki-hub/src/templates/index.js",
        "plugins/openwiki-hub/src/templates/index_script.js",
        "plugins/openwiki-hub/src/templates/access_restricted.js",
    ):
        txt = (ROOT / rel).read_text(encoding="utf-8")
        assert "fabiseitz.de" not in txt, rel
        assert "HermesFabiBot" not in txt, rel
