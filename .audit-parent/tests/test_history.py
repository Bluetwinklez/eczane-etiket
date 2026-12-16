import json
from concurrent.futures import ThreadPoolExecutor

import pytest

from eczane_etiket import history, jsonutil


def test_log_and_load_history(tmp_path, monkeypatch):
    monkeypatch.setattr(history, "HISTORY_FILE", tmp_path / "history.json")

    history.log_label({"patient_name": "Ahmet Yılmaz", "drug_name": "PAROL 500MG", "instructions": "Günde 3x1"})
    history.log_label({"patient_name": "Ayşe Demir", "drug_name": "MAJEZIK 100MG", "instructions": "Günde 2x1"})

    records = history.load_history()
    assert len(records) == 2
    # En son eklenen en üstte olmalı (ters kronolojik sıralama).
    assert records[0]["drug_name"] == "MAJEZIK 100MG"
    assert "timestamp" in records[0]


def test_search_by_patient(tmp_path, monkeypatch):
    monkeypatch.setattr(history, "HISTORY_FILE", tmp_path / "history.json")

    history.log_label({"patient_name": "Ahmet Yılmaz", "drug_name": "PAROL 500MG"})
    history.log_label({"patient_name": "Ayşe Demir", "drug_name": "MAJEZIK 100MG"})

    results = history.search_by_patient("ahmet")
    assert len(results) == 1
    assert results[0]["drug_name"] == "PAROL 500MG"


def test_export_history_csv(tmp_path, monkeypatch):
    monkeypatch.setattr(history, "HISTORY_FILE", tmp_path / "history.json")
    history.log_label({
        "patient_name": "Ahmet Yılmaz",
        "drug_name": "PAROL 500MG",
        "instructions": "Günde 3x1",
        "refill_date": "20.10.2026",
    })

    csv_path = tmp_path / "export.csv"
    history.export_history_csv(str(csv_path))

    assert csv_path.exists()
    content = csv_path.read_text(encoding="utf-8-sig")
    assert "PAROL 500MG" in content
    assert "Ahmet Yılmaz" in content
    assert "refill_date" in content
    assert "20.10.2026" in content


@pytest.mark.parametrize("bozuk", [b"{yarim", b"\xff\xfe", b'{"records": []}'])
def test_bozuk_gecmis_ilk_okumada_yedeklenir(tmp_path, monkeypatch, bozuk):
    etkin = tmp_path / "history.json"
    monkeypatch.setattr(history, "HISTORY_FILE", etkin)
    etkin.write_bytes(bozuk)
    assert history.load_history() == []
    assert (tmp_path / "history.json.bozuk").read_bytes() == bozuk
    history.log_label({"patient_name": "Yeni"})
    etkin.write_bytes(b"ikinci bozulma")
    assert history.load_history() == []
    assert (tmp_path / "history.json.bozuk.1").read_bytes() == b"ikinci bozulma"
    history.log_label({"patient_name": "Son"})
    assert [r["patient_name"] for r in history.load_history()] == ["Son"]


def test_yillik_arsiv_kayitlari_ve_tekrarlari_korur(tmp_path, monkeypatch):
    etkin = tmp_path / "history.json"
    monkeypatch.setattr(history, "HISTORY_FILE", etkin)
    monkeypatch.setattr(history, "MAX_RECORDS", 2, raising=False)
    eski = [
        {"timestamp": "2023-12-30T19:00:00", "patient_name": "IŞIK"},
        {"timestamp": "2024-01-01T19:00:00", "patient_name": "İPEK"},
        {"timestamp": "2024-01-01T19:00:00", "patient_name": "İPEK"},
    ]
    etkin.write_text(json.dumps(eski), encoding="utf-8")
    history.log_label({"patient_name": "Yeni A"})
    history.log_label({"patient_name": "Yeni B"})

    assert len(json.loads(etkin.read_text(encoding="utf-8"))) == 2
    for yil, beklenen in [(2023, eski[:1]), (2024, eski[1:])]:
        arsiv = tmp_path / f"history-{yil}.json"
        assert json.loads(arsiv.read_text(encoding="utf-8")) == beklenen
    assert len(history.load_history()) == 5
    assert len(history.load_history(date_to="2024-01-01")) == 3
    assert len(history.load_history(include_archived=False)) == 2
    assert len(history.search_by_patient("ipek")) == 2
    assert history.search_by_patient("ışık")[0]["patient_name"] == "IŞIK"
    csv_yolu = tmp_path / "gecmis.csv"
    history.export_history_csv(str(csv_yolu))
    assert csv_yolu.read_text(encoding="utf-8-sig").count("İPEK") == 2


@pytest.mark.parametrize("arsivleme", [False, True])
def test_atomik_degistirme_kesintisinde_eski_dosya_saglam(tmp_path, monkeypatch, arsivleme):
    etkin = tmp_path / "history.json"
    monkeypatch.setattr(history, "HISTORY_FILE", etkin)
    monkeypatch.setattr(history, "MAX_RECORDS", 1 if arsivleme else 4, raising=False)
    history.log_label({"patient_name": "Önceki"})
    onceki = etkin.read_bytes()
    degistir = jsonutil.os.replace

    def kesinti(kaynak, hedef):
        if hedef == etkin:
            raise OSError("yazma kesildi")
        return degistir(kaynak, hedef)

    with monkeypatch.context() as kes:
        kes.setattr(jsonutil.os, "replace", kesinti)
        with pytest.raises(OSError, match="yazma kesildi"):
            history.log_label({"patient_name": "Kesinti"})
        assert etkin.read_bytes() == onceki
        assert list(tmp_path.glob("*.tmp")) == []

    history.log_label({"patient_name": "Sonraki"})
    adlar = [r["patient_name"] for r in history.load_history()]
    assert adlar.count("Önceki") == 1
    assert adlar[0] == "Sonraki"
    assert adlar.count("Kesinti") == int(arsivleme)


def test_eszamanli_yazmalar_kayit_kaybetmez(tmp_path, monkeypatch):
    monkeypatch.setattr(history, "HISTORY_FILE", tmp_path / "history.json")
    monkeypatch.setattr(history, "MAX_RECORDS", 3, raising=False)
    kayitlar = [{"patient_name": f"Örnek {i}"} for i in range(12)]
    with ThreadPoolExecutor(max_workers=4) as havuz:
        list(havuz.map(history.log_label, kayitlar))
    adlar = [r["patient_name"] for r in history.load_history()]
    assert sorted(adlar) == sorted(r["patient_name"] for r in kayitlar)
