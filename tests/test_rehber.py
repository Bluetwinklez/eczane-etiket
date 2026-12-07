"""İlaç Rehberi: veri tutarlılığı, arama, hesaplar ve eczacı notları (ekransız)."""
import pytest

from eczane_etiket import paths, rehber


@pytest.fixture(autouse=True)
def veri_klasoru(tmp_path, monkeypatch):
    monkeypatch.setattr(paths, "DATA_DIR", tmp_path)
    return tmp_path


def test_veri_tutarlidir():
    turler = {t["anahtar"] for t in rehber.RECETE_TURLERI}
    kurallar = {k["anahtar"] for k in rehber.RAPOR_KURALLARI}
    assert len(rehber.ETKEN_MADDELER) >= 30 and len(rehber.RAPOR_KURALLARI) >= 10 and len(rehber.MAJISTRAL_FORMULLER) >= 10
    adlar = [k["ad"] for k in rehber.ETKEN_MADDELER]
    assert len(adlar) == len(set(adlar))
    for kart in rehber.ETKEN_MADDELER:
        for alan in ("ad", "grup", "kullanim", "doz", "alim", "yan_etki", "dikkat", "gebelik", "etkilesim"):
            assert isinstance(kart[alan], str) and kart[alan].strip(), (kart["ad"], alan)
        assert kart["ornekler"] and kart["recete"] in turler
        assert kart["rapor"] is None or kart["rapor"] in kurallar
    for kural in rehber.RAPOR_KURALLARI:
        assert kural["rapor"].strip() and kural["kosullar"] and kural["sut"].startswith("SUT")
    for formul in rehber.MAJISTRAL_FORMULLER:
        assert formul["raf"] in rehber.RAF_OMRU
        assert formul["hazirlama"] and formul["talimat"].strip() and formul["uyari"]
        assert all(miktar > 0 for _, miktar, _ in formul["bilesim"])
        assert abs(sum(miktar for _, miktar, _ in formul["bilesim"]) - 100) <= 5, formul["ad"]


def test_piyasa_adindan_etken_madde_bulunur():
    assert rehber.etken_madde_bul("PAROL 500MG 20 TABLET")["ad"] == "Parasetamol"
    assert rehber.etken_madde_bul("augmentin bid 1000mg")["ad"].startswith("Amoksisilin")
    assert rehber.etken_madde_bul("Lipitor 20")["ad"] == "Atorvastatin"
    assert rehber.etken_madde_bul("XARELTO 20 MG")["ad"].startswith("Rivaroksaban")
    assert rehber.etken_madde_bul("İbuprofen 400")["ad"] == "İbuprofen"
    assert rehber.etken_madde_bul("") is None
    assert rehber.etken_madde_bul("Hiç Bilinmeyen Ürün") is None


def test_rapor_kurali_etken_ya_da_piyasa_adindan_bulunur():
    assert rehber.rapor_kurali_bul("Atorvastatin 20 mg")["anahtar"] == "lipid"
    assert rehber.rapor_kurali_bul("LIPITOR 20MG")["anahtar"] == "lipid"
    assert rehber.rapor_kurali_bul("Xarelto")["anahtar"] == "antikoagulan"
    assert rehber.rapor_kurali_bul("levetirasetam 500")["anahtar"] == "epilepsi"
    assert rehber.rapor_kurali_bul("Parol") is None
    assert rehber.rapor_kurali_bul("") is None
    assert rehber.rapor_kurali("olmayan") is None


def test_arama_turkce_harf_duyarsiz_ve_adda_gecen_once():
    assert rehber.ara(rehber.ETKEN_MADDELER, "") == rehber.ETKEN_MADDELER
    sonuc = [k["ad"] for k in rehber.ara(rehber.ETKEN_MADDELER, "IBUPROFEN")]
    assert sonuc[0] == "İbuprofen", "adında geçen kart en üstte"
    assert len(sonuc) > 1, "etkileşiminde ibuprofen geçen kartlar da gelir"
    assert [k["ad"] for k in rehber.ara(rehber.ETKEN_MADDELER, "tiroid")] == ["Levotiroksin"]
    assert rehber.ara(rehber.ETKEN_MADDELER, "olmayan sozcuk xyz") == []
    assert rehber.ara(rehber.MAJISTRAL_FORMULLER, "uyuz")[0]["ad"].startswith("Benzil benzoat")


def test_majistral_olcekleme_ve_raf_omru():
    formul = rehber.ara(rehber.MAJISTRAL_FORMULLER, "salisilik")[0]
    assert rehber.majistral_olcekle(formul, 30) == [("Salisilik asit", 0.6, "g"), ("Beyaz vazelin", 29.4, "g")]
    assert rehber.majistral_olcekle(formul, 100)[0][1] == 2
    for bozuk in (0, -5, 1e9, "30", None, True):
        with pytest.raises(ValueError):
            rehber.majistral_olcekle(formul, bozuk)
    assert rehber.raf_omru(formul)[0] == 180
    assert rehber.raf_omru({"raf": "sulu_agiz"})[0] == 14
    assert rehber.raf_omru({})[0] == 30, "bilinmeyen tür için ihtiyatlı süre"


