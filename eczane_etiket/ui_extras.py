"""Ana ekranın kolaylık özelliklerinin arayüzden bağımsız mantığı.

Buradaki işlevler Tkinter'a dokunmaz; bu yüzden ekran açmadan sınanabilir:
sık kullanılan ilaçlar, günlük sayaç, geçmişte arama, doz saatleri, etikete
sığma denetimi, pencere/yazı boyutu ayarları, taslak kaydı ve komut paleti.
"""

import datetime as _dt
import re
from typing import Iterable, Optional

from . import paths
from .jsonutil import read_json, write_json

UI_SETTINGS_NAME = "ui_settings.json"
DRAFT_NAME = "draft.json"

# Yazı boyutu seçenekleri (yüzde). 100 = Tk'nın kendi ölçeği.
UI_SCALES = (90, 100, 115, 130, 150)
DEFAULT_UI_SCALE = 100

MIN_WIDTH = 1024
MIN_HEIGHT = 640

_GEOMETRY_RE = re.compile(r"^(\d{3,5})x(\d{3,5})([+-]\d{1,5})([+-]\d{1,5})$")

# Bir etikete rahat sığan talimat uzunluğu (karakter). Ölçü, label_pdf'in
# şablon başına ayırdığı talimat alanına göre seçilmiş güvenli bir sınırdır.
INSTRUCTION_CAPACITY = {
    "thermal_50x30": 90,
    "thermal_60x40": 140,
    "thermal_80x50": 220,
    "a4_grid_6": 320,
}
DEFAULT_CAPACITY = 140

# Doz zamanı düğmelerinin saat karşılıkları
DOSE_CLOCK = {"sabah": "08:00", "ogle": "13:00", "aksam": "19:00", "gece": "23:00"}
# Zaman seçilmediyse günlük doz sayısına göre eşit aralıklı saatler
EVEN_CLOCKS = {
    1: ["09:00"],
    2: ["08:00", "20:00"],
    3: ["08:00", "14:00", "22:00"],
    4: ["06:00", "12:00", "18:00", "24:00"],
}

_TR_FOLD = str.maketrans({"İ": "i", "I": "ı", "Ş": "ş", "Ğ": "ğ", "Ü": "ü", "Ö": "ö", "Ç": "ç"})


def fold(text) -> str:
    """Türkçe harfleri gözeterek küçük harfe çevirir ("İLAÇ" -> "ilaç")."""
    return str(text or "").translate(_TR_FOLD).lower().strip()


def _plain(text) -> str:
    """Arama için: küçük harf + Türkçe harflerin sadeleştirilmiş hali ("ilaç" == "ilac")."""
    return fold(text).translate(str.maketrans("ıİşğüöç", "iisguoc"))


# ---------------------------------------------------------------------------
# Geçmişten türetilen bilgiler
# ---------------------------------------------------------------------------
def top_drugs(records: Iterable[dict], limit: int = 8) -> list:
    """Geçmişte en çok etiketi basılan ilaç adları (çoktan aza; eşitlikte en yeni önce).

    records: en yeni kayıt başta olacak şekilde geçmiş listesi.
    """
    counts: dict = {}
    order: dict = {}
    names: dict = {}
    for index, record in enumerate(records):
        name = str(record.get("drug_name") or "").strip()
        if not name:
            continue
        key = fold(name)
        counts[key] = counts.get(key, 0) + 1
        order.setdefault(key, index)
        names.setdefault(key, name)
    ranked = sorted(counts, key=lambda k: (-counts[k], order[k]))
    return [names[k] for k in ranked[: max(0, int(limit))]]


def today_summary(records: Iterable[dict], today: Optional[_dt.date] = None) -> dict:
    """Bugün basılan etiket ve farklı hasta sayısı."""
    day = (today or _dt.date.today()).isoformat()
    labels = 0
    patients = set()
    for record in records:
        if not str(record.get("timestamp") or "").startswith(day):
            continue
        labels += 1
        name = fold(record.get("patient_name"))
        if name:
            patients.add(name)
    return {"labels": labels, "patients": len(patients)}


def summary_text(summary: dict) -> str:
    return f"Bugün: {summary.get('labels', 0)} etiket · {summary.get('patients', 0)} hasta"


def filter_history(records: Iterable[dict], query: str) -> list:
    """Hasta ya da ilaç adında aranan metni içeren kayıtlar (harf duyarsız, "ilac" == "İLAÇ")."""
    words = _plain(query).split()
    records = list(records)
    if not words:
        return records
    result = []
    for record in records:
        hay = _plain(f"{record.get('patient_name') or ''} {record.get('drug_name') or ''}")
        if all(word in hay for word in words):
            result.append(record)
    return result


