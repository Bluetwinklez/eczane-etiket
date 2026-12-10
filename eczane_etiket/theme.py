"""Modern UI tema ve stil yapılandırması.

Sağlık/eczacılık standartlarına uygun modern, sade ve göz alıcı bir tasarım
sistemi sunar. Windows High-DPI ekranlarda net görüntü sağlar.
Her temada "is_dark" alanı temanın koyu olup olmadığını söyler; sabit renk seçen yerler
tema adına değil bu alana bakar. Düğme ve etiket yazıları, zemine göre okunur kalacak şekilde
apply_theme sonunda denetlenir (kontrast en az 4,5).
"""

import ctypes
import platform
import tkinter as tk
from tkinter import ttk

FONT_FAMILY = "Segoe UI"

THEMES = {
    "eczam": {
        "name": "Eczam v3 (Gündüz · Taş & Lime)",
        "vivid": True,
        "bg_app": "#f2f3ec",
        "bg_card": "#ffffff",
        "bg_card_hover": "#f7f8f2",
        "bg_header": "#0e0e0d",
        "bg_label_navy": "#0e0e0d",
        "primary": "#0e0e0d",
        "primary_hover": "#252721",
        "primary_active": "#000000",
        "success": "#355900",
        "success_hover": "#294600",
        "success_active": "#1e3400",
        "danger": "#9d3814",
        "danger_hover": "#7f2c0e",
        "secondary": "#64685a",
        "secondary_hover": "#484c40",
        "secondary_light": "#e7eadc",
        "border": "#d6dac8",
        "border_light": "#e7eadc",
        "border_focus": "#355900",
        "text_primary": "#0e0e0d",
        "text_secondary": "#31332c",
        "text_muted": "#64685a",
        "text_white": "#ffffff",
        "tree_select_bg": "#eef7cf",
        "tree_select_fg": "#0e0e0d",
        "accent": "#c6ef4e",
        "accent_text": "#0e0e0d",
    },
    "eczam_dark": {
        "is_dark": True,
        "name": "Eczam v3 Gece (Obsidyen & Lime)",
        "vivid": True,
        "bg_app": "#11120f",
        "bg_card": "#171914",
        "bg_card_hover": "#1e211a",
        "bg_header": "#090a08",
        "bg_label_navy": "#090a08",
        "primary": "#c6ef4e",
        "primary_hover": "#b5e03a",
        "primary_active": "#9ec828",
        "success": "#c6ef4e",
        "success_hover": "#b5e03a",
        "success_active": "#9ec828",
        "danger": "#f4a272",
        "danger_hover": "#e88a55",
        "secondary": "#939787",
        "secondary_hover": "#c9ccc0",
        "secondary_light": "#1e211a",
        "border": "#2c2f25",
        "border_light": "#23261d",
        "border_focus": "#c6ef4e",
        "text_primary": "#f1f2eb",
        "text_secondary": "#c9ccc0",
        "text_muted": "#939787",
        "text_white": "#0e0e0d",
        "tree_select_bg": "#252b18",
        "tree_select_fg": "#c6ef4e",
        "accent": "#c6ef4e",
        "accent_text": "#0e0e0d",
    },
    "oled_dark": {
        "is_dark": True,
        "name": "OLED Gece (Siyah & Mavi)",
        "vivid": True,
        "bg_app": "#000000",
        "bg_card": "#0a0c10",
        "bg_card_hover": "#12151d",
        "bg_header": "#000000",
        "bg_label_navy": "#000000",
        "primary": "#3b82f6",
        "primary_hover": "#2563eb",
        "primary_active": "#1d4ed8",
        "success": "#22c55e",
        "success_hover": "#16a34a",
        "success_active": "#15803d",
        "danger": "#f87171",
        "danger_hover": "#ef4444",
        "secondary": "#7c8598",
        "secondary_hover": "#cbd5e1",
        "secondary_light": "#12151d",
        "border": "#1f2430",
        "border_light": "#171b24",
        "border_focus": "#3b82f6",
        "text_primary": "#f8fafc",
        "text_secondary": "#cbd5e1",
        "text_muted": "#7c8598",
        "text_white": "#ffffff",
        "tree_select_bg": "#152544",
        "tree_select_fg": "#f8fafc",
        "accent": "#3b82f6",
        "accent_text": "#ffffff",
    },
    "light": {
        "name": "☀️ Gündüz (Medikal Mavi)",
        "bg_app": "#f4f6fa",
        "bg_card": "#ffffff",
        "bg_card_hover": "#eef1f6",
        "bg_header": "#ffffff",
        "bg_label_navy": "#0f2042",
        "primary": "#1d4ed8",
        "primary_hover": "#1e40af",
        "primary_active": "#1e40af",
        "success": "#166534",
        "success_hover": "#14532d",
        "success_active": "#14532d",
        "danger": "#b91c1c",
        "danger_hover": "#991b1b",
        "secondary": "#4b5567",
        "secondary_hover": "#334155",
        "secondary_light": "#eef1f6",
        "border": "#dde2ec",
        "border_light": "#e8ecf4",
        "border_focus": "#1d4ed8",
        "text_primary": "#0b0e14",
        "text_secondary": "#334155",
        "text_muted": "#4b5567",
        "text_white": "#ffffff",
        "tree_select_bg": "#e9effd",
        "tree_select_fg": "#1d4ed8",
    },
    "dark": {
        "is_dark": True,
        "name": "🌙 Gece Nöbeti (Karanlık Mod)",
        "bg_app": "#000000",
        "bg_card": "#0a0c10",
        "bg_card_hover": "#12151d",
        "bg_header": "#07080b",
        "bg_label_navy": "#071022",
        "primary": "#2563eb",
        "primary_fg": "#93c5fd",
        "primary_hover": "#1d4ed8",
        "primary_active": "#1e40af",
        "success": "#4ade80",
        "success_hover": "#22c55e",
        "success_active": "#16a34a",
        "danger": "#f87171",
        "danger_hover": "#ef4444",
        "secondary": "#94a3b8",
        "secondary_hover": "#cbd5e1",
        "secondary_light": "#12151d",
        "border": "#1f2430",
        "border_light": "#171b24",
        "border_focus": "#2563eb",
        "text_primary": "#f8fafc",
        "text_secondary": "#cbd5e1",
        "text_muted": "#94a3b8",
        "text_white": "#ffffff",
        "tree_select_bg": "#111e33",
        "tree_select_fg": "#93c5fd",
    },
    "emerald": {
        "name": "🌿 Eczane Yeşili (Sağlık Teması)",
        "bg_app": "#f0fdf4",
        "bg_card": "#ffffff",
        "bg_card_hover": "#f7fee7",
        "bg_header": "#064e3b",
        "bg_label_navy": "#064e3b",
        "primary": "#059669",
        "primary_hover": "#047857",
        "primary_active": "#065f46",
        "success": "#059669",
        "success_hover": "#047857",
        "success_active": "#065f46",
        "danger": "#dc2626",
        "danger_hover": "#b91c1c",
        "secondary": "#64748b",
        "secondary_hover": "#475569",
        "secondary_light": "#dcfce7",
        "border": "#bbf7d0",
        "border_light": "#dcfce7",
        "border_focus": "#10b981",
        "text_primary": "#064e3b",
        "text_secondary": "#166534",
        "text_muted": "#166534",
        "text_white": "#ffffff",
        "tree_select_bg": "#d1fae5",
        "tree_select_fg": "#065f46",
    },
    "ocean": {
        "name": "🌊 Okyanus (Mavi & Turkuaz)",
        "bg_app": "#f0f9ff",
        "bg_card": "#ffffff",
        "bg_card_hover": "#e0f2fe",
        "bg_header": "#0369a1",
        "bg_label_navy": "#0c4a6e",
        "primary": "#0284c7",
        "primary_hover": "#0369a1",
        "primary_active": "#075985",
        "success": "#0d9488",
        "success_hover": "#0f766e",
        "success_active": "#115e59",
        "danger": "#e11d48",
        "danger_hover": "#be123c",
        "secondary": "#64748b",
        "secondary_hover": "#475569",
        "secondary_light": "#e0f2fe",
        "border": "#bae6fd",
        "border_light": "#e0f2fe",
        "border_focus": "#0284c7",
        "text_primary": "#0c4a6e",
        "text_secondary": "#0369a1",
        "text_muted": "#036391",
        "text_white": "#ffffff",
        "tree_select_bg": "#bae6fd",
        "tree_select_fg": "#0369a1",
    },
    "cosmic": {
        "is_dark": True,
        "name": "🌌 Kozmik Gece (OLED Neon)",
        "bg_app": "#05070e",
        "bg_card": "#0c101c",
        "bg_card_hover": "#141a2e",
        "bg_header": "#020308",
        "bg_label_navy": "#02040a",
        "primary": "#00f2fe",
        "primary_hover": "#4facfe",
        "primary_active": "#00c6ff",
        "success": "#00f5a0",
        "success_hover": "#00d98b",
        "success_active": "#00b374",
        "danger": "#ff0844",
        "danger_hover": "#ff4e50",
        "secondary": "#8a99ad",
        "secondary_hover": "#b0c0d6",
        "secondary_light": "#141a2e",
        "border": "#1e2742",
        "border_light": "#141a2e",
        "border_focus": "#00f2fe",
        "text_primary": "#f0f6fc",
        "text_secondary": "#8a99ad",
        "text_muted": "#78889f",
        "text_white": "#ffffff",
        "tree_select_bg": "#1e2742",
        "tree_select_fg": "#00f2fe",
    },
    # Canlı temalar: sıcak zemin, kömür rengi düğmeler, tek bir canlı vurgu rengi, yuvarlak köşeler
    "sun": {
        "name": "🌼 Güneş (Sarı & Kömür)",
        "vivid": True,
        "bg_app": "#f3eedb",
        "bg_card": "#fffdf6",
        "bg_card_hover": "#fbf6e3",
        "bg_header": "#26262a",
        "bg_label_navy": "#26262a",
        "primary": "#26262a",
        "primary_hover": "#3a3a40",
        "primary_active": "#111113",
        "success": "#f7cf47",
        "success_hover": "#f2c12e",
        "success_active": "#dba514",
        "danger": "#d9483b",
        "danger_hover": "#b93a2f",
        "secondary": "#7a756a",
        "secondary_hover": "#5c584f",
        "secondary_light": "#efe8d0",
        "border": "#ddd5bb",
        "border_light": "#ebe4cc",
        "border_focus": "#dba514",
        "text_primary": "#1f1f22",
        "text_secondary": "#5c584f",
        "text_muted": "#5c584f",
        "text_white": "#ffffff",
        "tree_select_bg": "#fbe9a6",
        "tree_select_fg": "#1f1f22",
        "accent": "#f7cf47",
        "accent_text": "#1f1f22",
    },
    "sky": {
        "name": "🌤️ Gökyüzü (Mavi & Siyah)",
        "vivid": True,
        "bg_app": "#cfe3f7",
        "bg_card": "#ffffff",
        "bg_card_hover": "#eef5fd",
        "bg_header": "#151515",
        "bg_label_navy": "#151515",
        "primary": "#151515",
        "primary_hover": "#2b2b2b",
        "primary_active": "#000000",
        "success": "#ffc93c",
        "success_hover": "#f5b81f",
        "success_active": "#dc9f0a",
        "danger": "#d9483b",
        "danger_hover": "#b93a2f",
        "secondary": "#7a756a",
        "secondary_hover": "#5c584f",
        "secondary_light": "#e3eefa",
        "border": "#bcd4ee",
        "border_light": "#dbe8f6",
        "border_focus": "#dc9f0a",
        "text_primary": "#1f1f22",
        "text_secondary": "#5c584f",
        "text_muted": "#5c584f",
        "text_white": "#ffffff",
        "tree_select_bg": "#d6e8fb",
        "tree_select_fg": "#1f1f22",
        "accent": "#ffc93c",
        "accent_text": "#1f1f22",
    },
    "coral": {
        "name": "🍑 Mercan (Şeftali & Lacivert)",
        "vivid": True,
        "bg_app": "#f8ece6",
        "bg_card": "#fffaf7",
        "bg_card_hover": "#fdf1ea",
        "bg_header": "#1f2a44",
        "bg_label_navy": "#1f2a44",
        "primary": "#1f2a44",
        "primary_hover": "#2f3d5f",
        "primary_active": "#141c30",
        "success": "#ff8a65",
        "success_hover": "#f9744b",
        "success_active": "#e25a31",
        "danger": "#d9483b",
        "danger_hover": "#b93a2f",
        "secondary": "#7a756a",
        "secondary_hover": "#5c584f",
        "secondary_light": "#f6e2d8",
        "border": "#ecd2c5",
        "border_light": "#f4e1d7",
        "border_focus": "#e25a31",
        "text_primary": "#1f1f22",
        "text_secondary": "#5c584f",
        "text_muted": "#5c584f",
        "text_white": "#ffffff",
        "tree_select_bg": "#ffd9cb",
        "tree_select_fg": "#1f1f22",
        "accent": "#ff8a65",
        "accent_text": "#1f1f22",
    },
    "lila": {
        "name": "🪻 Lila (Mor & Krem)",
        "vivid": True,
        "bg_app": "#f1ecf7",
        "bg_card": "#fdfbff",
        "bg_card_hover": "#f6f0fc",
        "bg_header": "#2d2440",
        "bg_label_navy": "#2d2440",
        "primary": "#2d2440",
        "primary_hover": "#40345a",
        "primary_active": "#1c162a",
        "success": "#b794f6",
        "success_hover": "#a57cf0",
        "success_active": "#8b5cf6",
        "danger": "#d9483b",
        "danger_hover": "#b93a2f",
        "secondary": "#7a756a",
        "secondary_hover": "#5c584f",
        "secondary_light": "#e9e1f4",
        "border": "#d9cdea",
        "border_light": "#e8dff4",
        "border_focus": "#8b5cf6",
        "text_primary": "#1f1f22",
        "text_secondary": "#5c584f",
        "text_muted": "#5c584f",
        "text_white": "#ffffff",
        "tree_select_bg": "#e4d6fb",
        "tree_select_fg": "#1f1f22",
        "accent": "#b794f6",
        "accent_text": "#1f1f22",
    },
}

