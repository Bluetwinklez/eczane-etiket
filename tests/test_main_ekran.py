"""Ana ekranın yeni düzeni ve kolaylık özellikleri (gerçek Tk penceresiyle)."""
import pytest

from eczane_etiket import data, history, paths, profiles, ui_extras
from eczane_etiket.main import App, RIGHT_PANEL_WIDTH


@pytest.fixture(scope="module")
def app(app_olusturucu):
    instance = app_olusturucu(App)
    instance.update()
    yield instance
    try:
        instance.destroy()
    except Exception:
        pass


@pytest.fixture(autouse=True)
def temiz_durum(app, tmp_path, monkeypatch):
    monkeypatch.setattr(history, "HISTORY_FILE", tmp_path / "history.json")
    monkeypatch.setattr(data, "DRUGS_FILE", tmp_path / "drugs.json")
    monkeypatch.setattr(profiles, "PROFILES_FILE", tmp_path / "profiles.json")
    monkeypatch.setattr(paths, "DATA_DIR", tmp_path)
    app.active_profile = profiles.get_active_profile()
    app.history_search_var.set("")
    app._clear_form()
    app._last_cleared = None
    app._refresh_history_list()
    app.update()
    return tmp_path


def _kayit(hasta, ilac, talimat="Günde 2x1 tok karnına yutulacak"):
    history.log_label({"patient_name": hasta, "drug_name": ilac, "instructions": talimat, "package_info": "20 Tablet"})


def test_pencere_kucuk_acilmaz_ve_onizleme_sutunu_dar_kalmaz(app):
    assert app.minsize() == (ui_extras.MIN_WIDTH, ui_extras.MIN_HEIGHT)
    assert app.winfo_width() >= ui_extras.MIN_WIDTH
    assert app.history_tree.master.master.winfo_width() >= RIGHT_PANEL_WIDTH - 2, "sağ sütun sabit genişlikte"
    assert app.print_btn.winfo_ismapped(), "Yazdır düğmesi her zaman görünür"
    assert app.print_btn.winfo_toplevel() is app
    # Üst çubuk taşmaz: başlık rozeti ekranda
    assert app.profile_badge.winfo_ismapped() and app.profile_badge.winfo_x() >= 0


def test_menu_cubugu_butun_basliklari_tasir(app):
    basliklar = [app.menubar.entrycget(i, "label") for i in range(app.menubar.index("end") + 1)]
    assert basliklar == ["Dosya", "Düzen", "Görünüm", "Araçlar", "Yardım"]


def test_sik_kullanilanlar_ve_gunluk_sayac_gecmisten_gelir(app):
    assert not app.fav_frame.winfo_ismapped(), "geçmiş boşken satır gizli"
    _kayit("Ayşe Yılmaz", "PAROL 500MG 20 TABLET")
    _kayit("Mehmet Kaya", "MAJEZIK 100MG 30 TABLET")
    _kayit("Ayşe Yılmaz", "PAROL 500MG 20 TABLET")
    app._refresh_history_list()
    app.update()
    dugmeler = [w.cget("text") for w in app.fav_frame.winfo_children()][1:]
    assert dugmeler == ["PAROL 500MG 20 TABLET", "MAJEZIK 100MG 30 TABLET"]
    assert "3 etiket · 2 hasta" in app.today_label.cget("text")

    app._pick_favorite("PAROL 500MG 20 TABLET")
    assert app.drug_var.get() == "PAROL 500MG 20 TABLET"
    assert "Ağrı" in app.purpose_var.get(), "ilaç seçilmiş gibi bilgiler dolar"


def test_gecmis_aramasi_listeyi_daraltir_ve_cift_tiklama_dogru_kaydi_yukler(app):
    _kayit("Ayşe Yılmaz", "PAROL 500MG 20 TABLET")
    _kayit("İsmail Çağrı", "AUGMENTIN BID 1000MG 14 TABLET", "Günde 2x1 tok karnına")
    _kayit("Fatma Demir", "MAJEZIK 100MG 30 TABLET")
    app._refresh_history_list()
    assert len(app.history_tree.get_children()) == 3

    app.history_search_var.set("ismail")
    app.update()
    satirlar = app.history_tree.get_children()
    assert len(satirlar) == 1
    assert app.history_count_label.cget("text") == "1 kayıt"
    app.history_tree.selection_set(satirlar[0])
    app._on_history_double_click(None)
    assert app.patient_var.get() == "İsmail Çağrı"
    assert app.drug_var.get() == "AUGMENTIN BID 1000MG 14 TABLET"

    app.history_search_var.set("")
    app.update()
    assert len(app.history_tree.get_children()) == 3
    assert app.history_count_label.cget("text") == ""


