"""Etiket PDF üretimi ve yazdırma.

Sayfa düzeni, kullanıcının referans gösterdiği piyasa eczane etiketinden
esinlenilen "banner" stilini takip eder: üst satır (ilaç + ambalaj + tarih),
koyu bant (tedavi amacı/tanı), kalın büyük ana talimat, normal punto detay
paragrafı, alt koyu bant (eczane adı + telefon). Adres YOK, emoji YOK.

Türkçe karakterler (ı, İ, ş, Ş, ğ, Ğ) standart PDF fontlarında (Helvetica)
doğru basılmadığından, `fonts/` altında gömülü DejaVu Sans kullanılır —
bu sayede yazıcı çıktısı, kullanıcının bilgisayarında hangi fontların
kurulu olduğundan bağımsız olarak her zaman doğru görünür.
"""

from __future__ import annotations

import datetime as _dt
import os
import platform
import re
import subprocess
import tempfile
from dataclasses import dataclass
from functools import cache
from pathlib import Path
from typing import TYPE_CHECKING, Optional

from .metin import tr_fold, tr_upper

if TYPE_CHECKING:
    from PIL import Image
    from reportlab.pdfgen import canvas

# PDF noktası cinsinden milimetre (ReportLab ile aynı dönüşüm).
mm = 72.0 / 25.4

BANNER_COLOR = (0.055, 0.055, 0.05)  # termal 203 DPI yuksek kontrast murekkep (#0e0e0d)
WHITE = (1, 1, 1)
BLACK = (0, 0, 0)

DOZ_ZAMANI_KELIMELERI = ["sabah", "öğle", "ogle", "akşam", "aksam", "gece"]

LABEL_SIZES_MM = {
    "thermal_50x30": (50, 30),
    "thermal_60x40": (60, 40),
    "thermal_80x50": (80, 50),
}

# QR kod yalnızca A4 ızgara şablonunda gösterilir — küçük termal etiketlerde
# (50x30/60x40mm) okunabilir boyutta bir QR koda yetecek yer yoktur ve
# eklenirse etiket metni "büyük ve düzensiz" görünür (bkz. kullanıcı geri
# bildirimi). A4'te ise her hücre metin + QR için iki sütuna bölünür.
QR_COLUMN_WIDTH = 24 * mm
QR_MAX_SIZE = 20 * mm

_FONTS_DIR = os.path.join(os.path.dirname(__file__), "fonts")
FONT_REGULAR = "Helvetica"
FONT_BOLD = "Helvetica-Bold"


@cache
def _register_turkish_fonts() -> None:
    """Türkçe karakterleri tam destekleyen DejaVu Sans fontunu kaydeder.

    Font dosyaları (beklenmedik şekilde) bulunamazsa sessizce standart
    Helvetica'ya düşer — program yine çalışır, sadece ı/ş/ğ gibi harfler
    hatalı görünebilir.
    """
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont

    global FONT_REGULAR, FONT_BOLD
    regular_path = os.path.join(_FONTS_DIR, "DejaVuSans.ttf")
    bold_path = os.path.join(_FONTS_DIR, "DejaVuSans-Bold.ttf")
    try:
        pdfmetrics.registerFont(TTFont("TurkishSans", regular_path))
        pdfmetrics.registerFont(TTFont("TurkishSans-Bold", bold_path))
        FONT_REGULAR = "TurkishSans"
        FONT_BOLD = "TurkishSans-Bold"
    except Exception:
        FONT_REGULAR = "Helvetica"
        FONT_BOLD = "Helvetica-Bold"


@dataclass
class LabelEntry:
    drug_name: str
    package_info: str = ""
    kullanim_amaci_tani: Optional[str] = None
    instructions: str = ""
    detail_note: Optional[str] = None
    storage_note: Optional[str] = None
    patient_name: Optional[str] = None
    patient_note: Optional[str] = None
    end_date: Optional[str] = None
    refill_date: Optional[str] = None
    dose_grid: Optional[dict] = None
    print_dose_grid: bool = False
    staff_name: Optional[str] = None
    warning_tags: Optional[list] = None
    print_barcode: bool = False
    barcode_value: Optional[str] = None
    lot_number: Optional[str] = None
    expiry_date: Optional[str] = None
    copies: int = 1


_AC_IFADE = re.compile(r"\b(?:ac karna|ac karnina|yemekten once)\b")
_TOK_IFADE = re.compile(r"\b(?:tok karna|tok karnina|yemekten sonra|yemekle birlikte)\b")
_OLUMSUZ_IFADE = re.compile(r"\b(?:degil\w*|kacinin\w*|sakin|\w+(?:mayin|meyin|mamali|memeli|maz|mez)(?:iz)?)\b")


def ac_tok_rozeti(metin: str) -> Optional[str]:
    """Açık ve çelişkisiz yemek zamanını etikette özetler."""
    rozetler = set()
    parcalar = re.split(r"([!?]+|(?<!\d)\.|\.(?!\d))", tr_fold(metin))
    for cumle, noktalama in zip(parcalar[::2], parcalar[1::2] + [""]):
        ac = _AC_IFADE.search(cumle)
        tok = _TOK_IFADE.search(cumle)
        if (ac or tok) and ("?" in noktalama or _OLUMSUZ_IFADE.search(cumle)):
            return None
        if ac:
            rozetler.add("AÇ KARNINA")
        if tok:
            rozetler.add("TOK KARNINA")
    return rozetler.pop() if len(rozetler) == 1 else None