# Tema seçicilerde görünen kısa adlar (canlı temalar önce)
THEME_LABELS = {
    "eczam": "Eczam v3 (Gündüz)",
    "eczam_dark": "Eczam v3 (Gece)",
    "oled_dark": "OLED Gece",
    "sun": "🌼 Güneş",
    "sky": "🌤️ Gökyüzü",
    "coral": "🍑 Mercan",
    "lila": "🪻 Lila",
    "light": "☀️ Gündüz",
    "dark": "🌙 Gece Nöbeti",
    "emerald": "🌿 Eczane Yeşili",
    "ocean": "🌊 Okyanus",
    "cosmic": "🌌 Kozmik",
}
# Varsayılan tema: açık "Gündüz" teması (eczacının kararı, 9 Aralık 2026)
DEFAULT_THEME = "light"

# Eski / yeniden adlandırılan tema anahtarları: kayıtlı profiller bozulmasın diye yenisine yönlenir
THEME_ALIASES = {"titan_dark": "oled_dark"}

# Etiket kağıdının renkleri (önizleme ve PDF): temadan bağımsızdır, termal kağıt beyaz, baskı siyahtır
LABEL_PAPER = {"paper": "#ffffff", "ink": "#000000", "muted": "#595959", "banner": "#000000", "banner_text": "#ffffff"}


