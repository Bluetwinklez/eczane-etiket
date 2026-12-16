"""Eczane profil(ler)i: yükle/kaydet, aktif profil seçimi, opsiyonel PIN koruması.

Birden fazla eczane/şube profili desteklenir (madde 17). Her profil kendi
etiket şablonunu (boyutunu) seçebilir (madde 10). PIN, kurumsal bir
kimlik doğrulama sistemi değildir; tek kullanıcılı yerel bir araçta
Admin Paneline erişimi kabaca kısıtlamak içindir.
"""

import hashlib
import hmac
import secrets
import uuid
from dataclasses import asdict, dataclass
from typing import Optional

from dataclasses import fields

from .jsonutil import keep_broken_copy, read_json, write_json
from .paths import PROFILES_FILE

# Yeni profilin temasi: theme.DEFAULT_THEME ile ayni ("Gündüz", eczacinin karari). theme modulu tkinter yukledigi
# icin burada ayrica yazilir; test ikisinin esit oldugunu denetler. Onceden sabit "sun" (Güneş) yaziliyordu.
DEFAULT_PROFILE_THEME = "light"

DEFAULT_LABEL_TEMPLATE = "thermal_50x30"

LABEL_TEMPLATES = {
    "thermal_50x30": "Termal Etiket (50x30mm)",
    "thermal_60x40": "Termal Etiket (60x40mm)",
    "thermal_80x50": "Termal Etiket (80x50mm)",
    "a4_grid_6": "A4 Sayfa - 6'lı Etiket Izgarası",
}


@dataclass
class Profile:
    id: str
    name: str = ""
    phone: str = ""
    logo_path: Optional[str] = None
    pin_hash: Optional[str] = None
    label_template: str = DEFAULT_LABEL_TEMPLATE
    qr_enabled: bool = False  # yalnızca a4_grid_6 şablonunda gösterilir (bkz. label_pdf.py)
    theme: str = DEFAULT_PROFILE_THEME
    default_printer: Optional[str] = None

    def to_dict(self) -> dict:
        return asdict(self)


_PIN_ITERATIONS = 310_000

