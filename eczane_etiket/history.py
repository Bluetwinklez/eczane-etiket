"""Etiket geçmişi kaydı, hasta bazlı arama/gruplama ve CSV dışa aktarım."""

import csv
import datetime as _dt
from typing import Optional

from .jsonutil import keep_broken_copy, read_json, write_json
from .metin import tr_fold
from .paths import HISTORY_FILE


def log_label(entry: dict) -> None:
    """Basılan bir etiketi geçmişe ekler.

    entry: {patient_name, drug_name, kullanim_amaci_tani, instructions, staff_name}
    Tarih/saat otomatik eklenir.
    """
    ham = read_json(HISTORY_FILE, None)
    if HISTORY_FILE.exists() and not isinstance(ham, list):
        keep_broken_copy(HISTORY_FILE)
    history = _records()
    record = dict(entry)
    record["timestamp"] = _dt.datetime.now().isoformat(timespec="seconds")
    history.append(record)
    write_json(HISTORY_FILE, history)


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


def _records() -> list:
    """Geçmiş dosyasındaki kayıtlar. Dosya elle bozulmuşsa (liste değilse, içinde sözlük
    olmayan satır ya da yanlış türde alan varsa) program, pano ve gün sonu özeti çökmesin
    diye kayıtlar toparlanır."""
    history = read_json(HISTORY_FILE, [])
    if not isinstance(history, list):
        return []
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


def load_history(date_from: Optional[str] = None, date_to: Optional[str] = None) -> list:
    history = _records()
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
    history = _records()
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
