"""Gün sonu özeti (tek sayfa A4 PDF).

Günün etiket sayısını, hasta sayısını, en çok verilen ilaçları, personel
dağılımını ve dikkat gerektiren stokları özetler.

Bu belge yazarkasa "Z raporu" DEĞİLDİR ve mali belge sayılmaz: program ilaç
fiyatı tutmaz. Ciro yalnızca etiket kayıtlarında gerçek fiyat varsa yazılır;
eskiden her etiket 95 TL sayılıp "tahmini ciro" diye basılıyordu, kaldırıldı.
"""

import datetime as _dt
import os
from pathlib import Path
import tempfile
from typing import Optional

from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

from . import history, stats, stock
from .metin import tr_upper
from .receipt_pdf import fit_text, money

_FONTS_DIR = os.path.join(os.path.dirname(__file__), "fonts")
FONT_REGULAR = "Helvetica"
FONT_BOLD = "Helvetica-Bold"

MAX_ATTENTION_ROWS = 8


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


def parse_day(value: Optional[str], today: Optional[_dt.date] = None) -> _dt.date:
    """"2026-12-08" ya da "08.12.2026" gibi bir günü tarihe çevirir; boş ya da bozuksa bugün."""
    if isinstance(value, _dt.datetime):
        return value.date()
    if isinstance(value, _dt.date):
        return value
    for fmt in ("%Y-%m-%d", "%d.%m.%Y", "%d/%m/%Y"):
        try:
            return _dt.datetime.strptime(str(value or "").strip(), fmt).date()
        except ValueError:
            continue
    return today or _dt.date.today()


def _stock_alerts(stock_items: Optional[list], today: Optional[_dt.date]) -> dict:
    if stock_items is None and today is None:
        return stats.stock_alerts_summary()
    items = [i for i in (stock_items if stock_items is not None else stock.load_stock()) if isinstance(i, dict)]
    ref_day = today or _dt.date.today()
    expired = expiring = low = 0
    for item in items:
        expiry = stock._parse_date(str(item.get("expiry_date") or ""))
        if expiry is not None:
            days_left = (expiry - ref_day).days
            if days_left < 0:
                expired += 1
            elif days_left <= stock.DEFAULT_WARNING_DAYS:
                expiring += 1
        min_qty = stock._whole(item.get("min_quantity"))
        qty = stock._whole(item.get("quantity"))
        if min_qty > 0 and qty <= min_qty:
            low += 1
    return {
        "expired_count": expired,
        "expiring_soon_count": expiring,
        "low_stock_count": low,
        "total_stock_items": len(items),
    }


def day_summary(target_date: Optional[str] = None, records: Optional[list] = None,
                stock_items: Optional[list] = None, today: Optional[_dt.date] = None) -> dict:
    """Raporda basılacak sayılar (PDF'ten bağımsız; testlerde doğrudan denetlenir)."""
    day = parse_day(target_date, today)
    day_str = day.isoformat()
    records = records if records is not None else history.load_history()
    day_records = [
        r for r in records
        if isinstance(r, dict) and isinstance(r.get("timestamp"), str) and r["timestamp"][:10] == day_str
    ]
    priced = stats.has_prices(day_records)
    return {
        "day": day,
        "label_count": len(day_records),
        "patient_count": stats.patient_count(day_str, day_records),
        "has_prices": priced,
        "turnover": stats.daily_turnover(day=day_str, records=day_records) if priced else None,
        "top_drugs": stats.top_drugs(limit=5, records=day_records),
        "top_staff": stats.top_staff(limit=5, records=day_records),
        "stock_alerts": _stock_alerts(stock_items, today),
        "attention": stats.attention_items(MAX_ATTENTION_ROWS, items=stock_items, today=today),
    }


