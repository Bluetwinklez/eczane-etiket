from eczane_etiket import drug_import


def test_guess_form_from_name():
    assert drug_import.guess_form_from_name("PAROL 500MG 20 TABLET") == "tablet"
    assert drug_import.guess_form_from_name("PROSPAN ÖKSÜRÜK ŞURUBU 100ML") == "surup"
    assert drug_import.guess_form_from_name("VOLTAREN EMULGEL 100GR") == "merhem_krem"
    assert drug_import.guess_form_from_name("D VİTAMİNİ DAMLA 15ML") == "damla"
    assert drug_import.guess_form_from_name("DULCOLAX SÜPOZİTUVAR") == "supozituvar"
    assert drug_import.guess_form_from_name("OTRIVINE BURUN SPREYİ") == "sprey"
    # Hiçbir anahtar kelime geçmiyorsa varsayılan olarak tablet döner.
    assert drug_import.guess_form_from_name("BİLİNMEYEN ÜRÜN") == "tablet"


def test_guess_column_mapping_turkish_headers():
    headers = ["İlaç Adı", "Farmasötik Şekil", "Kullanım Amacı", "Barkod"]
    mapping = drug_import.guess_column_mapping(headers)
    assert mapping["name"] == "İlaç Adı"
    assert mapping["form"] == "Farmasötik Şekil"
    assert mapping["kullanim_amaci"] == "Kullanım Amacı"
    assert mapping["barcode"] == "Barkod"


def test_guess_column_mapping_missing_columns():
    mapping = drug_import.guess_column_mapping(["Rastgele Sütun"])
    assert "name" not in mapping


def test_import_drug_list_from_csv(tmp_path):
    csv_path = tmp_path / "ilaclar.csv"
    csv_path.write_text(
        "İlaç Adı,Farmasötik Şekil,Kullanım Amacı,Barkod\n"
        "TEST TABLET 10 ADET,tablet,Test amaçlı,8699999999999\n"
        "TEST ŞURUP 100ML,,Öksürük giderici,\n",
        encoding="utf-8",
    )
    drugs = drug_import.import_drug_list(str(csv_path), save=False)
    assert len(drugs) == 2
    assert drugs[0]["name"] == "TEST TABLET 10 ADET"
    assert drugs[0]["barcode"] == "8699999999999"
    # Form sütunu boş olan ikinci satırda form ilaç adından tahmin edilmeli.
    assert drugs[1]["form"] == "surup"
    assert drugs[1]["barcode"] is None
    # Saklama koşulu belirtilmemişse standart uyarı otomatik atanmalı.
    assert drugs[0]["saklama_kosulu"] == drug_import.DEFAULT_SAKLAMA_KOSULU


def test_import_drug_list_raises_without_name_column(tmp_path):
    csv_path = tmp_path / "gecersiz.csv"
    csv_path.write_text("Sütun1,Sütun2\nA,B\n", encoding="utf-8")
    try:
        drug_import.import_drug_list(str(csv_path), save=False)
        assert False, "ValueError bekleniyordu"
    except ValueError:
        pass


def test_import_drug_list_skips_empty_name_rows(tmp_path):
    csv_path = tmp_path / "ilaclar.csv"
    csv_path.write_text("name,form\nGeçerli İlaç,tablet\n,tablet\n", encoding="utf-8")
    drugs = drug_import.import_drug_list(str(csv_path), save=False)
    assert len(drugs) == 1
    assert drugs[0]["name"] == "Geçerli İlaç"


def test_import_drug_list_saves_when_requested(tmp_path, monkeypatch):
    monkeypatch.setattr(drug_import, "save_drug_list", lambda drugs: saved.append(drugs))
    saved = []
    csv_path = tmp_path / "ilaclar.csv"
    csv_path.write_text("name,form\nKayıt İlacı,tablet\n", encoding="utf-8")
    drug_import.import_drug_list(str(csv_path), save=True)
    assert len(saved) == 1
    assert saved[0][0]["name"] == "Kayıt İlacı"


