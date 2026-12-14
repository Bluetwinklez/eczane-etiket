import os
import tempfile

import pytest

from eczane_etiket.label_pdf import LabelEntry, build_label_pdf

SAMPLE_PROFILE = {
    "name": "ABC ECZANESİ",
    "phone": "0262 000 00 00",
    "label_template": "thermal_50x30",
}


def test_build_label_pdf_creates_nonempty_file():
    entry = LabelEntry(
        drug_name="PAROL 500MG 20 TABLET",
        kullanim_amaci_tani="Ağrı ve ateş düşürücü",
        instructions="Günde 3x1 tok karnına yutulacak",
        detail_note="Günde 3 defadan fazla kullanmayınız.",
        patient_name="Ahmet Yılmaz",
        copies=2,
    )
    with tempfile.TemporaryDirectory() as tmp_dir:
        output_path = os.path.join(tmp_dir, "etiket.pdf")
        result = build_label_pdf(SAMPLE_PROFILE, [entry], output_path)
        assert result == output_path
        assert os.path.exists(output_path)
        assert os.path.getsize(output_path) > 0


def test_build_label_pdf_a4_grid_template():
    profile = dict(SAMPLE_PROFILE, label_template="a4_grid_6")
    entries = [
        LabelEntry(drug_name=f"İLAÇ {i}", instructions="Günde 1x1 yutulacak")
        for i in range(8)
    ]
    with tempfile.TemporaryDirectory() as tmp_dir:
        output_path = os.path.join(tmp_dir, "toplu.pdf")
        build_label_pdf(profile, entries, output_path)
        assert os.path.exists(output_path)
        assert os.path.getsize(output_path) > 0


def test_a4_schedule_keeps_long_patient_and_pharmacy_names_inside_margins(tmp_path, monkeypatch):
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.units import mm
    from reportlab.pdfgen.canvas import Canvas
    from eczane_etiket.label_pdf import build_patient_schedule_pdf

    draws = {}
    draw_left = Canvas.drawString
    draw_center = Canvas.drawCentredString

    def track_left(canvas, x, y, text, *args, **kwargs):
        if text.startswith("HASTA:"):
            draws["patient"] = x + canvas.stringWidth(text, canvas._fontname, canvas._fontsize)
        return draw_left(canvas, x, y, text, *args, **kwargs)

    def track_center(canvas, x, y, text, *args, **kwargs):
        if "HASTA İLAÇ KULLANIM ÇİZELGESİ" in text:
            draws["title"] = x + canvas.stringWidth(text, canvas._fontname, canvas._fontsize) / 2
        return draw_center(canvas, x, y, text, *args, **kwargs)

    monkeypatch.setattr(Canvas, "drawString", track_left)
    monkeypatch.setattr(Canvas, "drawCentredString", track_center)
    build_patient_schedule_pdf(
        "Örnek Hasta " * 40, "Örnek Eczane " * 40, "000 000 00 00",
        [LabelEntry(drug_name="Deneme")], tmp_path / "cizelge.pdf",
    )
    assert draws.keys() == {"patient", "title"}
    assert max(draws.values()) <= A4[0] - 15 * mm


def test_build_label_pdf_without_optional_fields():
    entry = LabelEntry(drug_name="BASIT İLAÇ", instructions="Günde 1x1")
    with tempfile.TemporaryDirectory() as tmp_dir:
        output_path = os.path.join(tmp_dir, "basit.pdf")
        build_label_pdf(SAMPLE_PROFILE, [entry], output_path)
        assert os.path.getsize(output_path) > 0


def test_export_label_pdf_keeps_existing_file_when_render_fails(tmp_path, monkeypatch):
    from eczane_etiket import label_pdf

    output_path = tmp_path / "etiket.pdf"
    output_path.write_bytes(b"onceki pdf")
    entry = LabelEntry(drug_name="Deneme")

    def broken_render(profile, entries, path, size_mm):
        from pathlib import Path

        Path(path).write_bytes(b"yarim pdf")
        raise OSError("Disk dolu")

    monkeypatch.setattr(label_pdf, "_build_thermal_pdf", broken_render)
    with pytest.raises(OSError, match="Disk dolu"):
        label_pdf.export_label_pdf(SAMPLE_PROFILE, [entry], output_path)

    assert output_path.read_bytes() == b"onceki pdf"
    assert list(tmp_path.iterdir()) == [output_path]


