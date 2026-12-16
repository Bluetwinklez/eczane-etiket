"""Teslim fişi, gün sonu özeti ve bozuk veri dosyalarına dayanıklılık testleri."""

import datetime as _dt
import json
import re

import pytest
from reportlab.pdfbase import pdfmetrics

from eczane_etiket import dashboard, history, receipt_pdf, stats, stock, z_report
from eczane_etiket.main import App

BUGUN = _dt.date.today()


def _kayit(hasta, ilac="PAROL", gun=BUGUN, **ek):
    return {"timestamp": f"{gun.isoformat()}T10:00:00", "patient_name": hasta, "drug_name": ilac, **ek}


def _sayfa_sayisi(yol):
    with open(yol, "rb") as f:
        return len(re.findall(rb"/Type\s*/Page\b", f.read()))


# ---- Uydurma fiyat yok ----
def test_fiyati_olmayan_kayit_ciroya_sayilmaz():
    kayitlar = [_kayit("A"), _kayit("B")]
    assert stats.daily_turnover(records=kayitlar) == 0.0
    assert stats.has_prices(kayitlar) is False
    assert stats.recent_transactions(5, kayitlar)[0]["price"] is None
    assert stats.period_comparison(7, kayitlar)["turnover"] == 0.0


def test_gercek_fiyat_varsa_ciro_hesaplanir_bozuk_fiyat_atlanir():
    kayitlar = [_kayit("A", price=120), _kayit("B", price="abc"), _kayit("C", price=-5), _kayit("D", price=float("nan"))]
    assert stats.has_prices(kayitlar) is True
    assert stats.daily_turnover(records=kayitlar) == 120.0


def test_hasta_sayisi_ayni_hastayi_bir_kez_sayar():
    kayitlar = [_kayit("Ayşe Kaya"), _kayit("ayşe  kaya"), _kayit("Mehmet"), _kayit(""), _kayit("Eski", gun=BUGUN - _dt.timedelta(days=1))]
    assert stats.patient_count(records=kayitlar) == 2


def test_fis_fiyat_yardimcilari():
    assert receipt_pdf.item_price({}) is None
    assert receipt_pdf.item_price({"price": "abc"}) is None
    assert receipt_pdf.item_price({"price": 0}) is None
    assert receipt_pdf.item_price({"price": -3}) is None
    assert receipt_pdf.item_price({"price": float("inf")}) is None
    assert receipt_pdf.item_price({"price": "12.5"}) == 12.5
    assert receipt_pdf.item_quantity({"quantity": None}) == 1
    assert receipt_pdf.item_quantity({"quantity": "x"}) == 1
    assert receipt_pdf.item_quantity({"quantity": 0}) == 1
    assert receipt_pdf.item_quantity({"quantity": 3}) == 3
    # Tutar yalnızca bütün kalemlerde fiyat varsa basılır
    assert receipt_pdf.has_prices([]) is False
    assert receipt_pdf.has_prices([{"price": 10}, {}]) is False
    assert receipt_pdf.has_prices([{"price": 10}, {"price": 5}]) is True
    assert receipt_pdf.receipt_total([{"price": 10, "quantity": 2}, {"price": 5.5}]) == 25.5
    assert receipt_pdf.total_boxes([{"quantity": 2}, {}]) == 3
    assert receipt_pdf.money(1234.5) == "1.234,50"


def test_ana_ekran_fise_fiyat_yazmaz(app_olusturucu, monkeypatch):
    app = app_olusturucu(App)
    try:
        yakalanan = {}
        monkeypatch.setattr(receipt_pdf, "build_receipt_pdf", lambda **kw: yakalanan.update(kw) or kw["filename"])
        monkeypatch.setattr("os.startfile", lambda yol: None, raising=False)
        monkeypatch.setattr("subprocess.Popen", lambda *a, **k: None)
        app.drug_var.set("PAROL 500 MG")
        app._on_print_receipt()
        assert yakalanan["items"] and all("price" not in kalem for kalem in yakalanan["items"])
    finally:
        app.destroy()


