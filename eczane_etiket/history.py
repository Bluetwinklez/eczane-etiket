"""Etiket geçmişi kaydı, hasta bazlı arama/gruplama ve CSV dışa aktarım."""

import csv
import datetime as _dt
import json
import os
import re
from pathlib import Path
from threading import Lock
from typing import Optional

from .jsonutil import write_json
from .metin import tr_fold
from .paths import HISTORY_FILE


MAX_RECORDS = 5_000
_HISTORY_LOCK = Lock()
_ARCHIVE_YEAR = re.compile(r"[0-9]{4}|tarihsiz")


def _read_list(path: Path) -> list:
    try:
        with path.open(encoding="utf-8") as file:
            data = json.load(file)
        if isinstance(data, list):
            return data
    except FileNotFoundError:
        return []
    except (ValueError, RecursionError):
        pass

    # Her bozulmanın özgün dosyasını ayrı sakla.
    backup_path = path.with_name(path.name + ".bozuk")
    suffix = 1
    while backup_path.exists():
        backup_path = path.with_name(f"{path.name}.bozuk.{suffix}")
        suffix += 1
    os.replace(path, backup_path)
    return []


def _archive_path(year: str) -> Path:
    return HISTORY_FILE.with_name(f"{HISTORY_FILE.stem}-{year}{HISTORY_FILE.suffix}")


def _finish_archive() -> None:
    pending = _archive_path("bekleyen")
    try:
        with pending.open(encoding="utf-8") as file:
            transaction = json.load(file)
    except FileNotFoundError:
        return

    if not isinstance(transaction, dict):
        raise ValueError("Geçersiz geçmiş aktarımı")
    archives = transaction.get("archives")
    active = transaction.get("active")
    if not isinstance(active, list) or not isinstance(archives, dict) or not all(
        _ARCHIVE_YEAR.fullmatch(year) and isinstance(records, list) for year, records in archives.items()
    ):
        raise ValueError("Geçersiz geçmiş aktarımı")
    _commit_archive(pending, archives, active)


def _commit_archive(pending: Path, archives: dict, active: list) -> None:
    # Aynı içerik tekrar yazılabilir. Etkin dosya en son değiştirilir.
    for year, records in archives.items():
        write_json(_archive_path(year), records)
    write_json(HISTORY_FILE, active)
    pending.unlink()


def _archive_year(record) -> str:
    if isinstance(record, dict) and isinstance(record.get("timestamp"), str):
        try:
            return f"{_dt.datetime.fromisoformat(record['timestamp']).year:04d}"
        except ValueError:
            pass
    return "tarihsiz"


def log_label(entry: dict) -> None:
    """Basılan etiketi yerel tarih ve saatle geçmişe ekler."""
    with _HISTORY_LOCK:
        _finish_archive()
        history = _read_list(HISTORY_FILE)
        record = dict(entry)
        record["timestamp"] = _dt.datetime.now().isoformat(timespec="seconds")
        history.append(record)
        if len(history) <= MAX_RECORDS:
            write_json(HISTORY_FILE, history)
            return

        archives = {}
        for old_record in history[:-MAX_RECORDS]:
            year = _archive_year(old_record)
            if year not in archives:
                archives[year] = _read_list(_archive_path(year))
            archives[year].append(old_record)
        pending = _archive_path("bekleyen")
        active = history[-MAX_RECORDS:]
        write_json(pending, {"archives": archives, "active": active})
        _commit_archive(pending, archives, active)


# Etikete basılan metin alanları (main._log_and_bump ile aynı)
_TEXT_FIELDS = (
    "patient_name", "drug_name", "package_info", "kullanim_amaci_tani", "instructions", "detail_note",
    "storage_note", "patient_note", "end_date", "refill_date", "staff_name", "barcode_value",
)


def _text(value):
    """Metin alanı: metin ya da boş kalır; sayı metne çevrilir; liste/sözlük gibi değerler atılır."""
    if value is None or isinstance(value, str):
        return value
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return str(value)
    return None