def _draw_dose_grid(c: canvas.Canvas, x: float, y: float, w: float, h: float, grid: dict) -> None:
    """4 bölmeli (SABAH | ÖĞLE | AKŞAM | GECE) yüksek kontrastlı 203 DPI monokrom doz çizelgesi çizer."""
    cols = ["SABAH", "ÖĞLE", "AKŞAM", "GECE"]
    keys = ["sabah", "öğle", "akşam", "gece"]
    col_w = w / 4.0
    mid_y = y + h * 0.50

    # Dış çerçeve ve bölmeler: 203 DPI termal yazıcıda net siyah çizgi
    c.setStrokeColorRGB(*BLACK)
    c.setLineWidth(0.9)
    c.rect(x, y, w, h, fill=0, stroke=1)
    c.setLineWidth(0.6)
    c.line(x, mid_y, x + w, mid_y)
    for i in range(1, 4):
        c.line(x + i * col_w, y, x + i * col_w, y + h)

    header_y = mid_y + (h * 0.50 - 3.9) / 2 + 0.4
    val_y = y + (h * 0.50 - 5.8) / 2 + 0.7

    for i, (col_name, key) in enumerate(zip(cols, keys)):
        val = str(grid.get(key, "-")).strip() if grid else "-"
        aktif = val not in ("", "-", "—", "0")
        cell_x = x + i * col_w

        # Aktif doz sütununda koyu üst bant + beyaz başlık (yüksek kontrast)
        if aktif:
            c.setFillColorRGB(*BANNER_COLOR)
            c.rect(cell_x, mid_y, col_w, h * 0.50, fill=1, stroke=0)
            c.setFillColorRGB(*WHITE)
        else:
            c.setFillColorRGB(0.94, 0.94, 0.94)
            c.rect(cell_x + 0.3, mid_y + 0.3, col_w - 0.6, h * 0.50 - 0.6, fill=1, stroke=0)
            c.setFillColorRGB(0.38, 0.38, 0.38)

        c.setFont(FONT_BOLD, 3.9)
        tw = c.stringWidth(col_name, FONT_BOLD, 3.9)
        c.drawString(cell_x + (col_w - tw) / 2, header_y, col_name)

        c.setFont(FONT_BOLD, 5.8 if aktif else 4.4)
        c.setFillColorRGB(*BLACK if aktif else (0.58, 0.58, 0.58))
        goster = val if aktif else "—"
        vw = c.stringWidth(goster, FONT_BOLD, 5.8 if aktif else 4.4)
        c.drawString(cell_x + (col_w - vw) / 2, val_y, goster)


def basilacak_doz_cizelgesi(entry: "LabelEntry") -> Optional[dict]:
    """Etikete basılacak doz çizelgesi: kutucuk işaretli ve en az bir bölmede doz varsa."""
    if not entry.print_dose_grid:
        return None
    grid = entry.dose_grid if isinstance(entry.dose_grid, dict) and entry.dose_grid else None
    if grid is None and entry.instructions:
        from .data import parse_dose_grid
        grid = parse_dose_grid(entry.instructions)
    if not grid:
        return None
    dolu = any(str(grid.get(k, "-")).strip() not in ("", "-", "—", "0") for k in ("sabah", "öğle", "akşam", "gece"))
    return grid if dolu else None


def _vurgula_doz_zamani(text: str) -> str:
    """Sabah/öğle/akşam gibi doz zamanı kelimelerini büyük harfle vurgular (emoji yok)."""
    words = text.split(" ")
    out = []
    for w in words:
        stripped = w.strip(",.;:")
        if tr_fold(stripped) in DOZ_ZAMANI_KELIMELERI:
            out.append(tr_upper(w))
        else:
            out.append(w)
    return " ".join(out)


def _split_long_word(c: canvas.Canvas, word: str, font_name: str, font_size: float, max_width: float) -> list:
    """Tek başına satır genişliğini aşan boşluksuz kelimeyi karakter sınırından böler."""
    if max_width <= 0 or c.stringWidth(word, font_name, font_size) <= max_width:
        return [word]
    parts = []
    chunk = ""
    for ch in word:
        if chunk and c.stringWidth(chunk + ch, font_name, font_size) > max_width:
            parts.append(chunk)
            chunk = ch
        else:
            chunk += ch
    if chunk:
        parts.append(chunk)
    return parts


def _wrap_text(c: canvas.Canvas, text: str, font_name: str, font_size: float, max_width: float) -> list:
    words = str(text or "").split()
    lines = []
    current = ""
    for word in words:
        for part in _split_long_word(c, word, font_name, font_size, max_width):
            candidate = f"{current} {part}".strip()
            if c.stringWidth(candidate, font_name, font_size) <= max_width or not current:
                current = candidate
            else:
                lines.append(current)
                current = part
    if current:
        lines.append(current)
    return lines


def _fit_text(c: canvas.Canvas, text: str, font_name: str, font_size: float, max_width: float) -> str:
    """Metin verilen genişliğe sığmıyorsa sonunu "…" ile keser (etiketin dışına taşmasın)."""
    if c.stringWidth(text, font_name, font_size) <= max_width:
        return text
    while len(text) > 1 and c.stringWidth(text + "…", font_name, font_size) > max_width:
        text = text[:-1]
    return text.rstrip() + "…"