# ---- Metin sığdırma ----
def test_wrap_text_satirlari_genislige_sigar():
    font, boyut, genislik = receipt_pdf.FONT_BOLD, 7.5, 120
    metin = "ÇOK UZUN İSİMLİ BİR İLAÇ ADI 1000 MG/200 MG ENJEKSİYONLUK ÇÖZELTİ HAZIRLAMAK İÇİN TOZ"
    satirlar = receipt_pdf.wrap_text(metin, font, boyut, genislik)
    assert len(satirlar) > 1
    assert all(pdfmetrics.stringWidth(s, font, boyut) <= genislik for s in satirlar)
    assert " ".join(satirlar) == metin

    # Boşluksuz çok uzun kelime de bölünür (taşmaz)
    tek = receipt_pdf.wrap_text("A" * 200, font, boyut, genislik)
    assert len(tek) > 1 and all(pdfmetrics.stringWidth(s, font, boyut) <= genislik for s in tek)
    assert "".join(tek) == "A" * 200

    kisa = receipt_pdf.wrap_text(metin, font, boyut, genislik, max_lines=2)
    assert len(kisa) == 2 and kisa[-1].endswith("…")
    assert all(pdfmetrics.stringWidth(s, font, boyut) <= genislik for s in kisa)
    assert receipt_pdf.wrap_text("", font, boyut, genislik) == []
    assert receipt_pdf.wrap_text(None, font, boyut, genislik) == []


def test_termal_fis_boyu_icerige_gore_uzar():
    kisa = receipt_pdf._thermal_rows([{"name": "PAROL"}], False)
    uzun = receipt_pdf._thermal_rows([{"name": "PAROL " * 20, "instructions": "Günde 3 kez " * 20}] * 30, False)
    h1 = receipt_pdf.thermal_height(kisa, 0, False, False, False, False)
    h2 = receipt_pdf.thermal_height(uzun, 3, True, True, True, True)
    assert h2 > h1 * 5
    satir = sum(len(r["name"]) + len(r["instructions"]) for r in uzun)
    assert h2 > satir * receipt_pdf._T_LINE  # bütün satırlar sayfaya sığar


def test_a4_fis_cok_kalemde_sayfa_ekler_hicbir_kalem_atilmaz(tmp_path):
    kalem = {"name": "AUGMENTIN BID 1000 MG 14 FILM TABLET", "instructions": "Günde 2 kez 1 tablet tok karnına", "quantity": 1}
    az = receipt_pdf.build_receipt_pdf(str(tmp_path / "az.pdf"), {"name": "Şifa"}, [kalem] * 3, format_type="a4")
    cok = receipt_pdf.build_receipt_pdf(str(tmp_path / "cok.pdf"), {"name": "Şifa"}, [kalem] * 70, format_type="a4")
    assert _sayfa_sayisi(az) == 1
    assert _sayfa_sayisi(cok) >= 3


@pytest.mark.parametrize("bicim", ["thermal_80", "a4"])
def test_fis_bozuk_girdide_cokmez(tmp_path, bicim):
    kalemler = [None, "metin", {}, {"name": None, "instructions": None, "quantity": "x", "price": "y"},
                {"name": "X" * 400, "instructions": "Y" * 900, "quantity": 10 ** 6}]
    yol = receipt_pdf.build_receipt_pdf(str(tmp_path / "f.pdf"), None, kalemler, patient_name=None,
                                        staff_name=None, notes="N" * 800, format_type=bicim)
    assert _sayfa_sayisi(yol) >= 1
    bos = receipt_pdf.build_receipt_pdf(str(tmp_path / "bos.pdf"), {}, [], format_type=bicim)
    assert _sayfa_sayisi(bos) == 1


# ---- Gün sonu özeti ----
def test_gun_sonu_ozeti_sayilari():
    dun = BUGUN - _dt.timedelta(days=1)
    kayitlar = [
        _kayit("Ayşe", "PAROL", staff_name="Ali"), _kayit("Ayşe", "PAROL", staff_name="Ali"),
        _kayit("Mehmet", "AUGMENTIN", staff_name="Veli"), _kayit("Dünkü", "APRANAX", gun=dun),
    ]
    ozet = z_report.day_summary(records=kayitlar, stock_items=[])
    assert ozet["day"] == BUGUN and ozet["label_count"] == 3 and ozet["patient_count"] == 2
    assert ozet["has_prices"] is False and ozet["turnover"] is None  # uydurma ciro yok
    assert ozet["top_drugs"][0] == ("PAROL", 2)
    assert ozet["top_staff"][0] == ("Ali", 2)
    assert ozet["attention"] == []

    dunku = z_report.day_summary(dun.isoformat(), records=kayitlar, stock_items=[])
    assert dunku["label_count"] == 1

    fiyatli = z_report.day_summary(records=[_kayit("A", price=100), _kayit("B", price=50.5)], stock_items=[])
    assert fiyatli["has_prices"] is True and fiyatli["turnover"] == 150.5


