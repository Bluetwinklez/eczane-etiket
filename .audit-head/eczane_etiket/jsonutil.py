"""JSON dosyalarını okuma/yazma için ortak yardımcı fonksiyonlar."""

import json
import os
import tempfile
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
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=str(path.parent),
            prefix=f".{path.name}.",
            suffix=".tmp",
            delete=False,
        ) as f:
            tmp_path = Path(f.name)
            json.dump(data, f, ensure_ascii=False, indent=2)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_path, path)
    except Exception:
        if tmp_path is not None:
            try:
                tmp_path.unlink(missing_ok=True)
            except OSError:
                pass
        raise
