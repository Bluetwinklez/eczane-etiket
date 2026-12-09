import datetime as _dt
import os
import tempfile
import tkinter as tk
import pytest

from eczane_etiket import charts, dashboard, history, receipt_pdf, stats, stock, theme, toast
from eczane_etiket.main import App


@pytest.fixture(scope="module")
def app(app_olusturucu):
    instance = app_olusturucu(App)
    instance.update()
    yield instance
    try:
        instance.destroy()
    except Exception:
        pass


def test_stats_turnover_and_recent_transactions(tmp_path, monkeypatch):
    # turnover_by_day bugünden geriye son N günü kapsar; sabit tarih kullanılırsa
    # test birkaç gün sonra kendiliğinden kırılır. Bu yüzden tarihler bugüne göre.
    bugun = _dt.date.today()
    dun = bugun - _dt.timedelta(days=1)
    test_records = [
        {"timestamp": f"{bugun.isoformat()}T10:00:00", "drug_name": "PAROL", "patient_name": "Ahmet Kaya", "staff_name": "Ecz. Ali", "price": 120.0},
        {"timestamp": f"{bugun.isoformat()}T11:30:00", "drug_name": "AUGMENTIN", "patient_name": "Fatma Yılmaz", "staff_name": "Ecz. Ayşe", "price": 180.50},
        {"timestamp": f"{dun.isoformat()}T15:00:00", "drug_name": "APRANAX", "patient_name": "Mehmet Demir", "staff_name": "Ecz. Ali", "price": 95.0},
    ]
    monkeypatch.setattr(stats, "load_history", lambda: test_records)

    # Günlük ciro testi
    ciro = stats.daily_turnover(day=bugun.isoformat(), records=test_records)
    assert ciro == 300.50

    # Haftalık ciro trendi
    trends = stats.turnover_by_day(days=7, records=test_records)
    assert len(trends) == 7
    day_map = dict(trends)
    assert day_map.get(bugun.isoformat()) == 300.50
    assert day_map.get(dun.isoformat()) == 95.0

    # Son işlemler listesi
    recents = stats.recent_transactions(limit=5, records=test_records)
    assert len(recents) == 3
    assert recents[0]["patient_name"] == "Ahmet Kaya"
    assert recents[0]["price"] == 120.0


def test_charts_canvas_rendering(app):
    data = [("12.09", 10.0), ("13.09", 25.0), ("14.09", 18.0), ("15.09", 32.0)]
    chart = charts.CanvasChart(app, data=data, chart_type="bar", height=180)
    chart.pack()
    app.update()

    # Bar grafik çizimi kontrolü
    assert chart.canvas.find_all()  # Canvas boş değil

    # Çizgi grafik moduna geçiş
    chart.set_chart_type("line")
    app.update()
    assert chart.chart_type == "line"
    assert chart.canvas.find_all()

    chart.destroy()


def test_receipt_pdf_thermal_and_a4(tmp_path):
    profile = {
        "name": "Şifa Eczanesi",
        "phone": "0212 555 12 34",
    }
    items = [
        {"name": "PAROL 500MG 20 TABLET", "instructions": "Günde 3x1 Tok", "quantity": 2, "price": 65.0},
        {"name": "AUGMENTIN BID 1000MG 14 TABLET", "instructions": "Günde 2x1 Tok 12 saat arayla", "quantity": 1, "price": 140.0},
    ]

    # 1. Termal 80mm Satış Fişi Testi
    thermal_out = str(tmp_path / "thermal_receipt.pdf")
    res1 = receipt_pdf.build_receipt_pdf(
        filename=thermal_out,
        profile=profile,
        items=items,
        patient_name="Caner Erkin",
        format_type="thermal_80",
    )
    assert os.path.isfile(res1)
    assert os.path.getsize(res1) > 1000

    # 2. A4 Eczane Teslim Makbuzu Testi
    a4_out = str(tmp_path / "a4_receipt.pdf")
    res2 = receipt_pdf.build_receipt_pdf(
        filename=a4_out,
        profile=profile,
        items=items,
        patient_name="Caner Erkin",
        format_type="a4",
    )
    assert os.path.isfile(res2)
    assert os.path.getsize(res2) > 1000


def test_toast_notification_lifecycle(app):
    t = toast.show_toast(app, "Etiket başarıyla basıldı", level="success", duration_ms=500)
    assert t.top is not None
    app.update()

    # Kapatma çağrısı
    t.destroy()
    assert t._is_destroyed is True