def test_gun_sonu_stok_uyarilari_listelenir():
    stoklar = [
        {"name": "ESKİ ŞURUP", "quantity": 2, "expiry_date": (BUGUN - _dt.timedelta(days=3)).isoformat(), "min_quantity": 0},
        {"name": "AZ KALAN", "quantity": 1, "expiry_date": "", "min_quantity": 5},
        {"name": "SORUNSUZ", "quantity": 50, "expiry_date": (BUGUN + _dt.timedelta(days=900)).isoformat(), "min_quantity": 5},
    ]
    dikkat = z_report.day_summary(records=[], stock_items=stoklar)["attention"]
    assert [d["name"] for d in dikkat] == ["ESKİ ŞURUP", "AZ KALAN"]
    assert dikkat[0]["kind"] == "expired"


def test_gun_sonu_tarih_okuma():
    assert z_report.parse_day("2026-03-05") == _dt.date(2026, 3, 5)
    assert z_report.parse_day("05.03.2026") == _dt.date(2026, 3, 5)
    sabit = _dt.date(2026, 1, 2)
    for bozuk in (None, "", "dün", "2026-13-45", 12345):
        assert z_report.parse_day(bozuk, today=sabit) == sabit


def test_gun_sonu_pdf_bozuk_tarih_ve_uzun_adla_uretilir(tmp_path, monkeypatch):
    kayitlar = [_kayit("H" * 300, "İ" * 500, staff_name="P" * 300)] * 4
    monkeypatch.setattr(history, "load_history", lambda *a, **k: kayitlar)
    yol = z_report.build_z_report_pdf(str(tmp_path / "g.pdf"), {"name": "E" * 300, "phone": "0" * 200}, target_date="bozuk")
    assert _sayfa_sayisi(yol) == 1
    assert _sayfa_sayisi(z_report.build_z_report_pdf(str(tmp_path / "g2.pdf"), None)) == 1


# ---- Bozuk veri dosyaları ----
def test_bozuk_gecmis_dosyasi_programi_cokertmez(tmp_path, monkeypatch):
    dosya = tmp_path / "history.json"
    monkeypatch.setattr(history, "HISTORY_FILE", dosya)

    dosya.write_text(json.dumps({"yanlis": "bicim"}), encoding="utf-8")
    assert history.load_history() == []
    assert history.get_recent_patients() == [] and history.group_by_patient() == {}
    history.log_label({"patient_name": "Ayşe", "drug_name": "PAROL"})
    assert len(history.load_history()) == 1

    dosya.write_text(json.dumps([None, "metin", 5, {"patient_name": "Ali", "timestamp": 12345},
                                 {"patient_name": "Veli", "timestamp": f"{BUGUN.isoformat()}T09:00:00"}]), encoding="utf-8")
    kayitlar = history.load_history()
    assert [k["patient_name"] for k in kayitlar] == ["Veli", "Ali"]
    assert history.search_by_patient("ali")[0]["timestamp"] == ""
    assert history.load_history(date_from="2000-01-01")  # tarih süzgeci sayı zaman damgasında çökmez
    assert stats.summary()["today_count"] == 1