def test_semicolon_and_cp1254_csv_from_turkish_excel(tmp_path, monkeypatch):
    from eczane_etiket import data

    monkeypatch.setattr(data, "DRUGS_FILE", tmp_path / "drugs.json")
    csv_path = tmp_path / "excel.csv"
    csv_path.write_bytes("Adet;İLAÇ ADI;Barkod\r\n5;ÇİĞNEME TABLETİ ŞEKERSİZ;8690000000011\r\n2;ÖKSÜRÜK ŞURUBU;\r\n".encode("cp1254"))
    drugs = drug_import.import_drug_list(str(csv_path), save=False)
    assert [d["name"] for d in drugs] == ["ÇİĞNEME TABLETİ ŞEKERSİZ", "ÖKSÜRÜK ŞURUBU"], "ayraç ve Türkçe harfler doğru okunur"
    assert drugs[0]["barcode"] == "8690000000011"
    assert drugs[1]["form"] == "surup"


def test_name_column_is_not_confused_with_adet_or_adres():
    assert drug_import.guess_column_mapping(["Adet", "Adres", "İlaç Adı"])["name"] == "İlaç Adı"
    assert drug_import.guess_column_mapping(["Barkod Adedi", "Ürün Adı"])["name"] == "Ürün Adı"
    assert drug_import.guess_column_mapping(["Ad", "Form"]) == {"name": "Ad", "form": "Form"}
    assert "name" not in drug_import.guess_column_mapping(["Adet", "Adres", None, ""])


def test_empty_or_wrong_file_does_not_wipe_existing_list(tmp_path, monkeypatch):
    import pytest

    from eczane_etiket import data

    monkeypatch.setattr(data, "DRUGS_FILE", tmp_path / "drugs.json")
    data.save_drug_list([{"name": "ESKİ İLAÇ", "form": "tablet", "use_count": 7}])
    bos = tmp_path / "bos.csv"
    bos.write_text("İlaç Adı,Barkod\n,\n", encoding="utf-8")
    with pytest.raises(ValueError, match="mevcut liste değiştirilmedi"):
        drug_import.import_drug_list(str(bos))
    assert [d["name"] for d in data.load_drug_list()] == ["ESKİ İLAÇ"]

    import openpyxl

    wb = openpyxl.Workbook()
    wb.save(tmp_path / "bos.xlsx")
    with pytest.raises(ValueError):
        drug_import.import_drug_list(str(tmp_path / "bos.xlsx"))
    assert [d["name"] for d in data.load_drug_list()] == ["ESKİ İLAÇ"]


def test_import_keeps_use_count_and_details_and_drops_duplicates(tmp_path, monkeypatch):
    from eczane_etiket import data

    monkeypatch.setattr(data, "DRUGS_FILE", tmp_path / "drugs.json")
    data.save_drug_list([{"name": "PAROL 500MG", "form": "tablet", "use_count": 12, "kullanim_amaci": "Ağrı kesici", "barcode": "8699525095328"}])
    csv_path = tmp_path / "liste.csv"
    csv_path.write_text("İlaç Adı;Barkod\nparol 500mg;\nPAROL 500MG;111\nYENİ İLAÇ;8690000000028\n", encoding="utf-8")
    drugs = drug_import.import_drug_list(str(csv_path))
    assert [d["name"] for d in drugs] == ["parol 500mg", "YENİ İLAÇ"], "aynı ad iki kez alınmaz"
    assert drugs[0]["use_count"] == 12 and drugs[0]["kullanim_amaci"] == "Ağrı kesici" and drugs[0]["barcode"] == "8699525095328"
    assert drugs[1].get("use_count", 0) == 0


def test_excel_numeric_barcode_is_cleaned():
    assert drug_import._clean_barcode(8699525095328.0) == "8699525095328"
    assert drug_import._clean_barcode("8699525095328.0") == "8699525095328"
    assert drug_import._clean_barcode(8699525095328) == "8699525095328"
    assert drug_import._clean_barcode("  ") is None and drug_import._clean_barcode(None) is None and drug_import._clean_barcode(True) is None
