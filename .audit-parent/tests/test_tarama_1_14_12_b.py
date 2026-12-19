"""pricing.py, z_report.py, receipt_pdf.py ve backup.py tarama testleri."""

import datetime as _dt
import json
import os
from pathlib import Path
from types import SimpleNamespace
import zipfile

import pytest

from eczane_etiket import backup, paths, pricing, receipt_pdf, stock, z_report


# ---- pricing.py ----
def test_pricing_turkce_buyuk_harfle_ilac_fiyati_bulunur():
    assert pricing.get_drug_retail_price("MAJEZİK 100 MG") == 110.0
    assert pricing.get_drug_retail_price("AUGMENTİN 1000 MG") == 185.0
    assert pricing.get_drug_retail_price("LİPİTOR 20 MG") == 210.0
    assert pricing.get_drug_retail_price(None) == pricing.DEFAULT_UNIT_PRICE


def test_pricing_turkce_hasta_durumu_ve_bozuk_girdide_dogru_oran_kullanilir():
    emekli = pricing.calculate_prescription_financials(retail_price=100.0, patient_status="EMEKLİ")
    assert emekli["patient_copay_ratio"] == 0.10
    assert emekli["patient_copay_amount"] == 10.0

    ucretli = pricing.calculate_prescription_financials(retail_price=100.0, category="Ücretli")
    assert ucretli["patient_copay_ratio"] == 1.00
    assert ucretli["patient_total_payable"] == 100.0
    assert ucretli["sgk_payable"] == 0.0

    calisan = pricing.calculate_prescription_financials(
        items=[{"name": "PAROL", "price": 100.0}],
        patient_status="ÇALIŞAN",
    )
    assert calisan["copay_percentage"] == 20
    assert calisan["patient_total"] == 20.0

    bos_durum = pricing.calculate_prescription_financials(retail_price=100.0, patient_status=None)
    assert bos_durum["patient_copay_ratio"] == 0.20


def test_pricing_bozuk_ve_negatif_girdide_cokmez_eksi_tutar_uretmez():
    tekil = pricing.calculate_prescription_financials(retail_price="abc", sgk_covered_price="xyz")
    assert tekil["retail_price"] == 0.0
    assert tekil["patient_total_payable"] == 0.0
    assert tekil["sgk_payable"] == 0.0

    eksi = pricing.calculate_prescription_financials(retail_price=-50.0, sgk_covered_price=-10.0)
    assert eksi["retail_price"] == 0.0
    assert eksi["patient_total_payable"] == 0.0

    fazla_sgk = pricing.calculate_prescription_financials(retail_price=100.0, sgk_covered_price=150.0)
    assert fazla_sgk["sgk_covered_price"] == 100.0
    assert fazla_sgk["sgk_payable"] == 80.0

    liste = pricing.calculate_prescription_financials(
        items=[
            None,
            "bozuk",
            {"name": "PAROL", "quantity": "2", "price": "50.0"},
            {"name": "PAROL", "quantity": -3, "price": "abc"},
            {"name": "PAROL", "quantity": "x", "price": -10},
        ],
        patient_status="calisan",
    )
    assert len(liste["items"]) == 3
    assert liste["items"][0]["line_total"] == 100.0
    assert liste["items"][1]["quantity"] == 1
    assert liste["items"][1]["unit_price"] == 72.50
    assert liste["items"][2]["unit_price"] == 72.50


def test_pricing_kurus_yuvarlama_ve_satir_toplami_kesin_hesaplanir():
    sepet = pricing.calculate_prescription_financials(
        items=[{"name": "DAMLA", "quantity": 3, "price": 0.1}],
        patient_status="ucretli",
    )
    assert sepet["items"][0]["line_total"] == 0.3
    assert sepet["total_retail"] == 0.3

    yarim_kurus = pricing.calculate_prescription_financials(retail_price=10.125, patient_status="ucretli")
    assert yarim_kurus["patient_copay_amount"] == 10.13
    assert yarim_kurus["patient_total_payable"] == 10.13


# ---- z_report.py ----
def test_z_report_day_summary_bozuk_kayitlarda_cokmez():
    sabit = _dt.date(2026, 12, 8)
    kayitlar = [
        None,
        "bozuk",
        {"timestamp": 12345, "drug_name": "PAROL"},
        {"timestamp": "2026-12-08T10:00:00", "drug_name": "PAROL", "patient_name": "Ali"},
    ]
    ozet = z_report.day_summary(target_date="2026-12-08", records=kayitlar, stock_items=[], today=sabit)
    assert ozet["label_count"] == 1
    assert ozet["patient_count"] == 1