def test_hastanin_onceki_ilaclari_penceresi(app):
    _kayit("Ayşe Yılmaz", "PAROL 500MG 20 TABLET")
    _kayit("Ayşe Yılmaz", "MAJEZIK 100MG 30 TABLET", "Günde 1x1 tok karnına")
    _kayit("Başka Hasta", "AUGMENTIN BID 1000MG 14 TABLET")
    app.patient_var.set("")
    app._open_patient_history()
    assert "hasta adını" in app.status_label.cget("text")

    app.patient_var.set("Ayşe Yılmaz")
    app._open_patient_history()
    app.update()
    pencere = app._patient_history_window
    agac = [w for w in pencere.winfo_children()[0].winfo_children() if w.winfo_class() == "Treeview"][0]
    assert [agac.item(i, "values")[1] for i in agac.get_children()] == ["MAJEZIK 100MG 30 TABLET", "PAROL 500MG 20 TABLET"]
    pencere.destroy()


def test_doz_saati_eklenir_ve_ikinci_kez_ust_uste_binmez(app):
    app._add_dose_clock()
    assert "doz zamanı seçin" in app.status_label.cget("text")
    # Zaman seçilmeden yazılan "3x1": saatler eşit aralıkla önerilir
    app.instructions_text.insert("1.0", "Günde 3x1 tok karnına yutulacak")
    app._add_dose_clock()
    ilk = app.instructions_text.get("1.0", "end").strip()
    assert ilk == "Günde 3x1 tok karnına yutulacak (Saat: 08:00 - 14:00 - 22:00)"
    app._add_dose_clock()
    assert app.instructions_text.get("1.0", "end").strip() == ilk, "ikinci kez eklenince üst üste binmez"
    # Zaman düğmeleri seçiliyse onların saatleri kullanılır
    app._toggle_dose_time("sabah")
    app._toggle_dose_time("gece")
    app._add_dose_clock()
    assert app.instructions_text.get("1.0", "end").strip().endswith("(Saat: 08:00 - 23:00)")


def test_talimat_etikete_sigmiyorsa_uyari_gorunur(app):
    app.active_profile["label_template"] = "thermal_50x30"
    app.instructions_text.insert("1.0", "x" * 40)
    app._refresh_preview()
    assert app.fit_label.cget("text") == "40 / 90 karakter"
    app.instructions_text.insert("1.0", "y" * 60)
    app._refresh_preview()
    assert "sığmayabilir" in app.fit_label.cget("text")
    app.active_profile["label_template"] = "thermal_80x50"
    app._refresh_preview()
    assert app.fit_label.cget("text") == "100 / 220 karakter"


def test_talimat_panoya_kopyalanir(app):
    app._copy_instruction()
    assert "Kopyalanacak talimat yok" in app.status_label.cget("text")
    app.instructions_text.insert("1.0", "Günde 3x1 aç karnına")
    app._copy_instruction()
    assert app.clipboard_get() == "Günde 3x1 aç karnına"


def test_kopyalanan_talimat_medula_recetesi_sanilmaz(app, monkeypatch):
    """Pano izleyicisi kendi kopyaladığımız metni reçete diye içeri alıp soru penceresi açmamalı."""
    from eczane_etiket import medula_watcher

    cagrilar = []
    monkeypatch.setattr(medula_watcher, "is_medula_prescription_text", lambda _t: True)
    monkeypatch.setattr(app, "_handle_auto_medula_rx", lambda *a, **k: cagrilar.append(a))
    monkeypatch.setattr(app, "after", lambda *a, **k: None)  # izleyici kendini yeniden kurmasın
    app.auto_medula_var.set(True)
    app.instructions_text.insert("1.0", "Günde 2x1 tok karnına yutulacak, 10 gün kullanılacak")
    app._copy_instruction()
    app._poll_clipboard_for_medula()
    assert cagrilar == []

    # Karşılaştırma: dışarıdan kopyalanan başka bir metin yakalanır (denetim gerçekten çalışıyor)
    app.clipboard_clear()
    app.clipboard_append("Başka programdan kopyalanan uzun reçete metni")
    app._poll_clipboard_for_medula()
    assert len(cagrilar) == 1


