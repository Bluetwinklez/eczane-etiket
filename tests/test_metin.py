"""Türkçe büyük harf ve arama sadeleştirme testleri."""
import json

import pytest

from eczane_etiket import data, history, label_pdf
from eczane_etiket.metin import tr_fold, tr_upper, turkce_mi


@pytest.mark.parametrize("girdi, beklenen", [
    ("ile", "İLE"),
    ("Günde iki kez", "GÜNDE İKİ KEZ"),  # eskiden etikete "GÜNDE IKI KEZ" basılıyordu
    ("Üst solunum yolu enfeksiyonu", "ÜST SOLUNUM YOLU ENFEKSİYONU"),
    ("ılık su ile", "ILIK SU İLE"),
    ("Şifa Eczanesi", "ŞİFA ECZANESİ"),
    ("3x1", "3X1"),
    ("", ""),
    (None, ""),
])
def test_tr_upper(girdi, beklenen):
    assert tr_upper(girdi) == beklenen


@pytest.mark.parametrize("girdi, beklenen", [
    ("Take 1 tablet twice daily with food", "TAKE 1 TABLET TWICE DAILY WITH FOOD"),
    ("2 mal täglich nach dem Essen einnehmen", "2 MAL TÄGLICH NACH DEM ESSEN EINNEHMEN"),
])
def test_tr_upper_cevrilmis_yaziyi_bozmaz(girdi, beklenen):
    # Etiket dili İngilizce/Almanca seçildiğinde "WİTH", "TÄGLİCH" gibi noktalı İ basılmamalı
    assert not turkce_mi(girdi)
    assert tr_upper(girdi) == beklenen


def test_turkce_mi():
    assert turkce_mi("Günde 2 kez tok karnına")
    assert turkce_mi("gunde 2 kez")  # Türkçe harfsiz yazılmış Türkçe
    assert turkce_mi("PAROL")  # belirsizse Türkçe sayılır
    assert turkce_mi("")


def test_tr_fold_ayni_adi_ayni_anahtara_indirir():
    assert tr_fold("IŞIK") == tr_fold("ışık") == tr_fold("Isik") == tr_fold("İŞİK") == "isik"
    assert tr_fold("  Ayşe   ÖZTÜRK ") == "ayse ozturk"
    assert tr_fold(None) == ""


def test_data_turkish_normalize_buyuk_I():
    # Eskiden "I" -> "ı", "ı" -> "i" çevriliyordu; "IŞIK" ile "ışık" eşleşmiyordu
    assert data.turkish_normalize("IŞIK") == data.turkish_normalize("ışık")
    assert data.turkish_normalize("KLACID") == data.turkish_normalize("klacıd") == data.turkish_normalize("Klacid")


def test_hasta_aramasi_turkce_harfte_bulur(tmp_path, monkeypatch):
    dosya = tmp_path / "history.json"
    monkeypatch.setattr(history, "HISTORY_FILE", dosya)
    dosya.write_text(json.dumps([
        {"patient_name": "IŞIK YILDIZ", "drug_name": "PAROL", "timestamp": "2026-12-01T10:00:00"},
        {"patient_name": "Işık Yıldız", "drug_name": "MAJEZIK", "timestamp": "2026-12-02T10:00:00"},
        {"patient_name": "ALİ ÇELİK", "drug_name": "PAROL", "timestamp": "2026-12-03T10:00:00"},
    ]), encoding="utf-8")
    assert len(history.search_by_patient("ışık")) == 2  # eskiden büyük harfle yazılan bulunmuyordu
    assert len(history.search_by_patient("ISIK YILDIZ")) == 2
    assert len(history.search_by_patient("ali çelik")) == 1
    assert len(history.search_by_patient("ALI CELIK")) == 1
    # Aynı hasta iki yazımla iki ayrı kişi sayılmaz
    assert len(history.get_recent_patients()) == 2


def test_etiket_metni_turkce_buyutulur():
    assert label_pdf._vurgula_doz_zamani(tr_upper("sabah ile akşam")) == "SABAH İLE AKŞAM"
