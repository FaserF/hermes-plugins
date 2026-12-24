"""Smoke tests for plugins/custom-commands and scripts/sync_hermes_plugins.sh."""

from __future__ import annotations

import json
import subprocess

import pytest

from tests.conftest import ROOT, load_plugin, load_submodule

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


def test_custom_commands_register_and_topic_router_env_driven(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("HERMES_TOPIC_IDS_JSON", json.dumps({"infra": 9001, "code": 9002, "assistant": 9009}))
    cc_mod = load_plugin("custom-commands")
    router_mod = load_submodule("custom-commands", "telegram_router")

    # Reload dynamic map under test env
    assert router_mod._load_topic_ids_by_slug()["infra"] == "9001"
    assert router_mod._load_topic_ids_by_slug()["code"] == "9002"

    commands: dict[str, object] = {}

    class FakeCtx:
        def register_command(self, name: str, handler: object, description: str = "") -> None:
            commands[name] = handler

        def register_hook(self, name: str, handler: object) -> None:
            commands[f"hook:{name}"] = handler

    cc_mod.register(FakeCtx())
    assert "persona" in commands
    assert "quota" in commands
    assert "timer" in commands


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