def test_bozuk_stok_dosyasi_toparlanir(tmp_path, monkeypatch):
    dosya = tmp_path / "stock.json"
    monkeypatch.setattr(stock, "STOCK_FILE", dosya)

    dosya.write_text('"liste degil"', encoding="utf-8")
    assert stock.load_stock() == []

    dosya.write_text(json.dumps([None, "x", {"name": "PAROL", "quantity": "3", "min_quantity": "5", "expiry_date": None},
                                 {"name": "EKSİ", "quantity": -4, "min_quantity": "abc"}]), encoding="utf-8")
    kalemler = stock.load_stock()
    assert [(k["name"], k["quantity"], k["min_quantity"]) for k in kalemler] == [("PAROL", 3, 5), ("EKSİ", 0, 0)]
    assert all(k["id"] for k in kalemler)
    assert [k["name"] for k in stock.get_low_stock_items()] == ["PAROL"]
    assert stock.get_expiring_items()["ok"]
    assert stats.attention_items()[0]["name"] == "PAROL"
    assert stats.stock_alerts_summary()["low_stock_count"] == 1


# ---- Dashboard ----
def test_dashboard_fiyat_yokken_hasta_sayisi_gosterir(app_olusturucu, monkeypatch):
    app = app_olusturucu(App)
    try:
        fiyatsiz = [_kayit("Ayşe"), _kayit("Mehmet"), _kayit("ayşe")]
        monkeypatch.setattr(stats, "load_history", lambda: fiyatsiz)
        dash = dashboard.DashboardView(app, padding=8)
        dash.pack(fill="both", expand=True)
        app.update()
        ilk = dash.card_data_holders[0]
        assert ilk["title"].cget("text") == "BUGÜNKÜ HASTA"
        assert ilk["val"].cget("text") == "2 kişi"
        assert "₺" not in ilk["val"].cget("text")
        assert dash.turnover_radio.winfo_manager() == ""  # ciro seçeneği gizli
        satir = dash.recent_tree.item(dash.recent_tree.get_children()[0], "values")
        assert satir[3] == "—"

        fiyatli = [_kayit("Ayşe", price=100), _kayit("Mehmet", price=50)]
        monkeypatch.setattr(stats, "load_history", lambda: fiyatli)
        dash.refresh()
        app.update()
        assert ilk["title"].cget("text") == "GÜNLÜK CİRO"
        assert "150" in ilk["val"].cget("text")
        assert dash.turnover_radio.winfo_manager() == "pack"

        # Fiyatlar kaybolunca ciro grafiği seçili kalmaz
        dash.chart_metric_var.set("turnover")
        monkeypatch.setattr(stats, "load_history", lambda: fiyatsiz)
        dash.refresh()
        assert dash.chart_metric_var.get() == "counts"
        dash.destroy()
    finally:
        app.destroy()


# ---- Ayarlar penceresi ----
def test_ayarlar_penceresi_sekmeleri_ve_kapat_dugmesi(app_olusturucu):
    from tkinter import ttk

    from eczane_etiket import admin_panel

    app = app_olusturucu(App)
    try:
        pencere = admin_panel.open_admin_panel(app)
        app.update()
        # Başlık "Eczane Yönetim" idi; eczane programıyla karışıyordu
        assert pencere.title() == "Etiket Programı Ayarları"
        defter = pencere.notebook
        adlar = [defter.tab(i, "text") for i in range(defter.index("end"))]
        assert len(adlar) == 10
        # Uzun sekme adları dar pencerede yarım kesiliyordu ("Eczane Pr", "Geçmiş & Ra")
        assert max(len(ad) for ad in adlar) <= 14, adlar
        # Sekme içerikleri kart renginde olmalı; yoksa yazıların arkasında farklı renkli kutular çıkar
        for i in range(1, defter.index("end")):
            sayfa = defter.nametowidget(defter.tabs()[i])
            assert str(sayfa.cget("style")) == "Card.TFrame", adlar[i]
        # Özet sekmesi kaydırılabilir kap içinde
        ozet = defter.nametowidget(defter.tabs()[0])
        assert isinstance(ozet.dashboard, dashboard.DashboardView) and ozet.canvas.winfo_exists()
        # Kapat düğmesi pencerenin altına sabitlenir (sekmelerden önce yerleştirilir)
        alt = [w for w in pencere.winfo_children() if isinstance(w, ttk.Frame) and w.pack_info().get("side") == "bottom"]
        assert alt and any(str(d.cget("text")) == "Kapat" for d in alt[0].winfo_children())
        for i in range(defter.index("end")):
            defter.select(i)
            app.update()
        pencere.destroy()
    finally:
        app.destroy()
