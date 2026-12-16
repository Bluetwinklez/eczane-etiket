"""Ön izleme gecikmeli çizim, ilaç arama gecikmesi ve pano yoklama aralığı testleri.

Gerçek zaman beklemesi (time.sleep) kullanılmaz; Tk after/after_cancel çağrıları
deterministik bir sahte zamanlayıcı ile yakalanıp tetiklenir.
"""

import os

import pytest

from eczane_etiket import main as main_mod
from eczane_etiket.main import (
    App,
    CLIPBOARD_POLL_ACTIVE_MS,
    CLIPBOARD_POLL_IDLE_MS,
    DRUG_SEARCH_DEBOUNCE_MS,
    PREVIEW_DEBOUNCE_MS,
)


class _SahteZamanlayici:
    """Tk after / after_cancel çağrılarını gerçek bekleme olmadan yönetir."""

    def __init__(self):
        self._sayac = 0
        self.bekleyen = {}
        self.gecmis = []

    def after(self, ms, func=None, *args):
        self._sayac += 1
        job_id = f"sahte-{self._sayac}"
        self.gecmis.append((ms, func))
        if func is not None:
            self.bekleyen[job_id] = (ms, lambda: func(*args))
        return job_id

    def after_cancel(self, job_id):
        self.bekleyen.pop(job_id, None)

    def hepsini_calistir(self):
        while self.bekleyen:
            job_id, (_, fn) = next(iter(self.bekleyen.items()))
            del self.bekleyen[job_id]
            fn()


class _Olay:
    def __init__(self, keysym: str):
        self.keysym = keysym


def _tus_bagini_hazirla(app, widget):
    # Aynı Tk bağını, masaüstü odağı gerektirmeyen olayla çalıştır.
    app.update_idletasks()
    bag = widget.bind("<KeyRelease>")
    assert bag
    widget.bind("<<TestKeyRelease>>", bag)


def test_ardisik_bes_degisken_yazimi_tek_onizleme_cizimi_uretir(app_olusturucu, monkeypatch):
    app = app_olusturucu(App)
    try:
        zamanlayici = _SahteZamanlayici()
        monkeypatch.setattr(app, "after", zamanlayici.after)
        monkeypatch.setattr(app, "after_cancel", zamanlayici.after_cancel)

        cagri_sayisi = 0
        gercek_refresh = app._refresh_preview

        def sayacli_refresh():
            nonlocal cagri_sayisi
            cagri_sayisi += 1
            gercek_refresh()

        monkeypatch.setattr(app, "_refresh_preview", sayacli_refresh)

        for deger in ("A", "Al", "Ali", "Ali ", "Ali V"):
            app.patient_var.set(deger)

        assert cagri_sayisi == 0
        assert len(zamanlayici.bekleyen) == 1
        assert all(ms == PREVIEW_DEBOUNCE_MS for ms, _ in zamanlayici.gecmis)

        zamanlayici.hepsini_calistir()

        assert cagri_sayisi == 1
        assert "Ali V" in app.preview_text.get("1.0", "end")
    finally:
        app.destroy()


def test_ardisik_bes_tus_olayi_tek_onizleme_cizimi_uretir(app_olusturucu, monkeypatch):
    app = app_olusturucu(App)
    try:
        zamanlayici = _SahteZamanlayici()
        monkeypatch.setattr(app, "after", zamanlayici.after)
        monkeypatch.setattr(app, "after_cancel", zamanlayici.after_cancel)

        cagri_sayisi = 0
        gercek_refresh = app._refresh_preview

        def sayacli_refresh():
            nonlocal cagri_sayisi
            cagri_sayisi += 1
            gercek_refresh()

        monkeypatch.setattr(app, "_refresh_preview", sayacli_refresh)

        _tus_bagini_hazirla(app, app.instructions_text)
        app.instructions_text.delete("1.0", "end")
        for harf in ("a", "b", "c", "d", "e"):
            app.instructions_text.insert("end", harf)
            app.instructions_text.event_generate("<<TestKeyRelease>>")

        assert cagri_sayisi == 0
        assert [ms for ms, _ in zamanlayici.gecmis] == [PREVIEW_DEBOUNCE_MS] * 5
        assert len(zamanlayici.bekleyen) == 1

        zamanlayici.hepsini_calistir()

        assert cagri_sayisi == 1
        assert "ABCDE" in app.preview_text.get("1.0", "end")

        # detail_text için de aynı gecikmeli davranış geçerli
        _tus_bagini_hazirla(app, app.detail_text)
        app.detail_text.delete("1.0", "end")
        for harf in ("k", "l", "m", "n", "o"):
            app.detail_text.insert("end", harf)
            app.detail_text.event_generate("<<TestKeyRelease>>")

        assert cagri_sayisi == 1
        assert [ms for ms, _ in zamanlayici.gecmis] == [PREVIEW_DEBOUNCE_MS] * 10
        assert len(zamanlayici.bekleyen) == 1

        zamanlayici.hepsini_calistir()

        assert cagri_sayisi == 2
        assert "klmno" in app.preview_text.get("1.0", "end")
    finally:
        app.destroy()