def test_export_label_pdf_replaces_existing_file_after_success(tmp_path):
    from eczane_etiket.label_pdf import export_label_pdf

    output_path = tmp_path / "etiket.pdf"
    output_path.write_bytes(b"onceki pdf")

    export_label_pdf(SAMPLE_PROFILE, [LabelEntry(drug_name="Deneme")], output_path)

    assert output_path.read_bytes().startswith(b"%PDF-")
    assert list(tmp_path.iterdir()) == [output_path]


def test_build_label_pdf_a4_grid_with_qr_enabled():
    profile = dict(SAMPLE_PROFILE, label_template="a4_grid_6", qr_enabled=True)
    entries = [
        LabelEntry(
            drug_name="PAROL 500MG 20 TABLET",
            kullanim_amaci_tani="Ağrı ve ateş düşürücü",
            instructions="Günde 3x1 tok karnına yutulacak",
        )
    ]
    with tempfile.TemporaryDirectory() as tmp_dir:
        output_path = os.path.join(tmp_dir, "qr.pdf")
        build_label_pdf(profile, entries, output_path)
        assert os.path.exists(output_path)
        assert os.path.getsize(output_path) > 0


def test_thermal_template_ignores_qr_enabled():
    # QR kod yalnızca A4 ızgara şablonunda gösterilir; termal şablonda
    # qr_enabled=True olsa bile hata vermeden, QR olmadan basılabilmeli.
    profile = dict(SAMPLE_PROFILE, qr_enabled=True)
    entry = LabelEntry(drug_name="BASIT İLAÇ", instructions="Günde 1x1")
    with tempfile.TemporaryDirectory() as tmp_dir:
        output_path = os.path.join(tmp_dir, "thermal_qr.pdf")
        build_label_pdf(profile, [entry], output_path)
        assert os.path.getsize(output_path) > 0


def test_build_label_pdf_with_patient_note_and_storage():
    entry = LabelEntry(
        drug_name="PAROL 500MG 20 TABLET",
        instructions="Günde 3x1 tok karnına yutulacak",
        patient_name="Ahmet Yılmaz",
        patient_note="Penisilin alerjisi (çok uzun bir not olsa bile satır taşmamalı ve kesilmeli test testtest)",
        storage_note="25°C altında saklayınız.",
    )
    with tempfile.TemporaryDirectory() as tmp_dir:
        output_path = os.path.join(tmp_dir, "not_test.pdf")
        build_label_pdf(SAMPLE_PROFILE, [entry], output_path)
        assert os.path.getsize(output_path) > 0


def test_build_label_pdf_with_warning_tags_and_barcode():
    entry = LabelEntry(
        drug_name="PAROL 500MG 20 TABLET",
        instructions="Günde 2x1 tok karnına yutulacak",
        warning_tags=["Çalkalayınız", "Uyku Yapabilir"],
        print_barcode=True,
        barcode_value="8699500000001",
    )
    with tempfile.TemporaryDirectory() as tmp_dir:
        output_path = os.path.join(tmp_dir, "warning_barcode.pdf")
        build_label_pdf(SAMPLE_PROFILE, [entry], output_path)
        assert os.path.exists(output_path)
        assert os.path.getsize(output_path) > 0


def test_build_label_pdf_with_dose_grid_and_refill_date():
    from eczane_etiket.label_pdf import get_system_printers, print_pdf

    entry = LabelEntry(
        drug_name="AUGMENTIN 1000MG 14 TABLET",
        package_info="14 Tablet",
        kullanim_amaci_tani="Antibiyotik Tedavisi",
        instructions="Günde 2x1 Sabah Akşam Tok",
        refill_date="15.02.2026",
        dose_grid={"sabah": "1", "öğle": "-", "akşam": "1", "gece": "-"},
        print_dose_grid=True,
    )
    with tempfile.TemporaryDirectory() as tmp_dir:
        output_path = os.path.join(tmp_dir, "grid_refill.pdf")
        build_label_pdf(SAMPLE_PROFILE, [entry], output_path)
        assert os.path.exists(output_path)
        assert os.path.getsize(output_path) > 0


def test_get_system_printers_returns_list():
    from eczane_etiket.label_pdf import get_system_printers
    printers = get_system_printers()
    assert isinstance(printers, list)
    # Hata fırlatmamalı ve liste tipinde dönmeli



