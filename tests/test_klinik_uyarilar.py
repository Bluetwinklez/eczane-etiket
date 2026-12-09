"""Doz aşımı, etkileşim ve uyarı şeridi testleri."""

import pytest

from eczane_etiket import clinical
from eczane_etiket.main import App


@pytest.mark.parametrize("metin, kez, birim, olcu", [
    ("3x1", 3, 1, ""),
    ("2 x 1,5", 2, 1.5, ""),
    ("3x1/2", 3, 0.5, ""),
    ("10 gün 3x1", 3, 1, ""),
    ("Günde 5 kez 2 tablet tok", 5, 2, "tablet"),
    ("GÜNDE 2 DEFA YARIM", 2, 0.5, ""),
    ("günde 3 kez", 3, 1, ""),
    ("8 saatte bir 2 tablet", 3, 2, "tablet"),
    ("6 saatte 1", 4, 1, ""),
    ("3x5 ml", 3, 5, "ml"),
    ("2x5 cc", 2, 5, "ml"),
])
def test_kullanim_sekli_okunur(metin, kez, birim, olcu):
    doz = clinical.parse_daily_dose(metin)
    assert doz == {"freq": kez, "per_dose": birim, "unit": olcu}


@pytest.mark.parametrize("metin", ["", None, "lazım oldukça", "0x1", "3x0", "0 saatte bir 1", "99 saatte bir 1", "999x1"])
def test_okunamayan_kullanim_sekli_none(metin):
    assert clinical.parse_daily_dose(metin) is None


@pytest.mark.parametrize("ad, mg, ml", [
    ("PAROL 500 MG 20 TABLET", 500, None),
    ("Parol 500mg Tablet", 500, None),
    ("AUGMENTIN BID 1 G", 1000, None),
    ("PAROL 1 GR", 1000, None),
    ("AUGMENTİN BID 875/125 MG", 875, None),  # ilk etken madde; eskiden 125 okunuyordu
    ("AUGMENTIN 875 MG/125 MG", 875, None),
    ("XANAX 0,5 MG", 0.5, None),  # eskiden 5 okunuyordu
    ("CALPOL 120 MG/5 ML ŞURUP", 120, 5),
    ("DOLVEN %2 100 MG / 5 ML", 100, 5),
])
def test_ilac_dozu_okunur(ad, mg, ml):
    assert clinical.parse_strength(ad) == {"mg": mg, "per_ml": ml}


def test_dozu_olmayan_ad_none():
    assert clinical.parse_strength("PAROL") is None
    assert clinical.parse_strength("") is None
    assert clinical.parse_strength("VENTOLIN 100 MCG") is None


def test_doz_asimi_hesabi():
    asim = clinical.check_max_daily_dose
    assert asim("PAROL 500 MG", "6 saatte bir 3 tablet")["daily_mg"] == 6000
    assert asim("PAROL 500 MG", "6 saatte bir 2 tablet") is None  # tam 4000: sınırda, aşım değil
    assert asim("PAROL 500 MG", "3x1/2") is None
    assert asim("APRANAX FORT 550 MG", "2x1,5")["daily_mg"] == 1650  # eskiden 1,5 -> 1 okunup kaçıyordu
    assert asim("AUGMENTİN BID 875/125 MG", "3x1")["daily_mg"] == 2625
    assert asim("AUGMENTIN BID 1 G", "3x1")["daily_mg"] == 3000
    # Türkçe büyük harf: "İBUPROFEN" eskiden hiç eşleşmiyordu
    assert asim("İBUPROFEN 800 MG", "4x1")["daily_mg"] == 3200
    assert asim("PAROL 500 MG", "") is None
    assert asim("BİLİNMEYEN 500 MG", "9x9") is None


def test_doz_asimi_surup_ve_varsayim():
    asim = clinical.check_max_daily_dose
    # Şurup: 250 mg/5 ml, günde 4 kez 30 ml = 6000 mg
    sonuc = asim("PAROL 250 MG/5 ML SÜSPANSİYON", "4x30 ml")
    assert sonuc["daily_mg"] == 6000 and sonuc["assumed"] is False
    assert asim("PAROL 250 MG/5 ML SÜSPANSİYON", "4x10 ml") is None  # 2000 mg
    # Hacim verilmiş ama adda mg/ml yok: hesap yapılamaz, tahmin yürütülmez
    assert asim("PAROL ŞURUP", "4x50 ml") is None
    assert asim("PAROL 500 MG", "3x20 damla") is None
    # Adda doz yoksa 500 mg varsayılır ve uyarıda bu açıkça yazılır
    varsayim = asim("PAROL", "4x3")
    assert varsayim["assumed"] is True and "varsayıldı" in varsayim["warning"]
    assert "varsayıldı" not in asim("PAROL 500 MG", "4x3")["warning"]


def test_etkilesim_turkce_buyuk_harfte_de_bulunur():
    bulunan = clinical.check_clinical_interactions(["KLACİD 500 MG", "LİPİTOR 20 MG"])
    assert len(bulunan) == 1 and bulunan[0]["level"] == "CRITICAL"
    assert clinical.check_clinical_interactions(["DİAFORMİN 1000 MG", "ALKOL"])
    assert clinical.check_geriatric_beers_risk("DİAZEM 5 MG")
    assert clinical.get_food_interactions("LİPİTOR 20 MG")


def test_etkilesim_yinelenmez_ve_agir_olan_basta():
    ilaclar = ["PROZAC 20 MG", "MAJEZIK 100 MG", "MAJEZIK 100 MG", "KLACID 500 MG", "LIPITOR 20 MG", None, ""]
    bulunan = clinical.check_clinical_interactions(ilaclar)
    assert [b["level"] for b in bulunan] == ["CRITICAL", "HIGH"]  # aynı çift iki kez sayılmaz
    assert clinical.check_clinical_interactions([]) == []
    assert clinical.check_clinical_interactions(None) == []
    assert clinical.check_clinical_interactions(["PAROL", "PAROL"]) == []


