"""Tüm yerel verilerin (.zip) yedeklenmesi ve geri yüklenmesi.

Geri yükleme güvenlidir: önce yedekteki her dosya doğrulanır, sonra mevcut verinin
kopyası alınır, en son dosyalar değiştirilir. Bozuk bir arşiv hiçbir şeyi değiştirmez.
"""

import datetime as _dt
import json
import os
from pathlib import Path
import tempfile
import zipfile
import zlib

from . import paths
from .paths import (
    API_CONFIG_FILE,
    DRUGS_FILE,
    HISTORY_FILE,
    PROFILES_FILE,
    STAFF_FILE,
    STOCK_FILE,
    TEMPLATES_FILE,
    ensure_data_dir,
)

BACKUP_FILES = [
    PROFILES_FILE,
    DRUGS_FILE,
    TEMPLATES_FILE,
    HISTORY_FILE,
    STOCK_FILE,
    API_CONFIG_FILE,
    STAFF_FILE,
]
# Sonradan eklenen veri dosyaları (veri klasöründe, adıyla): eczacının rehber notları ve ekran ayarları
EXTRA_FILE_NAMES = ["rehber_notlari.json", "ui_settings.json"]

# İçeriği liste olması gereken dosyalar; diğerleri sözlük ya da liste olabilir
LIST_FILES = {"drugs.json", "history.json", "stock.json", "staff.json"}
MAX_FILE_BYTES = 50 * 1024 * 1024
SAFETY_PREFIX = "geri-yukleme-oncesi-"

last_safety_backup = None


class BackupError(ValueError):
    """Yedek alınamadı ya da geri yüklenemedi; ileti kullanıcıya gösterilir."""


def _backup_paths() -> list:
    return list(BACKUP_FILES) + [paths.DATA_DIR / name for name in EXTRA_FILE_NAMES]


def create_backup(zip_path: str) -> str:
    ensure_data_dir()
    target = Path(zip_path)
    parent = target.parent if str(target.parent) else Path(".")
    fd, tmp_path = tempfile.mkstemp(dir=str(parent), prefix=f".{target.name}.", suffix=".tmp")
    os.close(fd)
    try:
        with zipfile.ZipFile(tmp_path, "w", zipfile.ZIP_DEFLATED) as zf:
            for file_path in _backup_paths():
                if file_path.exists():
                    zf.write(file_path, arcname=file_path.name)
        os.replace(tmp_path, target)
    except BaseException:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise
    return zip_path


def _validated_members(zf: zipfile.ZipFile, allowed: dict) -> dict:
    """Arşivdeki tanınan dosyaları okuyup doğrular: {ad: bayt içerik}. Sorun varsa BackupError."""
    contents = {}
    for info in zf.infolist():
        name = info.filename
        if name not in allowed or name in contents:
            continue
        if info.file_size > MAX_FILE_BYTES:
            raise BackupError(f"Yedekteki {name} çok büyük; geri yükleme yapılmadı.")
        with zf.open(info) as member:
            raw = member.read(MAX_FILE_BYTES + 1)
        if len(raw) > MAX_FILE_BYTES:
            raise BackupError(f"Yedekteki {name} çok büyük; geri yükleme yapılmadı.")
        try:
            value = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            raise BackupError(f"Yedekteki {name} bozuk (okunamıyor); geri yükleme yapılmadı.")
        expected_list = name in LIST_FILES
        if (expected_list and not isinstance(value, list)) or not isinstance(value, (list, dict)):
            raise BackupError(f"Yedekteki {name} beklenen biçimde değil; geri yükleme yapılmadı.")
        contents[name] = raw
    return contents