def _hash_pin(pin: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", pin.encode("utf-8"), salt, _PIN_ITERATIONS)
    return "pbkdf2_sha256$%d$%s$%s" % (_PIN_ITERATIONS, salt.hex(), digest.hex())

def verify_pin(profile: dict, pin: str) -> bool:
    pin_hash = profile.get("pin_hash")
    if not pin_hash: return True
    if not isinstance(pin_hash, str) or not isinstance(pin, str): return False
    if pin_hash.startswith("pbkdf2_sha256$"):
        try:
            _, iterations, salt_hex, expected_hex = pin_hash.split("$", 3)
            actual = hashlib.pbkdf2_hmac("sha256", pin.encode("utf-8"), bytes.fromhex(salt_hex), int(iterations))
            return hmac.compare_digest(actual, bytes.fromhex(expected_hex))
        except (ValueError, TypeError): return False
    legacy = hashlib.sha256(pin.encode("utf-8")).hexdigest()
    return hmac.compare_digest(legacy, pin_hash)

def set_pin(profile: dict, pin: Optional[str]) -> dict:
    profile["pin_hash"] = _hash_pin(pin) if pin else None
    return profile

def _default_state() -> dict:
    return {"active_id": None, "profiles": []}


_ALAN_TURLERI = {f.name: f.type for f in fields(Profile)}


def _normalize_profile(raw) -> Optional[dict]:
    """Elle değiştirilmiş ya da yarım kalmış profil kaydı programı çökertmesin:
    kimliği olmayan kayıt atılır, eksik alanlar varsayılanla dolar, türü yanlış alan varsayılana döner."""
    if not isinstance(raw, dict) or not isinstance(raw.get("id"), str) or not raw["id"].strip():
        return None
    profil = Profile(id=raw["id"]).to_dict()
    for ad, deger in raw.items():
        if ad not in profil or ad == "id":
            continue
        tur = _ALAN_TURLERI[ad]
        if tur in (str, "str") and isinstance(deger, str):
            profil[ad] = deger
        elif tur in (bool, "bool") and isinstance(deger, bool):
            profil[ad] = deger
        elif tur not in (str, "str", bool, "bool") and (deger is None or isinstance(deger, str)):
            profil[ad] = deger
    if profil["label_template"] not in LABEL_TEMPLATES:
        profil["label_template"] = DEFAULT_LABEL_TEMPLATE
    return profil


def load_state() -> dict:
    dosya_var = PROFILES_FILE.exists()
    ham = read_json(PROFILES_FILE, None)
    gecerli = isinstance(ham, dict) and isinstance(ham.get("profiles", []), list)
    kayitlar = ham.get("profiles") or [] if gecerli else []
    profiles = [p for p in (_normalize_profile(x) for x in kayitlar) if p]
    # Dosya var ama okunamıyor, biçimi yanlış ya da bazı profil kayıtları kullanılamıyor: kopyası saklanır
    bozuk = dosya_var and (ham is None or not gecerli or len(profiles) != len(kayitlar))
    active_id = ham.get("active_id") if gecerli and isinstance(ham.get("active_id"), str) else None
    yeni = False
    if not profiles:
        # İlk çalıştırma (ya da kullanılamayan dosya): boş bir varsayılan profil oluştur.
        default_profile = Profile(id=str(uuid.uuid4()), name="Eczanem").to_dict()
        profiles, active_id, yeni = [default_profile], default_profile["id"], True
    elif active_id not in {p["id"] for p in profiles}:
        active_id = profiles[0]["id"]
    state = {"active_id": active_id, "profiles": profiles}
    if bozuk:
        keep_broken_copy(PROFILES_FILE)
    if yeni or bozuk:
        write_json(PROFILES_FILE, state)
    return state


def save_state(state: dict) -> None:
    write_json(PROFILES_FILE, state)


def load_profiles() -> list:
    return load_state()["profiles"]


def save_profiles(profiles: list) -> None:
    state = load_state()
    state["profiles"] = profiles
    ids = {p.get("id") for p in profiles if isinstance(p, dict)}
    if state.get("active_id") not in ids:
        state["active_id"] = profiles[0]["id"] if profiles and isinstance(profiles[0], dict) else None
    save_state(state)


def get_active_profile() -> dict:
    state = load_state()
    active_id = state.get("active_id")
    for profile in state["profiles"]:
        if profile["id"] == active_id:
            return profile
    return state["profiles"][0]


def set_active_profile(profile_id: str) -> None:
    state = load_state()
    if any(p["id"] == profile_id for p in state["profiles"]):
        state["active_id"] = profile_id
        save_state(state)


def add_profile(
    name: str,
    phone: str = "",
    logo_path: Optional[str] = None,
    label_template: str = DEFAULT_LABEL_TEMPLATE,
    theme: str = DEFAULT_PROFILE_THEME,
    default_printer: Optional[str] = None,
) -> dict:
    state = load_state()
    profile = Profile(
        id=str(uuid.uuid4()),
        name=name,
        phone=phone,
        logo_path=logo_path,
        label_template=label_template,
        theme=theme,
        default_printer=default_printer,
    ).to_dict()
    state["profiles"].append(profile)
    if not state.get("active_id"):
        state["active_id"] = profile["id"]
    save_state(state)
    return profile


def update_profile(profile_id: str, **changes) -> Optional[dict]:
    state = load_state()
    changes.pop("id", None)
    if "label_template" in changes and changes["label_template"] not in LABEL_TEMPLATES:
        changes.pop("label_template")
    for profile in state["profiles"]:
        if profile["id"] == profile_id:
            profile.update(changes)
            save_state(state)
            return profile
    return None


def delete_profile(profile_id: str) -> None:
    state = load_state()
    state["profiles"] = [p for p in state["profiles"] if p["id"] != profile_id]
    if state.get("active_id") == profile_id:
        state["active_id"] = state["profiles"][0]["id"] if state["profiles"] else None
    save_state(state)