def test_yuzde_seyreltme_ve_alligasyon():
    assert rehber.yuzde_hesapla(2, 50) == {"etken": 1.0, "sivag": 49.0}
    assert rehber.yuzde_hesapla("0,5", "200") == {"etken": 1.0, "sivag": 199.0}
    assert rehber.seyreltme_hesapla(70, 35, 100) == {"stok": 50.0, "cozucu": 50.0}
    assert rehber.seyreltme_hesapla(96, 70, 500)["stok"] == pytest.approx(364.5833, abs=1e-3)
    assert rehber.alligasyon_hesapla(10, 2, 5, 80) == {"yuksek": 30.0, "dusuk": 50.0}
    assert rehber.alligasyon_hesapla(10, 0, 5, 100) == {"yuksek": 50.0, "dusuk": 50.0}, "sıvağla (0) seyreltme"
    for cagri in (
        lambda: rehber.yuzde_hesapla(0, 50),
        lambda: rehber.yuzde_hesapla(150, 50),
        lambda: rehber.yuzde_hesapla("abc", 50),
        lambda: rehber.yuzde_hesapla(float("nan"), 50),
        lambda: rehber.yuzde_hesapla(2, float("inf")),
        lambda: rehber.seyreltme_hesapla(35, 70, 100),
        lambda: rehber.seyreltme_hesapla(0, 0, 100),
        lambda: rehber.alligasyon_hesapla(10, 2, 12, 80),
        lambda: rehber.alligasyon_hesapla(10, 2, 2, 80),
        lambda: rehber.alligasyon_hesapla(2, 10, 5, 80),
    ):
        with pytest.raises(ValueError):
            cagri()


def test_cocuk_dozu():
    sonuc = rehber.cocuk_dozu_hesapla(20, 15, 250, 5, 3)
    assert sonuc == {"tek_doz_mg": 300.0, "tek_doz_ml": 6.0, "gunluk_mg": 900.0, "gunluk_ml": 18.0, "sinirlandi": False}
    sinirli = rehber.cocuk_dozu_hesapla(60, 15, 250, 5, 4, tek_doz_ust_sinir_mg=500)
    assert sinirli["tek_doz_mg"] == 500 and sinirli["tek_doz_ml"] == 10 and sinirli["sinirlandi"] is True
    assert rehber.cocuk_dozu_hesapla("12,5", "10", "120", "5", "4", "")["tek_doz_ml"] == pytest.approx(5.21, abs=0.01)
    for bozuk in ((0, 15, 250, 5, 3), (20, 0, 250, 5, 3), (20, 15, 0, 5, 3), (20, 15, 250, 0, 3), (20, 15, 250, 5, 0), (400, 15, 250, 5, 3), ("x", 15, 250, 5, 3)):
        with pytest.raises(ValueError):
            rehber.cocuk_dozu_hesapla(*bozuk)


def test_eczaci_notlari_kaydedilir_silinir_ve_bozuk_dosyaya_dayanir(veri_klasoru):
    assert rehber.notlari_oku() == {}
    rehber.not_kaydet("ilac:Parasetamol", "  Çocuk şurubu rafta  ")
    assert rehber.notlari_oku() == {"ilac:Parasetamol": "Çocuk şurubu rafta"}
    rehber.not_kaydet("ilac:Parasetamol", "   ")
    assert rehber.notlari_oku() == {}, "boş not kaydı siler"
    rehber.not_kaydet("x", "n" * 5000)
    assert len(rehber.notlari_oku()["x"]) == 2000
    (veri_klasoru / rehber.NOTES_NAME).write_text("[1, 2]", encoding="utf-8")
    assert rehber.notlari_oku() == {}
    (veri_klasoru / rehber.NOTES_NAME).write_text('{"a": 5, "b": "geçerli"}', encoding="utf-8")
    assert rehber.notlari_oku() == {"b": "geçerli"}


def test_etken_madde_metni_recete_turu_ve_raporu_icerir():
    satirlar = dict(rehber.etken_madde_metni(rehber.etken_madde_bul("Lipitor")))
    assert satirlar["Reçete türü"] == "Normal (beyaz) reçete"
    assert "SUT 4.2.28" in satirlar["Rapor"]
    assert dict(rehber.etken_madde_metni(rehber.etken_madde_bul("Xanax")))["Reçete türü"] == "Yeşil reçete"
    assert dict(rehber.etken_madde_metni(rehber.etken_madde_bul("Parol")))["Rapor"] == "Genellikle rapor gerekmez."
    assert rehber.recete_turu("bilinmeyen")["anahtar"] == "normal"
