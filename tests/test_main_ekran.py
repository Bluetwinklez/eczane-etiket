"""Ana ekranın yeni düzeni ve kolaylık özellikleri (gerçek Tk penceresiyle)."""
import tkinter as tk
from tkinter import ttk

import pytest

from eczane_etiket import data, history, paths, profiles, ui_extras
from eczane_etiket.main import AUTOSAVE_MS, App, RIGHT_PANEL_WIDTH


@pytest.fixture(scope="module")
def app(app_olusturucu):
    instance = app_olusturucu(App)
    if instance._autosave_after_id is not None:
        instance.after_cancel(instance._autosave_after_id)
        instance._autosave_after_id = None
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
    ekran_genisligi = app.winfo_screenwidth()
    ekran_yuksekligi = app.winfo_screenheight()
    en_az_genislik = min(ui_extras.MIN_WIDTH, ekran_genisligi)
    en_az_yukseklik = min(ui_extras.MIN_HEIGHT, ekran_yuksekligi)
    assert app.minsize() == (en_az_genislik, en_az_yukseklik)
    # Büyütülmüş pencerenin genişliğini işletim sisteminin çalışma alanı belirler.
    buyutulmus = app._is_maximized()
    onceki_geometri = app.geometry()
    try:
        app._set_maximized(False)
        app.geometry(ui_extras.initial_geometry(ekran_genisligi, ekran_yuksekligi))
        app.update()
        assert en_az_genislik <= app.winfo_width() <= ekran_genisligi
    finally:
        if buyutulmus:
            app._set_maximized(True)
        else:
            app.geometry(onceki_geometri)
        app.update()
    sag = app.history_tree.master.master.winfo_width()
    assert 298 <= sag <= RIGHT_PANEL_WIDTH + 2, "sağ sütun pencereye göre 300-400 arası sabit genişlikte"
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


def test_bekleyen_taslak_karari_verilmeden_otomatik_kayit_dosyayi_degistirmez(app, temiz_durum, monkeypatch):
    planlanan = []
    monkeypatch.setattr(app, "after", lambda ms, fn=None, *a: planlanan.append((ms, fn)))

    taslak_yolu = temiz_durum / ui_extras.DRAFT_NAME
    assert ui_extras.save_draft({
        "drug": "SENTETIK ILAC 250MG",
        "patient": "Deneme Hasta",
        "instructions": "Günde 2x1 tok karnına",
    }) is True
    ilk_icerik = taslak_yolu.read_text(encoding="utf-8")

    # Bekleyen geri yükleme afişi açıkken otomatik kayıt mevcut dosyayı silmez ya da üzerine yazmaz
    app._offer_draft_restore()
    app.update()
    assert app.draft_banner.winfo_ismapped()

    app._autosave_draft()
    assert taslak_yolu.exists()
    assert taslak_yolu.read_text(encoding="utf-8") == ilk_icerik
    assert app.draft_banner.winfo_ismapped()
    assert planlanan[-1] == (AUTOSAVE_MS, app._autosave_draft)

    # Geri yükleme kararı sonrasında değişiklikler otomatik kayıtla diske yazılır
    app._restore_draft()
    app.update()
    assert not app.draft_banner.winfo_ismapped()
    assert app.drug_var.get() == "SENTETIK ILAC 250MG"
    app.note_var.set("Sentetik takip notu")
    app._autosave_draft()
    guncel = ui_extras.load_draft()
    assert guncel is not None
    assert guncel["drug"] == "SENTETIK ILAC 250MG"
    assert guncel["note"] == "Sentetik takip notu"