@pytest.mark.parametrize("islem", ["_on_print", "_on_save_pdf"])
def test_yazdirma_bekleyen_cizimi_tamamlar_ve_son_metni_basar(app_olusturucu, monkeypatch, tmp_path, islem):
    app = app_olusturucu(App)
    gecici_dosyalar = []
    try:
        zamanlayici = _SahteZamanlayici()
        monkeypatch.setattr(app, "after", zamanlayici.after)
        monkeypatch.setattr(app, "after_cancel", zamanlayici.after_cancel)

        app.drug_var.set("PAROL 500MG")
        app.instructions_text.delete("1.0", "end")
        app.instructions_text.insert("1.0", "ESKI TALIMAT")
        app._refresh_preview()
        assert "ESKI TALIMAT" in app.preview_text.get("1.0", "end")

        # Yeni metin yazılır, ama 150 ms zamanlayıcı henüz çalışmaz
        _tus_bagini_hazirla(app, app.instructions_text)
        app.instructions_text.delete("1.0", "end")
        app.instructions_text.insert("1.0", "YENI TALIMAT 2X1")
        app.instructions_text.event_generate("<<TestKeyRelease>>")
        bekleyen_onizleme_id = app._preview_after_id
        assert bekleyen_onizleme_id is not None
        assert "ESKI TALIMAT" in app.preview_text.get("1.0", "end")

        basilan_entries = []

        def sahte_pdf(profile, entries, path):
            gecici_dosyalar.append(path)
            assert app._preview_after_id is None
            assert bekleyen_onizleme_id not in zamanlayici.bekleyen
            assert "YENI TALIMAT 2X1" in app.preview_text.get("1.0", "end")
            basilan_entries.extend(entries)

        pdf_islemi = "build_label_pdf" if islem == "_on_print" else "export_label_pdf"
        monkeypatch.setattr(main_mod, pdf_islemi, sahte_pdf)
        monkeypatch.setattr(main_mod, "print_pdf", lambda path, printer_name=None: (True, None))
        monkeypatch.setattr(main_mod, "_beep_success", lambda: None)
        monkeypatch.setattr(main_mod, "show_toast", lambda *a, **kw: None)
        monkeypatch.setattr(app, "_log_and_bump", lambda entries: None)
        monkeypatch.setattr(main_mod.filedialog, "asksaveasfilename", lambda **kw: str(tmp_path / "etiket.pdf"))
        monkeypatch.setattr(main_mod.messagebox, "showinfo", lambda *a, **kw: None)

        getattr(app, islem)()

        assert len(basilan_entries) == 1
        assert basilan_entries[0].instructions == "YENI TALIMAT 2X1"
        assert app._preview_after_id is None
        assert bekleyen_onizleme_id not in zamanlayici.bekleyen
        assert "YENI TALIMAT 2X1" in app.preview_text.get("1.0", "end")
    finally:
        for yol in gecici_dosyalar:
            try:
                os.unlink(yol)
            except OSError:
                pass
        app.destroy()


def test_ilac_aramasi_bir_karakterde_calismaz_iki_karakterde_gecikmeyle_bir_kez_calisir(
    app_olusturucu, monkeypatch
):
    app = app_olusturucu(App)
    try:
        zamanlayici = _SahteZamanlayici()
        monkeypatch.setattr(app, "after", zamanlayici.after)
        monkeypatch.setattr(app, "after_cancel", zamanlayici.after_cancel)

        arama_cagrilari = []
        gercek_arama = main_mod.data.search_drugs

        def sayacli_arama(query, drug_list):
            arama_cagrilari.append(query)
            return gercek_arama(query, drug_list)

        monkeypatch.setattr(main_mod.data, "search_drugs", sayacli_arama)

        # 1 karakterde arama zamanlanmaz ve çalışmaz
        app.drug_var.set("p")
        app._on_drug_typed(_Olay("p"))
        assert app._drug_search_after_id is None
        zamanlayici.hepsini_calistir()
        assert arama_cagrilari == []

        # 2 ve 3 karakter art arda yazılınca önceki iptal edilir, gecikmeyle 1 kez çalışır
        app.drug_var.set("pa")
        app._on_drug_typed(_Olay("a"))
        ilk_id = app._drug_search_after_id
        assert ilk_id is not None
        assert zamanlayici.bekleyen[ilk_id][0] == DRUG_SEARCH_DEBOUNCE_MS
        assert arama_cagrilari == []

        app.drug_var.set("par")
        app._on_drug_typed(_Olay("r"))
        assert app._drug_search_after_id is not None
        assert app._drug_search_after_id != ilk_id
        assert ilk_id not in zamanlayici.bekleyen
        assert arama_cagrilari == []

        zamanlayici.hepsini_calistir()
        assert arama_cagrilari == ["par"]

        # Ok tuşları, Enter ve Escape yeni arama tetiklemez
        arama_cagrilari.clear()
        for tus in ("Up", "Down", "Left", "Right", "Return", "Escape"):
            app._on_drug_typed(_Olay(tus))
        assert app._drug_search_after_id is None
        assert arama_cagrilari == []
    finally:
        app.destroy()


