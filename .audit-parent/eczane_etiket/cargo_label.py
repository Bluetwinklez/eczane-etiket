"""Kargo gönderi etiketi (10x15 cm termal ya da A4'e tek etiket) üretir.

Eczaneden hastaya ya da başka eczaneye gönderilen paketin üstüne yapıştırılır:
gönderen, alıcı (ad, adres, il/ilçe, telefon), gönderi no (Code 128 barkod),
paket sayısı ve "Soğuk zincir" / "Kırılır" uyarıları. Kargo firmasının kendi
barkodunun yerine geçmez; firma sistemine bağlanmaz.
"""

import datetime as _dt
import re
import uuid
from typing import Optional

from reportlab.graphics.barcode import code128
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas

from . import receipt_pdf
from .metin import tr_upper
from .paths import ensure_data_dir
from .jsonutil import read_json, write_json

BOYUTLAR = {"10x15": (100 * mm, 150 * mm), "a4": A4}
_GONDEREN_DOSYA = "kargo_gonderen.json"


class KargoHatasi(ValueError):
    """Eksik ya da hatalı kargo bilgisi."""


def telefon_duzelt(metin: str) -> str:
    """Türk telefon numarasını '0 5XX XXX XX XX' biçimine getirir; tanınmazsa olduğu gibi bırakır."""
    rakam = re.sub(r"\D", "", str(metin or ""))
    if rakam.startswith("90") and len(rakam) == 12:
        rakam = rakam[2:]
    if len(rakam) == 10:
        rakam = "0" + rakam
    if len(rakam) == 11 and rakam.startswith("0"):
        return f"{rakam[0]} {rakam[1:4]} {rakam[4:7]} {rakam[7:9]} {rakam[9:]}"
    return str(metin or "").strip()


def gonderi_no_uret(simdi: Optional[_dt.datetime] = None) -> str:
    simdi = simdi or _dt.datetime.now()
    return f"KG{simdi.strftime('%y%m%d')}{uuid.uuid4().hex[:6].upper()}"


def bilgileri_dogrula(gonderen: dict, alici: dict, paket: int, gonderi_no: str) -> dict:
    """Zorunlu alanları denetler, metinleri temizler. Hata varsa KargoHatasi verir."""
    def temiz(d, alan, sinir):
        return re.sub(r"\s+", " ", str((d or {}).get(alan) or "")).strip()[:sinir]

    g = {"ad": temiz(gonderen, "ad", 60), "adres": temiz(gonderen, "adres", 200), "telefon": telefon_duzelt(temiz(gonderen, "telefon", 30))}
    a = {
        "ad": temiz(alici, "ad", 60),
        "adres": temiz(alici, "adres", 250),
        "ilce": temiz(alici, "ilce", 40),
        "il": temiz(alici, "il", 40),
        "telefon": telefon_duzelt(temiz(alici, "telefon", 30)),
    }
    eksik = [ad for ad, deger in (("Gönderen adı", g["ad"]), ("Alıcı adı", a["ad"]), ("Alıcı adresi", a["adres"]), ("Alıcı ili", a["il"])) if not deger]
    if eksik:
        raise KargoHatasi("Eksik bilgi: " + ", ".join(eksik))
    try:
        paket = int(paket)
    except (TypeError, ValueError):
        raise KargoHatasi("Paket sayısı geçersiz") from None
    if not 1 <= paket <= 99:
        raise KargoHatasi("Paket sayısı 1 ile 99 arasında olmalı")
    gonderi_no = str(gonderi_no or "").strip().upper()
    if not re.fullmatch(r"[A-Z0-9-]{4,30}", gonderi_no):
        raise KargoHatasi("Gönderi no 4-30 karakter olmalı (harf, rakam, tire)")
    return {"gonderen": g, "alici": a, "paket": paket, "gonderi_no": gonderi_no}


