"""Kurulum sihirbazının görsellerini üretir (buyuk*.bmp, kucuk*.bmp).

Görseller depoda hazır durur; simge ya da renk değişirse bu betik yeniden çalıştırılır:
    python kurulum/sihirbaz/gorsel_uret.py
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

KLASOR = Path(__file__).resolve().parent
KOK = KLASOR.parents[1]
SIMGE = KLASOR.parent / "eczam.ico"
YAZI = KOK / "eczane_etiket" / "fonts"

KOYU = (15, 61, 62)       # koyu yeşil-mavi zemin
ORTA = (24, 94, 92)
ACIK = (226, 242, 238)
VURGU = (255, 196, 61)    # sarı çizgi


def _simge(boyut: int) -> Image.Image:
    ico = Image.open(SIMGE)
    en_buyuk = max(ico.ico.sizes())
    return ico.ico.getimage(en_buyuk).convert("RGBA").resize((boyut, boyut), Image.LANCZOS)


def _yazi(ad: str, boyut: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(str(YAZI / ad), boyut)


def buyuk(olcek: int) -> Image.Image:
    """Karşılama ve bitiş sayfalarının solundaki dikey görsel (164x314)."""
    w, h = 164 * olcek, 314 * olcek
    resim = Image.new("RGB", (w, h), KOYU)
    ciz = ImageDraw.Draw(resim)
    # Alt kısımda yumuşak bir geçiş: satır satır renk karışımı
    for y in range(h):
        oran = max(0.0, (y - h * 0.45) / (h * 0.55))
        renk = tuple(round(KOYU[i] + (ORTA[i] - KOYU[i]) * oran) for i in range(3))
        ciz.line([(0, y), (w, y)], fill=renk)
    simge = _simge(72 * olcek)
    resim.paste(simge, ((w - simge.width) // 2, 46 * olcek), simge)
    baslik = _yazi("DejaVuSans-Bold.ttf", 26 * olcek)
    ciz.text((w // 2, 142 * olcek), "Eczam", font=baslik, fill="white", anchor="mm")
    ciz.rectangle([(w // 2 - 18 * olcek, 162 * olcek), (w // 2 + 18 * olcek, 164 * olcek)], fill=VURGU)
    kucuk_yazi = _yazi("DejaVuSans.ttf", 9 * olcek)
    for sira, satir in enumerate(("Eczane yönetimi", "İlaç etiketi", "İlaç Rehberi")):
        ciz.text((w // 2, (184 + sira * 16) * olcek), satir, font=kucuk_yazi, fill=ACIK, anchor="mm")
    ciz.text((w // 2, h - 18 * olcek), "Kurulum Sihirbazı", font=_yazi("DejaVuSans.ttf", 8 * olcek), fill=(160, 205, 198), anchor="mm")
    return resim


def kucuk(olcek: int) -> Image.Image:
    """Ara sayfaların sağ üstündeki küçük görsel (55x58)."""
    w, h = 55 * olcek, 58 * olcek
    resim = Image.new("RGB", (w, h), "white")
    simge = _simge(44 * olcek)
    resim.paste(simge, ((w - simge.width) // 2, (h - simge.height) // 2), simge)
    return resim


def main() -> None:
    for ad, resim in (("buyuk.bmp", buyuk(1)), ("buyuk-2x.bmp", buyuk(2)), ("kucuk.bmp", kucuk(1)), ("kucuk-2x.bmp", kucuk(2))):
        resim.save(KLASOR / ad, "BMP")
        print(ad, resim.size)


if __name__ == "__main__":
    main()