def test_bekleyen_taslak_silindikten_sonra_yeni_taslak_otomatik_kaydedilir(app, temiz_durum, monkeypatch):
    if app._autosave_after_id is not None:
        app.after_cancel(app._autosave_after_id)
        app._autosave_after_id = None
    planlanan = []
    monkeypatch.setattr(app, "after", lambda ms, fn=None, *a: planlanan.append((ms, fn)))

    taslak_yolu = temiz_durum / ui_extras.DRAFT_NAME
    assert ui_extras.save_draft({
        "drug": "SENTETIK ESKI 100MG",
        "instructions": "Günde 1x1 aç karnına",
    }) is True
    eski_icerik = taslak_yolu.read_text(encoding="utf-8")

    app._offer_draft_restore()
    app.update()
    assert app.draft_banner.winfo_ismapped()

    # Karar verilmeden form düzenlense bile eski taslak dosyası korunur
    app.note_var.set("Karar oncesi not")
    app._autosave_draft()
    assert taslak_yolu.read_text(encoding="utf-8") == eski_icerik

    # Sil kararı sonrası eski dosya kalkar, yeni girilen form normal otomatik kaydedilir
    app._discard_draft()
    app.update()
    assert not app.draft_banner.winfo_ismapped()
    assert not taslak_yolu.exists()

    app.drug_var.set("SENTETIK YENI 500MG")
    app.instructions_text.insert("1.0", "Günde 3x1 tok karnına")
    app._autosave_draft()
    yeni = ui_extras.load_draft()
    assert yeni is not None
    assert yeni["drug"] == "SENTETIK YENI 500MG"
    assert yeni["instructions"] == "Günde 3x1 tok karnına"
    assert planlanan[-1] == (AUTOSAVE_MS, app._autosave_draft)


def _sahte_taslak_uygulamasi(snapshot, *, checked=False, pending_draft=None, restore_after_id="restore-400"):
    from types import SimpleNamespace

    sahte = App.__new__(App)
    sahte.tk = object()  # Tk.__getattr__ özyinelemesini önler; kök Tk açılmaz
    sahte._closing = False
    sahte._pending_draft = pending_draft
    sahte._draft_restore_checked = checked
    sahte._draft_restore_after_id = restore_after_id
    sahte._preview_after_id = None
    sahte._drug_search_after_id = None
    sahte._clipboard_after_id = None
    sahte._autosave_after_id = "after-autosave"
    sahte.medula_server = None
    sahte._iptal_edilenler = []
    sahte._yok_edildi = False
    sahte._durum_mesajlari = []
    sahte._afis_gorunur = False
    sahte._afis_metni = ""
    sahte._fav_top_bar = object()
    sahte.draft_banner_label = SimpleNamespace(config=lambda **kw: setattr(sahte, "_afis_metni", kw.get("text", "")))
    sahte.draft_banner = SimpleNamespace(
        pack=lambda **kw: setattr(sahte, "_afis_gorunur", True),
        pack_forget=lambda: setattr(sahte, "_afis_gorunur", False),
    )
    sahte.after_cancel = lambda aid: sahte._iptal_edilenler.append(aid)
    sahte._save_window_state = lambda: None
    sahte._form_snapshot = lambda: dict(snapshot)
    sahte._show_status = lambda msg, **_kw: sahte._durum_mesajlari.append(msg)
    sahte.destroy = lambda: setattr(sahte, "_yok_edildi", True)
    return sahte