SON_STIL_ADLARI: frozenset = frozenset()
AKTIF_KOYU = False
_aktif_tema = DEFAULT_THEME

_V15_STATUS = {
    "light": {
        "info_bg": "#e9effd", "info_fg": "#1d4ed8", "info_border": "#dde2ec",
        "warn_bg": "#fef3c7", "warn_fg": "#92400e", "warn_border": "#c8d0df",
        "ok_fg": "#166534", "err_fg": "#b91c1c", "warn_text": "#92400e",
    },
    "dark": {
        "info_bg": "#111e33", "info_fg": "#93c5fd", "info_border": "#1f2430",
        "warn_bg": "#34260f", "warn_fg": "#fbbf24", "warn_border": "#2d3446",
        "ok_fg": "#4ade80", "err_fg": "#f87171", "warn_text": "#fbbf24",
    },
}


def status_colors() -> dict:
    """Bilgi / uyarı / tamam / hata şeritleri için etkin temaya uygun renkler (sabit açık renkler koyu temada parlamasın)."""
    if _aktif_tema in _V15_STATUS:
        return dict(_V15_STATUS[_aktif_tema])
    if AKTIF_KOYU:
        return {"info_bg": "#172554", "info_fg": "#bfdbfe", "info_border": "#3b82f6",
                "warn_bg": "#422006", "warn_fg": "#fde68a", "warn_border": "#f59e0b",
                "ok_fg": "#4ade80", "err_fg": "#fca5a5", "warn_text": "#fbbf24"}
    return {"info_bg": "#eff6ff", "info_fg": "#1e3a8a", "info_border": "#3b82f6",
            "warn_bg": "#fffbeb", "warn_fg": "#92400e", "warn_border": "#f59e0b",
            "ok_fg": "#047857", "err_fg": "#b91c1c", "warn_text": "#b45309"}


def normalize_theme_key(key) -> str:
    """Kayıtlı tema anahtarını geçerli bir anahtara çevirir (eski adlar yönlendirilir, bilinmeyen varsayılana düşer)."""
    key = THEME_ALIASES.get(key, key) if isinstance(key, str) else None
    return key if key in THEMES else DEFAULT_THEME


def is_dark_theme(key) -> bool:
    return bool(THEMES[normalize_theme_key(key)].get("is_dark"))