def test_temizlenen_form_geri_gelir(app):
    app.drug_var.set("PAROL 500MG 20 TABLET")
    app._on_drug_selected()
    app.patient_var.set("Ayşe Yılmaz")
    app.note_var.set("Penisilin alerjisi")
    app.instructions_text.delete("1.0", "end")
    app.instructions_text.insert("1.0", "Günde 2x1 tok karnına")
    app._toggle_warning_chip("Çalkalayınız")
    app._toggle_dose_time("aksam")
    app._set_food_status("ac")
    onceki_talimat = app.instructions_text.get("1.0", "end").strip()

    app._clear_form()
    assert app.drug_var.get() == "" and app.patient_var.get() == ""
    app._restore_last_cleared()
    assert app.drug_var.get() == "PAROL 500MG 20 TABLET"
    assert app.patient_var.get() == "Ayşe Yılmaz"
    assert app.note_var.get() == "Penisilin alerjisi"
    assert app.instructions_text.get("1.0", "end").strip() == onceki_talimat
    assert app.active_warning_tags == {"Çalkalayınız"}
    assert app.dose_times["aksam"] is True and app.food_status.get() == "ac"

    app._restore_last_cleared()
    assert "Geri getirilecek" in app.status_label.cget("text"), "ikinci kez geri alınacak bir şey yok"


def test_yarim_kalan_etiket_taslaktan_geri_yuklenir(app, temiz_durum):
    app.drug_var.set("MAJEZIK 100MG 30 TABLET")
    app.patient_var.set("Fatma Demir")
    app.instructions_text.insert("1.0", "Günde 1x1 tok karnına")
    assert ui_extras.save_draft(app._form_snapshot()) is True
    assert (temiz_durum / ui_extras.DRAFT_NAME).exists()

    # Program yeniden açılmış gibi: form boş, taslak diskte
    for var in (app.drug_var, app.patient_var):
        var.set("")
    app.instructions_text.delete("1.0", "end")
    app._offer_draft_restore()
    app.update()
    assert app.draft_banner.winfo_ismapped()
    assert "MAJEZIK 100MG 30 TABLET" in app.draft_banner_label.cget("text")
    app._restore_draft()
    app.update()
    assert not app.draft_banner.winfo_ismapped()
    assert app.drug_var.get() == "MAJEZIK 100MG 30 TABLET" and app.patient_var.get() == "Fatma Demir"
    assert app.instructions_text.get("1.0", "end").strip() == "Günde 1x1 tok karnına"

    # Form doluyken taslak önerilmez; temizleyince taslak da silinir
    app._offer_draft_restore()
    assert not app.draft_banner.winfo_ismapped()
    app._clear_form()
    assert ui_extras.load_draft() is None


def test_taslak_silinebilir(app):
    ui_extras.save_draft({"drug": "PAROL", "instructions": "Günde 1x1"})
    app._offer_draft_restore()
    app.update()
    assert app.draft_banner.winfo_ismapped()
    app._discard_draft()
    app.update()
    assert not app.draft_banner.winfo_ismapped()
    assert ui_extras.load_draft() is None
    assert app.drug_var.get() == ""


def test_komut_arama_islemi_bulur_ve_calistirir(app):
    adlar = [c[0] for c in app._command_list()]
    assert len(adlar) == len(set(adlar)) and len(adlar) >= 20
    app.drug_var.set("PAROL 500MG 20 TABLET")
    app._open_command_palette()
    app.update()
    assert app._palette.winfo_exists()
    app._palette_query.set("formu temiz")
    app.update()
    app._palette_run()
    for _ in range(5):
        app.update()
        app.after(20)
    app.update()
    assert not app._palette.winfo_exists()
    assert app.drug_var.get() == "", "seçilen komut (Formu temizle) çalıştı"


def test_yazi_boyutu_ve_pencere_durumu_kaydedilir(app):
    app.ui_scale_var.set("%130")
    app._on_ui_scale_selected()
    assert ui_extras.load_ui_settings()["ui_scale"] == 130
    assert "yeniden açıldığında" in app.status_label.cget("text")
    app._save_window_state()
    ayar = ui_extras.load_ui_settings()
    assert ayar["ui_scale"] == 130
    assert ayar["maximized"] in (True, False)
    if not ayar["maximized"]:
        assert ui_extras.valid_geometry(ayar["geometry"])
    app.ui_scale_var.set("%100")
    app._on_ui_scale_selected()


def test_son_etiket_tekrar_yazdirma_gecmis_bosken_uyarir(app):
    app._reprint_last()
    assert "Henüz basılmış etiket yok" in app.status_label.cget("text")