def test_acilis_taslak_kontrolu_tamamlanmadan_erken_kapanis_taslagi_korur(tmp_path, monkeypatch):
    monkeypatch.setattr(paths, "DATA_DIR", tmp_path)
    taslak_yolu = tmp_path / ui_extras.DRAFT_NAME
    bos_form = {"drug": "", "patient": "", "instructions": ""}
    dolu_form = {
        "drug": "SENTETIK YENI 500MG",
        "patient": "Yeni Hasta",
        "instructions": "Günde 1x1 aç karnına",
    }

    assert ui_extras.save_draft({
        "drug": "SENTETIK ERKEN 250MG",
        "patient": "Deneme Hasta",
        "instructions": "Günde 2x1 tok karnına",
    }) is True
    eski_icerik = taslak_yolu.read_text(encoding="utf-8")

    # 1. Açılış kontrolü (400ms) tamamlanmadan boş formla kapanış: mevcut taslak korunur
    erken = _sahte_taslak_uygulamasi(bos_form, checked=False, restore_after_id="restore-400")
    erken._on_app_close()
    assert erken._yok_edildi is True
    assert "restore-400" in erken._iptal_edilenler
    assert erken._draft_restore_after_id is None
    assert taslak_yolu.exists()
    assert taslak_yolu.read_text(encoding="utf-8") == eski_icerik

    # 2. Açılış kontrolü tamamlanmadan dolu yeni formla kapanış: yeni form taslak olarak kaydedilir
    yeni_dolu = _sahte_taslak_uygulamasi(dolu_form, checked=False, restore_after_id="restore-400")
    yeni_dolu._on_app_close()
    assert yeni_dolu._yok_edildi is True
    assert "restore-400" in yeni_dolu._iptal_edilenler
    kayitli = ui_extras.load_draft()
    assert kayitli is not None
    assert kayitli["drug"] == "SENTETIK YENI 500MG"
    assert kayitli["patient"] == "Yeni Hasta"

    # 3. Kullanıcı açıkça sil dediğinde mevcut taslak silinir ve kapanışta geri gelmez
    silinen = _sahte_taslak_uygulamasi(bos_form, checked=False, restore_after_id="restore-400")
    silinen._discard_draft()
    assert silinen._draft_restore_checked is True
    assert "restore-400" in silinen._iptal_edilenler
    assert not taslak_yolu.exists()
    silinen._on_app_close()
    assert not taslak_yolu.exists()

    # 4. Açılış kontrolü çalıştıktan sonra bekleyen karar korunur; normal kapanış kaydı sürer
    assert ui_extras.save_draft({
        "drug": "SENTETIK NORMAL 100MG",
        "instructions": "Günde 3x1 tok karnına",
    }) is True
    normal_icerik = taslak_yolu.read_text(encoding="utf-8")

    bekleyen = _sahte_taslak_uygulamasi(bos_form, checked=False, restore_after_id="restore-400")
    bekleyen._offer_draft_restore()
    assert bekleyen._draft_restore_checked is True
    assert bekleyen._draft_restore_after_id is None
    assert bekleyen._pending_draft is not None
    assert bekleyen._afis_gorunur is True
    bekleyen._on_app_close()
    assert taslak_yolu.read_text(encoding="utf-8") == normal_icerik

    normal_dolu = _sahte_taslak_uygulamasi(dolu_form, checked=True, restore_after_id=None)
    normal_dolu._on_app_close()
    assert ui_extras.load_draft()["drug"] == "SENTETIK YENI 500MG"

    normal_bos = _sahte_taslak_uygulamasi(bos_form, checked=True, restore_after_id=None)
    normal_bos._on_app_close()
    assert ui_extras.load_draft() is None
    assert not taslak_yolu.exists()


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


def test_dar_pencerede_form_tek_sutuna_iner_genis_pencerede_geri_doner(app):
    barkod = app._barcode_entry.master
    ilac = app.drug_combo
    app._reflow_form(True)
    app.update()
    assert int(ilac.grid_info()["row"]) == 0 and int(ilac.grid_info()["column"]) == 1
    assert int(barkod.grid_info()["row"]) == 1 and int(barkod.grid_info()["column"]) == 1, "barkod alanı alt satıra iner"
    assert int(app.rehber_hint.grid_info()["row"]) == 10, "tam satır bilgi notu en altta kalır"
    app._reflow_form(False)
    app.update()
    assert int(barkod.grid_info()["row"]) == 0 and int(barkod.grid_info()["column"]) == 3
    assert int(app.rehber_hint.grid_info()["row"]) == 5


def test_karsilama_satiri_eczane_adini_ve_gunun_sayilarini_gosterir(app):
    app.active_profile = {**app.active_profile, "name": "Deneme Eczanesi", "phone": "0212 000 00 00"}
    app._update_profile_display()
    assert app.hero_title.cget("text") == "Merhaba, Deneme Eczanesi"
    assert "0212 000 00 00" in app.profile_badge.cget("text")
    _kayit("Ayşe Yılmaz", "PAROL 500MG 20 TABLET")
    _kayit("Ayşe Yılmaz", "MAJEZIK 100MG 30 TABLET")
    app._refresh_history_list()
    assert app.hero_numbers["labels"].cget("text") == "2"
    assert app.hero_numbers["patients"].cget("text") == "1"
    assert app.hero_numbers["drugs"].cget("text") == str(len(app.drug_list))