def test_drug_header_does_not_repeat_package_already_in_name():
    from eczane_etiket.label_pdf import drug_header

    assert drug_header("AUGMENTIN BID 1000MG 14 TABLET", "14 Tablet") == "AUGMENTIN BID 1000MG 14 TABLET"
    assert drug_header("PAROL 500MG 20 TABLET", "20 tablet") == "PAROL 500MG 20 TABLET"
    assert drug_header("CALPOL ŞURUP", "150 ml") == "CALPOL ŞURUP 150 ml"
    assert drug_header("CALPOL ŞURUP", "150 ml", parens=True) == "CALPOL ŞURUP (150 ml)"
    assert drug_header("İBUCOLD 30 TABLET İLAÇ", "30 TABLET") == "İBUCOLD 30 TABLET İLAÇ", "Türkçe büyük harf"
    assert drug_header("Parol", "") == "Parol"
    assert drug_header("", "20 Tablet") == "20 Tablet"
    assert drug_header(None, None) == ""


def _cizilen_yazilar(entry, boyut_mm):
    """Etiketi çizer ve basılan her yazının (metin, sol, sağ, alt) konumunu döndürür."""
    import io

    from reportlab.lib.units import mm
    from reportlab.pdfgen import canvas

    from eczane_etiket import label_pdf

    w, h = boyut_mm[0] * mm, boyut_mm[1] * mm
    c = canvas.Canvas(io.BytesIO(), pagesize=(w, h))
    kayit = []
    asil = c.drawString

    def drawString(x, y, text, *a, **k):
        kayit.append((text, x, x + c.stringWidth(text, c._fontname, c._fontsize), y))
        return asil(x, y, text, *a, **k)

    c.drawString = drawString
    label_pdf._draw_single_label(c, 0, 0, w, h, SAMPLE_PROFILE, entry)
    return kayit, w, h


def test_uzun_ilac_adi_ve_talimat_etiketin_disina_tasmaz_ve_ust_uste_binmez():
    entry = LabelEntry(
        drug_name="AMOKSİSİLİN KLAVULANİK ASİT SÜSPANSİYON HAZIRLAMAK İÇİN KURU TOZ 400MG/57MG 70ML",
        package_info="70 ml şişe",
        kullanim_amaci_tani="Üst solunum yolu enfeksiyonu, orta kulak iltihabı ve sinüzit tedavisi",
        instructions="Günde 2x1 ölçek (5 ml) tok karnına, 12 saat arayla, 10 gün boyunca aksatmadan kullanınız. "
        "Kullanmadan önce çalkalayınız. Buzdolabında saklayınız. Tedavi bitmeden bırakmayınız.",
        patient_name="Mehmet Abdülkadiroğlu Karahasanoğulları Efendioğlu",
        patient_note="Penisilin alerjisi sorgulandı, daha önce döküntü öyküsü var",
        detail_note="Bakteri kaynaklı enfeksiyonları tedavi etmek için kullanılan bir antibiyotiktir.",
        storage_note="Sulandırıldıktan sonra buzdolabında saklayınız, 7 gün içinde kullanınız.",
        warning_tags=["Çalkalayınız", "Soğuk Zincir"],
        end_date="17.12.2026",
        refill_date="17.12.2026",
    )
    for boyut in ((50, 30), (60, 40), (80, 50)):
        yazilar, w, h = _cizilen_yazilar(entry, boyut)
        assert yazilar
        for metin, sol, sag, alt in yazilar:
            assert sol >= -0.5 and sag <= w + 0.5, f"{boyut}: etiketin dışına taşıyor: {metin!r}"
            assert 0 <= alt <= h, f"{boyut}: {metin!r}"
        # Aynı satıra (aynı yükseklik) basılan iki yazı yatayda çakışmamalı (ad ile tarih gibi)
        for i, (m1, s1, e1, y1) in enumerate(yazilar):
            for m2, s2, e2, y2 in yazilar[i + 1:]:
                if abs(y1 - y2) < 2.0:
                    assert e1 <= s2 + 0.5 or e2 <= s1 + 0.5, f"{boyut}: üst üste: {m1!r} / {m2!r}"
        # Eczane adı alt bantta, talimat ondan yukarıda kalır
        alt_bant = [y for m, _, _, y in yazilar if "ABC ECZANESİ" in m]
        talimat = [y for m, _, _, y in yazilar if "ÖLÇEK" in m or "KULLANINIZ" in m or "…" in m and m.isupper()]
        assert alt_bant and talimat and min(talimat) > max(alt_bant) + 3, f"{boyut}: talimat alt banda taşıyor"