def test_dashboard_view_and_responsive_reflow(app):
    dash = dashboard.DashboardView(app, padding=8)
    dash.pack(fill="both", expand=True)
    app.update()

    # Kartların oluşturulduğunu doğrula
    assert len(dash.card_widgets) == 4
    assert dash.chart_widget is not None
    assert dash.recent_tree is not None

    # Responsive reflow simülasyonu
    class EventMock:
        def __init__(self, w):
            self.width = w

    # Geniş ekran (>= 820)
    dash._on_container_resize(EventMock(950))
    # Tablet ekran (480 - 820)
    dash._on_container_resize(EventMock(650))
    # Mobil ekran (< 480)
    dash._on_container_resize(EventMock(360))

    dash.destroy()


def test_pos_shortcuts_and_helpers(app):
    # F6 Doz döngüsü
    app._cycle_quick_dose()
    assert app.dose_times["sabah"] is True

    # F7 Aç/Tok döngüsü
    orig = app.food_status.get()
    app._toggle_quick_food()
    assert app.food_status.get() != orig

    # Kısayol yardım penceresi açılıp kapanabilmeli
    help_top = None
    try:
        app._show_shortcut_help()
        # Açılan toplevel pencereleri bul
        children = [c for c in app.winfo_children() if isinstance(c, tk.Toplevel)]
        assert len(children) > 0
        help_top = children[-1]
    finally:
        if help_top:
            help_top.destroy()


def test_reorder_batch_items_with_shortcuts(app):
    app.batch_mode.set(True)
    app._on_mode_change()
    app.batch_entries.clear()

    e1 = app._build_current_entry()
    e1.drug_name = "İlaç 1"
    e2 = app._build_current_entry()
    e2.drug_name = "İlaç 2"

    app.batch_entries.extend([e1, e2])
    app.batch_tree.delete(*app.batch_tree.get_children())
    app.batch_tree.insert("", "end", iid="item1", values=(e1.drug_name, "1x1", 1))
    app.batch_tree.insert("", "end", iid="item2", values=(e2.drug_name, "1x1", 1))

    # item1 seç ve aşağı taşı (Alt+Down)
    app.batch_tree.selection_set("item1")
    app._reorder_batch_item(1)

    assert app.batch_entries[0].drug_name == "İlaç 2"
    assert app.batch_entries[1].drug_name == "İlaç 1"

    # item1'i tekrar yukarı taşı (Alt+Up)
    kids = app.batch_tree.get_children()
    app.batch_tree.selection_set(kids[1])
    app._reorder_batch_item(-1)

    assert app.batch_entries[0].drug_name == "İlaç 1"
    assert app.batch_entries[1].drug_name == "İlaç 2"

    app.batch_mode.set(False)
    app._on_mode_change()


def test_dashboard_ongoru_ve_kart_metinleri(app, monkeypatch):
    bugun = _dt.date.today()
    dun = bugun - _dt.timedelta(days=1)
    kayitlar = [
        {"timestamp": f"{bugun.isoformat()}T14:10:00", "drug_name": "PAROL", "patient_name": "A", "staff_name": "X", "price": 150.0},
        {"timestamp": f"{bugun.isoformat()}T14:40:00", "drug_name": "PAROL", "patient_name": "B", "staff_name": "X", "price": 150.0},
        {"timestamp": f"{dun.isoformat()}T09:00:00", "drug_name": "APRANAX", "patient_name": "C", "staff_name": "X", "price": 100.0},
    ]
    monkeypatch.setattr(stats, "load_history", lambda: kayitlar)
    dash = dashboard.DashboardView(app, padding=8)
    dash.pack(fill="both", expand=True)
    app.update()

    # Öngörü paneli: en az bir satır, yoğun saat ve ciro kıyası metni içerir
    metinler = []
    for satir in dash.insights_frame.winfo_children():
        for parca in satir.winfo_children():
            metinler.append(str(parca.cget("text")))
    birlesik = " ".join(metinler)
    assert dash.insights_frame.winfo_children(), "öngörü satırları çizilmeli"
    # 3 işlemle "en yoğun saat / ek personel" önerisi yapılmaz (en az 20 işlem gerekir)
    assert "14:00–15:00" not in birlesik
    assert "Bugünkü ciro dünün toplamını geçti" in birlesik

    # En çok basılan ilaçlar: PAROL (2) ilk sırada
    ilk_satir = dash.top_drugs_frame.winfo_children()[0]
    etiketler = [str(w.cget("text")) for w in ilk_satir.winfo_children() if w.winfo_class() == "TLabel"]
    assert any("PAROL" in e for e in etiketler)

    # Ciro kartı: dünle kıyas oku (bugün 300 / dün 100 -> ▲ %200)
    assert "▲ %200" in dash.card_data_holders[0]["sub"].cget("text")

    # Saf metin yardımcıları
    assert dashboard.DashboardView._delta_text(None) == ""
    assert dashboard.DashboardView._delta_text(-12.4) == "▼ %12"
    dash.destroy()