def test_butun_temalar_uygulanir_ve_dugmeler_yuvarlak_olur(app):
    from tkinter import ttk

    from eczane_etiket import theme

    for anahtar in theme.THEMES:
        app._switch_theme(anahtar)
        app.update()
        assert app.theme_colors["key"] == anahtar
        yerlesim = str(ttk.Style().layout("Success.TButton"))
        assert "Round" in yerlesim and "Success.TButton.bg" in yerlesim, anahtar
        assert "card" in str(ttk.Style().layout("TLabelframe")), anahtar
    app._switch_theme(theme.DEFAULT_THEME)


def test_ilac_secilince_rehber_ozeti_gorunur(app):
    app.drug_var.set("LIPITOR 20MG 30 TABLET")
    app._refresh_preview()
    metin = app.rehber_hint.cget("text")
    assert "Atorvastatin" in metin and "SUT 4.2.28" in metin
    app.drug_var.set("XANAX 0.5MG")
    app._refresh_preview()
    assert "Yeşil reçete" in app.rehber_hint.cget("text")
    app.drug_var.set("PAROL 500MG 20 TABLET")
    app._refresh_preview()
    assert "Rapor gerekmez" in app.rehber_hint.cget("text")
    app.drug_var.set("Tanınmayan Ürün")
    app._refresh_preview()
    assert app.rehber_hint.cget("text") == ""


def test_rehber_penceresi_ilac_rapor_majistral_ve_hesap(app):
    pencere = app._open_rehber_for_drug()
    app.update()
    assert pencere.ilac_liste.size() == len(__import__("eczane_etiket").rehber.ETKEN_MADDELER), "ilaç yokken bütün liste"

    app.drug_var.set("LIPITOR 20MG 30 TABLET")
    assert app._open_rehber_for_drug() is pencere, "ikinci kez açılınca aynı pencere kullanılır"
    app.update()
    metin = pencere.ilac_metin.get("1.0", "end")
    assert metin.startswith("Atorvastatin") and "Kas ağrısı" in metin and "SUT 4.2.28" in metin

    # Eczacı notu kaydedilir ve yeniden açılınca gelir
    pencere.ilac_not.insert("1.0", "Bizde 20 mg stokta")
    pencere._ilac_not_kaydet()
    pencere._ilac_goster()
    assert pencere.ilac_not.get("1.0", "end").strip() == "Bizde 20 mg stokta"

    # Rapor kuralına geçiş
    pencere._ilac_rapora_git()
    app.update()
    assert "Kolesterol düşürücüler" in pencere.rapor_metin.get("1.0", "end")
    pencere.rapor_arama.set("insulin")
    app.update()
    assert "Diyabet" in pencere.rapor_metin.get("1.0", "end")
    pencere.rapor_arama.set("olmayan grup xyz")
    app.update()
    assert "Sonuç bulunamadı" in pencere.rapor_metin.get("1.0", "end")

    # Majistral: miktar değişince bileşim ölçeklenir, bozuk miktarda uyarı çıkar
    pencere.goster("majistral", "salisilik")
    pencere.maj_miktar.set("30")
    app.update()
    govde = pencere.maj_metin.get("1.0", "end")
    assert "Salisilik asit: 0.6 g" in govde and "Beyaz vazelin: 29.4 g" in govde
    pencere.maj_miktar.set("abc")
    app.update()
    assert "Geçerli bir toplam miktar" in pencere.maj_metin.get("1.0", "end")

    # Hesaplar: sonuç anında güncellenir, bozuk girdide hata yazısı çıkar
    degiskenler, sonuc = pencere.hesap["yuzde"]
    degiskenler[0].set("5")
    degiskenler[1].set("200")
    assert "Etken madde: 10" in sonuc.cget("text")
    degiskenler[0].set("150")
    assert sonuc.cget("text").startswith("⚠")

    # Etkileşim
    pencere.etk_giris.insert("1.0", "Coraspin, Voltaren")
    pencere._etk_kontrol()
    assert "CRITICAL" in pencere.etk_metin.get("1.0", "end")
    pencere.etk_giris.delete("1.0", "end")
    pencere._etk_kontrol()
    assert "en az bir ilaç" in pencere.etk_metin.get("1.0", "end")
    pencere.destroy()


