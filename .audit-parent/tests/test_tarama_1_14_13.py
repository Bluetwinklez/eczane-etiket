"""1.14.13 tarama testleri: label_pdf, data, history, profiles ve jsonutil."""

import io
import json
import pytest
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas

from eczane_etiket import data, history, jsonutil, label_pdf, profiles


# ----------------------------------------------------------------------
# jsonutil.py: Atomik JSON yazımı
# ----------------------------------------------------------------------
def test_write_json_hata_olursa_eski_dosyayi_ezmez(tmp_path):
    hedef = tmp_path / "veri.json"
    orijinal = {"eczane": "Şifa", "kayitlar": [1, 2, 3]}
    jsonutil.write_json(hedef, orijinal)

    # JSON'a çevrilemeyen nesne yazma sırasında TypeError fırlatmalı
    # ve mevcut geçerli dosyayı bozmamalı / sıfırlamamalı.
    with pytest.raises(TypeError):
        jsonutil.write_json(hedef, {"bozuk": object()})

    assert json.loads(hedef.read_text(encoding="utf-8")) == orijinal


# ----------------------------------------------------------------------
# label_pdf.py: Türkçe ambalaj yineleme ve boşluksuz uzun metin taşması
# ----------------------------------------------------------------------
def test_drug_header_buyuk_ascii_I_ile_ambalaji_yinelemez():
    # DRUGS_SEED'deki "FILM TABLET" büyük ASCII 'I' taşır; extract_package_info
    # "20 Film Tablet" (küçük 'i') üretir. Ambalaj etikete iki kez basılmamalı.
    assert label_pdf.drug_header("ARVELES 25MG 20 FILM TABLET", "20 Film Tablet") == "ARVELES 25MG 20 FILM TABLET"
    assert label_pdf.drug_header("AUGMENTIN BID 1000MG 14 FILM TABLET", "14 Film Tablet") == "AUGMENTIN BID 1000MG 14 FILM TABLET"
    assert label_pdf.drug_header("RENNIE 24 ÇİĞNEME TABLETİ", "24 Cigneme Tableti") == "RENNIE 24 ÇİĞNEME TABLETİ"


def test_bosluksuz_cok_uzun_talimat_ve_uyari_etiketten_tasmaz():
    w, h = 50 * mm, 30 * mm
    c = canvas.Canvas(io.BytesIO(), pagesize=(w, h))
    kayit = []
    asil = c.drawString

    def drawString(x, y, text, *a, **k):
        kayit.append((text, x, x + c.stringWidth(text, c._fontname, c._fontsize), y))
        return asil(x, y, text, *a, **k)

    c.drawString = drawString
    entry = label_pdf.LabelEntry(
        drug_name="PAROL 500MG",
        instructions="AMOKSİSİLİN-KLAVULANİK-ASİT-400MG/57MG-SÜSPANSİYON-12SAAT-ARAYLA-KULLANINIZ",
        detail_note="BAKTERİYEL-ENFEKSİYON-TEDAVİSİ-İÇİN-UZUN-BOŞLUKSUZ-AÇIKLAMA-METNİ",
        storage_note="BUZDOLABINDA-2-8-DERECE-ARASINDA-SAKLAYINIZ-ÇOCUKLARDAN-UZAK-TUTUNUZ",
        lot_number="LOT-2026-1234567890-ABCDEFGHJKLMNPQRST",
        expiry_date="12.2028",
    )
    profile = {"name": "ŞİFA ECZANESİ", "phone": "0212 555 00 00", "label_template": "thermal_50x30"}
    label_pdf._draw_single_label(c, 0, 0, w, h, profile, entry)

    assert kayit
    for metin, sol, sag, alt in kayit:
        assert sol >= -0.5 and sag <= w + 0.5, f"etiketin dışına taşıyor: {metin!r} (sol={sol:.1f}, sag={sag:.1f}, w={w:.1f})"
        assert 0 <= alt <= h, f"dikey taşma: {metin!r}"


# ----------------------------------------------------------------------
# data.py: Türkçe İ ile ambalaj ayıklama, virgüllü doz, bozuk JSON, mükerrer uyarı
# ----------------------------------------------------------------------
def test_extract_package_info_turkce_buyuk_I_ile_calisir():
    assert data.extract_package_info("RENNIE 24 ÇİĞNEME TABLETİ") == "24 Çiğneme Tableti"
    assert data.extract_package_info("ARVELES 25MG 20 FİLM TABLET") == "20 Film Tablet"
    # Birleşen nokta (\u0307) üretilmemeli
    sonuc = data.extract_package_info("ARVELES 25MG 20 FİLM TABLET")
    assert "\u0307" not in sonuc


def test_parse_dose_grid_virgullu_ondalik_dozu_kesre_cevirmez():
    # "1,5" asla "1/5" (beşte bir) olmamalı; "0,5" ise "½" olmalı.
    g1 = data.parse_dose_grid("Günde 2x1,5 Sabah Akşam")
    assert g1["sabah"] == "1,5"
    assert g1["akşam"] == "1,5"

    g2 = data.parse_dose_grid("Günde 2x0,5 Sabah Akşam")
    assert g2["sabah"] == "½"
    assert g2["akşam"] == "½"

    g3 = data.parse_dose_grid("2x1,5")
    assert g3["sabah"] == "1,5"
    assert g3["akşam"] == "1,5"

    g4 = data.parse_dose_grid("2x0,5")
    assert g4["sabah"] == "½"
    assert g4["akşam"] == "½"