def _parlaklik(renk: str) -> float:
    renk = renk.lstrip("#")
    if len(renk) == 3:
        renk = "".join(ch * 2 for ch in renk)
    kanallar = [int(renk[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    dogrusal = [k / 12.92 if k <= 0.03928 else ((k + 0.055) / 1.055) ** 2.4 for k in kanallar]
    return 0.2126 * dogrusal[0] + 0.7152 * dogrusal[1] + 0.0722 * dogrusal[2]


def contrast_ratio(on: str, arka: str) -> float:
    """WCAG kontrast oranı (1–21). Geçersiz renkte 21 döner (denetim atlanır)."""
    try:
        a, b = sorted((_parlaklik(on), _parlaklik(arka)), reverse=True)
    except (ValueError, TypeError, AttributeError):
        return 21.0
    return (a + 0.05) / (b + 0.05)


def readable_text(arka: str, tercih=None) -> str:
    """Zemine göre okunur yazı rengi: tercih edilen renk yetiyorsa o, yoksa siyah ya da beyazdan iyisi."""
    if tercih and contrast_ratio(tercih, arka) >= 4.5:
        return tercih
    return "#ffffff" if contrast_ratio("#ffffff", arka) >= contrast_ratio("#000000", arka) else "#000000"


def _button_colors(palette: dict) -> dict:
    """Düğmenin normal durumunda kullanılan yazı ve zemin çiftleri."""
    ink = palette.get("accent_text", palette["text_primary"])
    white = palette["text_white"]
    accent_bg = palette["success"] if palette.get("vivid") else palette["primary"]
    colors = {
        "TButton": (ink, palette["secondary_light"]),
        "Primary.TButton": (white, palette["primary"]),
        "Success.TButton": (palette.get("accent_text", white), palette["success"]),
        "Accent.TButton": (palette.get("accent_text", white), accent_bg),
    }
    return {style: (readable_text(bg, fg), bg) for style, (fg, bg) in colors.items()}


BUTTON_COLORS = {key: _button_colors(palette) for key, palette in THEMES.items()}


def okunur_vurgu(renk: str, arka: str, esik: float = 4.5) -> str:
    """Vurgu rengini tonunu koruyarak zemine göre açar ya da koyulaştırır (kontrast ≥ eşik).

    Koyu temada "#991b1b" gibi koyu kırmızı yazı okunmaz; renk beyaza doğru açılır.
    Geçersiz renkte rengin kendisi döner.
    """
    try:
        if contrast_ratio(renk, arka) >= esik:
            return renk
        hedef = 255 if _parlaklik(arka) < 0.5 else 0
        r = renk.lstrip("#")
        if len(r) == 3:
            r = "".join(ch * 2 for ch in r)
        kanallar = [int(r[i:i + 2], 16) for i in (0, 2, 4)]
    except (ValueError, TypeError, AttributeError):
        return renk
    for adim in range(1, 11):
        oran = adim / 10
        aday = "#" + "".join(f"{round(k + (hedef - k) * oran):02x}" for k in kanallar)
        if contrast_ratio(aday, arka) >= esik:
            return aday
    return readable_text(arka)


def theme_key_for_label(label: str) -> str:
    """Seçicideki addan tema anahtarını bulur; bilinmiyorsa varsayılan tema."""
    for key, value in THEME_LABELS.items():
        if value == label:
            return key
    return DEFAULT_THEME


# Varsayılan modül seviyesi renk değişkenleri (Geriye uyumluluk için)
BG_APP = THEMES["light"]["bg_app"]
BG_CARD = THEMES["light"]["bg_card"]
BG_CARD_HOVER = THEMES["light"]["bg_card_hover"]
BG_HEADER = THEMES["light"]["bg_header"]
BG_LABEL_NAVY = THEMES["light"]["bg_label_navy"]

PRIMARY = THEMES["light"]["primary"]
PRIMARY_FG = PRIMARY
PRIMARY_HOVER = THEMES["light"]["primary_hover"]
PRIMARY_ACTIVE = THEMES["light"]["primary_active"]

SUCCESS = THEMES["light"]["success"]
SUCCESS_HOVER = THEMES["light"]["success_hover"]
SUCCESS_ACTIVE = THEMES["light"]["success_active"]

DANGER = THEMES["light"]["danger"]
DANGER_HOVER = THEMES["light"]["danger_hover"]

SECONDARY = THEMES["light"]["secondary"]
SECONDARY_HOVER = THEMES["light"]["secondary_hover"]
SECONDARY_LIGHT = THEMES["light"]["secondary_light"]

BORDER = THEMES["light"]["border"]
BORDER_LIGHT = THEMES["light"]["border_light"]
BORDER_FOCUS = THEMES["light"]["border_focus"]

TEXT_PRIMARY = THEMES["light"]["text_primary"]
TEXT_SECONDARY = THEMES["light"]["text_secondary"]
TEXT_MUTED = THEMES["light"]["text_muted"]
TEXT_WHITE = THEMES["light"]["text_white"]
TEXT_SUCCESS = "#065f46"


def enable_high_dpi():
    """Windows High-DPI ekranlarda fontların ve kontrollerin bulanıklaşmasını önler."""
    if platform.system() == "Windows":
        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(1)
        except Exception:
            try:
                ctypes.windll.user32.SetProcessDPIAware()
            except Exception:
                pass


def apply_theme(root: tk.Tk, theme_key: str = "light") -> dict:
    """Tkinter penceresine ve ttk bileşenlerine belirtilen temayı uygular."""
    global BG_APP, BG_CARD, BG_CARD_HOVER, BG_HEADER, BG_LABEL_NAVY
    global PRIMARY, PRIMARY_FG, PRIMARY_HOVER, PRIMARY_ACTIVE, SUCCESS, SUCCESS_HOVER, SUCCESS_ACTIVE
    global DANGER, DANGER_HOVER, SECONDARY, SECONDARY_HOVER, SECONDARY_LIGHT
    global BORDER, BORDER_LIGHT, BORDER_FOCUS, TEXT_PRIMARY, TEXT_SECONDARY, TEXT_MUTED, TEXT_WHITE

    enable_high_dpi()

    theme_key = normalize_theme_key(theme_key)
    t = THEMES[theme_key]
    koyu = bool(t.get("is_dark"))
    v15 = theme_key in _V15_STATUS
    button_colors = BUTTON_COLORS[theme_key]

    # Modül seviyesi değişkenleri güncelle
    BG_APP = t["bg_app"]
    BG_CARD = t["bg_card"]
    BG_CARD_HOVER = t["bg_card_hover"]
    BG_HEADER = t["bg_header"]
    BG_LABEL_NAVY = t["bg_label_navy"]
    PRIMARY = t["primary"]
    PRIMARY_FG = t.get("primary_fg", PRIMARY)
    PRIMARY_HOVER = t["primary_hover"]
    PRIMARY_ACTIVE = t["primary_active"]
    SUCCESS = t["success"]
    SUCCESS_HOVER = t["success_hover"]
    SUCCESS_ACTIVE = t["success_active"]
    DANGER = t["danger"]
    DANGER_HOVER = t["danger_hover"]
    SECONDARY = t["secondary"]
    SECONDARY_HOVER = t["secondary_hover"]
    SECONDARY_LIGHT = t["secondary_light"]
    BORDER = t["border"]
    BORDER_LIGHT = t["border_light"]
    BORDER_FOCUS = t["border_focus"]
    TEXT_PRIMARY = t["text_primary"]
    TEXT_SECONDARY = t["text_secondary"]
    TEXT_MUTED = t["text_muted"]
    TEXT_WHITE = t["text_white"]

    root.configure(bg=BG_APP)

    style = ttk.Style()
    stil_adlari = _stil_adlarini_kaydet(style)
    available_themes = style.theme_names()
    if "clam" in available_themes:
        style.theme_use("clam")

    font_main = (FONT_FAMILY, 9)
    font_bold = (FONT_FAMILY, 9, "bold")
    font_title = (FONT_FAMILY, 11, "bold")
    font_small = (FONT_FAMILY, 8)

    header_fg = readable_text(BG_HEADER, TEXT_PRIMARY) if v15 else TEXT_WHITE
    accent_fg = _V15_STATUS[theme_key]["info_fg"] if v15 else PRIMARY
    field_bg = SECONDARY_LIGHT if v15 else BG_CARD

    # Genel zemin
    style.configure(".", background=BG_APP, foreground=TEXT_PRIMARY, font=font_main)
    style.configure("TFrame", background=BG_APP)
    style.configure("Card.TFrame", background=BG_CARD)
    style.configure("Header.TFrame", background=BG_HEADER)

    # Etiketler
    style.configure("TLabel", background=BG_APP, foreground=TEXT_PRIMARY, font=font_main)
    style.configure("Card.TLabel", background=BG_CARD, foreground=TEXT_PRIMARY, font=font_main)
    style.configure("CardBold.TLabel", background=BG_CARD, foreground=TEXT_PRIMARY, font=font_bold)
    style.configure("Card.TRadiobutton", background=BG_CARD, foreground=TEXT_PRIMARY, font=font_main)
    style.map("Card.TRadiobutton", background=[("active", BG_CARD)])
    style.configure("HeaderTitle.TLabel", background=BG_HEADER, foreground=header_fg, font=font_title)
    style.configure("HeaderBadge.TLabel", background="#1e293b" if theme_key != "emerald" else "#065f46", foreground="#38bdf8" if theme_key != "emerald" else "#a7f3d0", font=font_bold, padding=(8, 4))
    style.configure("HeaderMuted.TLabel", background=BG_HEADER, foreground=TEXT_MUTED if v15 else "#a8a8b3", font=font_small)
    style.configure("Muted.TLabel", background=BG_CARD, foreground=TEXT_MUTED, font=font_small)
    style.configure("Status.TLabel", background=BG_APP, foreground=TEXT_MUTED if v15 else TEXT_SECONDARY, font=font_small)

    # LabelFrame stilleri
    style.configure(
        "TLabelframe",
        background=BG_CARD,
        bordercolor=BORDER_LIGHT,
        lightcolor=BORDER_LIGHT,
        darkcolor=BORDER_LIGHT,
        relief="solid",
        borderwidth=1,
    )
    style.configure(
        "TLabelframe.Label",
        background=BG_CARD,
        foreground=accent_fg,
        font=font_bold,
    )

    # Standart Buton
    style.configure(
        "TButton",
        background=SECONDARY_LIGHT,
        foreground=button_colors["TButton"][0],
        font=font_bold,
        borderwidth=1,
        bordercolor=BORDER,
        relief="flat",
        padding=(10, 5),
    )
    style.map(
        "TButton",
        background=[("pressed", BORDER), ("active", SECONDARY_LIGHT)],
        foreground=[("pressed", TEXT_PRIMARY), ("active", TEXT_PRIMARY)],
    )

    # Birincil Buton (Primary)
    style.configure(
        "Primary.TButton",
        background=PRIMARY,
        foreground=button_colors["Primary.TButton"][0],
        font=(FONT_FAMILY, 9, "bold"),
        borderwidth=0,
        relief="flat",
        padding=(12, 6),
    )
    style.map(
        "Primary.TButton",
        background=[("pressed", PRIMARY_ACTIVE), ("active", PRIMARY_HOVER)],
        foreground=[("pressed", TEXT_WHITE), ("active", TEXT_WHITE)],
    )

    # Vurgu düğmesi (ör. "Medula Çekim"): canlı temalarda kendi rengini alır; diğerlerinde birincil renk.
    # Önceden yalnızca canlı temalarda tanımlıydı, diğer temalarda beyaz zemin üstünde beyaz yazı kalıyordu.
    style.configure("Accent.TButton", background=PRIMARY, foreground=button_colors["Accent.TButton"][0], font=(FONT_FAMILY, 9, "bold"), borderwidth=0, relief="flat", padding=(12, 6))
    style.map("Accent.TButton", background=[("pressed", PRIMARY_ACTIVE), ("active", PRIMARY_HOVER)], foreground=[("pressed", TEXT_WHITE), ("active", TEXT_WHITE)])

    # Başarı / Yazdır Butonu
    style.configure(
        "Success.TButton",
        background=SUCCESS,
        foreground=button_colors["Success.TButton"][0],
        font=(FONT_FAMILY, 10, "bold"),
        borderwidth=0,
        relief="flat",
        padding=(14, 7),
    )
    style.map(
        "Success.TButton",
        background=[("pressed", SUCCESS_ACTIVE), ("active", SUCCESS_HOVER)],
        foreground=[("pressed", TEXT_WHITE), ("active", TEXT_WHITE)],
    )

    # Üst Bar Butonları
    style.configure(
        "Header.TButton",
        background=SECONDARY_LIGHT if v15 else ("#1e293b" if theme_key != "emerald" else "#047857"),
        foreground=TEXT_PRIMARY if v15 else TEXT_WHITE,
        font=font_small,
        borderwidth=0,
        relief="flat",
        padding=(8, 4),
    )
    style.map(
        "Header.TButton",
        background=[("pressed", "#0f172a"), ("active", "#334155" if theme_key != "emerald" else "#065f46")],
        foreground=[("pressed", TEXT_WHITE), ("active", TEXT_WHITE)],
    )

    if v15:
        style.map(
            "Header.TButton",
            background=[("pressed", BORDER), ("active", BG_CARD_HOVER)],
            foreground=[("pressed", TEXT_PRIMARY), ("active", TEXT_PRIMARY)],
        )
        style.configure("HeaderBadge.TLabel", background=t["tree_select_bg"], foreground=accent_fg)

    # Hızlı Talimat Hap Butonları
    style.configure(
        "Pill.TButton",
        background="#1e293b" if koyu else "#f8fafc",
        foreground="#38bdf8" if koyu else "#1e40af",
        font=(FONT_FAMILY, 8, "bold"),
        borderwidth=1,
        bordercolor="#334155" if koyu else "#bfdbfe",
        relief="solid",
        padding=(8, 4),
    )
    style.map(
        "Pill.TButton",
        background=[("pressed", PRIMARY_ACTIVE), ("active", "#0f172a" if koyu else "#eff6ff")],
        foreground=[("pressed", TEXT_WHITE), ("active", PRIMARY_HOVER)],
        bordercolor=[("active", PRIMARY)],
    )

    style.configure(
        "ActivePill.TButton",
        background=PRIMARY,
        foreground=TEXT_WHITE,
        font=(FONT_FAMILY, 8, "bold"),
        borderwidth=1,
        bordercolor=PRIMARY_ACTIVE,
        relief="solid",
        padding=(8, 4),
    )
    style.map(
        "ActivePill.TButton",
        background=[("pressed", PRIMARY_ACTIVE), ("active", PRIMARY_HOVER)],
        foreground=[("pressed", TEXT_WHITE), ("active", TEXT_WHITE)],
    )

    # Doz Zamanı Çipleri (Sabah / Öğle / Akşam / Gece)
    style.configure(
        "TimeChip.TButton",
        background="#1e293b" if koyu else "#f1f5f9",
        foreground="#94a3b8" if koyu else "#334155",
        font=(FONT_FAMILY, 8, "bold"),
        borderwidth=1,
        bordercolor="#334155" if koyu else "#cbd5e1",
        relief="solid",
        padding=(6, 3),
    )
    style.map(
        "TimeChip.TButton",
        background=[("pressed", "#0f172a"), ("active", "#0284c7" if koyu else "#e0f2fe")],
        foreground=[("pressed", TEXT_WHITE), ("active", TEXT_WHITE if koyu else "#0369a1")],
        bordercolor=[("active", PRIMARY)],
    )

    style.configure(
        "ActiveTimeChip.TButton",
        background="#0284c7",
        foreground=TEXT_WHITE,
        font=(FONT_FAMILY, 8, "bold"),
        borderwidth=1,
        bordercolor="#0369a1",
        relief="solid",
        padding=(6, 3),
    )
    style.map(
        "ActiveTimeChip.TButton",
        background=[("pressed", "#0369a1"), ("active", "#0284c7")],
        foreground=[("pressed", TEXT_WHITE), ("active", TEXT_WHITE)],
    )

    # Uyarı Çipleri
    style.configure(
        "WarningChip.TButton",
        background="#2e1a06" if koyu else "#fffbeb",
        foreground="#fcd34d" if koyu else "#92400e",
        font=(FONT_FAMILY, 8),
        borderwidth=1,
        bordercolor="#78350f" if koyu else "#fde68a",
        relief="solid",
        padding=(6, 3),
    )
    style.map(
        "WarningChip.TButton",
        background=[("pressed", "#451a03"), ("active", "#78350f" if koyu else "#fef9c3")],
        foreground=[("pressed", "#fef3c7"), ("active", "#fbbf24" if koyu else "#92400e")],
        bordercolor=[("active", "#f59e0b")],
    )

    style.configure(
        "ActiveWarningChip.TButton",
        background="#d97706",
        foreground=TEXT_WHITE,
        font=(FONT_FAMILY, 8, "bold"),
        borderwidth=1,
        bordercolor="#b45309",
        relief="solid",
        padding=(6, 3),
    )
    style.map(
        "ActiveWarningChip.TButton",
        background=[("pressed", "#b45309"), ("active", "#d97706")],
        foreground=[("pressed", TEXT_WHITE), ("active", TEXT_WHITE)],
    )

    # Majistral & Pediatrik Buton Stilleri
    style.configure(
        "Majistral.TButton",
        background="#4f46e5",
        foreground=TEXT_WHITE,
        font=(FONT_FAMILY, 8, "bold"),
        borderwidth=0,
        relief="flat",
        padding=(8, 4),
    )
    style.map(
        "Majistral.TButton",
        background=[("pressed", "#3730a3"), ("active", "#4338ca")],
        foreground=[("pressed", TEXT_WHITE), ("active", TEXT_WHITE)],
    )

    style.configure(
        "Pediatric.TButton",
        background="#ec4899",
        foreground=TEXT_WHITE,
        font=(FONT_FAMILY, 8, "bold"),
        borderwidth=0,
        relief="flat",
        padding=(8, 4),
    )
    style.map(
        "Pediatric.TButton",
        background=[("pressed", "#be185d"), ("active", "#db2777")],
        foreground=[("pressed", TEXT_WHITE), ("active", TEXT_WHITE)],
    )

    style.configure(
        "ActivePediatric.TButton",
        background="#db2777",
        foreground=TEXT_WHITE,
        font=(FONT_FAMILY, 8, "bold"),
        borderwidth=1,
        bordercolor="#9d174d",
        relief="solid",
        padding=(8, 4),
    )

    # Tehlike / Sil Butonu
    style.configure(
        "Danger.TButton",
        background="#450a0a" if koyu else "#fee2e2",
        foreground="#fca5a5" if koyu else DANGER,
        font=font_bold,
        borderwidth=1,
        bordercolor="#7f1d1d" if koyu else "#fca5a5",
        relief="solid",
        padding=(8, 4),
    )
    style.map(
        "Danger.TButton",
        background=[("pressed", "#7f1d1d"), ("active", "#991b1b" if koyu else "#fef2f2")],
        foreground=[("pressed", TEXT_WHITE), ("active", TEXT_WHITE if koyu else DANGER)],
    )

    # Form Girdileri
    style.configure(
        "TEntry",
        fieldbackground=field_bg,
        foreground=TEXT_PRIMARY,
        font=font_main,
        padding=4,
        relief="flat",
        bordercolor=BORDER,
    )
    style.configure(
        "TCombobox",
        fieldbackground=field_bg,
        background=SECONDARY_LIGHT,
        foreground=TEXT_PRIMARY,
        font=font_main,
        padding=4,
        arrowsize=14,
        bordercolor=BORDER,
    )
    style.map(
        "TCombobox",
        fieldbackground=[("readonly", field_bg)],
        selectbackground=[("readonly", PRIMARY)],
        selectforeground=[("readonly", TEXT_WHITE)],
    )
    style.configure(
        "TSpinbox",
        fieldbackground=field_bg,
        foreground=TEXT_PRIMARY,
        font=font_main,
        padding=3,
        bordercolor=BORDER,
    )

    style.configure(
        "TRadiobutton",
        background=BG_CARD,
        foreground=TEXT_PRIMARY,
        font=font_bold,
        indicatorrelief="flat",
        padding=4,
    )
    style.map(
        "TRadiobutton",
        background=[("active", BG_CARD)],
    )

    # Treeview
    style.configure(
        "Treeview",
        background=BG_CARD,
        foreground=TEXT_PRIMARY,
        fieldbackground=BG_CARD,
        font=font_main,
        rowheight=24,
        borderwidth=1,
        relief="solid",
        bordercolor=BORDER_LIGHT,
    )
    style.configure(
        "Treeview.Heading",
        background=SECONDARY_LIGHT,
        foreground=TEXT_PRIMARY,
        font=font_bold,
        padding=(6, 4),
        relief="flat",
    )
    style.map(
        "Treeview",
        background=[("selected", t["tree_select_bg"])],
        foreground=[("selected", t["tree_select_fg"])],
    )

    # Notebook
    style.configure(
        "TNotebook",
        background=BG_APP,
        borderwidth=0,
    )
    style.configure(
        "TNotebook.Tab",
        background=SECONDARY_LIGHT,
        foreground=TEXT_SECONDARY,
        font=font_bold,
        padding=(12, 6),
        relief="flat",
    )
    style.map(
        "TNotebook.Tab",
        background=[("selected", BG_CARD), ("active", BORDER)],
        foreground=[("selected", accent_fg), ("active", TEXT_PRIMARY)],
    )

    # Karşılama satırı ve koyu vurgu kartı stilleri (bütün temalarda)
    style.configure("Hero.TLabel", background=BG_APP, foreground=TEXT_PRIMARY, font=(FONT_FAMILY, 22))
    style.configure("HeroNum.TLabel", background=BG_APP, foreground=TEXT_PRIMARY, font=(FONT_FAMILY, 24))
    style.configure("HeroSub.TLabel", background=BG_APP, foreground=TEXT_MUTED if v15 else TEXT_SECONDARY, font=font_small)
    style.configure("RoundCard.TFrame", background=BG_CARD)
    style.configure("DarkCard.TFrame", background=BG_LABEL_NAVY)
    style.configure("OnDark.TLabel", background=BG_LABEL_NAVY, foreground="#b9b9c3", font=font_small)
    style.configure("Dark.TLabelframe", background=BG_LABEL_NAVY, bordercolor=BG_LABEL_NAVY, lightcolor=BG_LABEL_NAVY, darkcolor=BG_LABEL_NAVY, relief="solid", borderwidth=1)
    style.configure("Dark.TLabelframe.Label", background=BG_LABEL_NAVY, foreground="#ffffff", font=font_bold)
    for name, bg, fg, hover in (
        ("HeaderActive.TButton", PRIMARY, TEXT_WHITE, PRIMARY_HOVER),
        ("Logo.TButton", BG_HEADER, TEXT_WHITE, BG_HEADER),
        ("OnDark.TButton", SUCCESS, TEXT_WHITE, SUCCESS_HOVER),
    ):
        style.configure(name, background=bg, foreground=fg, font=font_bold, borderwidth=0, relief="flat", padding=(12, 5))
        style.map(name, background=[("pressed", hover), ("active", hover)], foreground=[("pressed", fg), ("active", fg)])
    style.configure("Logo.TButton", font=(FONT_FAMILY, 12), borderwidth=1, bordercolor="#8a8a94", padding=(14, 5))
    style.configure("Header.TButton", font=font_main, padding=(12, 5))

    if t.get("vivid"):
        _apply_vivid_overrides(style, t, button_colors)
    # Yuvarlak düğme resimlerinden önce: düğmenin gerçek zemini henüz stilde duruyor
    # Yuvarlak düğme yapılan bütün stiller de denetlenir (yalnızca bu temada yapılandırılanlar değil)
    stil_adlari.update(BUTTON_STYLES)
    okunurluk_duzelt(style, stil_adlari)
    global SON_STIL_ADLARI, AKTIF_KOYU, _aktif_tema
    SON_STIL_ADLARI = frozenset(stil_adlari)
    AKTIF_KOYU = koyu
    _aktif_tema = theme_key
    _apply_rounded_buttons(root, style)
    _apply_rounded_cards(root, style)

    return {
        "key": theme_key,
        "name": t["name"],
        "bg_app": BG_APP,
        "bg_card": BG_CARD,
        "bg_header": BG_HEADER,
        "bg_label_navy": BG_LABEL_NAVY,
        "primary": PRIMARY,
        "success": SUCCESS,
        "border": BORDER,
        "text_primary": TEXT_PRIMARY,
        "text_secondary": TEXT_SECONDARY,
        "font_family": FONT_FAMILY,
    }


# ---------------------------------------------------------------------------
# Okunurluk: yazı / zemin kontrastı
# ---------------------------------------------------------------------------
MIN_CONTRAST = 4.5


def _stil_adlarini_kaydet(style) -> set:
    """Bu temada yapılandırılan stil adlarını toplar (okunurluk denetimi hepsine bakar)."""
    adlar: set = set()
    asil = style.configure

    def configure(name, *args, **kwargs):
        adlar.add(name)
        return asil(name, *args, **kwargs)

    try:
        style.configure = configure
    except (AttributeError, TypeError):
        pass
    return adlar


def _yazili_stil_mi(ad: str) -> bool:
    son = ad.rsplit(".", 1)[-1]
    return son in ("TButton", "TLabel", "Label", "TRadiobutton", "TCheckbutton", "Tab")


def okunurluk_sorunlari(style, adlar) -> list:
    """Yazısı zeminine göre okunmayan (kontrast < 4,5) stil ve durumları listeler."""
    if not hasattr(style, "lookup"):
        return []
    sorunlar = []
    for ad in sorted(adlar):
        if not isinstance(ad, str):
            continue
        if _yazili_stil_mi(ad):
            alanlar = (("background", "foreground"),)
            durumlar = ([], ["active"], ["pressed"]) if ad.endswith("TButton") else ([],)
        elif ad.rsplit(".", 1)[-1] in ("TEntry", "TCombobox", "TSpinbox"):
            alanlar, durumlar = (("fieldbackground", "foreground"),), ([],)
        else:
            continue
        for zemin_alani, yazi_alani in alanlar:
            for durum in durumlar:
                zemin = str(style.lookup(ad, zemin_alani, durum) or "")
                yazi = str(style.lookup(ad, yazi_alani, durum) or "")
                if not zemin.startswith("#") or not yazi.startswith("#"):
                    continue
                oran = contrast_ratio(yazi, zemin)
                if oran < MIN_CONTRAST:
                    sorunlar.append((ad, tuple(durum), yazi, zemin, round(oran, 2)))
    return sorunlar


def okunurluk_duzelt(style, adlar) -> list:
    """Okunmayan yazıları zemine göre siyah ya da beyaza çeker; düzeltilenleri döndürür."""
    sorunlar = okunurluk_sorunlari(style, adlar)
    durum_duzeltmeleri: dict = {}
    for ad, durum, yazi, zemin, _ in sorunlar:
        yeni = readable_text(zemin)
        if not durum:
            alan = "foreground"
            style.configure(ad, **{alan: yeni})
        else:
            durum_duzeltmeleri.setdefault(ad, {})[durum[0]] = yeni
    for ad, duzeltme in durum_duzeltmeleri.items():
        # Var olan eşlemeler (ör. "disabled") korunur; yalnızca okunmayan durumun rengi değişir
        eslemeler = []
        for kayit in style.map(ad, "foreground") or []:
            *durumlar, renk = kayit
            tek = durumlar[0] if len(durumlar) == 1 and isinstance(durumlar[0], str) else None
            if tek in duzeltme:
                renk = duzeltme.pop(tek)
            eslemeler.append((*durumlar, renk))
        eslemeler.extend((d, renk) for d, renk in duzeltme.items())
        style.map(ad, foreground=eslemeler)
    return sorunlar


# ---------------------------------------------------------------------------
# Canlı temalar ve yuvarlak düğmeler
# ---------------------------------------------------------------------------
BUTTON_STYLES = (
    "TButton", "Primary.TButton", "Success.TButton", "Header.TButton", "Pill.TButton", "ActivePill.TButton",
    "TimeChip.TButton", "ActiveTimeChip.TButton", "WarningChip.TButton", "ActiveWarningChip.TButton",
    "Majistral.TButton", "Pediatric.TButton", "ActivePediatric.TButton", "Danger.TButton", "Accent.TButton",
    "HeaderActive.TButton", "Logo.TButton", "OnDark.TButton",
)
# Düğmenin arkasında kalan (köşelerde görünen) zemin: üst çubuk, koyu kart ya da normal kart
BUTTON_BEHIND = {"Header.TButton": "header", "HeaderActive.TButton": "header", "Logo.TButton": "header", "OnDark.TButton": "dark"}
CARD_RADIUS = 16
BUTTON_RADIUS = 9
_rounded_generation = 0


def _apply_vivid_overrides(style, t: dict, button_colors: dict) -> None:
    """Canlı temalarda sabit (mavi tonlu) düğme renklerini temanın kendi renkleriyle değiştirir."""
    global BG_HEADER
    BG_HEADER = t["bg_app"]
    dark, dark_h, dark_a = t["primary"], t["primary_hover"], t["primary_active"]
    accent, accent_h, accent_a = t["success"], t["success_hover"], t["success_active"]
    ink = t["accent_text"]
    card, soft, border = t["bg_card"], t["secondary_light"], t["border"]

    def renk(name, bg, fg, hover, pressed, fg_hover=None, bordercolor=None):
        style.configure(name, background=bg, foreground=fg, bordercolor=bordercolor or bg)
        style.map(
            name,
            background=[("pressed", pressed), ("active", hover)],
            foreground=[("pressed", fg_hover or fg), ("active", fg_hover or fg)],
            bordercolor=[("active", bordercolor or hover)],
        )

    renk("TButton", soft, button_colors["TButton"][0], border, border, bordercolor=border)
    renk("Primary.TButton", dark, button_colors["Primary.TButton"][0], dark_h, dark_a)
    renk("Success.TButton", accent, button_colors["Success.TButton"][0], accent_h, accent_a)
    renk("Accent.TButton", accent, button_colors["Accent.TButton"][0], accent_h, accent_a)
    # Açık üst çubuk: beyaz hap düğmeler, seçili bölüm koyu
    style.configure("Header.TFrame", background=t["bg_app"])
    renk("Header.TButton", card, ink, t["tree_select_bg"], accent)
    renk("HeaderActive.TButton", dark, "#ffffff", dark_h, dark_a)
    renk("Logo.TButton", t["bg_app"], ink, t["bg_app"], t["bg_app"], bordercolor=ink)
    style.configure("Logo.TButton", borderwidth=1)
    renk("OnDark.TButton", accent, ink, accent_h, accent_a)
    style.configure("HeaderTitle.TLabel", background=t["bg_app"], foreground=ink)
    style.configure("HeaderMuted.TLabel", background=t["bg_app"], foreground=t["text_muted"])
    renk("Pill.TButton", card, ink, t["tree_select_bg"], accent, bordercolor=border)
    renk("ActivePill.TButton", accent, ink, accent_h, accent_a)
    renk("TimeChip.TButton", card, t["text_secondary"], t["tree_select_bg"], accent, fg_hover=ink, bordercolor=border)
    renk("ActiveTimeChip.TButton", dark, "#ffffff", dark_h, dark_a)
    style.configure("HeaderBadge.TLabel", background=accent, foreground=ink)
    style.configure("TLabelframe.Label", foreground=ink)
    style.map("TNotebook.Tab", foreground=[("selected", ink), ("active", ink)])


def _rounded_photo(root, fill: str, outline, radius: int, behind: str = "#ffffff"):
    """Köşeleri yuvarlak, kenarları yumuşatılmış küçük bir resim (9 parçalı düğme zemini için).

    Resim saydam değildir: köşelerin dışı `behind` rengiyle doldurulur. Saydam resimler bazı
    ekran sunucularında çok yavaş çizildiği için arka plan rengi resme işlenir.
    """
    from PIL import Image, ImageDraw, ImageTk

    scale = 4
    size = (radius * 2 + 3) * scale
    image = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle(
        (0, 0, size - 1, size - 1),
        radius=radius * scale,
        fill=fill,
        outline=outline or fill,
        width=scale if outline else 0,
    )
    image = image.resize((size // scale, size // scale), Image.LANCZOS)
    opaque = Image.new("RGB", image.size, behind)
    opaque.paste(image, mask=image.split()[3])
    return ImageTk.PhotoImage(opaque, master=root)


def _apply_rounded_buttons(root, style) -> bool:
    """Bütün düğme stillerine yuvarlak köşeli zemin verir. Yapılamazsa (Pillow/Tk yoksa) düz kalır."""
    global _rounded_generation
    if not hasattr(style, "element_create") or not hasattr(root, "tk"):
        return False
    try:
        _rounded_generation += 1
        images = []
        for name in BUTTON_STYLES:
            normal = style.lookup(name, "background") or style.lookup("TButton", "background")
            if not normal:
                continue
            hover = style.lookup(name, "background", ["active"]) or normal
            pressed = style.lookup(name, "background", ["pressed"]) or hover
            border = style.lookup(name, "bordercolor") or None
            if not border or str(style.lookup(name, "borderwidth")) in ("", "0"):
                border = None
            focus = style.lookup("TEntry", "bordercolor", ["focus"]) or BORDER_FOCUS
            behind = {"header": BG_HEADER, "dark": BG_LABEL_NAVY}.get(BUTTON_BEHIND.get(name), BG_CARD)
            edge = str(border) if border else None
            pics = [
                _rounded_photo(root, str(normal), edge, BUTTON_RADIUS, behind),
                _rounded_photo(root, str(hover), edge, BUTTON_RADIUS, behind),
                _rounded_photo(root, str(pressed), None, BUTTON_RADIUS, behind),
                _rounded_photo(root, str(normal), str(focus), BUTTON_RADIUS, behind),
            ]
            images.extend(pics)
            element = f"Round{_rounded_generation}.{name}.bg"
            style.element_create(
                element, "image", pics[0],
                ("pressed", pics[2]), ("active", pics[1]), ("focus", pics[3]),
                border=BUTTON_RADIUS, padding=0, sticky="nsew",
            )
            style.layout(
                name,
                [(element, {"sticky": "nsew", "children": [
                    ("Button.padding", {"sticky": "nsew", "children": [("Button.label", {"sticky": "nsew"})]})
                ]})],
            )
            # Düğmenin kendi (köşeli) zemini bulunduğu kartın rengine çekilir; renk artık resimden gelir
            style.configure(name, anchor="center", background=behind, relief="flat", borderwidth=0)
            style.map(name, background=[("pressed", behind), ("active", behind)])
        # Resimler çöp toplanmasın diye pencereye bağlanır (eski temanınkiler de tutulur)
        kept = getattr(root, "_rounded_button_images", [])
        root._rounded_button_images = (kept + images)[-600:]
        return True
    except Exception:
        return False


def _apply_rounded_cards(root, style) -> bool:
    """Kartlara (bölüm çerçeveleri ve tek satırlık şeritler) yuvarlak köşe verir."""
    if not hasattr(style, "element_create") or not hasattr(root, "tk"):
        return False
    try:
        gen = _rounded_generation
        card = _rounded_photo(root, BG_CARD, BORDER_LIGHT, CARD_RADIUS, BG_APP)
        dark = _rounded_photo(root, BG_LABEL_NAVY, None, CARD_RADIUS, BG_APP)
        root._rounded_button_images = getattr(root, "_rounded_button_images", []) + [card, dark]
        for element, image in ((f"Round{gen}.card", card), (f"Round{gen}.darkcard", dark)):
            style.element_create(element, "image", image, border=CARD_RADIUS, padding=2, sticky="nsew")
        style.layout("RoundCard.TFrame", [(f"Round{gen}.card", {"sticky": "nsew"})])
        style.configure("RoundCard.TFrame", background=BG_APP)
        # Bölüm başlığı kartın üstünde durur; kartın köşelerinde uygulama zemini görünür
        for name, element in (("TLabelframe", f"Round{gen}.card"), ("Dark.TLabelframe", f"Round{gen}.darkcard")):
            style.layout(name, [(element, {"sticky": "nsew"})])
            style.configure(name, background=BG_APP, labeloutside=True, labelmargins=(8, 2, 0, 3), borderwidth=0, relief="flat")
            style.configure(name + ".Label", background=BG_APP, foreground=TEXT_PRIMARY, font=(FONT_FAMILY, 10, "bold"))
        return True
    except Exception:
        return False
