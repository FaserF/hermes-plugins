"""Shared test helpers for loading hyphenated Hermes plugin packages."""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path
from types import ModuleType

ROOT = Path(__file__).resolve().parent.parent
PLUGINS_DIR = ROOT / "plugins"


def load_plugin(plugin_dir_name: str, alias: str | None = None) -> ModuleType:
    """Load a plugin directory (including hyphenated names) as a proper Python package."""
    pkg_name = alias or f"hermes_plugin_{plugin_dir_name.replace('-', '_')}"
    if pkg_name in sys.modules:
        return sys.modules[pkg_name]
    pkg_path = PLUGINS_DIR / plugin_dir_name
    init_file = pkg_path / "__init__.py"
    spec = importlib.util.spec_from_file_location(
        pkg_name,
        init_file,
        submodule_search_locations=[str(pkg_path)],
    )
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Cannot load plugin package from {pkg_path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[pkg_name] = module
    spec.loader.exec_module(module)
    return module


def load_submodule(plugin_dir_name: str, submodule: str) -> ModuleType:
    """Load a specific submodule inside a hyphenated Hermes plugin package."""
    pkg = load_plugin(plugin_dir_name)
    full_name = f"{pkg.__name__}.{submodule}"
    if full_name in sys.modules:
        return sys.modules[full_name]
    sub_path = PLUGINS_DIR / plugin_dir_name / f"{submodule}.py"
    spec = importlib.util.spec_from_file_location(full_name, sub_path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Cannot load submodule {sub_path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[full_name] = module
    spec.loader.exec_module(module)
    return module