def test_pano_yoklama_araligi_odak_durumuna_gore_secilir(app_olusturucu, monkeypatch):
    app = app_olusturucu(App)
    try:
        app.auto_medula_var.set(False)
        kaydedilen_araliklar = []

        def sahte_after(ms, func=None, *args):
            kaydedilen_araliklar.append(ms)
            return f"pano-{len(kaydedilen_araliklar)}"

        monkeypatch.setattr(app, "after", sahte_after)

        # Odakta ve normal durumda: 800 ms
        monkeypatch.setattr(app, "state", lambda: "normal")
        monkeypatch.setattr(app, "focus_displayof", lambda: app)
        app._poll_clipboard_for_medula()
        assert kaydedilen_araliklar[-1] == CLIPBOARD_POLL_ACTIVE_MS == 800

        # Odak dışında: 3000 ms
        monkeypatch.setattr(app, "state", lambda: "normal")
        monkeypatch.setattr(app, "focus_displayof", lambda: None)
        app._poll_clipboard_for_medula()
        assert kaydedilen_araliklar[-1] == CLIPBOARD_POLL_IDLE_MS == 3000

        # Simge durumunda: 3000 ms
        monkeypatch.setattr(app, "state", lambda: "iconic")
        monkeypatch.setattr(app, "focus_displayof", lambda: app)
        app._poll_clipboard_for_medula()
        assert kaydedilen_araliklar[-1] == CLIPBOARD_POLL_IDLE_MS == 3000

        # Aynı pano içeriği tekrar ayrıştırılmaz
        app.auto_medula_var.set(True)
        ornek_recete = "Hasta Adı: Test Hasta\n1- PAROL 500MG 20 TABLET - 2x1 Tok"
        monkeypatch.setattr(app, "clipboard_get", lambda: ornek_recete)
        ayristirma_sayisi = 0

        def sahte_medula_kontrol(metin):
            nonlocal ayristirma_sayisi
            ayristirma_sayisi += 1
            return False

        monkeypatch.setattr(main_mod.medula_watcher, "is_medula_prescription_text", sahte_medula_kontrol)
        app._last_medula_hash = ""
        app._poll_clipboard_for_medula()
        app._poll_clipboard_for_medula()
        assert ayristirma_sayisi == 1
    finally:
        app.destroy()


def test_pano_yoklamasi_tk_acilir_listesi_odaktayken_surer(app_olusturucu, monkeypatch):
    app = app_olusturucu(App)
    try:
        zamanlayici = _SahteZamanlayici()
        monkeypatch.setattr(app, "after", zamanlayici.after)
        monkeypatch.setattr(app, "state", lambda: "normal")
        app.auto_medula_var.set(False)

        def tcl_odagi():
            # Tk'nin oluşturduğu açılır listenin Python widget karşılığı yoktur.
            raise KeyError("popdown")

        monkeypatch.setattr(app, "focus_displayof", tcl_odagi)
        app._poll_clipboard_for_medula()
        assert zamanlayici.bekleyen[app._clipboard_after_id][0] == 800
    finally:
        app.destroy()


def test_medula_hizli_yapistirmayi_pano_yoklamasi_yinelemez(app_olusturucu, monkeypatch):
    app = app_olusturucu(App)
    try:
        recete = "Reçete No: 123456\nHasta: Deneme Hasta\n1- PAROL 500MG 20 TABLET - Günde 3x1 Tok\n"
        monkeypatch.setattr(app, "clipboard_get", lambda: recete)
        monkeypatch.setattr(app, "after", _SahteZamanlayici().after)
        for pencere_islemi in ("deiconify", "lift", "attributes", "focus_force"):
            monkeypatch.setattr(app, pencere_islemi, lambda *a: None)
        sorular = []
        monkeypatch.setattr(main_mod.messagebox, "askyesno", lambda title, *a, **kw: sorular.append(title) or False)
        monkeypatch.setattr(app, "_open_quick_paste_dialog", lambda: pytest.fail("Reçete panodan alınamadı"))

        app._quick_paste_from_clipboard()
        app._poll_clipboard_for_medula()

        assert app.patient_var.get() == "Deneme Hasta"
        assert len(app.batch_entries) == 1
        assert len(sorular) == 1
        assert "Yazdırılsın mı" in sorular[0]
    finally:
        app.destroy()


