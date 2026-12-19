"""Kargo etiketi: telefon biçimi, zorunlu alan denetimi, PDF (paket sayısı kadar sayfa) ve gönderen hafızası."""

import re

import pytest

from eczane_etiket import cargo_label as K

GONDEREN = {"ad": "Deneme Eczanesi", "adres": "Atatürk Cad. No:1 Merkez", "telefon": "+90 (312) 555 11 22"}
ALICI = {"ad": "Ayşe Yılmaz", "adres": "Çiçek Sok. No:5 D:3", "ilce": "Çankaya", "il": "Ankara", "telefon": "5321234567"}


def test_telefon_duzelt():
    assert K.telefon_duzelt("5321234567") == "0 532 123 45 67"
    assert K.telefon_duzelt("+90 (312) 555 11 22") == "0 312 555 11 22"
    assert K.telefon_duzelt("0532-123-45-67") == "0 532 123 45 67"
    assert K.telefon_duzelt("123") == "123"
    assert K.telefon_duzelt(None) == ""


def test_dogrulama_eksik_ve_hatali_alanlar():
    with pytest.raises(K.KargoHatasi, match="Alıcı adresi"):
        K.bilgileri_dogrula(GONDEREN, {**ALICI, "adres": "  "}, 1, "KG1234")
    with pytest.raises(K.KargoHatasi, match="Paket"):
        K.bilgileri_dogrula(GONDEREN, ALICI, 0, "KG1234")
    with pytest.raises(K.KargoHatasi, match="Paket"):
        K.bilgileri_dogrula(GONDEREN, ALICI, "x", "KG1234")
    with pytest.raises(K.KargoHatasi, match="Gönderi no"):
        K.bilgileri_dogrula(GONDEREN, ALICI, 1, "Ş!")
    v = K.bilgileri_dogrula(GONDEREN, {**ALICI, "ad": "  Ayşe   Yılmaz "}, "2", "kg-12ab")
    assert v["alici"]["ad"] == "Ayşe Yılmaz"
    assert v["paket"] == 2
    assert v["gonderi_no"] == "KG-12AB"
    assert v["gonderen"]["telefon"] == "0 312 555 11 22"


def test_gonderi_no_uret_bicimi():
    assert re.fullmatch(r"KG\d{6}[0-9A-F]{6}", K.gonderi_no_uret())


@pytest.mark.parametrize("boyut", ["10x15", "a4"])
def test_pdf_paket_sayisi_kadar_sayfa(tmp_path, boyut):
    yol = tmp_path / f"kargo-{boyut}.pdf"
    K.build_cargo_label_pdf(str(yol), GONDEREN, ALICI, paket=3, gonderi_no="KG-TEST-1", boyut=boyut, soguk_zincir=True, kirilir=True, notlar="Kapıya bırakmayın")
    veri = yol.read_bytes()
    assert veri.startswith(b"%PDF")
    assert len(re.findall(rb"/Type /Page\b", veri)) == 3
    # Yarım dosya kalmaz
    assert not list(tmp_path.glob(".*.tmp"))


def test_pdf_hatali_bilgide_dosya_yazilmaz(tmp_path):
    yol = tmp_path / "yok.pdf"
    with pytest.raises(K.KargoHatasi):
        K.build_cargo_label_pdf(str(yol), GONDEREN, {**ALICI, "il": ""})
    with pytest.raises(K.KargoHatasi):
        K.build_cargo_label_pdf(str(yol), GONDEREN, ALICI, boyut="a5")
    assert not yol.exists()


def test_gonderen_hafizasi():
    K.gonderen_kaydet({"ad": "Eczane X", "adres": "Adres 1", "telefon": "0 312 000 00 00", "fazla": "atılır"})
    assert K.gonderen_oku() == {"ad": "Eczane X", "adres": "Adres 1", "telefon": "0 312 000 00 00"}
