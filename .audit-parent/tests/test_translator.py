"""Etiket talimatı çevirisi: hastaya giden etikette yanlış doz ya da yanlış açlık/tokluk yazılmamalı."""
from eczane_etiket.translator import translate_instruction as t


def test_kesirli_ve_birimli_doz_dogru_cevrilir():
    # Eskiden "2x1,5" → "1 dose", "12x1" → "1 time a day" yazılıyordu
    assert "1.5 doses each time" in t("Günde 2x1,5 tok", "en")
    assert t("Günde 12x1", "en").startswith("12 times a day")
    assert "1/2 dose each time" in t("Günde 3x1/2", "en")
    assert "1/2 measuring spoon (5 ml)" in t("Günde 3xYarım Ölçek (2.5 ml) tok karnına", "en")
    assert "je 1,5 Dosis" in t("Günde 2x1,5", "de")
    assert t("8 saatte bir 2 tablet", "en").startswith("3 times a day (every 8 hours), 2 tablets")


def test_miktar_yazmiyorsa_uydurulmaz():
    assert t("Günde 2 kez", "en") == "2 times a day (every 12 hours)"


def test_aclik_toklugu_sozcuk_icinde_aramaz():
    # "doktor" içinde "tok", "ilaç" içinde "aç" geçiyor; eskiden "After meals" / "Before meals" ekleniyordu
    assert "meals" not in t("Doktorun önerdiği şekilde", "en")
    assert "meals" not in t("İlaç bitene kadar günde 2 kez", "en")
    assert "After meals" in t("günde 2x1 tok karnına", "en")
    assert "Before meals" in t("GÜNDE 3X1 AÇ KARNINA", "en")


def test_turkce_buyuk_harfli_uygulama_sekli_taninir():
    # "İÇİLECEK".lower() "i̇çi̇lecek" verir ve eşleşmezdi
    assert "to be taken orally" in t("GÜNDE 2 KEZ İÇİLECEK", "en")
    assert "to be chewed" in t("ÇİĞNENECEK", "en")
    assert "instill drops" in t("GÖZE DAMLATILACAK", "en")
    assert "Morning + Evening" in t("SABAH AKŞAM 1X1", "en")


def test_eslesme_yoksa_ozgun_metin_korunur():
    assert t("Ağrı olduğunda 1 tablet", "en") == "Take as directed by doctor/pharmacist: Ağrı olduğunda 1 tablet"
    assert t("Günde 2x1", "tr") == "Günde 2x1"
    assert t("", "en") == ""
