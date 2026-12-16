"""Elle değiştirilmiş, yarım kalmış ya da beklenmeyen biçimdeki JSON dosyaları programı çökertmemeli.

Özellikle profiles.json bozuksa program açılışta profili okuyamadığı için hiç açılmıyordu.
"""

import json

import pytest

from eczane_etiket import data, drug_api, profiles, staff


def yaz(yol, icerik):
    yol.write_text(icerik if isinstance(icerik, str) else json.dumps(icerik), encoding="utf-8")


@pytest.mark.parametrize("icerik", ['"metin"', "[1, 2]", {"profiles": "x"}, {"profiles": [1, "a", None]}, "{bozuk json"])
def test_bozuk_profiles_dosyasi_programi_durdurmaz(tmp_path, monkeypatch, icerik):
    dosya = tmp_path / "profiles.json"
    monkeypatch.setattr(profiles, "PROFILES_FILE", dosya)
    yaz(dosya, icerik)
    aktif = profiles.get_active_profile()
    assert aktif["name"] == "Eczanem"
    assert isinstance(profiles.load_profiles(), list)
    # Kullanılamayan dosyanın kopyası saklanır (JSON olarak okunamayan dosya için okuma zaten varsayılana döner)
    if icerik != "{bozuk json":
        assert (tmp_path / "profiles.json.bozuk").exists()


def test_profil_kayitlari_tek_tek_duzeltilir(tmp_path, monkeypatch):
    dosya = tmp_path / "profiles.json"
    monkeypatch.setattr(profiles, "PROFILES_FILE", dosya)
    yaz(dosya, {"active_id": 5, "profiles": [7, {"name": "kimliksiz"},
        {"id": "a", "name": "Şifa", "pin_hash": 123, "qr_enabled": "evet", "label_template": "yok", "fazla": 1}]})
    p = profiles.get_active_profile()
    assert p["id"] == "a" and p["name"] == "Şifa"
    assert p["pin_hash"] is None, "yanlış türdeki PIN özeti yok sayılır (verify_pin çökmesin)"
    assert profiles.verify_pin(p, "1234") is True
    assert p["qr_enabled"] is False and p["label_template"] == profiles.DEFAULT_LABEL_TEMPLATE
    assert "fazla" not in p
    assert (tmp_path / "profiles.json.bozuk").exists()


def test_eski_surumden_kalan_eksik_alanli_profil_bozuk_sayilmaz(tmp_path, monkeypatch):
    dosya = tmp_path / "profiles.json"
    monkeypatch.setattr(profiles, "PROFILES_FILE", dosya)
    yaz(dosya, {"active_id": "x", "profiles": [{"id": "x", "name": "Deva"}]})
    p = profiles.get_active_profile()
    assert p["name"] == "Deva" and p["theme"] == profiles.DEFAULT_PROFILE_THEME
    assert not (tmp_path / "profiles.json.bozuk").exists()


@pytest.mark.parametrize("icerik", [{"a": 1}, '"ali"', [1, None, "  Ayşe ", "Ayşe", ""]])
def test_personel_listesi_bozuksa_ekleme_calisir(tmp_path, monkeypatch, icerik):
    dosya = tmp_path / "staff.json"
    monkeypatch.setattr(staff, "STAFF_FILE", dosya)
    yaz(dosya, icerik)
    staff.add_staff("Mehmet")
    liste = staff.load_staff()
    assert "Mehmet" in liste
    assert all(isinstance(ad, str) and ad for ad in liste)
    assert len(liste) == len(set(liste))


@pytest.mark.parametrize("icerik", ['"tablet"', "[1]", {"tablet": "x"}])
def test_bozuk_sablon_dosyasi_varsayilan_sablonlara_doner(tmp_path, monkeypatch, icerik):
    dosya = tmp_path / "templates.json"
    monkeypatch.setattr(data, "TEMPLATES_FILE", dosya)
    yaz(dosya, icerik)
    assert data.get_instruction_templates("tablet") == data.INSTRUCTION_TEMPLATES_BY_FORM["tablet"]


@pytest.mark.parametrize("icerik", ["[1, 2]", '"x"', {"bilinmeyen": 1, "base_url": 5, "api_key": "k"}])
def test_bozuk_api_ayari_varsayilana_doner(tmp_path, monkeypatch, icerik):
    dosya = tmp_path / "api_config.json"
    monkeypatch.setattr(drug_api, "API_CONFIG_FILE", dosya)
    yaz(dosya, icerik)
    ayar = drug_api.load_api_config()
    assert isinstance(ayar, drug_api.ApiConfig)
    assert ayar.base_url == ""
    if isinstance(icerik, dict):
        assert ayar.api_key == "k", "doğru türdeki alan korunur"


@pytest.mark.parametrize("icerik", [{"a": 1}, [1, "x", {"name": "PAROL"}]])
def test_bozuk_ilac_listesinde_kullanim_sayaci_cokmez(tmp_path, monkeypatch, icerik):
    dosya = tmp_path / "drugs.json"
    monkeypatch.setattr(data, "DRUGS_FILE", dosya)
    yaz(dosya, icerik)
    data.bump_use_count("PAROL")
    assert isinstance(data.load_drug_list(), list)


def test_gecmiste_yanlis_turde_alan_pano_ve_gun_sonunu_cokertmez(tmp_path, monkeypatch):
    from eczane_etiket import history, stats, z_report

    dosya = tmp_path / "history.json"
    monkeypatch.setattr(history, "HISTORY_FILE", dosya)
    yaz(dosya, [
        {"timestamp": "2026-12-08T10:00:00", "patient_name": ["Ali"], "drug_name": {"a": 1}, "staff_name": 7, "warning_tags": "x"},
        {"timestamp": "2026-12-08T11:00:00", "patient_name": 5, "drug_name": ["PAROL"], "print_barcode": "evet"},
        {"timestamp": "2026-12-08T12:00:00", "patient_name": "Ayşe", "drug_name": "PAROL", "warning_tags": ["Gebelik", 3]},
    ])
    gruplar = history.group_by_patient()
    assert "Ayşe" in gruplar and "5" in gruplar
    assert history.get_recent_patients() == ["Ayşe", "5"]
    kayitlar = history.load_history()
    assert kayitlar[0]["warning_tags"] == ["Gebelik"]
    assert kayitlar[1]["print_barcode"] is False and kayitlar[1]["drug_name"] is None
    assert kayitlar[2]["staff_name"] == "7" and kayitlar[2]["warning_tags"] == []
    # Pano ve gün sonu özeti geçmişi okur
    stats.summary()
    assert stats.top_drugs() == [("PAROL", 1)], "liste ya da sözlük olan ilaç adı sayılmaz"
    z_report.day_summary()