def test_asagi_ok_bekleyen_ilac_aramasini_liste_acilmadan_tamamlar(app_olusturucu, monkeypatch):
    app = app_olusturucu(App)
    try:
        zamanlayici = _SahteZamanlayici()
        monkeypatch.setattr(app, "after", zamanlayici.after)
        monkeypatch.setattr(app, "after_cancel", zamanlayici.after_cancel)
        app.drug_list = [{"name": "PAROL"}, {"name": "ASPIRIN"}]
        app.drug_combo["values"] = ["PAROL", "ASPIRIN"]
        app.update_idletasks()

        app.drug_var.set("as")
        app._on_drug_typed(_Olay("s"))
        bekleyen = app._drug_search_after_id
        assert bekleyen in zamanlayici.bekleyen
        # Tk'nin Aşağı ok bağı listeyi bu komutla açar.
        app.tk.call("ttk::combobox::Post", app.drug_combo)
        assert app.drug_combo["values"] == ("ASPIRIN",)
        assert app._drug_search_after_id is None
        assert bekleyen not in zamanlayici.bekleyen

        acilir = app.tk.call("ttk::combobox::PopdownWindow", app.drug_combo)
        liste = acilir + ".f.l"
        assert app.tk.call(liste, "get", 0, "end") == ("ASPIRIN",)
        assert app.tk.call("wm", "state", acilir) == "normal"
        app.tk.call("ttk::combobox::LBCancel", liste)
        assert app.tk.call("wm", "state", acilir) == "withdrawn"
        assert app.drug_var.get() == "as"
        assert app._drug_search_after_id is None

        app.drug_var.set("a")
        app._on_drug_typed(_Olay("BackSpace"))
        assert app.drug_combo["values"] == ("PAROL", "ASPIRIN")
        assert app._drug_search_after_id is None

        app.drug_var.set("as")
        app._on_drug_typed(_Olay("s"))
        bekleyen = app._drug_search_after_id
        assert bekleyen in zamanlayici.bekleyen
        app._on_drug_enter_pressed()
        assert app.drug_var.get() == "ASPIRIN"
        assert app._drug_search_after_id is None
        assert bekleyen not in zamanlayici.bekleyen
    finally:
        app.destroy()


def test_kapanista_bekleyen_uc_zamanlayici_iptal_edilir(app_olusturucu, monkeypatch):
    app = app_olusturucu(App)
    monkeypatch.setattr(app, "_save_window_state", lambda: None)
    monkeypatch.setattr(main_mod.ui_extras, "save_draft", lambda snapshot: None)
    try:
        app.patient_var.set("Deneme")
        app.drug_var.set("pa")
        app._on_drug_typed()
        bekleyenler = (app._preview_after_id, app._drug_search_after_id, app._clipboard_after_id)
        assert all(aid in app.tk.call("after", "info") for aid in bekleyenler)
    finally:
        app._on_app_close()
    assert all(aid not in app.tk.call("after", "info") for aid in bekleyenler)


def test_pano_islenirken_kapanis_yeni_yoklama_planlamaz(app_olusturucu, monkeypatch):
    app = app_olusturucu(App)
    monkeypatch.setattr(app, "_save_window_state", lambda: None)
    monkeypatch.setattr(main_mod.ui_extras, "save_draft", lambda snapshot: None)
    monkeypatch.setattr(app, "clipboard_get", lambda: "Test reçetesi pano metni")
    monkeypatch.setattr(main_mod.medula_watcher, "is_medula_prescription_text", lambda text: True)
    monkeypatch.setattr(app, "_handle_auto_medula_rx", lambda *a, **kw: app._on_app_close())
    app.auto_medula_var.set(True)

    # Tk zamanlayıcısı çalışmaya başladığında eski iş artık kuyrukta değildir.
    app.after_cancel(app._clipboard_after_id)
    app._poll_clipboard_for_medula()

    assert app._clipboard_after_id is None


def test_pano_yoklamasi_etiket_olcu_metnini_medula_olarak_islemez(app_olusturucu, monkeypatch):
    app = app_olusturucu(App)
    try:
        pano_metni = "Etiket ölçüsü 60 x 40 mm, kutu"
        zamanlayici = _SahteZamanlayici()
        monkeypatch.setattr(app, "after", zamanlayici.after)
        monkeypatch.setattr(app, "clipboard_get", lambda: pano_metni)

        gercek_medula_kontrol = main_mod.medula_watcher.is_medula_prescription_text
        kontrol_sonuclari = []

        def izlenen_medula_kontrol(metin):
            sonuc = gercek_medula_kontrol(metin)
            kontrol_sonuclari.append((metin, sonuc))
            return sonuc

        otomatik_medula_cagrilari = []
        monkeypatch.setattr(
            main_mod.medula_watcher,
            "is_medula_prescription_text",
            izlenen_medula_kontrol,
        )
        monkeypatch.setattr(
            app,
            "_handle_auto_medula_rx",
            lambda *a, **kw: otomatik_medula_cagrilari.append((a, kw)),
        )

        app.auto_medula_var.set(True)
        app._last_medula_hash = ""
        app._poll_clipboard_for_medula()

        assert kontrol_sonuclari == [(pano_metni, False)]
        assert otomatik_medula_cagrilari == []
    finally:
        app.destroy()


def _izlenen_gecici_pdf(monkeypatch, tmp_path):
    gercek_ntf = main_mod.tempfile.NamedTemporaryFile
    ayrilan_yollar = []

    def sahte_ntf(*args, **kwargs):
        kwargs.setdefault("dir", str(tmp_path))
        dosya = gercek_ntf(*args, **kwargs)
        ayrilan_yollar.append(dosya.name)
        return dosya

    monkeypatch.setattr(main_mod.tempfile, "NamedTemporaryFile", sahte_ntf)
    return ayrilan_yollar


