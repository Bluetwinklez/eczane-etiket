"""İlaç teslim fişi (80 mm termal rulo ve A4) üretir.

Fiş, hastaya hangi ilacın nasıl kullanılacağını gösteren bir teslim belgesidir.
Program ilaç fiyatı tutmadığı için tutar YAZILMAZ; yalnızca çağıran taraf her
kalem için gerçek bir `price` verdiyse tutar sütunu ve toplam basılır. Eskiden
fiyatı olmayan her kaleme 95 TL yazılıyordu; hastaya verilen kâğıtta uydurma
tutar olmaması için bu kaldırıldı.
"""

import datetime as _dt
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import os
from pathlib import Path
import tempfile
import uuid
from typing import List, Optional

from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

from .metin import tr_upper

_FONTS_DIR = os.path.join(os.path.dirname(__file__), "fonts")
FONT_REGULAR = "Helvetica"
FONT_BOLD = "Helvetica-Bold"


def _register_fonts():
    global FONT_REGULAR, FONT_BOLD
    reg = os.path.join(_FONTS_DIR, "DejaVuSans.ttf")
    bld = os.path.join(_FONTS_DIR, "DejaVuSans-Bold.ttf")
    if os.path.isfile(reg) and os.path.isfile(bld):
        try:
            pdfmetrics.registerFont(TTFont("DejaVuSans", reg))
            pdfmetrics.registerFont(TTFont("DejaVuSans-Bold", bld))
            FONT_REGULAR = "DejaVuSans"
            FONT_BOLD = "DejaVuSans-Bold"
        except Exception:
            pass


_register_fonts()


# ---- Saf yardımcılar (pencere ve dosya gerektirmez; testleri kolaydır) ----
def fit_text(text: str, font: str, size: float, max_width: float) -> str:
    """Metin genişliğe sığmıyorsa sonunu "…" ile keser."""
    text = str(text or "")
    if pdfmetrics.stringWidth(text, font, size) <= max_width:
        return text
    while len(text) > 1 and pdfmetrics.stringWidth(text + "…", font, size) > max_width:
        text = text[:-1]
    return text.rstrip() + "…"


def wrap_text(text: str, font: str, size: float, max_width: float, max_lines: int = 0) -> list:
    """Metni kelime kelime satırlara böler. Tek başına sığmayan kelime harf harf bölünür.

    `max_lines` verilirse fazlası atılır ve son satırın sonuna "…" konur.
    """
    lines: list = []
    current = ""
    for word in str(text or "").split():
        candidate = f"{current} {word}".strip()
        if pdfmetrics.stringWidth(candidate, font, size) <= max_width:
            current = candidate
            continue
        if current:
            lines.append(current)
            current = ""
        while pdfmetrics.stringWidth(word, font, size) > max_width and len(word) > 1:
            cut = len(word) - 1
            while cut > 1 and pdfmetrics.stringWidth(word[:cut], font, size) > max_width:
                cut -= 1
            lines.append(word[:cut])
            word = word[cut:]
        current = word
    if current:
        lines.append(current)
    if max_lines and len(lines) > max_lines:
        lines = lines[:max_lines]
        last = lines[-1]
        while len(last) > 1 and pdfmetrics.stringWidth(last + "…", font, size) > max_width:
            last = last[:-1]
        lines[-1] = last.rstrip() + "…"
    return lines


_KURUS = Decimal("0.01")


def _number(value, default):
    if isinstance(value, bool):
        return default
    try:
        number = float(value)
    except (TypeError, ValueError):
        return default
    if number != number or number in (float("inf"), float("-inf")):
        return default
    return number


def item_quantity(item: dict) -> int:
    """Kalemin adedi; boş, bozuk ya da 1'den küçükse 1."""
    if not isinstance(item, dict):
        return 1
    quantity = int(_number(item.get("quantity"), 1))
    return quantity if quantity >= 1 else 1


def item_price(item: dict) -> Optional[float]:
    """Kalemin gerçek birim fiyatı; verilmemişse ya da geçersizse None (uydurma fiyat yok)."""
    if not isinstance(item, dict):
        return None
    price = _number(item.get("price"), None)
    if price is None or price <= 0:
        return None
    return price