def build_cargo_label_pdf(
    filename: str,
    gonderen: dict,
    alici: dict,
    paket: int = 1,
    gonderi_no: str = "",
    boyut: str = "10x15",
    soguk_zincir: bool = False,
    kirilir: bool = False,
    notlar: str = "",
) -> str:
    """Kargo etiketi PDF'i yazar. Paket sayısı kadar sayfa basılır (1/3, 2/3, 3/3)."""
    receipt_pdf._register_fonts()
    if boyut not in BOYUTLAR:
        raise KargoHatasi("Etiket boyutu geçersiz")
    v = bilgileri_dogrula(gonderen, alici, paket, gonderi_no or gonderi_no_uret())
    notlar = re.sub(r"\s+", " ", str(notlar or "")).strip()[:120]
    sayfa_g, sayfa_y = BOYUTLAR[boyut]
    # A4'te etiket sol üst köşeye 10x15 olarak basılır (kesilip yapıştırılır)
    gen, yuk = BOYUTLAR["10x15"]
    ox = 10 * mm if boyut == "a4" else 0
    oy = sayfa_y - yuk - 10 * mm if boyut == "a4" else 0
    R, B = receipt_pdf.FONT_REGULAR, receipt_pdf.FONT_BOLD
    kenar = 5 * mm
    icg = gen - 2 * kenar
    tarih = _dt.datetime.now().strftime("%d.%m.%Y")

    def ciz(yol: str) -> None:
        c = canvas.Canvas(yol, pagesize=(sayfa_g, sayfa_y))
        c.setTitle(f"Kargo etiketi {v['gonderi_no']}")
        for sira in range(1, v["paket"] + 1):
            if boyut == "a4":
                c.setDash(2, 2)
                c.rect(ox, oy, gen, yuk)
                c.setDash()
            x0, y = ox + kenar, oy + yuk - kenar
            # Gönderen
            c.setFont(R, 7)
            c.drawString(x0, y - 7, "GÖNDEREN")
            c.setFont(B, 9)
            c.drawString(x0, y - 17, receipt_pdf.fit_text(v["gonderen"]["ad"], B, 9, icg))
            c.setFont(R, 8)
            yy = y - 27
            for satir in receipt_pdf.wrap_text(v["gonderen"]["adres"], R, 8, icg, max_lines=2):
                c.drawString(x0, yy, satir)
                yy -= 9
            if v["gonderen"]["telefon"]:
                c.drawString(x0, yy, "Tel: " + v["gonderen"]["telefon"])
                yy -= 9
            c.setLineWidth(1)
            c.line(ox + kenar, yy - 2, ox + gen - kenar, yy - 2)
            # Alıcı
            yy -= 12
            c.setFont(R, 8)
            c.drawString(x0, yy, "ALICI")
            yy -= 16
            c.setFont(B, 15)
            c.drawString(x0, yy, receipt_pdf.fit_text(tr_upper(v["alici"]["ad"]), B, 15, icg))
            yy -= 15
            c.setFont(R, 11)
            for satir in receipt_pdf.wrap_text(v["alici"]["adres"], R, 11, icg, max_lines=4):
                c.drawString(x0, yy, satir)
                yy -= 13
            yer = " / ".join(p for p in (tr_upper(v["alici"]["ilce"]), tr_upper(v["alici"]["il"])) if p)
            c.setFont(B, 14)
            c.drawString(x0, yy - 3, receipt_pdf.fit_text(yer, B, 14, icg))
            yy -= 19
            if v["alici"]["telefon"]:
                c.setFont(B, 11)
                c.drawString(x0, yy, "Tel: " + v["alici"]["telefon"])
                yy -= 13
            # Uyarılar
            uyarilar = [m for m, var in (("SOĞUK ZİNCİR  +2 / +8 °C", soguk_zincir), ("KIRILIR - DİKKAT", kirilir)) if var]
            for u in uyarilar:
                c.setFillGray(0)
                c.rect(x0, yy - 14, icg, 15, fill=1, stroke=0)
                c.setFillGray(1)
                c.setFont(B, 11)
                c.drawCentredString(ox + gen / 2, yy - 10, u)
                c.setFillGray(0)
                yy -= 18
            if notlar:
                c.setFont(R, 8)
                for satir in receipt_pdf.wrap_text(notlar, R, 8, icg, max_lines=2):
                    c.drawString(x0, yy - 4, satir)
                    yy -= 9
            # Alt: barkod, gönderi no, paket sırası, tarih
            bk = code128.Code128(v["gonderi_no"], barHeight=16 * mm, barWidth=0.38 * mm, humanReadable=False)
            bx = ox + (gen - bk.width) / 2
            bk.drawOn(c, max(ox + kenar, bx), oy + 17 * mm)
            c.setFont(B, 11)
            c.drawCentredString(ox + gen / 2, oy + 12 * mm, v["gonderi_no"])
            c.setFont(R, 9)
            c.drawString(x0, oy + kenar + 1, tarih)
            c.setFont(B, 12)
            c.drawRightString(ox + gen - kenar, oy + kenar + 1, f"Paket {sira}/{v['paket']}")
            c.showPage()
        c.save()

    return receipt_pdf._write_pdf_atomic(filename, ciz)


def gonderen_oku() -> dict:
    """Son kullanılan gönderen adresi (eczane profili adres tutmadığı için ayrı saklanır)."""
    veri = read_json(ensure_data_dir() / _GONDEREN_DOSYA, {})
    return veri if isinstance(veri, dict) else {}


def gonderen_kaydet(gonderen: dict) -> None:
    write_json(ensure_data_dir() / _GONDEREN_DOSYA, {k: str(gonderen.get(k) or "")[:200] for k in ("ad", "adres", "telefon")})