def test_uyari_seridi_siralama_ve_gizlenen_sayisi():
    uyarilar = clinical.collect_warnings(
        "ATARAX 25 MG", ["PROZAC 20 MG", "MAJEZIK 100 MG", "KLACID 500 MG", "LIPITOR 20 MG"], "1x1",
        ["⚠️ ÖRNEK UYARI", "⚠️ ÖRNEK UYARI"],
    )
    assert [u["level"] for u in uyarilar] == ["CRITICAL", "HIGH", "HIGH", "INFO"]
    assert uyarilar[0]["text"].startswith("[KRİTİK]")
    assert sum(1 for u in uyarilar if u["text"] == "⚠️ ÖRNEK UYARI") == 1
    metin = clinical.banner_text(uyarilar)
    assert metin.count("\n") == 3 and "+1 uyarı daha" in metin
    assert "KRİTİK" in metin.split("\n")[0]
    assert clinical.banner_text(uyarilar[:3]).count("uyarı daha") == 0
    assert clinical.banner_text([]) == ""

    doz = clinical.collect_warnings("PAROL 500 MG", [], "4x3")
    assert doz[0]["level"] == "CRITICAL" and "GÜNLÜK DOZ AŞIMI" in doz[0]["text"]
    assert clinical.collect_warnings("", [], "") == []


def test_ekranda_uyari_seridi(app_olusturucu, monkeypatch):
    app = app_olusturucu(App)
    try:
        sesler = []
        monkeypatch.setattr("eczane_etiket.main._beep_warning", lambda: sesler.append(1))
        app.drug_var.set("PAROL 500 MG 20 TABLET")
        app.instructions_text.delete("1.0", "end")
        app.instructions_text.insert("1.0", "6 saatte bir 3 tablet")
        app._update_safety_warnings()
        assert "GÜNLÜK DOZ AŞIMI" in app.safety_banner_label.cget("text")
        assert app.safety_banner_frame.winfo_manager() == "pack"
        assert len(sesler) == 1
        app._update_safety_warnings()  # aynı uyarı: yeniden ses yok
        assert len(sesler) == 1

        app.instructions_text.delete("1.0", "end")
        app.instructions_text.insert("1.0", "3x1")
        app._update_safety_warnings()
        assert app.safety_banner_frame.winfo_manager() == ""

        # Kullanım şekli yazılırken (önizleme yenilenirken) de denetlenir
        app.instructions_text.delete("1.0", "end")
        app.instructions_text.insert("1.0", "4x3")
        app._refresh_preview()
        assert "GÜNLÜK DOZ AŞIMI" in app.safety_banner_label.cget("text")
        assert len(sesler) == 2
    finally:
        app.destroy()


def test_ust_menu_sigmayan_bolumleri_menuye_tasir(app_olusturucu):
    from eczane_etiket import ui_extras

    assert ui_extras.nav_fit([100, 100, 100], 300) == 3
    assert ui_extras.nav_fit([100, 100, 100], 299, more_width=40) == 2
    assert ui_extras.nav_fit([100, 100, 100], 139, more_width=40) == 0
    assert ui_extras.nav_fit([], 0) == 0

    app = app_olusturucu(App)
    try:
        app.update()
        # Yazı tipi genişliği işletim sistemine göre değiştiği için pencere boyutuna güvenilmez:
        # üst çubuğun genişliği, düğmelerin gerçek genişliklerinden hesaplanıp verilir.
        header, logo, right_box = app._nav_parts
        dugmeler = [d.winfo_reqwidth() + 2 for _, _, d in app._nav_items]
        etiket = app._nav_items[0][2].master.winfo_children()[0].winfo_reqwidth() + 2
        sabit = logo.winfo_reqwidth() + right_box.winfo_reqwidth() + 72 + etiket

        header.winfo_width = lambda: sabit + sum(dugmeler) + 50
        app._reflow_nav()
        assert app._nav_shown == len(app._nav_items)
        assert app._nav_more.winfo_manager() == ""

        header.winfo_width = lambda: sabit + dugmeler[0] + dugmeler[1] + app._nav_more.winfo_reqwidth() + 2 + 5
        app._reflow_nav()
        assert app._nav_shown == 2
        assert app._nav_more.winfo_manager() == "pack"
        assert [d.winfo_manager() for _, _, d in app._nav_items] == ["pack", "pack", "", "", "", ""]
        gizli = [metin for metin, _, _ in app._nav_items[app._nav_shown:]]
        menudeki = [app._nav_more_menu.entrycget(i, "label") for i in range(app._nav_more_menu.index("end") + 1)]
        assert menudeki == gizli and "Gün Sonu" in menudeki
    finally:
        app.destroy()


def test_toplu_recetede_ayni_uyari_bir_kez(app_olusturucu, monkeypatch):
    # İki NSAİİ toplu reçetede: şerit "ÇİFT NSAİİ" uyarısını bir kez yazar (eskiden ters sırayla iki kez)
    from types import SimpleNamespace

    app = app_olusturucu(App)
    try:
        monkeypatch.setattr("eczane_etiket.main._beep_warning", lambda: None)
        app.drug_var.set("")
        app.batch_entries = [SimpleNamespace(drug_name="MAJEZIK 100 MG"), SimpleNamespace(drug_name="ARVELES 25 MG")]
        app._update_safety_warnings()
        metin = app.safety_banner_label.cget("text")
        assert metin.count("ÇİFT NSAİİ") == 1
        assert "uyarı daha" not in metin
    finally:
        app.batch_entries = []
        app.destroy()