def test_yazdirma_pdf_olusturma_hatasinda_gecici_dosya_temizlenir_ve_hata_gosterilir(
    app_olusturucu, monkeypatch, tmp_path
):
    app = app_olusturucu(App)
    try:
        app.drug_var.set("ORNEK ILAC 500MG")
        app.instructions_text.delete("1.0", "end")
        app.instructions_text.insert("1.0", "2x1 TOK")

        baska_pdf = tmp_path / "baska_etiket.pdf"
        baska_pdf.write_bytes(b"%PDF-1.4\nkorunmali")
        ayrilan_yollar = _izlenen_gecici_pdf(monkeypatch, tmp_path)

        hatalar = []
        yazici_cagrilari = []
        gecmis_cagrilari = []
        taslak_temizleme = []

        def yarim_kalan_pdf(profile, entries, path):
            with open(path, "wb") as f:
                f.write(b"%PDF-yarim")
            raise RuntimeError("PDF cizim hatasi")

        monkeypatch.setattr(main_mod, "build_label_pdf", yarim_kalan_pdf)
        monkeypatch.setattr(main_mod, "print_pdf", lambda *a, **kw: yazici_cagrilari.append((a, kw)) or (True, None))
        monkeypatch.setattr(main_mod.messagebox, "showerror", lambda title, msg, **kw: hatalar.append((title, msg)))
        monkeypatch.setattr(app, "_log_and_bump", lambda entries: gecmis_cagrilari.append(entries))
        monkeypatch.setattr(main_mod.ui_extras, "clear_draft", lambda: taslak_temizleme.append(True))

        app._on_print()

        assert len(ayrilan_yollar) == 1
        assert not os.path.exists(ayrilan_yollar[0])
        assert baska_pdf.exists()
        assert len(hatalar) == 1
        assert "PDF cizim hatasi" in hatalar[0][1]
        assert yazici_cagrilari == []
        assert gecmis_cagrilari == []
        assert taslak_temizleme == []
    finally:
        app.destroy()


def test_yazdirma_gecici_dosya_ayirma_hatasinda_hata_gosterilir(app_olusturucu, monkeypatch):
    app = app_olusturucu(App)
    try:
        app.drug_var.set("ORNEK ILAC 500MG")
        hatalar = []
        silme_cagrilari = []
        pdf_cagrilari = []
        gecmis_cagrilari = []

        def basarisiz_ntf(*args, **kwargs):
            raise OSError("Gecici dizin yazilamiyor")

        monkeypatch.setattr(main_mod.tempfile, "NamedTemporaryFile", basarisiz_ntf)
        monkeypatch.setattr(main_mod.os, "unlink", lambda path: silme_cagrilari.append(path))
        monkeypatch.setattr(main_mod, "build_label_pdf", lambda *a, **kw: pdf_cagrilari.append(a))
        monkeypatch.setattr(main_mod.messagebox, "showerror", lambda title, msg, **kw: hatalar.append((title, msg)))
        monkeypatch.setattr(app, "_log_and_bump", lambda entries: gecmis_cagrilari.append(entries))

        app._on_print()

        assert len(hatalar) == 1
        assert "Gecici dizin yazilamiyor" in hatalar[0][1]
        assert silme_cagrilari == []
        assert pdf_cagrilari == []
        assert gecmis_cagrilari == []
    finally:
        app.destroy()


def test_yazdirma_basarisiz_ve_goruntuleyici_reddedilince_gecici_dosya_temizlenir(
    app_olusturucu, monkeypatch, tmp_path
):
    app = app_olusturucu(App)
    try:
        app.drug_var.set("ORNEK ILAC 500MG")
        app.selected_printer_var.set("Test Termal Yazici")
        ayrilan_yollar = _izlenen_gecici_pdf(monkeypatch, tmp_path)

        yazici_cagrilari = []
        sorular = []
        acilan_dosyalar = []
        gecmis_cagrilari = []
        taslak_temizleme = []
        bip_cagrilari = []

        def sahte_pdf(profile, entries, path):
            with open(path, "wb") as f:
                f.write(b"%PDF-1.4\ntam")

        def basarisiz_yazdir(path, printer_name=None):
            yazici_cagrilari.append((path, printer_name))
            return False, "Yazici cevrimdisi"

        monkeypatch.setattr(main_mod, "build_label_pdf", sahte_pdf)
        monkeypatch.setattr(main_mod, "print_pdf", basarisiz_yazdir)
        monkeypatch.setattr(main_mod.messagebox, "askyesno", lambda title, msg, **kw: sorular.append((title, msg)) or False)
        monkeypatch.setattr(main_mod.os, "startfile", lambda path: acilan_dosyalar.append(path), raising=False)
        monkeypatch.setattr(app, "_log_and_bump", lambda entries: gecmis_cagrilari.append(entries))
        monkeypatch.setattr(main_mod.ui_extras, "clear_draft", lambda: taslak_temizleme.append(True))
        monkeypatch.setattr(main_mod, "_beep_success", lambda: bip_cagrilari.append(True))

        app._on_print()

        assert len(ayrilan_yollar) == 1
        assert yazici_cagrilari == [(ayrilan_yollar[0], "Test Termal Yazici")]
        assert len(sorular) == 1
        assert "Yazici cevrimdisi" in sorular[0][1]
        assert acilan_dosyalar == []
        assert not os.path.exists(ayrilan_yollar[0])
        assert gecmis_cagrilari == []
        assert taslak_temizleme == []
        assert bip_cagrilari == []
    finally:
        app.destroy()