def test_majistral_formulu_etikete_aktarilir(app):
    import datetime as dt

    pencere = app._open_rehber("majistral", "kalamin")
    pencere.maj_miktar.set("60")
    app.update()
    pencere._maj_etikete_aktar()
    app.update()
    assert not pencere.winfo_exists()
    assert app.drug_var.get() == "Kalamin losyonu"
    assert app.package_var.get() == "60 g/ml"
    assert "çalkalayınız" in app.instructions_text.get("1.0", "end").lower()
    assert "Çalkalayınız" in app.active_warning_tags
    assert app.end_date_var.get() == (dt.date.today() + dt.timedelta(days=30)).strftime("%d.%m.%Y"), "sulu haricen: 30 gün"
    assert app.purpose_var.get().startswith("HARİCEN KULLANILIR")


def test_onizlemede_ambalaj_yinelenmez_ve_renkli_serit_tek_satirdir(app):
    app.drug_var.set("AUGMENTIN BID 1000MG 14 TABLET")
    app._on_drug_selected()
    app._toggle_warning_chip("Çalkalayınız")
    app._refresh_preview()
    metin = app.preview_text.get("1.0", "end")
    assert "14 TABLET 14 Tablet" not in metin
    assert metin.count("14 TABLET") == 1
    for etiket in ("banner", "warning_badge"):
        aralik = app.preview_text.tag_ranges(etiket)
        assert aralik, etiket
        bas, son = (str(x) for x in aralik[:2])
        assert int(son.split(".")[0]) - int(bas.split(".")[0]) <= 1, f"{etiket} şeridi tek satırı kaplar"


def _rehberi_kapat(app):
    mevcut = getattr(app, "_rehber_penceresi", None)
    if mevcut is not None and mevcut.winfo_exists():
        mevcut.destroy()
    app._rehber_penceresi = None
    app.update()


def test_rehber_kucuk_pencerede_uyari_gorunur_ve_hesaplar_kaydirilir(app):
    """En küçük boyutta genel uyarı satırı kaybolmaz; Hesaplar sekmesinin son kartı kaydırılarak görülür."""
    _rehberi_kapat(app)
    pencere = app._open_rehber_for_drug()
    genislik, yukseklik = pencere.minsize()
    pencere.geometry(f"{genislik}x{yukseklik}")
    pencere.update()

    # Uyarı, sekmelerden önce alta yerleştirilir: pencere ne kadar küçülürse küçülsün yeri ayrılır
    from eczane_etiket import rehber

    uyari = [w for w in pencere.pack_slaves() if w.winfo_class() == "TLabel" and rehber.GENEL_UYARI in str(w.cget("text"))]
    assert len(uyari) == 1
    uyari = uyari[0]
    assert uyari.winfo_ismapped() and uyari.winfo_height() > 1
    alt = uyari.winfo_y() + uyari.winfo_height()
    assert alt <= pencere.winfo_height(), (alt, pencere.winfo_height())
    sira = pencere.pack_slaves()
    assert sira.index(uyari) < sira.index(pencere.defter), "uyarı sekmelerden önce yerleşir"

    # Hesaplar: içerik kaydırılabilir alanda; en alttaki çocuk dozu sonucu kaydırınca görünür
    pencere.goster("hesap")
    pencere.update()
    tuval = pencere.hesap_tuval
    ic = tuval.nametowidget(tuval.itemcget(tuval.find_all()[0], "window"))
    assert tuval.bbox("all")[3] >= ic.winfo_reqheight()
    tuval.yview_moveto(1.0)
    pencere.update()
    _degiskenler, sonuc = pencere.hesap["cocuk"]
    sonuc_alt = sonuc.winfo_rooty() + sonuc.winfo_height()
    assert sonuc.winfo_rooty() >= tuval.winfo_rooty() - 1
    assert sonuc_alt <= tuval.winfo_rooty() + tuval.winfo_height() + 1, (sonuc_alt, tuval.winfo_rooty(), tuval.winfo_height())
    _rehberi_kapat(app)