def test_load_drug_list_ve_bump_use_count_bozuk_alanlarda_cokmez(tmp_path, monkeypatch):
    drugs_file = tmp_path / "drugs.json"
    monkeypatch.setattr(data, "DRUGS_FILE", drugs_file)
    drugs_file.write_text(
        json.dumps([
            {"name": "PAROL 500MG", "form": "tablet", "use_count": None},
            {"name": "MAJEZİK 100MG", "form": "tablet", "use_count": "3"},
            {"name": None, "form": "tablet", "use_count": "bozuk"},
        ], ensure_ascii=False),
        encoding="utf-8",
    )

    liste = data.load_drug_list()
    assert len(liste) == 3
    assert liste[0]["name"] == "MAJEZİK 100MG"
    assert liste[0]["use_count"] == 3

    # search_drugs None adlı kayıtta çökmemeli
    bulunan = data.search_drugs("parol", liste)
    assert len(bulunan) == 1 and bulunan[0]["name"] == "PAROL 500MG"

    # bump_use_count use_count=None olan kayıtta çökmemeli
    data.bump_use_count("PAROL 500MG")
    guncel = data.find_drug("PAROL 500MG")
    assert guncel is not None and guncel["use_count"] == 1


def test_check_drug_safety_warnings_ayni_ilac_farkli_yazimda_iki_kez_uyarmaz():
    uyarilar = data.check_drug_safety_warnings(
        "PAROL 500MG",
        ["CALPOL ŞURUP", "calpol şurup", "CALPOL  ŞURUP"],
    )
    assert len(uyarilar) == 1


# ----------------------------------------------------------------------
# history.py: Bitiş günü (YYYY-MM-DD) sınırı ve bozuk dosya yedeği
# ----------------------------------------------------------------------
def test_load_history_bitis_gununu_dahil_eder(tmp_path, monkeypatch):
    hist_file = tmp_path / "history.json"
    monkeypatch.setattr(history, "HISTORY_FILE", hist_file)
    hist_file.write_text(
        json.dumps([
            {"patient_name": "Ali", "drug_name": "PAROL", "timestamp": "2026-12-07T10:00:00"},
            {"patient_name": "Veli", "drug_name": "MAJEZİK", "timestamp": "2026-12-08T14:30:00"},
            {"patient_name": "Ayşe", "drug_name": "NEXIUM", "timestamp": "2026-12-09T09:15:00"},
            {"patient_name": "Bozuk", "drug_name": "X", "timestamp": ""},
        ], ensure_ascii=False),
        encoding="utf-8",
    )

    ayni_gun = history.load_history(date_from="2026-12-08", date_to="2026-12-08")
    assert [r["patient_name"] for r in ayni_gun] == ["Veli"]

    sadece_bitis = history.load_history(date_to="2026-12-08")
    assert [r["patient_name"] for r in sadece_bitis] == ["Veli", "Ali"]


def test_log_label_bozuk_gecmis_dosyasini_yedekler(tmp_path, monkeypatch):
    hist_file = tmp_path / "history.json"
    monkeypatch.setattr(history, "HISTORY_FILE", hist_file)
    hist_file.write_text("{bozuk json", encoding="utf-8")

    history.log_label({"patient_name": "Ahmet", "drug_name": "PAROL"})

    yedek = tmp_path / "history.json.bozuk"
    assert yedek.exists()
    assert yedek.read_text(encoding="utf-8") == "{bozuk json"
    assert len(history.load_history()) == 1


# ----------------------------------------------------------------------
# profiles.py: Bozuk JSON yedeği, profil id koruması ve bozuk PIN
# ----------------------------------------------------------------------
def test_profiles_load_state_bozuk_json_dosyasini_yedekler(tmp_path, monkeypatch):
    prof_file = tmp_path / "profiles.json"
    monkeypatch.setattr(profiles, "PROFILES_FILE", prof_file)
    prof_file.write_text("{yarim kalmis json", encoding="utf-8")

    state = profiles.load_state()
    assert len(state["profiles"]) == 1

    yedek = tmp_path / "profiles.json.bozuk"
    assert yedek.exists()
    assert yedek.read_text(encoding="utf-8") == "{yarim kalmis json"


def test_update_profile_id_alanini_ezip_veri_kaybina_yol_acmaz(tmp_path, monkeypatch):
    monkeypatch.setattr(profiles, "PROFILES_FILE", tmp_path / "profiles.json")
    p = profiles.add_profile(name="Şifa Eczanesi", phone="0212 111 22 33")
    profiles.set_active_profile(p["id"])

    guncel = profiles.update_profile(p["id"], id="", name="Merkez Şifa Eczanesi")
    assert guncel is not None
    assert guncel["id"] == p["id"]
    assert guncel["name"] == "Merkez Şifa Eczanesi"

    # Yeniden yüklendiğinde profil silinmemiş ve hâlâ aktif olmalı
    aktif = profiles.get_active_profile()
    assert aktif["id"] == p["id"]
    assert aktif["name"] == "Merkez Şifa Eczanesi"


def test_verify_pin_none_veya_bozuk_pin_hash_ile_cokmez():
    assert profiles.verify_pin({"pin_hash": "pbkdf2_sha256$1$aa$bb"}, None) is False
    assert profiles.verify_pin({"pin_hash": 12345}, "1234") is False