def test_yazdirma_basarisiz_goruntuleyici_acilinca_pdf_korunur_ve_gecmis_yazilmaz(
    app_olusturucu, monkeypatch, tmp_path
):
    app = app_olusturucu(App)
    try:
        app.drug_var.set("ORNEK ILAC 500MG")
        ayrilan_yollar = _izlenen_gecici_pdf(monkeypatch, tmp_path)

        acilan_dosyalar = []
        gecmis_cagrilari = []
        taslak_temizleme = []
        bip_cagrilari = []

        def sahte_pdf(profile, entries, path):
            with open(path, "wb") as f:
                f.write(b"%PDF-1.4\ntam")

        monkeypatch.setattr(main_mod, "build_label_pdf", sahte_pdf)
        monkeypatch.setattr(main_mod, "print_pdf", lambda path, printer_name=None: (False, "Surucu hatasi"))
        monkeypatch.setattr(main_mod.messagebox, "askyesno", lambda *a, **kw: True)
        monkeypatch.setattr(main_mod.os, "startfile", lambda path: acilan_dosyalar.append(path), raising=False)
        monkeypatch.setattr(app, "_log_and_bump", lambda entries: gecmis_cagrilari.append(entries))
        monkeypatch.setattr(main_mod.ui_extras, "clear_draft", lambda: taslak_temizleme.append(True))
        monkeypatch.setattr(main_mod, "_beep_success", lambda: bip_cagrilari.append(True))

        app._on_print()

        assert len(ayrilan_yollar) == 1
        assert acilan_dosyalar == [ayrilan_yollar[0]]
        assert os.path.exists(ayrilan_yollar[0])
        assert gecmis_cagrilari == []
        assert taslak_temizleme == []
        assert bip_cagrilari == []
    finally:
        app.destroy()


def test_yazdirma_basarisiz_goruntuleyici_hatasinda_gecici_dosya_temizlenir(
    app_olusturucu, monkeypatch, tmp_path
):
    app = app_olusturucu(App)
    try:
        app.drug_var.set("ORNEK ILAC 500MG")
        ayrilan_yollar = _izlenen_gecici_pdf(monkeypatch, tmp_path)

        hatalar = []
        gecmis_cagrilari = []
        taslak_temizleme = []

        def sahte_pdf(profile, entries, path):
            with open(path, "wb") as f:
                f.write(b"%PDF-1.4\ntam")

        def basarisiz_goruntuleyici(path):
            raise OSError("Varsayilan PDF okuyucu bulunamadi")

        monkeypatch.setattr(main_mod, "build_label_pdf", sahte_pdf)
        monkeypatch.setattr(main_mod, "print_pdf", lambda path, printer_name=None: (False, "Surucu hatasi"))
        monkeypatch.setattr(main_mod.messagebox, "askyesno", lambda *a, **kw: True)
        monkeypatch.setattr(main_mod.os, "startfile", basarisiz_goruntuleyici, raising=False)
        monkeypatch.setattr(main_mod.messagebox, "showerror", lambda title, msg, **kw: hatalar.append((title, msg)))
        monkeypatch.setattr(app, "_log_and_bump", lambda entries: gecmis_cagrilari.append(entries))
        monkeypatch.setattr(main_mod.ui_extras, "clear_draft", lambda: taslak_temizleme.append(True))

        app._on_print()

        assert len(ayrilan_yollar) == 1
        assert not os.path.exists(ayrilan_yollar[0])
        assert len(hatalar) == 1
        assert "Varsayilan PDF okuyucu bulunamadi" in hatalar[0][1]
        assert gecmis_cagrilari == []
        assert taslak_temizleme == []
    finally:
        app.destroy()