def test_kisa_ilac_adinda_tarih_ayni_satirda_kalir():
    entry = LabelEntry(drug_name="PAROL 500MG 20 TABLET", instructions="Günde 3x1")
    yazilar, w, _h = _cizilen_yazilar(entry, (50, 30))
    ad = next(y for m, _, _, y in yazilar if m.startswith("PAROL"))
    tarih = next((s, e, y) for m, s, e, y in yazilar if m[:2].isdigit() and "." in m[:6])
    assert abs(tarih[2] - ad) < 0.1, "ad ile tarih aynı satırda"
    assert tarih[1] <= w


def _cizimleri_yakala(monkeypatch):
    """PDF'e yazılan metinleri ve doz çizelgesinin yerini toplar (pdftotext gerektirmez, Windows'ta da çalışır)."""
    from reportlab.pdfgen import canvas as rl_canvas

    from eczane_etiket import label_pdf

    yazilar, cizelgeler = [], []
    asil_yaz, asil_orta = rl_canvas.Canvas.drawString, rl_canvas.Canvas.drawCentredString
    asil_cizelge = label_pdf._draw_dose_grid

    def yaz(self, x, y, text, *a, **k):
        yazilar.append((str(text), y))
        return asil_yaz(self, x, y, text, *a, **k)

    def orta(self, x, y, text, *a, **k):
        yazilar.append((str(text), y))
        return asil_orta(self, x, y, text, *a, **k)

    def cizelge(c, x, y, w, h, grid):
        cizelgeler.append((y, h, dict(grid)))
        return asil_cizelge(c, x, y, w, h, grid)

    monkeypatch.setattr(rl_canvas.Canvas, "drawString", yaz)
    monkeypatch.setattr(rl_canvas.Canvas, "drawCentredString", orta)
    monkeypatch.setattr(label_pdf, "_draw_dose_grid", cizelge)
    return yazilar, cizelgeler


def test_doz_cizelgesi_her_termal_boyutta_basilir_alt_bandi_ezmez(monkeypatch, tmp_path):
    from reportlab.lib.units import mm

    for sablon in ("thermal_50x30", "thermal_60x40", "thermal_80x50"):
        yazilar, cizelgeler = _cizimleri_yakala(monkeypatch)
        entry = LabelEntry(
            drug_name="AUGMENTIN BID 1000 MG 14 FILM TABLET",
            kullanim_amaci_tani="Enfeksiyon",
            instructions="Günde 2x1 sabah akşam tok karnına, kür bitene kadar düzenli kullanınız",
            detail_note="Antibiyotik; doktorunuz söylemeden bırakmayınız.",
            patient_name="Ayşe Yılmaz",
            warning_tags=["Tok karnına"],
            print_dose_grid=True,
        )
        profil = dict(SAMPLE_PROFILE, label_template=sablon)
        build_label_pdf(profil, [entry], str(tmp_path / f"{sablon}.pdf"))
        metinler = [t for t, _ in yazilar]
        for bolme in ("SABAH", "ÖĞLE", "AKŞAM", "GECE"):
            assert bolme in metinler, (sablon, bolme)
        assert len(cizelgeler) == 1, sablon
        y, h, grid = cizelgeler[0]
        assert grid["sabah"] == "1" and grid["akşam"] == "1" and grid["öğle"] == "-"
        # Alt bant (eczane adı) çizelgenin altında kalır: bant üstü = 0,75 mm + 3,6 mm + 1,3 pt
        bant_ustu = 1.5 * mm * 0.5 + 3.6 * mm + 1.3
        assert y >= bant_ustu - 0.01, (sablon, y, bant_ustu)
        # Talimat yazısı çizelgenin üstünde kalır (üst üste binmez)
        talimat_y = [yy for t, yy in yazilar if "GÜNDE" in t]
        assert talimat_y and min(talimat_y) >= y + h - 0.01, sablon
        monkeypatch.undo()