def test_rehber_kucuk_ekranda_ekrandan_buyuk_acilmaz(app, monkeypatch):
    from eczane_etiket import rehber_ui

    _rehberi_kapat(app)
    monkeypatch.setattr(rehber_ui.RehberPenceresi, "winfo_screenwidth", lambda self: 1024)
    monkeypatch.setattr(rehber_ui.RehberPenceresi, "winfo_screenheight", lambda self: 600)
    pencere = app._open_rehber_for_drug()
    pencere.update_idletasks()
    boyut = pencere.geometry().split("+")[0]
    genislik, yukseklik = (int(x) for x in boyut.split("x"))
    assert genislik <= 1024 - 40 and yukseklik <= 600 - 80, boyut
    assert pencere.minsize()[0] <= genislik and pencere.minsize()[1] <= yukseklik
    _rehberi_kapat(app)


def _gecmis_sec(app, hasta="Deneme Hasta", ilac="SENTETIK ILAC 500MG"):
    _kayit(hasta, ilac, "Günde 2x1 tok karnına")
    app._refresh_history_list()
    satirlar = app.history_tree.get_children()
    app.history_tree.selection_set(satirlar[0])


def _tmp_pdf_yonlendir(monkeypatch, tmp_path):
    from eczane_etiket import main as main_mod

    gercek = main_mod.tempfile.NamedTemporaryFile

    def _olustur(*args, **kwargs):
        kwargs.setdefault("dir", tmp_path)
        return gercek(*args, **kwargs)

    monkeypatch.setattr(main_mod.tempfile, "NamedTemporaryFile", _olustur)
    return main_mod


def test_gecmis_tekrar_yazdirma_gecici_dosya_ve_render_hatasini_yakalar(app, tmp_path, monkeypatch):
    from pathlib import Path
    from eczane_etiket import main as main_mod

    _gecmis_sec(app)
    hatalar = []
    yazdir_cagrilar = []
    monkeypatch.setattr(main_mod.messagebox, "showerror", lambda baslik, mesaj: hatalar.append((baslik, mesaj)))
    monkeypatch.setattr(main_mod, "print_pdf", lambda *a, **k: yazdir_cagrilar.append((a, k)) or (True, None))

    # 1. Geçici PDF oluşturma (allocation) hatası
    with monkeypatch.context() as mp:
        mp.setattr(main_mod.tempfile, "NamedTemporaryFile", lambda *a, **k: (_ for _ in ()).throw(OSError("disk dolu")))
        app._reprint_selected_history()
    assert hatalar == [("Yazdırma Hatası", "Etiket PDF'i oluşturulamadı:\ndisk dolu")]
    assert yazdir_cagrilar == []
    assert len(history.load_history()) == 1

    # 2. PDF çizim (render) hatası: oluşturulan geçici dosya temizlenir
    hatalar.clear()
    _tmp_pdf_yonlendir(monkeypatch, tmp_path)
    olusan = []

    def _bozuk_pdf(_profil, _girdiler, yol):
        olusan.append(Path(yol))
        raise RuntimeError("çizim hatası")

    monkeypatch.setattr(main_mod, "build_label_pdf", _bozuk_pdf)
    app._reprint_selected_history()
    assert len(olusan) == 1 and not olusan[0].exists()
    assert list(tmp_path.glob("*.pdf")) == []
    assert hatalar == [("Yazdırma Hatası", "Etiket PDF'i oluşturulamadı:\nçizim hatası")]
    assert yazdir_cagrilar == []
    assert len(history.load_history()) == 1