def test_z_report_day_summary_stok_ozeti_verilen_stok_ve_gune_gore_hesaplanir(monkeypatch):
    sabit = _dt.date(2026, 12, 8)
    monkeypatch.setattr(stock, "load_stock", lambda: [])
    stoklar = [
        {"name": "GECMIS", "quantity": 2, "min_quantity": 0, "expiry_date": "2026-12-01"},
        {"name": "AZALAN", "quantity": 1, "min_quantity": 5, "expiry_date": "2028-01-01"},
    ]
    ozet = z_report.day_summary(records=[], stock_items=stoklar, today=sabit)
    assert ozet["stock_alerts"]["expired_count"] == 1
    assert ozet["stock_alerts"]["low_stock_count"] == 1
    assert ozet["stock_alerts"]["total_stock_items"] == 2


def test_z_report_pdf_gece_yarisi_tek_zaman_damgasi_kullanir(tmp_path, monkeypatch):
    class GeceYarisiDatetime(_dt.datetime):
        _cagri = 0

        @classmethod
        def now(cls, tz=None):
            cls._cagri += 1
            if cls._cagri == 1:
                return cls(2026, 12, 8, 23, 59, 59)
            return cls(2026, 12, 9, 0, 0, 1)

    class GeceYarisiDate(_dt.date):
        @classmethod
        def today(cls):
            return cls(2026, 12, 9)

    yakalanan = {}
    orig_day_summary = z_report.day_summary

    def izle(target_date=None, records=None, stock_items=None, today=None):
        yakalanan["today"] = today
        return orig_day_summary(target_date=target_date, records=[], stock_items=[], today=today)

    monkeypatch.setattr(z_report, "_dt", SimpleNamespace(datetime=GeceYarisiDatetime, date=GeceYarisiDate))
    monkeypatch.setattr(z_report, "day_summary", izle)

    yol = z_report.build_z_report_pdf(str(tmp_path / "z.pdf"), {"name": "Şifa"})
    assert yakalanan["today"] == _dt.date(2026, 12, 8)
    assert os.path.isfile(yol)


def test_z_report_pdf_yazma_hatasinda_eski_dosyayi_ezmez(tmp_path, monkeypatch):
    hedef = tmp_path / "rapor.pdf"
    hedef.write_bytes(b"%PDF-eski-saglam")
    monkeypatch.setattr(z_report, "day_summary", lambda *a, **k: {
        "day": _dt.date(2026, 12, 8),
        "label_count": 0,
        "patient_count": 0,
        "has_prices": False,
        "turnover": None,
        "top_drugs": [],
        "top_staff": [],
        "stock_alerts": {"expired_count": 0, "expiring_soon_count": 0, "low_stock_count": 0, "total_stock_items": 0},
        "attention": [],
    })

    def bozuk_save(self):
        with open(self._filename, "wb") as f:
            f.write(b"yarim")
        raise OSError("disk dolu")

    monkeypatch.setattr(z_report.canvas.Canvas, "save", bozuk_save)
    with pytest.raises(OSError):
        z_report.build_z_report_pdf(str(hedef), {"name": "Şifa"})
    assert hedef.read_bytes() == b"%PDF-eski-saglam"
    assert not list(tmp_path.glob("*.tmp"))


# ---- receipt_pdf.py ----
def test_receipt_pdf_boolean_fiyat_ve_bozuk_liste_ogeleri_guvenli_islenir():
    assert receipt_pdf.item_price({"price": True}) is None
    assert receipt_pdf.item_price({"price": False}) is None
    assert receipt_pdf.item_price(None) is None
    assert receipt_pdf.item_quantity(None) == 1
    assert receipt_pdf.has_prices([None, {"price": 10}]) is True
    assert receipt_pdf.receipt_total([None, "bozuk", {"price": 10, "quantity": 2}]) == 20.0
    assert receipt_pdf.total_boxes([None, {"quantity": 2}]) == 2


def test_receipt_pdf_money_ve_toplam_kurus_yuvarlama_ve_bozuk_girdi():
    assert receipt_pdf.money(None) == "0,00"
    assert receipt_pdf.money("abc") == "0,00"
    assert receipt_pdf.money(float("nan")) == "0,00"
    assert receipt_pdf.money(-0.001) == "0,00"
    assert receipt_pdf.money(0.125) == "0,13"
    assert receipt_pdf.receipt_total([{"price": 0.125, "quantity": 1}]) == 0.13