def has_prices(items: List[dict]) -> bool:
    """Tutar yalnızca BÜTÜN kalemlerin gerçek fiyatı varsa basılır (yarım toplam yanıltır)."""
    clean = _clean_items(items)
    return bool(clean) and all(item_price(item) is not None for item in clean)


def receipt_total(items: List[dict]) -> float:
    total = sum(
        (Decimal(str(item_price(i))) * item_quantity(i) for i in _clean_items(items) if item_price(i) is not None),
        Decimal("0"),
    )
    return float(total.quantize(_KURUS, rounding=ROUND_HALF_UP))


def total_boxes(items: List[dict]) -> int:
    return sum(item_quantity(i) for i in _clean_items(items))


def money(amount: float) -> str:
    """1234.5 -> "1.234,50" (Türkçe yazım)."""
    if amount is None or isinstance(amount, bool):
        dec = Decimal("0.00")
    else:
        try:
            raw = amount if isinstance(amount, Decimal) else Decimal(str(amount).strip())
            dec = raw.quantize(_KURUS, rounding=ROUND_HALF_UP) if raw.is_finite() else Decimal("0.00")
        except (InvalidOperation, ValueError, TypeError):
            dec = Decimal("0.00")
    if dec == 0:
        dec = Decimal("0.00")
    return f"{dec:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def _clean_items(items) -> List[dict]:
    return [i for i in (items or []) if isinstance(i, dict)]


def _write_pdf_atomic(filename: str, writer) -> str:
    target = Path(filename)
    parent = target.parent if str(target.parent) else Path(".")
    fd, tmp_path = tempfile.mkstemp(dir=str(parent), prefix=f".{target.name}.", suffix=".tmp")
    os.close(fd)
    try:
        writer(tmp_path)
        os.replace(tmp_path, target)
    except BaseException:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise
    return filename


def build_receipt_pdf(
    filename: str,
    profile: dict,
    items: List[dict],
    patient_name: str = "",
    receipt_no: Optional[str] = None,
    format_type: str = "thermal_80",
    staff_name: str = "",
    notes: str = "",
) -> str:
    """Teslim fişi PDF'i oluşturur.

    items: her biri {name, instructions, quantity, price?} olan sözlükler.
    `price` isteğe bağlıdır; bütün kalemlerde varsa tutar ve toplam basılır.
    """
    _register_fonts()
    profile = profile if isinstance(profile, dict) else {}
    pharmacy_name = str(profile.get("name") or "ECZANE")
    phone = str(profile.get("phone") or "")
    now = _dt.datetime.now()
    date_str = now.strftime("%d.%m.%Y %H:%M")
    rcp_id = receipt_no or f"TF-{now.strftime('%Y%m%d')}-{uuid.uuid4().hex[:6].upper()}"
    args = (
        filename, pharmacy_name, phone, _clean_items(items), str(patient_name or "").strip(),
        rcp_id, date_str, str(staff_name or "").strip(), str(notes or "").strip(),
    )
    if format_type == "thermal_80":
        return _build_thermal_receipt(*args)
    return _build_a4_receipt(*args)


# ---- 80 mm termal ----
_T_WIDTH = 80 * mm
_T_MARGIN = 4 * mm
_T_LINE = 3.5 * mm


def _thermal_rows(items: List[dict], priced: bool) -> list:
    """Her kalem için basılacak satırlar: (ad satırları, kullanım satırları, adet, tutar)."""
    printable = _T_WIDTH - 2 * _T_MARGIN
    name_w = printable * (0.56 if priced else 0.80)
    rows = []
    for item in items:
        name = str(item.get("name") or "İlaç").strip() or "İlaç"
        instructions = " ".join(str(item.get("instructions") or "").split())
        quantity = item_quantity(item)
        rows.append({
            "name": wrap_text(name, FONT_BOLD, 7.5, name_w, max_lines=3),
            "instructions": wrap_text(instructions, FONT_REGULAR, 6.5, printable - 4 * mm, max_lines=4),
            "quantity": quantity,
            "subtotal": quantity * (item_price(item) or 0.0),
        })
    return rows