def test_gecmis_tekrar_yazdirma_basarisiz_ve_beklenmeyen_yazici_hatasinda_temizler(app, tmp_path, monkeypatch):
    from pathlib import Path

    main_mod = _tmp_pdf_yonlendir(monkeypatch, tmp_path)
    _gecmis_sec(app)
    hatalar = []
    cagrilar = []
    monkeypatch.setattr(main_mod.messagebox, "showerror", lambda baslik, mesaj: hatalar.append((baslik, mesaj)))
    monkeypatch.setattr(main_mod, "build_label_pdf", lambda _p, _e, yol: Path(yol).write_bytes(b"%PDF-1.4"))

    onceki_yazici = app.selected_printer_var.get()
    try:
        app.selected_printer_var.set("  Termal-1  ")

        # 1. Başarısız yazıcı dönüşü
        def _basarisiz_yazdir(yol, printer_name=None):
            cagrilar.append((Path(yol), printer_name))
            return False, "yazıcı çevrimdışı"

        monkeypatch.setattr(main_mod, "print_pdf", _basarisiz_yazdir)
        app._reprint_selected_history()
        assert len(cagrilar) == 1
        assert cagrilar[0][1] == "Termal-1"
        assert not cagrilar[0][0].exists()
        assert hatalar == [("Yazdırma Hatası", "Etiket yazıcıya gönderilemedi: yazıcı çevrimdışı")]
        assert len(history.load_history()) == 1

        # 2. Yazdırma sırasında beklenmeyen istisna
        hatalar.clear()
        cagrilar.clear()

        def _coken_yazdir(yol, printer_name=None):
            cagrilar.append((Path(yol), printer_name))
            raise RuntimeError("spooler hatası")

        monkeypatch.setattr(main_mod, "print_pdf", _coken_yazdir)
        app._reprint_selected_history()
        assert len(cagrilar) == 1
        assert not cagrilar[0][0].exists()
        assert hatalar == [("Yazdırma Hatası", "Etiket yazıcıya gönderilemedi:\nspooler hatası")]
        assert len(history.load_history()) == 1
    finally:
        app.selected_printer_var.set(onceki_yazici)


def test_gecmis_tekrar_yazdirma_basarili_olunca_dosyayi_korur_ve_gecmisi_gunceller(app, tmp_path, monkeypatch):
    from pathlib import Path

    main_mod = _tmp_pdf_yonlendir(monkeypatch, tmp_path)
    _gecmis_sec(app, hasta="Sentetik Hasta", ilac="SENTETIK TABLET 100MG")
    hatalar = []
    cagrilar = []
    monkeypatch.setattr(main_mod.messagebox, "showerror", lambda baslik, mesaj: hatalar.append((baslik, mesaj)))
    monkeypatch.setattr(main_mod, "build_label_pdf", lambda _p, _e, yol: Path(yol).write_bytes(b"%PDF-1.4"))

    def _basarili_yazdir(yol, printer_name=None):
        cagrilar.append((Path(yol), printer_name))
        return True, None

    monkeypatch.setattr(main_mod, "print_pdf", _basarili_yazdir)

    onceki_yazici = app.selected_printer_var.get()
    try:
        app.selected_printer_var.set("  Termal-2  ")
        app._reprint_selected_history()
    finally:
        app.selected_printer_var.set(onceki_yazici)

    assert hatalar == []
    assert len(cagrilar) == 1
    yol, yazici = cagrilar[0]
    assert yazici == "Termal-2"
    assert yol.exists(), "başarılı yazdırmada PDF dosyası tüketici için korunur"
    assert len(history.load_history()) == 2
    assert "geçmişten tekrar yazdırıldı" in app.status_label.cget("text")


def _sahte_yazdirici_kur(monkeypatch, tmp_path):
    from pathlib import Path

    main_mod = _tmp_pdf_yonlendir(monkeypatch, tmp_path)
    basilan = []
    yazdir_cagrilar = []
    uyarilar = []
    hatalar = []

    def _pdf(_profil, girdiler, yol):
        basilan.append(list(girdiler))
        Path(yol).write_bytes(b"%PDF-1.4")

    def _yazdir(yol, printer_name=None):
        yazdir_cagrilar.append((Path(yol), printer_name))
        return True, None

    monkeypatch.setattr(main_mod, "build_label_pdf", _pdf)
    monkeypatch.setattr(main_mod, "print_pdf", _yazdir)
    monkeypatch.setattr(main_mod.messagebox, "showwarning", lambda baslik, mesaj, **k: uyarilar.append((baslik, mesaj)))
    monkeypatch.setattr(main_mod.messagebox, "showerror", lambda baslik, mesaj, **k: hatalar.append((baslik, mesaj)))
    return basilan, yazdir_cagrilar, uyarilar, hatalar


def _buyutulmus_pencere(app):
    app._open_zoom_preview()
    pencere = next(w for w in app.winfo_children() if isinstance(w, tk.Toplevel) and w.title() == "Büyütülmüş Etiket Önizleme")
    pencere.update()
    pencere.focus_force()
    pencere.update()
    return pencere