def test_test_etiketi_pdf_olusturma_hatasinda_gecici_dosya_temizlenir_ve_hata_gosterilir(
    app_olusturucu, monkeypatch, tmp_path
):
    app = app_olusturucu(App)
    try:
        baska_pdf = tmp_path / "baska_test.pdf"
        baska_pdf.write_bytes(b"%PDF-1.4\nkorunmali")
        ayrilan_yollar = _izlenen_gecici_pdf(monkeypatch, tmp_path)

        hatalar = []
        yazici_cagrilari = []
        durum_cagrilari = []

        def yarim_kalan_pdf(profile, entries, path):
            with open(path, "wb") as f:
                f.write(b"%PDF-yarim")
            raise RuntimeError("Test PDF cizim hatasi")

        monkeypatch.setattr(main_mod, "build_label_pdf", yarim_kalan_pdf)
        monkeypatch.setattr(main_mod, "print_pdf", lambda *a, **kw: yazici_cagrilari.append((a, kw)) or (True, None))
        monkeypatch.setattr(main_mod.messagebox, "showerror", lambda title, msg, **kw: hatalar.append((title, msg)))
        monkeypatch.setattr(app, "_show_status", lambda *a, **kw: durum_cagrilari.append((a, kw)))

        app._print_test_label()

        assert len(ayrilan_yollar) == 1
        assert not os.path.exists(ayrilan_yollar[0])
        assert baska_pdf.exists()
        assert len(hatalar) == 1
        assert "Test PDF cizim hatasi" in hatalar[0][1]
        assert yazici_cagrilari == []
        assert durum_cagrilari == []
    finally:
        app.destroy()


def test_test_etiketi_gecici_dosya_ayirma_hatasinda_hata_gosterilir(app_olusturucu, monkeypatch):
    app = app_olusturucu(App)
    try:
        hatalar = []
        silme_cagrilari = []
        pdf_cagrilari = []
        yazici_cagrilari = []
        durum_cagrilari = []

        def basarisiz_ntf(*args, **kwargs):
            raise OSError("Gecici dizin yazilamiyor")

        monkeypatch.setattr(main_mod.tempfile, "NamedTemporaryFile", basarisiz_ntf)
        monkeypatch.setattr(main_mod.os, "unlink", lambda path: silme_cagrilari.append(path))
        monkeypatch.setattr(main_mod, "build_label_pdf", lambda *a, **kw: pdf_cagrilari.append(a))
        monkeypatch.setattr(main_mod, "print_pdf", lambda *a, **kw: yazici_cagrilari.append((a, kw)) or (True, None))
        monkeypatch.setattr(main_mod.messagebox, "showerror", lambda title, msg, **kw: hatalar.append((title, msg)))
        monkeypatch.setattr(app, "_show_status", lambda *a, **kw: durum_cagrilari.append((a, kw)))

        app._print_test_label()

        assert len(hatalar) == 1
        assert "Gecici dizin yazilamiyor" in hatalar[0][1]
        assert silme_cagrilari == []
        assert pdf_cagrilari == []
        assert yazici_cagrilari == []
        assert durum_cagrilari == []
    finally:
        app.destroy()


def test_test_etiketi_yazdirma_istisnasinda_gecici_dosya_temizlenir_ve_hata_gosterilir(
    app_olusturucu, monkeypatch, tmp_path
):
    app = app_olusturucu(App)
    try:
        app.selected_printer_var.set("Test Termal Yazici")
        ayrilan_yollar = _izlenen_gecici_pdf(monkeypatch, tmp_path)

        yazici_cagrilari = []
        hatalar = []
        durum_cagrilari = []

        def sahte_pdf(profile, entries, path):
            with open(path, "wb") as f:
                f.write(b"%PDF-1.4\ntam")

        def hatali_yazdir(path, printer_name=None):
            yazici_cagrilari.append((path, printer_name))
            raise RuntimeError("Yazici kuyrugu hatasi")

        monkeypatch.setattr(main_mod, "build_label_pdf", sahte_pdf)
        monkeypatch.setattr(main_mod, "print_pdf", hatali_yazdir)
        monkeypatch.setattr(main_mod.messagebox, "showerror", lambda title, msg, **kw: hatalar.append((title, msg)))
        monkeypatch.setattr(app, "_show_status", lambda *a, **kw: durum_cagrilari.append((a, kw)))

        app._print_test_label()

        assert len(ayrilan_yollar) == 1
        assert yazici_cagrilari == [(ayrilan_yollar[0], "Test Termal Yazici")]
        assert not os.path.exists(ayrilan_yollar[0])
        assert len(hatalar) == 1
        assert "Yazici kuyrugu hatasi" in hatalar[0][1]
        assert durum_cagrilari == []
    finally:
        app.destroy()


def test_test_etiketi_basarisiz_ve_goruntuleyici_reddedilince_gecici_dosya_temizlenir(
    app_olusturucu, monkeypatch, tmp_path
):
    app = app_olusturucu(App)
    try:
        app.selected_printer_var.set("Test Termal Yazici")
        ayrilan_yollar = _izlenen_gecici_pdf(monkeypatch, tmp_path)

        yazici_cagrilari = []
        sorular = []
        acilan_dosyalar = []
        durum_cagrilari = []

        def sahte_pdf(profile, entries, path):
            with open(path, "wb") as f:
                f.write(b"%PDF-1.4\ntam")

        def basarisiz_yazdir(path, printer_name=None):
            yazici_cagrilari.append((path, printer_name))
            return False, "Yazici cevrimdisi"

        monkeypatch.setattr(main_mod, "build_label_pdf", sahte_pdf)
        monkeypatch.setattr(main_mod, "print_pdf", basarisiz_yazdir)
        monkeypatch.setattr(main_mod.messagebox, "askyesno", lambda title, msg, **kw: sorular.append((title, msg)) or False)
        monkeypatch.setattr(main_mod.os, "startfile", lambda path: acilan_dosyalar.append(path), raising=False)
        monkeypatch.setattr(app, "_show_status", lambda *a, **kw: durum_cagrilari.append((a, kw)))

        app._print_test_label()

        assert len(ayrilan_yollar) == 1
        assert yazici_cagrilari == [(ayrilan_yollar[0], "Test Termal Yazici")]
        assert len(sorular) == 1
        assert "Yazici cevrimdisi" in sorular[0][1]
        assert acilan_dosyalar == []
        assert not os.path.exists(ayrilan_yollar[0])
        assert durum_cagrilari == []
    finally:
        app.destroy()