def _draw_banner(c: canvas.Canvas, x: float, y: float, width: float, height: float, text: str, font_size: float) -> None:
    c.setFillColorRGB(*BANNER_COLOR)
    c.rect(x, y, width, height, fill=1, stroke=0)
    c.setFillColorRGB(*WHITE)
    display_text = tr_upper(text)
    while c.stringWidth(display_text, FONT_BOLD, font_size) > width - 4 * mm and font_size > 4:
        font_size -= 0.5
    # En küçük yazıda da sığmıyorsa kesilir; iki yandan kırpılmış yarım harfler basılmaz
    display_text = _fit_text(c, display_text, FONT_BOLD, font_size, width - 2 * mm)
    c.setFont(FONT_BOLD, font_size)
    text_width = c.stringWidth(display_text, FONT_BOLD, font_size)
    c.drawString(x + (width - text_width) / 2, y + height / 2 - font_size / 3, display_text)
    c.setFillColorRGB(*BLACK)


def drug_header(drug_name: str, package_info: str = "", parens: bool = False) -> str:
    """İlaç adı + ambalaj. Ambalaj adın içinde zaten geçiyorsa ("... 14 TABLET" + "14 Tablet") yinelenmez."""
    name = (drug_name or "").strip()
    package = (package_info or "").strip()
    if not package:
        return name

    if tr_fold(package).replace(" ", "") in tr_fold(name).replace(" ", ""):
        return name
    return f"{name} ({package})" if parens else f"{name} {package}".strip()


def load_profile_logo(profile: dict) -> Optional[Image.Image]:
    yol = profile.get("logo_path")
    if not isinstance(yol, str) or not yol:
        return None
    from PIL import Image

    try:
        with Image.open(yol) as kaynak:
            kaynak.thumbnail((384, 384))
            return kaynak.convert("RGBA")
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
        return None