def _buyutulmus_varlik(pencere, sinif, metin=None):
    for child in pencere.winfo_children():
        if isinstance(child, sinif) and (metin is None or metin in child.cget("text")):
            return child
        sonuc = _buyutulmus_varlik(child, sinif, metin)
        if sonuc is not None:
            return sonuc
    return None


def test_buyutulmus_onizleme_form_degisince_once_gunceller_ikinci_onayda_yazdirir(app, tmp_path, monkeypatch):
    basilan, yazdir_cagrilar, uyarilar, hatalar = _sahte_yazdirici_kur(monkeypatch, tmp_path)

    app.patient_var.set("Sentetik Hasta A")
    app.drug_var.set("SENTETIK ILAC A 500MG")
    app.instructions_text.insert("1.0", "Günde 1x1 tok karnına")
    app._refresh_preview()

    pencere = _buyutulmus_pencere(app)
    pencere.update()
    try:
        assert "SENTETIK ILAC A 500MG" in _buyutulmus_varlik(pencere, tk.Text).get("1.0", "end")

        assert pencere.bind("<Control-p>")
        assert pencere.bind("<Escape>")

        # Önizleme açıkken ana form değişir
        app.drug_var.set("SENTETIK ILAC B 250MG")
        app.instructions_text.delete("1.0", "end")
        app.instructions_text.insert("1.0", "Günde 2x1 aç karnına")

        # İlk Yazdır: basmak yerine önizlemeyi günceller
        _buyutulmus_varlik(pencere, ttk.Button, "Yazdır").invoke()
        pencere.update()
        assert pencere.winfo_exists()
        assert basilan == [] and yazdir_cagrilar == []
        assert history.load_history() == []
        guncel_metin = _buyutulmus_varlik(pencere, tk.Text).get("1.0", "end")
        assert "SENTETIK ILAC B 250MG" in guncel_metin
        assert "SENTETIK ILAC A 500MG" not in guncel_metin
        assert _buyutulmus_varlik(pencere, tk.Label, "önizleme güncellendi").winfo_manager() == "pack"

        # İkinci Yazdır: kullanıcı onayladı, tekil etiket basılır ve geçmişe yazılır
        _buyutulmus_varlik(pencere, ttk.Button, "Yazdır").invoke()
        app.update()
        assert not pencere.winfo_exists()
        assert uyarilar == [] and hatalar == []
        assert len(basilan) == 1 and len(basilan[0]) == 1
        assert basilan[0][0].drug_name == "SENTETIK ILAC B 250MG"
        assert basilan[0][0].instructions == "Günde 2x1 aç karnına"
        assert len(yazdir_cagrilar) == 1
        gecmis = history.load_history()
        assert len(gecmis) == 1 and gecmis[0]["drug_name"] == "SENTETIK ILAC B 250MG"
    finally:
        if pencere.winfo_exists():
            pencere.destroy()


def test_buyutulmus_onizleme_toplu_yazdirmayi_korur(app, tmp_path, monkeypatch):
    basilan, yazdir_cagrilar, uyarilar, hatalar = _sahte_yazdirici_kur(monkeypatch, tmp_path)

    pencere = None
    try:
        app.batch_mode.set(True)
        app._on_mode_change()
        app.drug_var.set("SENTETIK TOPLU 1")
        app.instructions_text.insert("1.0", "Günde 1x1")
        app._add_to_batch()
        app.drug_var.set("SENTETIK TOPLU 2")
        app.instructions_text.insert("1.0", "Günde 2x1")
        app._add_to_batch()

        pencere = _buyutulmus_pencere(app)
        pencere.update()
        app.drug_var.set("SENTETIK FORM DEGISIMI")

        _buyutulmus_varlik(pencere, ttk.Button, "Yazdır").invoke()
        app.update()
        assert not pencere.winfo_exists()
        assert uyarilar == [] and hatalar == []
        assert len(basilan) == 1
        assert [e.drug_name for e in basilan[0]] == ["SENTETIK TOPLU 1", "SENTETIK TOPLU 2"]
        assert len(yazdir_cagrilar) == 1
        assert app.batch_entries == []
        assert len(history.load_history()) == 2
    finally:
        if pencere is not None and pencere.winfo_exists():
            pencere.destroy()
        app._clear_batch()
        app.batch_mode.set(False)
        app._on_mode_change()