@pytest.mark.parametrize("bicim", ["thermal_80", "a4"])
def test_receipt_pdf_yazma_hatasinda_eski_dosyayi_ezmez(tmp_path, monkeypatch, bicim):
    hedef = tmp_path / f"fis_{bicim}.pdf"
    hedef.write_bytes(b"%PDF-eski-fis")

    def bozuk_save(self):
        with open(self._filename, "wb") as f:
            f.write(b"yarim")
        raise OSError("dosya kilitli")

    monkeypatch.setattr(receipt_pdf.canvas.Canvas, "save", bozuk_save)
    with pytest.raises(OSError):
        receipt_pdf.build_receipt_pdf(str(hedef), {"name": "Şifa"}, [{"name": "PAROL"}], format_type=bicim)
    assert hedef.read_bytes() == b"%PDF-eski-fis"
    assert not list(tmp_path.glob("*.tmp"))


# ---- backup.py ----
def _veri_hazirla(tmp_path, monkeypatch):
    klasor = tmp_path / "veri"
    klasor.mkdir()
    monkeypatch.setattr(paths, "DATA_DIR", klasor)
    monkeypatch.setattr(
        backup,
        "BACKUP_FILES",
        [klasor / n for n in ("profiles.json", "drugs.json", "templates.json", "history.json", "stock.json", "api_config.json", "staff.json")],
    )
    (klasor / "drugs.json").write_text(json.dumps([{"name": "ESKİ İLAÇ"}]), encoding="utf-8")
    (klasor / "history.json").write_text(json.dumps([{"drug_name": "ESKİ"}]), encoding="utf-8")
    return klasor


def test_backup_yazma_hatasinda_eski_yedek_ezilmez_ve_tmp_kalmaz(tmp_path, monkeypatch):
    _veri_hazirla(tmp_path, monkeypatch)
    hedef = tmp_path / "yedek.zip"
    backup.create_backup(str(hedef))
    eski_icerik = hedef.read_bytes()

    def bozuk_write(self, filename, arcname=None, compress_type=None, compresslevel=None):
        raise OSError("okuma hatası")

    monkeypatch.setattr(zipfile.ZipFile, "write", bozuk_write)
    with pytest.raises(OSError):
        backup.create_backup(str(hedef))
    assert hedef.read_bytes() == eski_icerik
    assert not list(tmp_path.glob("*.tmp"))


def test_backup_bozuk_sikistirma_akisi_backup_error_verir(tmp_path, monkeypatch):
    _veri_hazirla(tmp_path, monkeypatch)
    bozuk_zip = tmp_path / "bozuk_deflate.zip"
    with zipfile.ZipFile(bozuk_zip, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("drugs.json", json.dumps([{"name": "A"}] * 20))
    veri = bytearray(bozuk_zip.read_bytes())
    # Yerel dosya başlığı (30 + len("drugs.json") = 40) sonrası deflate blok tipini geçersiz (11) yap
    veri[40] |= 0x06
    bozuk_zip.write_bytes(bytes(veri))

    with pytest.raises(backup.BackupError, match="geçerli bir yedek"):
        backup.restore_backup(str(bozuk_zip))


def test_backup_geri_yuklemede_kilitli_dosya_yarim_degisiklik_ve_tmp_birakmaz(tmp_path, monkeypatch):
    klasor = _veri_hazirla(tmp_path, monkeypatch)
    yedek = tmp_path / "yeni.zip"
    with zipfile.ZipFile(yedek, "w") as zf:
        zf.writestr("drugs.json", json.dumps([{"name": "YENİ İLAÇ"}]))
        zf.writestr("history.json", json.dumps([{"drug_name": "YENİ"}]))

    gercek_replace = os.replace

    def ikinci_kilitli(src, dst):
        if Path(dst).name == "history.json":
            raise PermissionError("dosya kilitli")
        return gercek_replace(src, dst)

    monkeypatch.setattr(os, "replace", ikinci_kilitli)
    with pytest.raises(PermissionError):
        backup.restore_backup(str(yedek))

    assert json.loads((klasor / "drugs.json").read_text(encoding="utf-8")) == [{"name": "ESKİ İLAÇ"}]
    assert json.loads((klasor / "history.json").read_text(encoding="utf-8")) == [{"drug_name": "ESKİ"}]
    assert not list(klasor.glob("*.tmp"))
