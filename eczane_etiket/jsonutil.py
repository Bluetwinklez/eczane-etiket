"""JSON dosyalarını okuma/yazma için ortak yardımcı fonksiyonlar."""

import json
from pathlib import Path
from typing import Any

from .paths import ensure_data_dir


def read_json(path: Path, default: Any) -> Any:
    if not path.exists():
        return default
    try:
        with path.open("r", encoding="utf-8") as f:
            return json.load(f)
    except (json.JSONDecodeError, OSError):
        return default


def keep_broken_copy(path: Path) -> None:
    """Okunamayan ya da beklenmeyen biçimdeki dosyanın üzerine yazılmadan önce bir kopyasını saklar
    (ör. profiles.json → profiles.json.bozuk). Kopya alınamazsa sessizce geçilir."""
    try:
        if path.exists():
            yedek = path.with_name(path.name + ".bozuk")
            if not yedek.exists():
                yedek.write_bytes(path.read_bytes())
    except OSError:
        pass


def write_json(path: Path, data: Any) -> None:
    ensure_data_dir()
    with path.open("w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