def thermal_height(rows: list, note_lines: int, has_phone: bool, has_patient: bool, has_staff: bool, priced: bool) -> float:
    """Fişin boyu: içerik kadar. Kısa fişte kâğıt boşa gitmez, uzun fişte alt kısım kesilmez."""
    lines = sum(len(r["name"]) + len(r["instructions"]) for r in rows)
    height = 62 * mm + lines * _T_LINE + len(rows) * 1.2 * mm + note_lines * 3.2 * mm
    height += (4 * mm if has_phone else 0) + (_T_LINE if has_patient else 0) + (_T_LINE if has_staff else 0)
    height += 5 * mm if priced else 0
    return height


def _build_thermal_receipt(filename, pharmacy_name, phone, items, patient_name, rcp_id, date_str, staff_name, notes) -> str:
    width, margin = _T_WIDTH, _T_MARGIN
    printable = width - 2 * margin
    priced = has_prices(items)
    rows = _thermal_rows(items, priced)
    note_lines = wrap_text(f"Not: {notes}", FONT_REGULAR, 6.5, printable, max_lines=6) if notes else []
    height = thermal_height(rows, len(note_lines), bool(phone), bool(patient_name), bool(staff_name), priced)

    def _draw(out_path: str) -> None:
        c = canvas.Canvas(out_path, pagesize=(width, height))
        y = height - 8 * mm

        c.setFont(FONT_BOLD, 12)
        c.drawCentredString(width / 2, y, fit_text(tr_upper(pharmacy_name), FONT_BOLD, 12, printable))
        y -= 4.5 * mm
        if phone:
            c.setFont(FONT_REGULAR, 8)
            c.drawCentredString(width / 2, y, fit_text(f"Tel: {phone}", FONT_REGULAR, 8, printable))
            y -= 4 * mm
        c.setFont(FONT_BOLD, 9)
        c.drawCentredString(width / 2, y, "İLAÇ TESLİM FİŞİ")
        y -= 3.5 * mm

        c.setLineWidth(0.8)
        c.setDash(2, 2)
        c.line(margin, y, width - margin, y)
        c.setDash()
        y -= 4.5 * mm

        c.setFont(FONT_REGULAR, 7.5)
        c.drawString(margin, y, f"Fiş No: {rcp_id}")
        y -= _T_LINE
        c.drawString(margin, y, f"Tarih : {date_str}")
        y -= _T_LINE
        if patient_name:
            c.setFont(FONT_BOLD, 7.5)
            c.drawString(margin, y, fit_text(f"Hasta : {tr_upper(patient_name)}", FONT_BOLD, 7.5, printable))
            y -= _T_LINE
        if staff_name:
            c.setFont(FONT_REGULAR, 7.5)
            c.drawString(margin, y, fit_text(f"Teslim eden: {staff_name}", FONT_REGULAR, 7.5, printable))
            y -= _T_LINE

        y -= 2 * mm
        c.setLineWidth(0.6)
        c.line(margin, y, width - margin, y)
        y -= _T_LINE
        c.setFont(FONT_BOLD, 7.5)
        qty_x = margin + printable * 0.70 if priced else width - margin
        c.drawString(margin, y, "İlaç / Kullanım")
        c.drawRightString(qty_x, y, "Adet")
        if priced:
            c.drawRightString(width - margin, y, "Tutar (TL)")
        y -= 1.5 * mm
        c.line(margin, y, width - margin, y)
        y -= 4 * mm

        for row in rows:
            c.setFont(FONT_BOLD, 7.5)
            for index, line in enumerate(row["name"]):
                c.drawString(margin, y, line)
                if index == 0:
                    c.drawRightString(qty_x, y, str(row["quantity"]))
                    if priced:
                        c.drawRightString(width - margin, y, money(row["subtotal"]))
                y -= _T_LINE
            c.setFont(FONT_REGULAR, 6.5)
            for line in row["instructions"]:
                c.drawString(margin + 2 * mm, y, line)
                y -= _T_LINE
            y -= 1.2 * mm

        c.setDash(2, 2)
        c.line(margin, y, width - margin, y)
        c.setDash()
        y -= 4.5 * mm

        c.setFont(FONT_BOLD, 8)
        c.drawString(margin, y, f"{len(rows)} kalem, {total_boxes(items)} kutu")
        y -= 4.5 * mm
        if priced:
            c.setFont(FONT_BOLD, 9)
            c.drawString(margin, y, "TOPLAM:")
            c.drawRightString(width - margin, y, f"{money(receipt_total(items))} TL")
            y -= 5 * mm

        c.setFont(FONT_REGULAR, 6.5)
        for line in note_lines:
            c.drawString(margin, y, line)
            y -= 3.2 * mm
        if note_lines:
            y -= 1 * mm

        c.setLineWidth(0.4)
        c.line(margin, y, width - margin, y)
        y -= 4 * mm
        c.setFont(FONT_REGULAR, 6.5)
        c.drawCentredString(width / 2, y, "İlaçlarınızı hekiminizin tarif ettiği şekilde kullanınız.")
        y -= 3 * mm
        c.drawCentredString(width / 2, y, "Bu fiş mali belge değildir.")
        y -= 3.5 * mm
        c.setFont(FONT_BOLD, 7)
        c.drawCentredString(width / 2, y, "SAĞLIKLI GÜNLER DİLERİZ")

        c.save()

    return _write_pdf_atomic(filename, _draw)