def restore_backup(zip_path: str) -> list:
    """Yedekteki dosyaları geri yükler. Geri yüklenen dosya adlarının listesini döner.

    Mevcut verinin kopyası veri klasörüne "geri-yukleme-oncesi-<tarih>.zip" adıyla alınır
    (yolu `last_safety_backup` içinde tutulur).
    """
    global last_safety_backup
    data_dir = ensure_data_dir()
    targets = {p.name: p for p in _backup_paths()}
    try:
        with zipfile.ZipFile(zip_path, "r") as zf:
            contents = _validated_members(zf, targets)
    except (zipfile.BadZipFile, zlib.error, OSError, RuntimeError, NotImplementedError, EOFError) as exc:
        raise BackupError("Seçilen dosya geçerli bir yedek (.zip) değil ya da okunamıyor.") from exc
    if not contents:
        raise BackupError("Bu arşivde programın yedek dosyalarından hiçbiri yok; geri yükleme yapılmadı.")

    last_safety_backup = None
    if any(p.exists() for p in targets.values()):
        stamp = _dt.datetime.now().strftime("%Y%m%d-%H%M%S")
        safety = data_dir / f"{SAFETY_PREFIX}{stamp}.zip"
        create_backup(str(safety))
        last_safety_backup = str(safety)

    temps = {}
    originals = {}
    replaced = []
    try:
        for name, raw in contents.items():
            target = targets[name]
            fd, tmp_path = tempfile.mkstemp(dir=str(target.parent), prefix=f".{target.name}.", suffix=".tmp")
            try:
                with os.fdopen(fd, "wb") as f:
                    f.write(raw)
            except BaseException:
                try:
                    os.unlink(tmp_path)
                except OSError:
                    pass
                raise
            temps[name] = tmp_path

        restored = []
        for name, tmp_path in temps.items():
            target = targets[name]
            originals[name] = target.read_bytes() if target.exists() else None
            os.replace(tmp_path, target)
            replaced.append(name)
            restored.append(name)
        return restored
    except BaseException:
        for name, tmp_path in temps.items():
            if name not in replaced:
                try:
                    os.unlink(tmp_path)
                except OSError:
                    pass
        for name in reversed(replaced):
            target = targets[name]
            old_bytes = originals.get(name)
            try:
                if old_bytes is None:
                    target.unlink(missing_ok=True)
                else:
                    target.write_bytes(old_bytes)
            except OSError:
                pass
        raise


# ---------------------------------------------------------------------------
# Otomatik günlük yedek
# ---------------------------------------------------------------------------
AUTO_DIR_NAME = "yedekler"
AUTO_PREFIX = "otomatik-"
AUTO_KEEP = 7


def auto_backup(today=None, keep: int = AUTO_KEEP):
    """Günde bir kez veri klasöründeki "yedekler" altına yedek alır; en yeni `keep` tanesi saklanır.

    Bugünün yedeği zaten varsa ya da yedeklenecek veri yoksa None döner; yeni yedek alındıysa yolunu.
    """
    if not any(p.exists() for p in _backup_paths()):
        return None
    folder = ensure_data_dir() / AUTO_DIR_NAME
    folder.mkdir(parents=True, exist_ok=True)
    day = (today or _dt.date.today()).strftime("%Y%m%d")
    target = folder / f"{AUTO_PREFIX}{day}.zip"
    created = None
    if not target.exists():
        create_backup(str(target))
        created = str(target)
    # Eskiler silinir (ad tarih sıralı olduğu için alfabetik sıra tarih sırasıdır)
    existing = sorted(p for p in folder.glob(f"{AUTO_PREFIX}*.zip") if p.is_file())
    for old in existing[: max(0, len(existing) - max(1, int(keep)))]:
        try:
            old.unlink()
        except OSError:
            pass
    return created


def list_auto_backups() -> list:
    """Otomatik yedekler, en yeni başta: [(gün "GG.AA.YYYY", yol), ...]."""
    folder = paths.DATA_DIR / AUTO_DIR_NAME
    if not folder.is_dir():
        return []
    result = []
    for path in sorted(folder.glob(f"{AUTO_PREFIX}*.zip"), reverse=True):
        stamp = path.stem[len(AUTO_PREFIX):]
        if len(stamp) == 8 and stamp.isdigit():
            result.append((f"{stamp[6:8]}.{stamp[4:6]}.{stamp[0:4]}", str(path)))
    return result