# ---------------------------------------------------------------------------
# Doz saatleri
# ---------------------------------------------------------------------------
def dose_clock_text(selected_times: dict, per_day: Optional[int] = None) -> str:
    """Seçili doz zamanlarının (ya da günlük doz sayısının) saat karşılığı.

    >>> dose_clock_text({"sabah": True, "aksam": True})
    'Saat: 08:00 - 19:00'
    """
    clocks = [DOSE_CLOCK[k] for k in ("sabah", "ogle", "aksam", "gece") if selected_times and selected_times.get(k)]
    if not clocks and per_day:
        clocks = EVEN_CLOCKS.get(int(per_day), [])
    return f"Saat: {' - '.join(clocks)}" if clocks else ""


def doses_per_day(instruction: str) -> Optional[int]:
    """Talimattaki "Günde 3x1" / "3x1" ifadesinden günlük doz sayısını çıkarır."""
    match = re.search(r"(\d{1,2})\s*[xX*]\s*\d", instruction or "")
    if not match:
        return None
    count = int(match.group(1))
    return count if 1 <= count <= 4 else None


def with_dose_clock(instruction: str, clock_text: str) -> str:
    """Talimata saat bilgisini ekler; daha önce eklenmişse yenisiyle değiştirir."""
    base = re.sub(r"\s*\(?Saat: [0-9: -]+\)?\s*$", "", (instruction or "").strip())
    if not clock_text:
        return base
    return f"{base} ({clock_text})" if base else clock_text


# ---------------------------------------------------------------------------
# Etikete sığma denetimi
# ---------------------------------------------------------------------------
def instruction_capacity(template_key: Optional[str]) -> int:
    return INSTRUCTION_CAPACITY.get(template_key or "", DEFAULT_CAPACITY)


def fit_status(text: str, template_key: Optional[str]) -> dict:
    """Talimat seçili etikete sığar mı? level: ok | warn (%85 üstü) | over."""
    used = len((text or "").strip())
    capacity = instruction_capacity(template_key)
    level = "over" if used > capacity else "warn" if used > capacity * 0.85 else "ok"
    return {"used": used, "capacity": capacity, "level": level}


def fit_text(status: dict) -> str:
    text = f"{status['used']} / {status['capacity']} karakter"
    if status["level"] == "over":
        return text + " — etikete sığmayabilir, kısaltın ya da büyük etiket seçin"
    if status["level"] == "warn":
        return text + " — sınıra yakın"
    return text


# ---------------------------------------------------------------------------
# Pencere ve yazı boyutu ayarları
# ---------------------------------------------------------------------------
def _settings_path():
    return paths.DATA_DIR / UI_SETTINGS_NAME


def valid_geometry(value, screen_w: int = 0, screen_h: int = 0) -> bool:
    """Kayıtlı pencere konumu kullanılabilir mi (çok küçük, ekrandan büyük ya da ekran dışı değil)?"""
    match = _GEOMETRY_RE.match(str(value or ""))
    if not match:
        return False
    width, height, x, y = int(match.group(1)), int(match.group(2)), int(match.group(3)), int(match.group(4))
    if width < 640 or height < 480:
        return False
    if screen_w and screen_w > 0 and width > screen_w:
        return False
    if screen_h and screen_h > 0 and height > screen_h:
        return False
    if screen_w and screen_h and screen_w > 0 and screen_h > 0:
        # Pencerenin en az bir köşesi ekranda kalmalı (ikinci ekran çıkarılmış olabilir)
        if x > screen_w - 100 or y > screen_h - 100 or x + width < 100 or y < -50:
            return False
    return True


def normalize_ui_scale(value) -> int:
    try:
        scale = int(value)
    except (TypeError, ValueError):
        return DEFAULT_UI_SCALE
    return scale if scale in UI_SCALES else DEFAULT_UI_SCALE


def load_ui_settings() -> dict:
    raw = read_json(_settings_path(), {})
    if not isinstance(raw, dict):
        raw = {}
    return {
        "geometry": raw.get("geometry") if valid_geometry(raw.get("geometry")) else None,
        "maximized": raw.get("maximized") is not False,
        "ui_scale": normalize_ui_scale(raw.get("ui_scale")),
    }


def save_ui_settings(**changes) -> dict:
    settings = load_ui_settings()
    for key in ("geometry", "maximized", "ui_scale"):
        if key in changes:
            settings[key] = changes[key]
    settings["ui_scale"] = normalize_ui_scale(settings.get("ui_scale"))
    if not valid_geometry(settings.get("geometry")):
        settings["geometry"] = None
    settings["maximized"] = bool(settings.get("maximized"))
    write_json(_settings_path(), settings)
    return settings


def minimum_geometry_size(screen_w: int = 0, screen_h: int = 0) -> tuple:
    """Ekrana sığabilen minimum pencere boyutu (genişlik, yükseklik)."""
    min_w = min(MIN_WIDTH, int(screen_w)) if screen_w and int(screen_w) > 0 else MIN_WIDTH
    min_h = min(MIN_HEIGHT, int(screen_h)) if screen_h and int(screen_h) > 0 else MIN_HEIGHT
    return min_w, min_h