def test_doz_cizelgesi_isaretli_degilse_ya_da_bossa_basilmaz(monkeypatch, tmp_path):
    yazilar, cizelgeler = _cizimleri_yakala(monkeypatch)
    build_label_pdf(SAMPLE_PROFILE, [LabelEntry(drug_name="PAROL", instructions="Günde 2x1 sabah akşam")], str(tmp_path / "a.pdf"))
    build_label_pdf(SAMPLE_PROFILE, [LabelEntry(drug_name="KREM", instructions="Gerektiğinde sürünüz", print_dose_grid=True)], str(tmp_path / "b.pdf"))
    assert cizelgeler == []
    assert "SABAH" not in [t for t, _ in yazilar]


def test_sayisiz_talimat_doz_cizelgesine_uydurma_doz_yazmaz():
    from eczane_etiket.data import parse_dose_grid

    assert parse_dose_grid("Gerektiğinde sürünüz") == {"sabah": "-", "öğle": "-", "akşam": "-", "gece": "-"}
    assert parse_dose_grid("1 tablet")["sabah"] == "1"


def test_build_patient_schedule_pdf_multipage_repeats_headers_and_renders_all_rows(monkeypatch, tmp_path):
    from reportlab.pdfgen import canvas as rl_canvas

    from eczane_etiket.label_pdf import build_patient_schedule_pdf

    pages = [[]]
    orig_draw_string = rl_canvas.Canvas.drawString
    orig_draw_centred = rl_canvas.Canvas.drawCentredString
    orig_show_page = rl_canvas.Canvas.showPage

    def capture_draw_string(self, x, y, text, *args, **kwargs):
        pages[-1].append(str(text))
        return orig_draw_string(self, x, y, text, *args, **kwargs)

    def capture_draw_centred(self, x, y, text, *args, **kwargs):
        pages[-1].append(str(text))
        return orig_draw_centred(self, x, y, text, *args, **kwargs)

    def capture_show_page(self, *args, **kwargs):
        pages.append([])
        return orig_show_page(self, *args, **kwargs)

    monkeypatch.setattr(rl_canvas.Canvas, "drawString", capture_draw_string)
    monkeypatch.setattr(rl_canvas.Canvas, "drawCentredString", capture_draw_centred)
    monkeypatch.setattr(rl_canvas.Canvas, "showPage", capture_show_page)

    entries = [
        LabelEntry(
            drug_name=f"TEST İLAÇ {i:02d}",
            instructions="Sabah akşam 1 tablet",
            kullanim_amaci_tani=f"Tanı {i:02d}",
            dose_grid={"sabah": "1", "öğle": "-", "akşam": "1", "gece": "-"},
        )
        for i in range(1, 36)
    ]
    output_path = tmp_path / "cizelge_cok_sayfa.pdf"

    build_patient_schedule_pdf(
        patient_name="Ayşe Yılmaz",
        pharmacy_name=SAMPLE_PROFILE["name"],
        phone=SAMPLE_PROFILE["phone"],
        entries=entries,
        output_path=str(output_path),
    )

    assert output_path.exists() and output_path.stat().st_size > 0
    rendered_pages = [page for page in pages if page]
    assert len(rendered_pages) >= 2

    for page in rendered_pages:
        if any(text.startswith("TEST İLAÇ ") for text in page):
            assert {"SABAH", "ÖĞLE", "AKŞAM", "GECE"} <= set(page)

    all_texts = [text for page in rendered_pages for text in page]
    for entry in entries:
        assert all_texts.count(entry.drug_name) == 1


def test_pdf_ve_logo_kitapliklari_kullanilana_kadar_yuklenmez():
    import subprocess
    import sys

    kod = """
import sys
from eczane_etiket import label_pdf
label_pdf.LabelEntry(drug_name='ORNEK')
assert label_pdf.load_profile_logo({}) is None
assert not any(ad == 'reportlab' or ad.startswith('reportlab.') for ad in sys.modules)
assert not any(ad == 'PIL' or ad.startswith('PIL.') for ad in sys.modules)
from eczane_etiket import main
assert not any(ad == 'reportlab' or ad.startswith('reportlab.') for ad in sys.modules)
assert 'eczane_etiket.receipt_pdf' not in sys.modules
assert 'eczane_etiket.z_report' not in sys.modules
"""
    subprocess.run([sys.executable, "-c", kod], check=True, timeout=10)
