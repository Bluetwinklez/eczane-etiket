"""Yedekleme ve güvenli geri yükleme."""
import json
import zipfile

import pytest

from eczane_etiket import backup, data, paths


@pytest.fixture
def veri(tmp_path, monkeypatch):
    klasor = tmp_path / "veri"
    klasor.mkdir()
    monkeypatch.setattr(paths, "DATA_DIR", klasor)
    monkeypatch.setattr(backup, "BACKUP_FILES", [klasor / n for n in ("profiles.json", "drugs.json", "templates.json", "history.json", "stock.json", "api_config.json", "staff.json")])
    (klasor / "drugs.json").write_text(json.dumps([{"name": "ESKİ İLAÇ"}]), encoding="utf-8")
    (klasor / "history.json").write_text("[]", encoding="utf-8")
    (klasor / "rehber_notlari.json").write_text(json.dumps({"ilac:Parasetamol": "eski not"}), encoding="utf-8")
    return klasor


def _zip(yol, dosyalar):
    with zipfile.ZipFile(yol, "w") as zf:
        for ad, icerik in dosyalar.items():
            zf.writestr(ad, icerik)
    return str(yol)


def test_yedek_rehber_notlarini_ve_ekran_ayarlarini_da_icerir(veri, tmp_path):
    (veri / "ui_settings.json").write_text('{"ui_scale": 115}', encoding="utf-8")
    yol = backup.create_backup(str(tmp_path / "yedek.zip"))
    with zipfile.ZipFile(yol) as zf:
        assert set(zf.namelist()) == {"drugs.json", "history.json", "rehber_notlari.json", "ui_settings.json"}


def test_gecerli_yedek_geri_yuklenir_ve_once_mevcut_verinin_kopyasi_alinir(veri, tmp_path):
    yol = _zip(tmp_path / "y.zip", {"drugs.json": json.dumps([{"name": "YENİ İLAÇ"}]), "rehber_notlari.json": json.dumps({"x": "yeni not"}), "baska.txt": "yok sayılır"})
    assert sorted(backup.restore_backup(yol)) == ["drugs.json", "rehber_notlari.json"]
    assert json.loads((veri / "drugs.json").read_text(encoding="utf-8")) == [{"name": "YENİ İLAÇ"}]
    assert json.loads((veri / "rehber_notlari.json").read_text(encoding="utf-8")) == {"x": "yeni not"}
    assert (veri / "history.json").read_text(encoding="utf-8") == "[]", "yedekte olmayan dosyaya dokunulmaz"
    kopya = backup.last_safety_backup
    assert kopya and backup.SAFETY_PREFIX in kopya
    with zipfile.ZipFile(kopya) as zf:
        assert json.loads(zf.read("drugs.json").decode("utf-8")) == [{"name": "ESKİ İLAÇ"}], "eski veri kopyada duruyor"
    assert not list(veri.glob("*.tmp"))


@pytest.mark.parametrize(
    "dosyalar",
    [
        {"drugs.json": "{bozuk"},
        {"drugs.json": '{"liste": "değil"}'},
        {"history.json": '"yazı"'},
        {"profiles.json": "42"},
        {"drugs.json": json.dumps([{"name": "İYİ"}]), "staff.json": "bozuk"},
        {"drugs.json": b"\xff\xfe\x00bozuk"},
    ],
)
def test_bozuk_yedek_hicbir_seyi_degistirmez(veri, tmp_path, dosyalar):
    yol = _zip(tmp_path / "bozuk.zip", dosyalar)
    with pytest.raises(backup.BackupError):
        backup.restore_backup(yol)
    assert json.loads((veri / "drugs.json").read_text(encoding="utf-8")) == [{"name": "ESKİ İLAÇ"}]
    assert not list(veri.glob(backup.SAFETY_PREFIX + "*")), "değişiklik yoksa kopya da alınmaz"


def test_zip_olmayan_dosya_ve_bos_arsiv_anlasilir_hata_verir(veri, tmp_path):
    sahte = tmp_path / "sahte.zip"
    sahte.write_text("bu bir zip değil", encoding="utf-8")
    with pytest.raises(backup.BackupError, match="geçerli bir yedek"):
        backup.restore_backup(str(sahte))
    with pytest.raises(backup.BackupError, match="hiçbiri yok"):
        backup.restore_backup(_zip(tmp_path / "bos.zip", {"../drugs.json": "[]", "klasor/drugs.json": "[]", "not.txt": "x"}))
    with pytest.raises(backup.BackupError):
        backup.restore_backup(str(tmp_path / "olmayan.zip"))
    assert not (tmp_path / "drugs.json").exists(), "klasör dışına dosya yazılmaz"


def test_cok_buyuk_dosya_reddedilir(veri, tmp_path, monkeypatch):
    monkeypatch.setattr(backup, "MAX_FILE_BYTES", 100)
    yol = _zip(tmp_path / "buyuk.zip", {"drugs.json": json.dumps([{"name": "x" * 500}])})
    with pytest.raises(backup.BackupError, match="çok büyük"):
        backup.restore_backup(yol)


def test_ilac_listesi_dosyasi_liste_degilse_program_varsayilan_listeyle_acilir(tmp_path, monkeypatch):
    monkeypatch.setattr(data, "DRUGS_FILE", tmp_path / "drugs.json")
    for bozuk in ("42", '"yazı"', "{}", "true"):
        (tmp_path / "drugs.json").write_text(bozuk, encoding="utf-8")
        assert len(data.load_drug_list()) > 10, bozuk


def test_otomatik_yedek_gunde_bir_kez_alinir_ve_eskiler_silinir(veri):
    import datetime as dt

    ilk = backup.auto_backup(today=dt.date(2026, 12, 1), keep=3)
    assert ilk and ilk.endswith("otomatik-20261201.zip")
    assert backup.auto_backup(today=dt.date(2026, 12, 1), keep=3) is None, "aynı gün ikinci kez alınmaz"
    for gun in (2, 3, 4, 5):
        assert backup.auto_backup(today=dt.date(2026, 12, gun), keep=3)
    liste = backup.list_auto_backups()
    assert [g for g, _ in liste] == ["05.12.2026", "04.12.2026", "03.12.2026"], "en yeni 3 kalır, en yeni başta"
    with zipfile.ZipFile(liste[0][1]) as zf:
        assert "drugs.json" in zf.namelist()
    assert not list((veri / backup.AUTO_DIR_NAME).glob("*.tmp"))
    # Otomatik yedek geri yüklenebilir bir yedektir
    (veri / "drugs.json").write_text("[]", encoding="utf-8")
    assert "drugs.json" in backup.restore_backup(liste[0][1])
    assert json.loads((veri / "drugs.json").read_text(encoding="utf-8")) == [{"name": "ESKİ İLAÇ"}]


def test_veri_yokken_otomatik_yedek_alinmaz(tmp_path, monkeypatch):
    bos = tmp_path / "bos"
    bos.mkdir()
    monkeypatch.setattr(paths, "DATA_DIR", bos)
    monkeypatch.setattr(backup, "BACKUP_FILES", [bos / "drugs.json"])
    assert backup.auto_backup() is None
    assert backup.list_auto_backups() == []
    assert not (bos / backup.AUTO_DIR_NAME).exists()