def initial_geometry(screen_w: int, screen_h: int) -> str:
    """İlk açılış için ekrana göre ortalanmış pencere boyutu."""
    min_w, min_h = minimum_geometry_size(screen_w, screen_h)
    width = max(min_w, min(1500, int(screen_w * 0.92)))
    height = max(min_h, min(950, int(screen_h * 0.88)))
    if screen_w > 0:
        width = min(width, screen_w)
    if screen_h > 0:
        height = min(height, screen_h)
    x = max(0, (screen_w - width) // 2)
    y = max(0, (screen_h - height) // 3)
    return f"{width}x{height}+{x}+{y}"


# ---------------------------------------------------------------------------
# Taslak: yarım kalan form program kapanınca kaybolmasın
# ---------------------------------------------------------------------------
_SNAPSHOT_TEXT_KEYS = (
    "patient", "drug", "package", "purpose", "note", "end_date", "refill_date",
    "storage", "staff", "lot", "skt", "instructions", "detail",
)


def _draft_path():
    return paths.DATA_DIR / DRAFT_NAME


def snapshot_is_empty(snapshot) -> bool:
    """Formda kaydetmeye değer bir şey var mı? (Yalnızca personel adı taslak sayılmaz.)"""
    if not isinstance(snapshot, dict):
        return True
    return not any(str(snapshot.get(key) or "").strip() for key in _SNAPSHOT_TEXT_KEYS if key != "staff")


def clean_snapshot(snapshot) -> Optional[dict]:
    """Dosyadan okunan taslağı güvenli hale getirir; bozuksa None."""
    if not isinstance(snapshot, dict):
        return None
    clean = {key: str(snapshot.get(key) or "")[:2000] for key in _SNAPSHOT_TEXT_KEYS}
    try:
        clean["copies"] = min(50, max(1, int(snapshot.get("copies") or 1)))
    except (TypeError, ValueError):
        clean["copies"] = 1
    tags = snapshot.get("warning_tags")
    clean["warning_tags"] = [str(t)[:60] for t in tags][:20] if isinstance(tags, list) else []
    times = snapshot.get("dose_times")
    clean["dose_times"] = {k: bool(times.get(k)) for k in DOSE_CLOCK} if isinstance(times, dict) else {k: False for k in DOSE_CLOCK}
    food = snapshot.get("food_status")
    clean["food_status"] = food if food in ("tok", "ac", "yemek_arasi") else "tok"
    clean["print_barcode"] = bool(snapshot.get("print_barcode"))
    return None if snapshot_is_empty(clean) else clean


def save_draft(snapshot: dict) -> bool:
    """Formu taslak olarak yazar; form boşsa var olan taslağı siler."""
    clean = clean_snapshot(snapshot)
    if clean is None:
        clear_draft()
        return False
    clean["saved_at"] = _dt.datetime.now().isoformat(timespec="seconds")
    write_json(_draft_path(), clean)
    return True


def load_draft() -> Optional[dict]:
    raw = read_json(_draft_path(), None)
    clean = clean_snapshot(raw)
    if clean is not None and isinstance(raw, dict):
        clean["saved_at"] = str(raw.get("saved_at") or "")[:19]
    return clean


def clear_draft() -> None:
    try:
        _draft_path().unlink()
    except OSError:
        pass


def draft_title(draft: dict) -> str:
    parts = [draft.get("drug") or "(ilaç yok)"]
    if draft.get("patient"):
        parts.append(draft["patient"])
    saved = str(draft.get("saved_at") or "")
    if "T" in saved:
        parts.append(saved.replace("T", " ")[:16])
    return " · ".join(parts)


# ---------------------------------------------------------------------------
# Komut paleti
# ---------------------------------------------------------------------------
def filter_commands(commands: Iterable, query: str) -> list:
    """(ad, kısayol, işlev) listesinden aranan sözcüklerin hepsini içerenler; adın başında geçen önce."""
    commands = list(commands)
    words = _plain(query).split()
    if not words:
        return commands
    scored = []
    for index, command in enumerate(commands):
        hay = _plain(f"{command[0]} {command[1] or ''}")
        if all(word in hay for word in words):
            starts = 0 if _plain(command[0]).startswith(words[0]) else 1
            scored.append((starts, index, command))
    return [command for _, _, command in sorted(scored, key=lambda item: item[:2])]


def nav_fit(widths: list, available: float, more_width: float = 0) -> int:
    """Üst menüde kaç bölüm düğmesinin sığdığını döner.

    Hepsi sığıyorsa hepsi; sığmıyorsa "⋯" düğmesine de yer bırakılarak baştan kaç tanesi.
    """
    if sum(widths) <= available:
        return len(widths)
    used = more_width
    count = 0
    for width in widths:
        if used + width > available:
            break
        used += width
        count += 1
    return count