def test_dashboard_dikkat_gerektiren_stoklar_tablosu(app, monkeypatch):
    bugun = _dt.date.today()
    stok = [
        {"id": "1", "name": "ESKİ İLAÇ", "quantity": 5, "min_quantity": 0, "expiry_date": (bugun - _dt.timedelta(days=2)).isoformat()},
        {"id": "2", "name": "AZALAN", "quantity": 1, "min_quantity": 4, "expiry_date": "2035-01-01"},
    ]
    monkeypatch.setattr(stats, "load_stock", lambda: stok)
    monkeypatch.setattr(stats, "get_expiring_items", lambda: {"expired": [stok[0]], "expiring_soon": [], "ok": [stok[1]]})
    monkeypatch.setattr(stats, "get_low_stock_items", lambda items=None: [stok[1]])
    dash = dashboard.DashboardView(app, padding=8)
    dash.pack(fill="both", expand=True)
    app.update()
    satirlar = [dash.attention_tree.item(i, "values") for i in dash.attention_tree.get_children()]
    assert satirlar[0][0] == "SKT geçti" and satirlar[0][1] == "ESKİ İLAÇ"
    assert satirlar[1][0] == "Düşük stok" and "1 / alt sınır 4" in satirlar[1][2]

    monkeypatch.setattr(stats, "load_stock", lambda: [])
    dash.refresh()
    bos = [dash.attention_tree.item(i, "values") for i in dash.attention_tree.get_children()]
    assert len(bos) == 1 and "yok" in bos[0][1]
    dash.destroy()


def _etiket_renkleri(widget):
    for child in widget.winfo_children():
        if child.winfo_class() == "TLabel":
            renk = str(child.cget("foreground"))
            if renk.startswith("#"):
                yield child.cget("text"), renk
        yield from _etiket_renkleri(child)


@pytest.mark.parametrize("tema", ["oled_dark", "dark", "cosmic", "eczam_dark", "light"])
def test_dashboard_yazilari_her_temada_okunur(app, monkeypatch, tema):
    """Koyu temada sabit koyu kırmızı/yeşil/mavi yazılar (kontrast 1,8–3,4) okunmuyordu."""
    ozet = {
        "today_count": 3, "total": 3, "stock_alerts": {}, "by_day": [], "top_drugs": [],
        "insights": [{"level": "warn", "text": "Uyarı"}, {"level": "good", "text": "İyi"}, {"level": "info", "text": "Bilgi"}],
    }
    monkeypatch.setattr(stats, "summary", lambda days=7: ozet)
    theme.apply_theme(app, tema)
    try:
        dash = dashboard.DashboardView(app, padding=8)
        dash.pack()
        app.update()
        bulunan = list(_etiket_renkleri(dash))
        assert any(metin == "Uyarı" for metin, _ in bulunan)
        for metin, renk in bulunan:
            zemin = theme.BG_APP if "Gösterge Paneli" in str(metin) else theme.BG_CARD
            assert theme.contrast_ratio(renk, zemin) >= 4.5, (tema, metin, renk)
        dash.destroy()
    finally:
        theme.apply_theme(app, "light")


def test_okunur_vurgu_tonu_koruyup_okunur_yapar():
    assert theme.okunur_vurgu("#1e40af", "#ffffff") == "#1e40af"  # zaten okunuyor, değişmez
    acik = theme.okunur_vurgu("#991b1b", "#0a0c10")
    assert theme.contrast_ratio(acik, "#0a0c10") >= 4.5
    r, g, b = (int(acik[i:i + 2], 16) for i in (1, 3, 5))
    assert r > g and r > b  # hâlâ kırmızı tonunda
    assert theme.contrast_ratio(theme.okunur_vurgu("#059669", "#ffffff"), "#ffffff") >= 4.5
    assert theme.okunur_vurgu("geçersiz", "#ffffff") == "geçersiz"
