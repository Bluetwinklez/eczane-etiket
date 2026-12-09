from eczane_etiket import prescription_parser
from eczane_etiket.data import DRUGS_SEED

DRUGS = [d.to_dict() for d in DRUGS_SEED]


def test_parses_line_with_dash_separator():
    text = "PAROL 500MG 20 TABLET - Günde 3x1 tok karnına yutulacak"
    result = prescription_parser.parse_prescription_text(text, DRUGS)
    assert len(result) == 1
    line = result[0]
    assert line.matched_drug is not None
    assert line.drug_name == "PAROL 500MG 20 TABLET"
    assert line.instructions == "Günde 3x1 tok karnına yutulacak"


def test_strips_leading_numbering():
    text = "1) MAJEZIK 100MG 10 TABLET: Ağrı olunca 1 adet"
    result = prescription_parser.parse_prescription_text(text, DRUGS)
    assert result[0].matched_drug["name"] == "MAJEZIK 100MG 10 TABLET"
    assert result[0].instructions == "Ağrı olunca 1 adet"


def test_multiple_lines_parsed_independently():
    text = "\n".join(
        [
            "PAROL 500MG 20 TABLET - Günde 3x1",
            "",  # boş satır atlanmalı
            "NEXIUM 40MG 14 KAPSÜL - Sabah aç karnına",
        ]
    )
    result = prescription_parser.parse_prescription_text(text, DRUGS)
    assert len(result) == 2
    assert result[0].matched_drug["name"] == "PAROL 500MG 20 TABLET"
    assert result[1].matched_drug["name"] == "NEXIUM 40MG 14 KAPSÜL"


def test_unmatched_drug_returns_none_but_keeps_guess():
    text = "BILINMEYEN ILAC XYZ - bir talimat"
    result = prescription_parser.parse_prescription_text(text, DRUGS)
    assert result[0].matched_drug is None
    assert result[0].drug_name == "BILINMEYEN ILAC XYZ"


def test_empty_text_returns_empty_list():
    assert prescription_parser.parse_prescription_text("   \n\n  ", DRUGS) == []


def test_filters_metadata_and_extracts_patient_info():
    text = (
        "Hasta Adı: Ayşe Yılmaz\n"
        "T.C. Kimlik No: 12345678901\n"
        "Reçete No: EREC12345\n"
        "Tarih: 17.09.2026\n"
        "Tanı: Üst Solunum Yolu Enfeksiyonu\n"
        "1- AUGMENTIN BID 1000MG 14 TABLET 2x1 tok\n"
        "2- PAROL 500MG 20 TABLET 3*1\n"
    )
    meta = prescription_parser.extract_prescription_metadata(text)
    assert meta["patient_name"] == "Ayşe Yılmaz"
    assert meta["diagnosis"] == "Üst Solunum Yolu Enfeksiyonu"

    lines = prescription_parser.parse_prescription_text(text, DRUGS)
    # Metadata satırları ilaç olarak eklenmemeli
    assert len(lines) == 2
    assert lines[0].drug_name == "AUGMENTIN BID 1000MG 14 TABLET"
    assert lines[0].instructions == "2x1 tok"
    assert lines[1].drug_name == "PAROL 500MG 20 TABLET"
    assert lines[1].instructions == "3*1"


def test_prescription_parser_turkish_characters():
    text = "cipro 500mg 10 tablet - Günde 2x1 tok"
    lines = prescription_parser.parse_prescription_text(text, DRUGS)
    assert len(lines) == 1
    assert lines[0].matched_drug is not None
    assert lines[0].matched_drug["name"] == "CIPRO 500MG 10 TABLET"


def test_medula_table_format_with_barcodes_and_tabs():
    # Medula HTML tablosundan kopyalanmış tipik reçete
    text = (
        "Sıra\tBarkod\tİlaç Adı\tAdet\tDoz\tKullanım\n"
        "1\t8699525095328\tPAROL 500 MG TAB\t1\t3x1\tTok\n"
        "2\t8699546090123\tAUGMENTIN BID 1000 MG\t1\t2x1\tTok\n"
    )
    lines = prescription_parser.parse_prescription_text(text, DRUGS)
    assert len(lines) == 2
    # 8699525095328 -> PAROL 500MG 20 TABLET
    assert lines[0].matched_drug is not None
    assert lines[0].matched_drug["barcode"] == "8699525095328"
    assert "PAROL" in lines[0].drug_name