def test_test_etiketi_basarisiz_goruntuleyici_acilinca_pdf_korunur(
    app_olusturucu, monkeypatch, tmp_path
):
    app = app_olusturucu(App)
    try:
        ayrilan_yollar = _izlenen_gecici_pdf(monkeypatch, tmp_path)

        acilan_dosyalar = []
        durum_cagrilari = []

        def sahte_pdf(profile, entries, path):
            with open(path, "wb") as f:
                f.write(b"%PDF-1.4\ntam")

        monkeypatch.setattr(main_mod, "build_label_pdf", sahte_pdf)
        monkeypatch.setattr(main_mod, "print_pdf", lambda path, printer_name=None: (False, "Surucu hatasi"))
        monkeypatch.setattr(main_mod.messagebox, "askyesno", lambda *a, **kw: True)
        monkeypatch.setattr(main_mod.os, "startfile", lambda path: acilan_dosyalar.append(path), raising=False)
        monkeypatch.setattr(app, "_show_status", lambda *a, **kw: durum_cagrilari.append((a, kw)))

        app._print_test_label()

        assert len(ayrilan_yollar) == 1
        assert acilan_dosyalar == [ayrilan_yollar[0]]
        assert os.path.exists(ayrilan_yollar[0])
        assert durum_cagrilari == []
    finally:
        app.destroy()


def test_test_etiketi_basarisiz_goruntuleyici_hatasinda_gecici_dosya_temizlenir(
    app_olusturucu, monkeypatch, tmp_path
):
    app = app_olusturucu(App)
    try:
        ayrilan_yollar = _izlenen_gecici_pdf(monkeypatch, tmp_path)

        hatalar = []
        durum_cagrilari = []

        def sahte_pdf(profile, entries, path):
            with open(path, "wb") as f:
                f.write(b"%PDF-1.4\ntam")

        def basarisiz_goruntuleyici(path):
            raise OSError("Varsayilan PDF okuyucu bulunamadi")

        monkeypatch.setattr(main_mod, "build_label_pdf", sahte_pdf)
        monkeypatch.setattr(main_mod, "print_pdf", lambda path, printer_name=None: (False, "Surucu hatasi"))
        monkeypatch.setattr(main_mod.messagebox, "askyesno", lambda *a, **kw: True)
        monkeypatch.setattr(main_mod.os, "startfile", basarisiz_goruntuleyici, raising=False)
        monkeypatch.setattr(main_mod.messagebox, "showerror", lambda title, msg, **kw: hatalar.append((title, msg)))
        monkeypatch.setattr(app, "_show_status", lambda *a, **kw: durum_cagrilari.append((a, kw)))

        app._print_test_label()

        assert len(ayrilan_yollar) == 1
        assert not os.path.exists(ayrilan_yollar[0])
        assert len(hatalar) == 1
        assert "Varsayilan PDF okuyucu bulunamadi" in hatalar[0][1]
        assert durum_cagrilari == []
    finally:
        app.destroy()


def test_test_etiketi_basarili_yazdirmada_yazici_ve_pdf_korunur(
    app_olusturucu, monkeypatch, tmp_path
):
    app = app_olusturucu(App)
    try:
        app.selected_printer_var.set("Kalibrasyon Yazicisi")
        ayrilan_yollar = _izlenen_gecici_pdf(monkeypatch, tmp_path)

        yazici_cagrilari = []
        durum_cagrilari = []

        def sahte_pdf(profile, entries, path):
            with open(path, "wb") as f:
                f.write(b"%PDF-1.4\ntam")

        def basarili_yazdir(path, printer_name=None):
            yazici_cagrilari.append((path, printer_name))
            return True, None

        monkeypatch.setattr(main_mod, "build_label_pdf", sahte_pdf)
        monkeypatch.setattr(main_mod, "print_pdf", basarili_yazdir)
        monkeypatch.setattr(app, "_show_status", lambda msg, **kw: durum_cagrilari.append(msg))

        app._print_test_label()

        assert len(ayrilan_yollar) == 1
        assert yazici_cagrilari == [(ayrilan_yollar[0], "Kalibrasyon Yazicisi")]
        assert os.path.exists(ayrilan_yollar[0])
        assert len(durum_cagrilari) == 1
        assert "Test etiketi" in durum_cagrilari[0]
    finally:
        app.destroy()