def _draw_single_label(c: canvas.Canvas, ox: float, oy: float, w: float, h: float, profile: dict, entry: LabelEntry, logo=None) -> None:
    """(ox, oy) sol-alt köşe olacak şekilde w x h boyutundaki alana tek bir etiket çizer."""
    pad = 1.5 * mm
    cursor_y = oy + h - pad

    header = drug_header(entry.drug_name, entry.package_info)
    date_str = _dt.datetime.now().strftime("%d.%m.%Y %H:%M")
    if entry.end_date:
        date_str += f"  Bitiş: {entry.end_date}"
    if entry.refill_date:
        date_str += f"  Tekrar: {entry.refill_date}"

    footer_h = 3.6 * mm
    footer_top = oy + pad * 0.5 + footer_h + 1.3  # bu çizginin üstüne taşılmaz

    # Üst satır: hasta adı ve yemek zamanı rozeti (varsa)
    rozet = ac_tok_rozeti(entry.instructions)
    badge_w = 0.0
    badge_h = 2.6 * mm
    if rozet:
        badge_font = 4.0
        badge_w = c.stringWidth(rozet, FONT_BOLD, badge_font) + 2.6 * mm
        bx = ox + w - pad - badge_w
        by = cursor_y - badge_h + 0.5
        c.setFillColorRGB(*BLACK)
        c.rect(bx, by, badge_w, badge_h, fill=1, stroke=0)
        c.setFillColorRGB(*WHITE)
        c.setFont(FONT_BOLD, badge_font)
        c.drawString(bx + 1.3 * mm, by + 0.65 * mm, rozet)
        c.setFillColorRGB(*BLACK)

    if entry.patient_name:
        size = 4.5
        c.setFont(FONT_REGULAR, size)
        max_pat_w = w - pad * 2 - (badge_w + 1.5 * mm if rozet else 0)
        c.drawString(ox + pad, cursor_y - size, _fit_text(c, "Hasta: " + entry.patient_name, FONT_REGULAR, size, max_pat_w))
    if entry.patient_name or rozet:
        cursor_y -= badge_h + 0.6 if rozet else 5.5

    # Hasta notu / bilinen alerji (varsa) — bilgi amaçlıdır, otomatik kontrol yapılmaz.
    if entry.patient_note:
        size = 4.3
        note_text = "Not: " + entry.patient_note
        while c.stringWidth(note_text, FONT_BOLD, size) > w - pad * 2 and len(note_text) > 5:
            note_text = note_text[:-2] + "…"
        c.setFont(FONT_BOLD, size)
        c.drawString(ox + pad, cursor_y - size, note_text)
        cursor_y -= (size + 1.0)

    # Üst satır: ilaç adı (sola) + tarih (sağa)
    date_font_size = 4.3
    date_width = c.stringWidth(date_str, FONT_REGULAR, date_font_size)
    header_font_size = 6
    max_header_width = w - pad * 2 - date_width - 2 * mm
    while c.stringWidth(header, FONT_BOLD, header_font_size) > max_header_width and header_font_size > 5:
        header_font_size -= 0.5
    if c.stringWidth(header, FONT_BOLD, header_font_size) <= max_header_width:
        c.setFont(FONT_BOLD, header_font_size)
        c.drawString(ox + pad, cursor_y - header_font_size, header)
        c.setFont(FONT_REGULAR, date_font_size)
        c.drawString(ox + w - pad - date_width, cursor_y - header_font_size, date_str)
        cursor_y -= (header_font_size + 1.4)
    else:
        # Uzun ilaç adı tarihle aynı satıra sığmaz: ad tam genişlikte en fazla iki satır, tarih altında.
        # (Önce ad etiketin dışına taşıyor, tarih de adın üstüne basılıyordu.)
        header_font_size = 5
        name_lines = _wrap_text(c, header, FONT_BOLD, header_font_size, w - pad * 2)
        if len(name_lines) > 2:
            name_lines = [name_lines[0], " ".join(name_lines[1:])]
        c.setFont(FONT_BOLD, header_font_size)
        for line in name_lines:
            c.drawString(ox + pad, cursor_y - header_font_size, _fit_text(c, line, FONT_BOLD, header_font_size, w - pad * 2))
            cursor_y -= (header_font_size + 0.6)
        c.setFont(FONT_REGULAR, date_font_size)
        c.drawString(ox + pad, cursor_y - date_font_size, _fit_text(c, date_str, FONT_REGULAR, date_font_size, w - pad * 2))
        cursor_y -= (date_font_size + 1.4)

    if entry.instructions:
        c.setStrokeColorRGB(*BLACK)
        c.setLineWidth(0.4)
        c.line(ox + pad, cursor_y + 0.3, ox + w - pad, cursor_y + 0.3)

    # Koyu bant: kullanım amacı / tanı — "NEDEN kullanılır" (kısa)
    if entry.kullanim_amaci_tani:
        banner_h = 3.6 * mm
        cursor_y -= banner_h
        _draw_banner(c, ox + pad, cursor_y, w - pad * 2, banner_h, entry.kullanim_amaci_tani, 5.2)
        cursor_y -= 1.0

    # Özel Eczane Uyarı Etiketleri (Varsa: Çalkalayınız, Uyku Yapabilir vb.)
    if entry.warning_tags:
        w_text = "! " + " • ".join(str(t) for t in entry.warning_tags)
        c.setFillColorRGB(0.80, 0.12, 0.12)
        c.setFont(FONT_BOLD, 4.3)
        w_lines = _wrap_text(c, w_text, FONT_BOLD, 4.3, w - pad * 2)
        for line in w_lines[:2]:
            cursor_y -= 4.3
            c.drawString(ox + pad, cursor_y, line)
            cursor_y -= 0.4
        cursor_y -= 0.5
        c.setFillColorRGB(*BLACK)

    # Neden kullanıldığının uzun anlatımı (kısa prospektüs / ek not) —
    # talimattan ÖNCE gelir, yer açmak için en fazla 2 satırla sınırlanır.
    if entry.detail_note:
        font_size = 4.3
        lines = _wrap_text(c, entry.detail_note, FONT_REGULAR, font_size, w - pad * 2)
        c.setFont(FONT_REGULAR, font_size)
        max_lines = 2
        for i, line in enumerate(lines[:max_lines]):
            if i == max_lines - 1 and len(lines) > max_lines:
                while c.stringWidth(line + "…", FONT_REGULAR, font_size) > w - pad * 2 and len(line) > 1:
                    line = line[:-1]
                line += "…"
            cursor_y -= font_size
            c.drawString(ox + pad, cursor_y, line)
            cursor_y -= 0.4
        cursor_y -= 0.6

    # 4 bölmeli doz çizelgesi (SABAH | ÖĞLE | AKŞAM | GECE): işaretliyse talimatın hemen altına basılır.
    # Yeri önceden ayrılır; talimat yazısı küçülür, alt bant ezilmez.
    grid = basilacak_doz_cizelgesi(entry)
    grid_h = 0.0
    if grid:
        grid_h = max(4.2 * mm, min(6.5 * mm, h * 0.2))
        # Üstteki satırlar yeri doldurduysa çizelge küçülür; 4,2 mm'den az yer kaldıysa basılmaz
        bos_yer = cursor_y - footer_top - 1.0
        if bos_yer < 4.2 * mm:
            grid = None
            grid_h = 0.0
        else:
            grid_h = min(grid_h, bos_yer)
    text_floor = footer_top + (grid_h + 1.0 if grid else 0.0)

    # Ana talimat (kalın, büyük, vurgulu) — "NASIL kullanılır"; gerekirse sığana kadar küçültülür
    if entry.instructions:
        instr = _vurgula_doz_zamani(tr_upper(entry.instructions))
        font_size = 5.8
        while font_size > 4:
            lines = _wrap_text(c, instr, FONT_BOLD, font_size, w - pad * 2)
            if len(lines) <= 3 or font_size <= 4:
                break
            font_size -= 0.3
        # Alt banda taşmasın: kalan yüksekliğe sığana kadar küçült, yine sığmazsa son satırı "…" ile bitir
        kalan = cursor_y - text_floor
        while font_size > 3.6 and len(lines) * font_size > kalan:
            font_size -= 0.3
            lines = _wrap_text(c, instr, FONT_BOLD, font_size, w - pad * 2)
        sigan = max(1, int(kalan // font_size))
        if len(lines) > sigan:
            lines = lines[:sigan]
            lines[-1] = _fit_text(c, lines[-1] + " …", FONT_BOLD, font_size, w - pad * 2)
        c.setFont(FONT_BOLD, font_size)
        for line in lines:
            cursor_y -= font_size
            line_width = c.stringWidth(line, FONT_BOLD, font_size)
            c.drawString(ox + (w - line_width) / 2, cursor_y, line)
        cursor_y -= 1.0

    if grid:
        cursor_y -= grid_h
        _draw_dose_grid(c, ox + pad, cursor_y, w - pad * 2, grid_h, grid)
        c.setFillColorRGB(*BLACK)
        cursor_y -= 1.0

    # Saklama koşulu — alt banta taşmayacak kadar satır basılır
    if entry.storage_note:
        font_size = 4
        text = "Saklama: " + entry.storage_note
        lines = _wrap_text(c, text, FONT_REGULAR, font_size, w - pad * 2)
        c.setFont(FONT_REGULAR, font_size)
        for line in lines:
            if cursor_y - font_size < footer_top:
                break
            cursor_y -= font_size
            c.drawString(ox + pad, cursor_y, line)
            cursor_y -= 0.3

    # İsteğe bağlı Barkod Basımı (Code128)
    if entry.print_barcode and entry.barcode_value:
        try:
            from reportlab.graphics.barcode import createBarcodeDrawing
            bw = min(30 * mm, w - pad * 2)
            bh = 3.6 * mm
            # Üstteki yazının kuyruklu harfleri (ş, y, ı) barkodun üstüne binmesin
            bosluk = 2.2
            if cursor_y - bh - bosluk > footer_top:
                clean_val = "".join(ch for ch in str(entry.barcode_value) if ch.isalnum())[:20]
                if clean_val:
                    b_drawing = createBarcodeDrawing("Code128", value=clean_val, width=bw, height=bh, humanReadable=False)
                    cursor_y -= (bh + bosluk)
                    bx = ox + (w - bw) / 2
                    from reportlab.graphics import renderPDF

                    renderPDF.draw(b_drawing, c, bx, cursor_y)
        except Exception:
            pass

    # İsteğe bağlı Parti No ve SKT (Karekoddan gelen)
    lot_exp = []
    if entry.lot_number:
        lot_exp.append(f"Parti: {entry.lot_number}")
    if entry.expiry_date:
        lot_exp.append(f"SKT: {entry.expiry_date}")
    if lot_exp and cursor_y - 4.5 > footer_top:
        lot_str = "  |  ".join(lot_exp)
        c.setFont(FONT_REGULAR, 4.0)
        c.setFillColorRGB(0.35, 0.40, 0.50)
        c.drawString(ox + pad, cursor_y - 4.0, _fit_text(c, lot_str, FONT_REGULAR, 4.0, w - pad * 2))
        c.setFillColorRGB(*BLACK)
        cursor_y -= 4.5

    # Alt koyu bant: SADECE eczane adı + telefon numarası (Eczanem yok, personel yok)
    footer_text = format_label_footer(profile)
    footer_x, footer_w = ox + pad, w - pad * 2
    footer_y = oy + pad * 0.5
    if logo is not None:
        oran = min(footer_w * 0.2 / logo.width, footer_h / logo.height)
        logo_w, logo_h = logo.width * oran, logo.height * oran
        from reportlab.lib.utils import ImageReader

        c.drawImage(ImageReader(logo), footer_x, footer_y + (footer_h - logo_h) / 2, logo_w, logo_h, mask="auto")
        ayrilan = logo_w + pad
        footer_x += ayrilan
        footer_w -= ayrilan
    if footer_text:
        _draw_banner(c, footer_x, footer_y, footer_w, footer_h, footer_text, 5.2)


def format_label_footer(profile: dict) -> str:
    """Etiket alt koyu bandı için SADECE eczane adı ve telefon numarasını döndürür.
    
    'Eczanem' veya 'ECZANEM' gibi jenerik varsayılanlar gösterilmez.
    Personel adı vb. eklenmez, sadece eczane adı ve telefon numarası yer alır.
    """
    if not profile:
        return ""
    name = (profile.get("name") or "").strip()
    if tr_fold(name) in ("eczanem", "eczane"):
        name = ""
    phone = (profile.get("phone") or "").strip()

    parts = []
    if name:
        parts.append(name)
    if phone:
        parts.append(phone)
    return "  /  ".join(parts)


def _qr_payload(entry: LabelEntry) -> str:
    """QR koda gömülecek metni oluşturur.

    Herhangi bir sunucuya/internete bağlanmaz — QR tamamen çevrimdışı,
    telefonun kamerasıyla okutulduğunda doğrudan bu metni (ilaç adı +
    kısa bilgiler) gösterir; bir web adresine yönlendirmez.
    """
    parts = [entry.drug_name]
    if entry.kullanim_amaci_tani:
        parts.append(entry.kullanim_amaci_tani)
    if entry.detail_note:
        parts.append(entry.detail_note)
    if entry.instructions:
        parts.append(entry.instructions)
    return "\n".join(p for p in parts if p)[:500]


def _draw_qr_code(c: canvas.Canvas, x: float, y: float, size: float, payload: str) -> None:
    if not payload.strip() or size <= 0:
        return
    from reportlab.graphics import renderPDF
    from reportlab.graphics.barcode.qr import QrCodeWidget
    from reportlab.graphics.shapes import Drawing

    widget = QrCodeWidget(payload)
    bounds = widget.getBounds()
    native_w = bounds[2] - bounds[0]
    native_h = bounds[3] - bounds[1]
    if native_w <= 0 or native_h <= 0:
        return
    drawing = Drawing(size, size, transform=[size / native_w, 0, 0, size / native_h, 0, 0])
    drawing.add(widget)
    renderPDF.draw(drawing, c, x, y)


def build_label_pdf(profile: dict, entries: list, output_path: str) -> str:
    """entries: list[LabelEntry]. Toplu mod için birden fazla ilaç/etiket taşıyabilir.

    Her `entry.copies` kadar tekrarlanır. `profile["label_template"]`'e göre
    sayfa boyutu belirlenir. Dönüş: yazılan PDF dosyasının yolu.
    """
    _register_turkish_fonts()
    template = profile.get("label_template", "thermal_50x30")
    expanded_entries = []
    for entry in entries:
        expanded_entries.extend([entry] * max(1, entry.copies))

    if template == "a4_grid_6":
        _build_a4_grid_pdf(profile, expanded_entries, output_path)
    else:
        size_mm = LABEL_SIZES_MM.get(template, LABEL_SIZES_MM["thermal_50x30"])
        _build_thermal_pdf(profile, expanded_entries, output_path, size_mm)
    return output_path


def export_label_pdf(profile: dict, entries: list, output_path: str | os.PathLike) -> None:
    """Mevcut dosyayı ancak yeni PDF tamamlandıktan sonra değiştirir."""
    path = Path(output_path)
    with tempfile.NamedTemporaryFile(dir=path.parent, suffix=".pdf", delete=False) as temporary:
        staging_path = Path(temporary.name)
    try:
        build_label_pdf(profile, entries, str(staging_path))
        staging_path.replace(path)
    finally:
        staging_path.unlink(missing_ok=True)


def _build_thermal_pdf(profile: dict, entries: list, output_path: str, size_mm: tuple) -> None:
    from reportlab.pdfgen import canvas

    w, h = size_mm[0] * mm, size_mm[1] * mm
    c = canvas.Canvas(output_path, pagesize=(w, h))
    logo = load_profile_logo(profile)
    for entry in entries:
        _draw_single_label(c, 0, 0, w, h, profile, entry, logo)
        c.showPage()
    c.save()


A4_CONTENT_HEIGHT = 48 * mm  # her etiketin içerik yüksekliği (hücre bundan uzun olsa da içerik üstte kalır)


def _build_a4_grid_pdf(profile: dict, entries: list, output_path: str) -> None:
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfgen import canvas

    page_w, page_h = A4
    cols, rows = 2, 3
    margin = 8 * mm
    cell_w = (page_w - 2 * margin) / cols
    cell_h = (page_h - 2 * margin) / rows
    content_h = min(cell_h - 4 * mm, A4_CONTENT_HEIGHT)

    # QR açıksa hücre metin+QR olmak üzere iki sütuna bölünür; metin alanı
    # otomatik olarak daralır (_draw_single_label zaten metni verilen
    # genişliğe göre küçültüp sarmalıyor), böylece hiçbir zaman QR ile üst
    # üste binmez.
    qr_enabled = bool(profile.get("qr_enabled"))
    logo = load_profile_logo(profile)
    qr_col = QR_COLUMN_WIDTH if qr_enabled else 0
    text_w = cell_w - 4 * mm - qr_col

    c = canvas.Canvas(output_path, pagesize=A4)
    for i, entry in enumerate(entries):
        idx_in_page = i % (cols * rows)
        if i > 0 and idx_in_page == 0:
            c.showPage()
        col = idx_in_page % cols
        row = idx_in_page // cols
        ox = margin + col * cell_w
        cell_top = page_h - margin - row * cell_h
        # İçerik hücrenin ÜSTÜNE hizalanır (sabit yükseklik) — hücre daha uzun
        # olsa bile etiket gereksiz uzamaz, altında boş kesim payı kalır.
        oy = cell_top - 2 * mm - content_h
        _draw_single_label(c, ox + 2 * mm, oy, text_w, content_h, profile, entry, logo)
        if qr_enabled:
            payload = _qr_payload(entry)
            qr_size = min(QR_MAX_SIZE, content_h - 4 * mm, qr_col - 4 * mm)
            qr_x = ox + 2 * mm + text_w + (qr_col - qr_size) / 2
            qr_y = oy + (content_h - qr_size) / 2
            _draw_qr_code(c, qr_x, qr_y, qr_size, payload)
        c.setStrokeColorRGB(0.75, 0.75, 0.75)
        c.rect(ox + 2 * mm, oy, cell_w - 4 * mm, content_h, fill=0, stroke=1)
    c.save()


def get_system_printers() -> list:
    """İşletim sisteminde kurulu yazıcıların adlarını döndürür."""
    system = platform.system()
    printers = []
    try:
        if system == "Windows":
            cmd = ["powershell", "-NoProfile", "-NonInteractive", "-Command",
                   "(Get-CimInstance Win32_Printer).Name"]
            res = subprocess.run(cmd, capture_output=True, text=True, timeout=5)
            if res.returncode == 0:
                for line in res.stdout.splitlines():
                    line = line.strip()
                    if line and line not in printers:
                        printers.append(line)
        elif system in ("Darwin", "Linux"):
            res = subprocess.run(["lpstat", "-a"], capture_output=True, text=True, timeout=5)
            if res.returncode == 0:
                for line in res.stdout.splitlines():
                    parts = line.split()
                    if parts and parts[0] not in printers:
                        printers.append(parts[0])
    except Exception:
        pass
    return printers


def print_pdf(path: str, printer_name: Optional[str] = None) -> tuple:
    """Platforma göre PDF'i yazıcıya gönderir. (success: bool, error: str|None) döner."""
    try:
        system = platform.system()
        if system == "Windows":
            if printer_name:
                import ctypes
                ret = ctypes.windll.shell32.ShellExecuteW(None, "printto", path, f'"{printer_name}"', None, 0)
                if ret <= 32:
                    return False, f"Seçili yazıcıya ('{printer_name}') gönderilemedi (hata kodu: {ret})."
            else:
                os.startfile(path, "print")  # type: ignore[attr-defined]
        elif system == "Darwin":
            cmd = ["lpr"]
            if printer_name:
                cmd.extend(["-P", printer_name])
            cmd.append(path)
            subprocess.run(cmd, check=True)
        else:
            cmd = ["lp"]
            if printer_name:
                cmd.extend(["-d", printer_name])
            cmd.append(path)
            subprocess.run(cmd, check=True)
        return True, None
    except Exception as exc:  # yazıcı yok/izin yok/komut bulunamadı vb.
        return False, str(exc)


def build_patient_schedule_pdf(
    patient_name: str,
    pharmacy_name: str,
    phone: str,
    entries: list[LabelEntry],
    output_path: str,
) -> None:
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfgen import canvas

    _register_turkish_fonts()
    output_path = str(output_path)
    page_w, page_h = A4
    c = canvas.Canvas(output_path, pagesize=A4)
    margin = 15 * mm
    usable_w = page_w - 2 * margin
    cursor_y = page_h - margin

    # 1. Başlık Banner (Eczane & Çizelge Adı)
    banner_h = 16 * mm
    c.setFillColorRGB(*BANNER_COLOR)
    c.rect(margin, cursor_y - banner_h, usable_w, banner_h, fill=1, stroke=0)

    c.setFillColorRGB(*WHITE)
    c.setFont(FONT_BOLD, 13)
    title_suffix = " — HASTA İLAÇ KULLANIM ÇİZELGESİ"
    pharmacy_width = usable_w - 8 * mm - c.stringWidth(title_suffix, FONT_BOLD, 13)
    header_title = _fit_text(c, tr_upper(pharmacy_name), FONT_BOLD, 13, pharmacy_width) + title_suffix
    c.drawCentredString(margin + usable_w / 2.0, cursor_y - 10 * mm, header_title)
    cursor_y -= (banner_h + 2 * mm)

    # 2. Üst Bilgi Kartı (Hasta Adı, Tarih, İletişim)
    info_card_h = 17 * mm
    info_width = usable_w - 8 * mm
    c.setFillColorRGB(0.93, 0.96, 1.0)  # açık mavi
    c.setStrokeColorRGB(0.60, 0.78, 0.98)
    c.rect(margin, cursor_y - info_card_h, usable_w, info_card_h, fill=1, stroke=1)

    c.setFillColorRGB(0.08, 0.20, 0.40)
    c.setFont(FONT_BOLD, 10)
    display_patient = tr_upper(patient_name.strip()) if patient_name else "SAYIN HASTAMIZ"
    patient_line = _fit_text(c, f"HASTA: {display_patient}", FONT_BOLD, 10, info_width)
    c.drawString(margin + 4 * mm, cursor_y - 5.5 * mm, patient_line)

    c.setFont(FONT_REGULAR, 8.5)
    date_str = _dt.datetime.now().strftime("%d.%m.%Y")
    contact_line = f"Tarih: {date_str}   |   İletişim: {phone or 'Belirtilmedi'}"
    c.drawString(margin + 4 * mm, cursor_y - 10 * mm, _fit_text(c, contact_line, FONT_REGULAR, 8.5, info_width))

    sub_note = "Bu çizelge ilaçlarınızı doğru zamanda ve dozda kullanmanızı kolaylaştırmak için hazırlanmıştır."
    c.drawString(margin + 4 * mm, cursor_y - 14 * mm, sub_note)
    cursor_y -= (info_card_h + 4 * mm)

    # 3. İlaç Çizelge Tablosu
    col_widths = [55 * mm, 14 * mm, 14 * mm, 14 * mm, 14 * mm, 40 * mm, 29 * mm]
    headers = ["İlaç Adı ve Ambalaj", "SABAH", "ÖĞLE", "AKŞAM", "GECE", "Kullanım Şekli & Zamanı", "Kullanım Amacı / SGK"]

    # Tablo Başlığı
    th_h = 7.5 * mm

    def draw_table_header(top: float) -> float:
        c.setFillColorRGB(0.15, 0.23, 0.38)
        c.rect(margin, top - th_h, usable_w, th_h, fill=1, stroke=0)
        cur_x = margin
        c.setFillColorRGB(*WHITE)
        c.setFont(FONT_BOLD, 7.5)
        for i, (col_w, h_text) in enumerate(zip(col_widths, headers)):
            if 1 <= i <= 4:
                c.drawCentredString(cur_x + col_w / 2.0, top - 5 * mm, h_text)
            else:
                c.drawString(cur_x + 2 * mm, top - 5 * mm, h_text)
            cur_x += col_w
        return top - th_h

    cursor_y = draw_table_header(cursor_y)

    # Tablo Satırları
    row_h = 13.5 * mm
    for idx, entry in enumerate(entries):
        if cursor_y - row_h < margin + 35 * mm:
            c.showPage()
            cursor_y = draw_table_header(page_h - margin)

        bg_color = (0.98, 0.98, 0.99) if idx % 2 == 1 else (1.0, 1.0, 1.0)
        c.setFillColorRGB(*bg_color)
        c.setStrokeColorRGB(0.85, 0.88, 0.92)
        c.rect(margin, cursor_y - row_h, usable_w, row_h, fill=1, stroke=1)

        # Doz Grid Verisi
        grid = entry.dose_grid or {}
        if not grid and entry.instructions:
            from .data import parse_dose_grid
            grid = parse_dose_grid(entry.instructions)

        cur_x = margin
        # 1. İlaç Adı
        c.setFillColorRGB(0.10, 0.15, 0.25)
        c.setFont(FONT_BOLD, 8)
        drug_label = drug_header(entry.drug_name, entry.package_info, parens=True)
        while c.stringWidth(drug_label, FONT_BOLD, 8) > col_widths[0] - 4 * mm and len(drug_label) > 10:
            drug_label = drug_label[:-3] + "…"
        c.drawString(cur_x + 2 * mm, cursor_y - 5.5 * mm, drug_label)

        if entry.patient_note:
            c.setFont(FONT_REGULAR, 6.5)
            c.setFillColorRGB(0.80, 0.20, 0.20)
            c.drawString(cur_x + 2 * mm, cursor_y - 10 * mm, f"Not: {entry.patient_note[:30]}")
        cur_x += col_widths[0]

        # 2-5. Sabah, Öğle, Akşam, Gece
        dose_keys = ["sabah", "öğle", "akşam", "gece"]
        for k in dose_keys:
            val = str(grid.get(k, "-"))
            if val != "-":
                c.setFillColorRGB(0.05, 0.35, 0.75)
                c.setFont(FONT_BOLD, 10.5)
            else:
                c.setFillColorRGB(0.65, 0.70, 0.78)
                c.setFont(FONT_REGULAR, 8.5)
            c.drawCentredString(cur_x + col_widths[1] / 2.0, cursor_y - 8 * mm, val)
            cur_x += col_widths[1]

        # 6. Kullanım Şekli & Zamanı
        c.setFillColorRGB(0.12, 0.16, 0.24)
        c.setFont(FONT_REGULAR, 7.5)
        instr = entry.instructions or "Doktorun belirttiği şekilde"
        lines = _wrap_text(c, instr, FONT_REGULAR, 7.5, col_widths[5] - 3 * mm)[:2]
        iy = cursor_y - 5 * mm
        for ln in lines:
            c.drawString(cur_x + 1.5 * mm, iy, ln)
            iy -= 3.6 * mm
        cur_x += col_widths[5]

        # 7. Kullanım Amacı & SGK
        c.setFillColorRGB(0.30, 0.35, 0.45)
        c.setFont(FONT_REGULAR, 7.0)
        purp = entry.kullanim_amaci_tani or "-"
        if len(purp) > 24:
            purp = purp[:22] + "…"
        c.drawString(cur_x + 1.5 * mm, cursor_y - 5 * mm, purp)
        if entry.refill_date:
            c.setFont(FONT_BOLD, 6.8)
            c.setFillColorRGB(0.05, 0.50, 0.35)
            c.drawString(cur_x + 1.5 * mm, cursor_y - 9.5 * mm, f"SGK: {entry.refill_date}")

        cursor_y -= row_h

    cursor_y -= 4 * mm

    # 4. Alt Bilgi & Uyarı Kartı
    warn_box_h = 24 * mm
    if cursor_y - warn_box_h < margin:
        c.showPage()
        cursor_y = page_h - margin

    c.setFillColorRGB(0.99, 0.98, 0.93)
    c.setStrokeColorRGB(0.95, 0.75, 0.30)
    c.rect(margin, cursor_y - warn_box_h, usable_w, warn_box_h, fill=1, stroke=1)

    c.setFillColorRGB(0.70, 0.40, 0.05)
    c.setFont(FONT_BOLD, 8)
    c.drawString(margin + 4 * mm, cursor_y - 5.5 * mm, "⚠️ ÖNEMLİ HASTA GÜVENLİK HATIRLATMALARI")

    c.setFillColorRGB(0.25, 0.30, 0.38)
    c.setFont(FONT_REGULAR, 7.2)
    bullets = [
        "• İlaçlarınızı hekiminizin ve eczacınızın tarif ettiği zaman ve dozda, kutuyu tamamlayarak kullanınız.",
        "• Antibiyotik ve şurupları buzdolabında (2-8°C) veya serin yerde saklayınız; açıldıktan sonra süresine dikkat ediniz.",
        "• İlaçlarınızı çocukların kesinlikle ulaşamayacağı güvenli yerlerde muhafaza ediniz.",
        "• Beklenmeyen bir yan etki, alerji veya şikayet durumunda derhal eczacınıza veya hekiminize başvurunuz.",
    ]
    by = cursor_y - 9.5 * mm
    for b in bullets:
        c.drawString(margin + 4 * mm, by, b)
        by -= 3.6 * mm

    cursor_y -= (warn_box_h + 6 * mm)

    # 5. Eczacı Vurgusu ve İyi Dilekler
    c.setFont(FONT_BOLD, 9)
    c.setFillColorRGB(*BANNER_COLOR)
    wish = f"★ {pharmacy_name} • Sağlıklı ve Mutlu Günler Dileriz ★"
    c.drawCentredString(margin + usable_w / 2.0, cursor_y - 2 * mm, _fit_text(c, wish, FONT_BOLD, 9, info_width))

    c.save()
    return output_path