def build_z_report_pdf(filename: str, profile: dict, target_date: Optional[str] = None) -> str:
    """Gün sonu özeti PDF'i oluşturur."""
    _register_fonts()
    profile = profile if isinstance(profile, dict) else {}
    pharmacy_name = str(profile.get("name") or "ECZANEM")
    phone = str(profile.get("phone") or "")
    now = _dt.datetime.now()
    data = day_summary(target_date, today=now.date())
    day = data["day"]

    target = Path(filename)
    parent = target.parent if str(target.parent) else Path(".")
    fd, tmp_path = tempfile.mkstemp(dir=str(parent), prefix=f".{target.name}.", suffix=".tmp")
    os.close(fd)
    try:
        c = canvas.Canvas(tmp_path, pagesize=A4)
        w, h = A4
        left, right = 20 * mm, w - 20 * mm

        # Üst bant
        c.setFillColorRGB(0.06, 0.12, 0.25)
        c.rect(0, h - 32 * mm, w, 32 * mm, fill=1, stroke=0)
        c.setFillColorRGB(1, 1, 1)
        c.setFont(FONT_BOLD, 18)
        c.drawString(left, h - 16 * mm, fit_text(tr_upper(pharmacy_name), FONT_BOLD, 18, w - 110 * mm))
        c.setFont(FONT_REGULAR, 10)
        sub = "GÜN SONU ÖZETİ" if not phone else f"Tel: {phone}   |   GÜN SONU ÖZETİ"
        c.drawString(left, h - 24 * mm, fit_text(sub, FONT_REGULAR, 10, w - 110 * mm))
        c.drawRightString(right, h - 16 * mm, f"Gün: {day.strftime('%d.%m.%Y')}")
        c.drawRightString(right, h - 24 * mm, f"Hazırlandı: {now.strftime('%d.%m.%Y %H:%M')}")

        # Özet kartları
        y = h - 48 * mm
        gap = 3 * mm
        card_w = (w - 40 * mm - 2 * gap) / 3
        card_h = 24 * mm
        alerts = data["stock_alerts"]
        if data["has_prices"]:
            middle = ("GÜNLÜK CİRO (kayıtlı fiyatlardan)", f"{money(data['turnover'])} TL")
        else:
            middle = ("HASTA SAYISI", f"{data['patient_count']} kişi")
        cards = [
            ("BASILAN ETİKET", f"{data['label_count']} adet", (0.95, 0.97, 1.0), (0.1, 0.3, 0.7)),
            (middle[0], middle[1], (0.93, 0.98, 0.94), (0.05, 0.5, 0.2)),
            ("SKT GEÇEN / DÜŞÜK STOK", f"{alerts['expired_count']} / {alerts['low_stock_count']}", (1.0, 0.95, 0.95), (0.7, 0.1, 0.1)),
        ]
        for index, (title, value, bg, fg) in enumerate(cards):
            x = left + index * (card_w + gap)
            c.setFillColorRGB(*bg)
            c.roundRect(x, y - card_h, card_w, card_h, 3 * mm, fill=1, stroke=0)
            c.setFillColorRGB(*fg)
            c.setFont(FONT_BOLD, 8)
            c.drawString(x + 5 * mm, y - 8 * mm, fit_text(title, FONT_BOLD, 8, card_w - 10 * mm))
            c.setFont(FONT_BOLD, 15)
            c.drawString(x + 5 * mm, y - 18 * mm, fit_text(value, FONT_BOLD, 15, card_w - 10 * mm))

        def section(title: str, top: float) -> float:
            c.setFillColorRGB(0.1, 0.15, 0.25)
            c.setFont(FONT_BOLD, 12)
            c.drawString(left, top, title)
            c.setLineWidth(0.8)
            c.setStrokeColorRGB(0.8, 0.85, 0.9)
            c.line(left, top - 4 * mm, right, top - 4 * mm)
            return top - 12 * mm

        def row(text: str, value: str, top: float, color=(0.1, 0.1, 0.1)) -> float:
            c.setFillColorRGB(*color)
            c.setFont(FONT_BOLD, 9.5)
            value_w = pdfmetrics.stringWidth(value, FONT_BOLD, 9.5)
            c.drawRightString(right - 5 * mm, top, value)
            c.setFont(FONT_REGULAR, 9.5)
            c.drawString(left + 5 * mm, top, fit_text(text, FONT_REGULAR, 9.5, right - left - 16 * mm - value_w))
            return top - 6 * mm

        def empty(text: str, top: float) -> float:
            c.setFont(FONT_REGULAR, 9)
            c.setFillColorRGB(0.5, 0.5, 0.5)
            c.drawString(left + 5 * mm, top, text)
            return top - 8 * mm

        y = section("En çok verilen ilaçlar", y - 38 * mm)
        if not data["top_drugs"]:
            y = empty("Bu gün için etiket kaydı yok.", y)
        for index, (drug, count) in enumerate(data["top_drugs"], 1):
            y = row(f"{index}. {drug}", f"{count} adet", y)

        y = section("Personel dağılımı", y - 6 * mm)
        if not data["top_staff"]:
            y = empty("Personel adı girilmiş kayıt yok.", y)
        for staff_name, count in data["top_staff"]:
            y = row(f"• {staff_name}", f"{count} etiket", y)

        y = section("Dikkat gerektiren stoklar", y - 6 * mm)
        if not data["attention"]:
            y = empty("SKT'si geçen, yaklaşan ya da azalan stok yok.", y)
        for item in data["attention"]:
            color = (0.7, 0.1, 0.1) if item["kind"] == "expired" else (0.1, 0.1, 0.1)
            y = row(f"• {item['name']}", item["detail"], y, color)

        # İmza kutusu
        y_sign = 50 * mm
        c.setFillColorRGB(0.98, 0.98, 0.98)
        c.roundRect(left, y_sign - 30 * mm, w - 40 * mm, 32 * mm, 3 * mm, fill=1, stroke=0)
        c.setFillColorRGB(0.1, 0.1, 0.1)
        c.setFont(FONT_BOLD, 9.5)
        c.drawString(left + 10 * mm, y_sign - 8 * mm, "Eczacı imzası:")
        c.drawString(w - 95 * mm, y_sign - 8 * mm, "Kaşe:")
        c.setLineWidth(0.5)
        c.setStrokeColorRGB(0.5, 0.5, 0.5)
        c.setDash(2, 2)
        c.rect(w - 95 * mm, y_sign - 26 * mm, 65 * mm, 14 * mm, fill=0, stroke=1)
        c.setDash()

        c.setFont(FONT_REGULAR, 8)
        c.setFillColorRGB(0.5, 0.5, 0.5)
        c.drawCentredString(w / 2, 14 * mm, "Bu özet etiket kayıtlarından üretilir; yazarkasa Z raporu ya da mali belge değildir.")

        c.save()
        os.replace(tmp_path, target)
    except BaseException:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise
    return filename