def test_medula_headers_and_footers_skipped():
    text = (
        "Kayıtlı İlaçlar\n"
        "İlaç Adı\tKullanım Dozu\n"
        "PAROL 500MG 20 TABLET - 3x1\n"
        "Teslim Alan: Ahmet Yılmaz\n"
        "Toplam Tutar: 150.00 TL\n"
    )
    lines = prescription_parser.parse_prescription_text(text, DRUGS)
    assert len(lines) == 1
    assert lines[0].drug_name == "PAROL 500MG 20 TABLET"





def test_bos_ve_harfsiz_satirlar_ilac_sayilmaz():
    # Yalnizca sira no, taninmayan barkod, cizgi ve tutar satirlari bos adli ilac uretmemeli
    text = "1.\n2)\n3-\n8699999999999\n--------\n=====\n123\n45,6\n1- PAROL 500 MG 20 TABLET 3x1"
    result = prescription_parser.parse_prescription_text(text, DRUGS)
    assert len(result) == 1
    assert result[0].matched_drug is not None and result[0].drug_name.startswith("PAROL")


def test_bilinen_barkod_tek_basina_ilac_olur():
    bc = next(d["barcode"] for d in DRUGS if d.get("barcode"))
    result = prescription_parser.parse_prescription_text(bc, DRUGS)
    assert len(result) == 1 and result[0].matched_drug is not None


def test_gorunmez_karakterler_temizlenir_ve_eslesme_bozulmaz():
    text = "﻿‮PAROL 500 MG 20 TABLET\x00 - 3x1"
    result = prescription_parser.parse_prescription_text(text, DRUGS)
    assert len(result) == 1
    assert result[0].matched_drug is not None
    assert "﻿" not in result[0].raw_line and "‮" not in result[0].raw_line and "\x00" not in result[0].raw_line


def test_turkce_buyuk_i_ile_eslesir():
    drugs = [{"name": "İBUFEN 400 MG"}, {"name": "IŞIKLI DENEME"}]
    assert prescription_parser.parse_prescription_text("ibufen 400 mg 2x1", drugs)[0].matched_drug["name"] == "İBUFEN 400 MG"
    assert prescription_parser.parse_prescription_text("işıklı deneme", drugs)[0].matched_drug["name"] == "IŞIKLI DENEME"


def test_medula_baslik_satirlari_ilac_sayilmaz():
    """'Doktor Adı Soyadı: …' eskiden ilaç sanılıp doktorun adıyla etiket taslağı çıkıyordu."""
    metin = "\n".join([
        "Doktor Adı Soyadı: Ali Veli",
        "HEKİM ADI: ALİ VELİ",
        "Uzm. Dr. Ali Veli",
        "Hasta T.C. Kimlik No: 11111111111",
        "Doğum Tarihi: 01.01.1990",
        "Cinsiyet: Kadın",
        "Reçete Türü: Normal",
        "Branş: Dahiliye",
        "Telefon: 05000000000",
        "Adres: Örnek Mah.",
        "Rapor No: 1",
        "Tanılar: J00 Akut nazofarenjit",
        "PAROL 500MG 20 TABLET - Günde 3x1",
    ])
    sonuc = prescription_parser.parse_prescription_text(metin, DRUGS)
    assert [s.drug_name for s in sonuc] == ["PAROL 500MG 20 TABLET"]


def test_ilac_satirlari_baslik_sanilmaz():
    for satir in ["TELFAST 120 MG - 1x1", "CEPHALEXIN 500 - 2x1", "YASMIN 21 TB - 1x1",
                  "TANTUM VERDE - 3x1", "DRAMAMINE 50 MG - 1x1", "HASTALIK ÖNLEYİCİ 1x1"]:
        assert not prescription_parser.is_metadata_line(satir), satir


def test_tanilar_basligindan_tani_okunur():
    meta = prescription_parser.extract_prescription_metadata("Hasta Adı: Ayşe\nTanılar: J00 Grip")
    assert meta == {"patient_name": "Ayşe", "diagnosis": "J00 Grip"}