# ---- A4 ----
_A4_BOTTOM = 62 * mm  # imza ve toplam kutusu için ayrılan alt boşluk


def _build_a4_receipt(filename, pharmacy_name, phone, items, patient_name, rcp_id, date_str, staff_name, notes) -> str:
    def _draw(out_path: str) -> None:
        c = canvas.Canvas(out_path, pagesize=A4)
        w, h = A4
        left, right = 20 * mm, w - 20 * mm
        priced = has_prices(items)

        # Sütunlar: sıra, ilaç adı, kullanım, adet, (tutar)
        x_no = left + 2 * mm
        x_name = left + 12 * mm
        x_amount = right - 2 * mm
        x_qty = x_amount - (30 * mm if priced else 0)
        x_instr = x_name + (62 * mm if priced else 72 * mm)
        name_w = x_instr - x_name - 3 * mm
        instr_w = x_qty - 14 * mm - x_instr

        def header(page: int) -> float:
            c.setFillColorRGB(0.06, 0.12, 0.25)
            c.rect(0, h - 30 * mm, w, 30 * mm, fill=1, stroke=0)
            c.setFillColorRGB(1, 1, 1)
            c.setFont(FONT_BOLD, 18)
            c.drawString(left, h - 16 * mm, fit_text(tr_upper(pharmacy_name), FONT_BOLD, 18, w - 110 * mm))
            c.setFont(FONT_REGULAR, 10)
            sub = "İlaç Teslim Fişi" if not phone else f"Tel: {phone}   |   İlaç Teslim Fişi"
            c.drawString(left, h - 23 * mm, fit_text(sub, FONT_REGULAR, 10, w - 110 * mm))
            c.drawRightString(right, h - 16 * mm, f"Fiş No: {rcp_id}")
            c.drawRightString(right, h - 23 * mm, f"Tarih: {date_str}" + (f"   Sayfa {page}" if page > 1 else ""))

            y = h - 40 * mm
            if page == 1:
                c.setFillColorRGB(0.96, 0.97, 0.98)
                c.roundRect(left, y - 14 * mm, w - 40 * mm, 18 * mm, 3 * mm, fill=1, stroke=0)
                c.setFillColorRGB(0.1, 0.15, 0.25)
                c.setFont(FONT_BOLD, 11)
                patient = tr_upper(patient_name) if patient_name else "(belirtilmemiş)"
                c.drawString(left + 5 * mm, y - 3 * mm, fit_text(f"Hasta: {patient}", FONT_BOLD, 11, w - 50 * mm))
                c.setFont(FONT_REGULAR, 10)
                c.drawString(left + 5 * mm, y - 10 * mm, fit_text(f"Teslim eden: {staff_name or 'Eczacı'}", FONT_REGULAR, 10, w - 50 * mm))
                y -= 24 * mm
            else:
                y -= 4 * mm

            c.setFont(FONT_BOLD, 10)
            c.setFillColorRGB(0.2, 0.3, 0.4)
            c.drawString(x_no, y, "No")
            c.drawString(x_name, y, "İlaç")
            c.drawString(x_instr, y, "Kullanım şekli")
            c.drawRightString(x_qty, y, "Adet")
            if priced:
                c.drawRightString(x_amount, y, "Tutar (TL)")
            c.setLineWidth(1)
            c.setStrokeColorRGB(0.8, 0.85, 0.9)
            c.line(left, y - 2 * mm, right, y - 2 * mm)
            return y - 8 * mm

        page = 1
        y = header(page)
        for idx, item in enumerate(items, 1):
            name = str(item.get("name") or "İlaç").strip() or "İlaç"
            instructions = " ".join(str(item.get("instructions") or "").split()) or "-"
            name_lines = wrap_text(name, FONT_BOLD, 9, name_w, max_lines=3)
            instr_lines = wrap_text(instructions, FONT_REGULAR, 8.5, instr_w, max_lines=4)
            row_lines = max(len(name_lines), len(instr_lines), 1)
            row_h = row_lines * 4.2 * mm + 5 * mm
            if y - row_h < 22 * mm:
                c.showPage()
                page += 1
                y = header(page)

            quantity = item_quantity(item)
            c.setFillColorRGB(0.1, 0.1, 0.1)
            c.setFont(FONT_REGULAR, 9)
            c.drawString(x_no, y, str(idx))
            c.drawRightString(x_qty, y, str(quantity))
            c.setFont(FONT_BOLD, 9)
            for n, line in enumerate(name_lines):
                c.drawString(x_name, y - n * 4.2 * mm, line)
            if priced:
                c.drawRightString(x_amount, y, money(quantity * (item_price(item) or 0.0)))
            c.setFont(FONT_REGULAR, 8.5)
            for n, line in enumerate(instr_lines):
                c.drawString(x_instr, y - n * 4.2 * mm, line)

            y -= row_lines * 4.2 * mm
            c.setLineWidth(0.3)
            c.setStrokeColorRGB(0.9, 0.92, 0.95)
            c.line(left, y, right, y)
            y -= 5 * mm

        note_lines = wrap_text(f"Not: {notes}", FONT_REGULAR, 9, w - 40 * mm, max_lines=4) if notes else []
        needed = _A4_BOTTOM - 22 * mm + len(note_lines) * 4.5 * mm
        if y - needed < 22 * mm:
            c.showPage()
            page += 1
            y = header(page)

        c.setFillColorRGB(0.1, 0.1, 0.1)
        c.setFont(FONT_REGULAR, 9)
        for line in note_lines:
            c.drawString(left, y, line)
            y -= 4.5 * mm

        y_tot = y - 4 * mm
        c.setFillColorRGB(0.94, 0.97, 1.0)
        c.roundRect(w - 95 * mm, y_tot - 22 * mm, 75 * mm, 24 * mm, 3 * mm, fill=1, stroke=0)
        c.setFillColorRGB(0.1, 0.2, 0.4)
        c.setFont(FONT_REGULAR, 9)
        c.drawString(w - 90 * mm, y_tot - 6 * mm, "Kalem / kutu:")
        c.drawRightString(w - 25 * mm, y_tot - 6 * mm, f"{len(items)} / {total_boxes(items)}")
        if priced:
            c.setFont(FONT_BOLD, 11)
            c.setFillColorRGB(0.05, 0.4, 0.2)
            c.drawString(w - 90 * mm, y_tot - 15 * mm, "TOPLAM:")
            c.drawRightString(w - 25 * mm, y_tot - 15 * mm, f"{money(receipt_total(items))} TL")
        else:
            c.setFont(FONT_REGULAR, 8)
            c.drawString(w - 90 * mm, y_tot - 15 * mm, "Tutar bilgisi bu fişte yer almaz.")

        c.setFillColorRGB(0.1, 0.1, 0.1)
        c.setFont(FONT_REGULAR, 8.5)
        c.drawString(left + 5 * mm, y_tot - 4 * mm, "Teslim eden eczacı kaşe / imza:")
        c.setLineWidth(0.5)
        c.setStrokeColorRGB(0.5, 0.5, 0.5)
        c.setDash(2, 2)
        c.rect(left + 5 * mm, y_tot - 22 * mm, 55 * mm, 15 * mm, fill=0, stroke=1)
        c.setDash()

        c.setFont(FONT_REGULAR, 8)
        c.setFillColorRGB(0.5, 0.5, 0.5)
        c.drawCentredString(w / 2, 14 * mm, "Bu fiş ilaç teslimini ve kullanım şeklini gösterir; mali belge değildir.")
        c.drawCentredString(w / 2, 10 * mm, "Sağlıklı günler dileriz.")

        c.save()

    return _write_pdf_atomic(filename, _draw)