def _records(*, include_archived: bool = True) -> list:
    """Bozuk satırları ve alanları pano ve geçmiş ekranı için toparlar."""
    with _HISTORY_LOCK:
        try:
            _finish_archive()
        except (OSError, ValueError, RecursionError):
            # Yarım kalan aktarımda etkin dosya güvenli okuma kaynağıdır.
            include_archived = False
        try:
            active = _read_list(HISTORY_FILE)
        except OSError:
            active = []
        history = []
        if include_archived:
            paths = HISTORY_FILE.parent.glob(f"{HISTORY_FILE.stem}-*{HISTORY_FILE.suffix}")
            for path in sorted(paths):
                year = path.stem.removeprefix(f"{HISTORY_FILE.stem}-")
                if _ARCHIVE_YEAR.fullmatch(year):
                    try:
                        history.extend(_read_list(path))
                    except OSError:
                        continue
            history.extend(active)
        else:
            history = active[-MAX_RECORDS:]
    records = []
    for record in history:
        if not isinstance(record, dict):
            continue
        record = dict(record)
        if not isinstance(record.get("timestamp"), str):
            record["timestamp"] = ""
        for field in _TEXT_FIELDS:
            if field in record:
                record[field] = _text(record[field])
        if "warning_tags" in record:
            tags = record["warning_tags"]
            record["warning_tags"] = [t for t in tags if isinstance(t, str)] if isinstance(tags, list) else []
        if "print_barcode" in record and not isinstance(record["print_barcode"], bool):
            record["print_barcode"] = False
        records.append(record)
    return records


def load_history(
    date_from: Optional[str] = None, date_to: Optional[str] = None, *, include_archived: bool = True
) -> list:
    history = _records(include_archived=include_archived)
    if not date_from and not date_to:
        return list(reversed(history))

    end = date_to
    if end and len(end) == 10 and "T" not in end:
        end = f"{end}T23:59:59.999999"

    def in_range(record: dict) -> bool:
        ts = record.get("timestamp", "")
        if not ts:
            return False
        if date_from and ts < date_from:
            return False
        if end and ts > end:
            return False
        return True

    return list(reversed([r for r in history if in_range(r)]))


def search_by_patient(patient_name: str) -> list:
    """Hasta adına göre (alt dize, büyük/küçük harf duyarsız) geçmiş arar."""
    query = tr_fold(patient_name)
    if not query:
        return []
    history = _records()
    matches = [r for r in history if query in tr_fold(r.get("patient_name"))]
    return list(reversed(matches))


def group_by_patient() -> dict:
    history = _records()
    grouped: dict = {}
    for record in history:
        patient = str(record.get("patient_name") or "").strip() or "(Hasta adı girilmemiş)"
        grouped.setdefault(patient, []).append(record)
    return grouped


def export_history_csv(path: str, date_from: Optional[str] = None, date_to: Optional[str] = None) -> str:
    records = load_history(date_from, date_to)
    fieldnames = [
        "timestamp",
        "patient_name",
        "drug_name",
        "package_info",
        "kullanim_amaci_tani",
        "instructions",
        "patient_note",
        "end_date",
        "refill_date",
        "staff_name",
    ]
    with open(path, "w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames, extrasaction="ignore")
        writer.writeheader()
        for record in records:
            writer.writerow(record)
    return path


def get_recent_patients(limit: int = 50) -> list[str]:
    """Son etiket basılan benzersiz hasta adlarını en yeniden eskiye doğru döndürür."""
    history = _records(include_archived=False)
    patients = []
    seen = set()
    for record in reversed(history):
        name = str(record.get("patient_name") or "").strip()
        if name and tr_fold(name) not in seen:
            seen.add(tr_fold(name))
            patients.append(name)
            if len(patients) >= limit:
                break
    return patients


def get_patient_last_entries(patient_name: str, limit: int = 10) -> list[dict]:
    """Belirli bir hastaya ait son basılan etiket kayıtlarını döndürür."""
    matches = search_by_patient(patient_name)
    return matches[:limit]
