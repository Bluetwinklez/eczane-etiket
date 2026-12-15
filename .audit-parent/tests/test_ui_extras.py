"""Ana ekran kolaylık özelliklerinin arayüzden bağımsız mantığı."""
import datetime as dt

import pytest

from eczane_etiket import paths, ui_extras


@pytest.fixture(autouse=True)
def veri_klasoru(tmp_path, monkeypatch):
    monkeypatch.setattr(paths, "DATA_DIR", tmp_path)
    return tmp_path


def test_top_drugs_counts_case_insensitively_and_breaks_ties_by_recency():
    records = [
        {"drug_name": "PAROL 500MG"},
        {"drug_name": "Majezik"},
        {"drug_name": "parol 500mg"},
        {"drug_name": "AUGMENTİN"},
        {"drug_name": "augmentin"},
        {"drug_name": ""},
        {},
    ]
    assert ui_extras.top_drugs(records, limit=2) == ["PAROL 500MG", "AUGMENTİN"]
    assert ui_extras.top_drugs(records, limit=10) == ["PAROL 500MG", "AUGMENTİN", "Majezik"]
    assert ui_extras.top_drugs([], limit=5) == []


def test_today_summary_counts_only_todays_labels_and_distinct_patients():
    today = dt.date(2026, 12, 7)
    records = [
        {"timestamp": "2026-12-07T09:00:00", "patient_name": "Ayşe Yılmaz"},
        {"timestamp": "2026-12-07T09:05:00", "patient_name": "AYŞE YILMAZ"},
        {"timestamp": "2026-12-07T10:00:00", "patient_name": ""},
        {"timestamp": "2026-12-06T23:59:59", "patient_name": "Dünkü Hasta"},
        {"patient_name": "Tarihsiz"},
    ]
    summary = ui_extras.today_summary(records, today)
    assert summary == {"labels": 3, "patients": 1}
    assert ui_extras.summary_text(summary) == "Bugün: 3 etiket · 1 hasta"


def test_filter_history_ignores_case_and_turkish_letters():
    records = [
        {"patient_name": "Ayşe Yılmaz", "drug_name": "PAROL 500MG"},
        {"patient_name": "İsmail Çağrı", "drug_name": "Augmentin"},
        {"patient_name": None, "drug_name": "Majezik"},
    ]
    assert ui_extras.filter_history(records, "") == records
    assert [r["drug_name"] for r in ui_extras.filter_history(records, "ayse")] == ["PAROL 500MG"]
    assert [r["drug_name"] for r in ui_extras.filter_history(records, "ISMAIL cagri")] == ["Augmentin"]
    assert [r["drug_name"] for r in ui_extras.filter_history(records, "parol yilmaz")] == ["PAROL 500MG"]
    assert ui_extras.filter_history(records, "olmayan") == []


def test_dose_clock_uses_selected_times_or_even_spacing():
    assert ui_extras.dose_clock_text({"sabah": True, "aksam": True}) == "Saat: 08:00 - 19:00"
    assert ui_extras.dose_clock_text({"gece": True, "ogle": True}) == "Saat: 13:00 - 23:00"
    assert ui_extras.dose_clock_text({}, per_day=3) == "Saat: 08:00 - 14:00 - 22:00"
    assert ui_extras.dose_clock_text({}, per_day=None) == ""
    assert ui_extras.dose_clock_text({}, per_day=9) == ""


def test_doses_per_day_reads_common_instruction_forms():
    assert ui_extras.doses_per_day("Günde 2x1 tok karnına") == 2
    assert ui_extras.doses_per_day("3 X 1 yutulacak") == 3
    assert ui_extras.doses_per_day("Ağrı olduğunda 1 adet") is None
    assert ui_extras.doses_per_day("12x1") is None
    assert ui_extras.doses_per_day("") is None


def test_with_dose_clock_replaces_an_earlier_clock_instead_of_stacking():
    first = ui_extras.with_dose_clock("Günde 2x1 tok karnına alınız.", "Saat: 08:00 - 20:00")
    assert first == "Günde 2x1 tok karnına alınız. (Saat: 08:00 - 20:00)"
    second = ui_extras.with_dose_clock(first, "Saat: 09:00 - 21:00")
    assert second == "Günde 2x1 tok karnına alınız. (Saat: 09:00 - 21:00)"
    assert ui_extras.with_dose_clock(first, "") == "Günde 2x1 tok karnına alınız."
    assert ui_extras.with_dose_clock("", "Saat: 09:00") == "Saat: 09:00"


def test_fit_status_depends_on_label_template():
    text = "x" * 100
    assert ui_extras.fit_status(text, "thermal_50x30")["level"] == "over"
    assert ui_extras.fit_status(text, "thermal_60x40")["level"] == "ok"
    assert ui_extras.fit_status("x" * 130, "thermal_60x40")["level"] == "warn"
    assert ui_extras.fit_status("  kısa  ", "bilinmeyen") == {"used": 4, "capacity": ui_extras.DEFAULT_CAPACITY, "level": "ok"}
    assert "sığmayabilir" in ui_extras.fit_text(ui_extras.fit_status(text, "thermal_50x30"))


def test_geometry_validation_rejects_broken_tiny_and_offscreen_windows():
    assert ui_extras.valid_geometry("1200x800+10+20")
    assert ui_extras.valid_geometry("1200x800-5+20")
    for bad in ("", None, "abc", "1200x800", "100x100+0+0", "1200x800+0+0; rm", 5):
        assert not ui_extras.valid_geometry(bad), bad
    assert not ui_extras.valid_geometry("1200x800+5000+10", 1920, 1080), "çıkarılmış ikinci ekran"
    assert ui_extras.valid_geometry("1200x800+100+10", 1920, 1080)
    assert not ui_extras.valid_geometry("1200x800+20+20", 856, 1646), "dar ekranda geniş kayıt"
    assert not ui_extras.valid_geometry("800x1700+20+20", 856, 1646), "ekrandan yüksek kayıt"
    assert ui_extras.valid_geometry("856x950+0+232", 856, 1646)


def test_minimum_geometry_size_clamps_to_known_screen_and_keeps_defaults_when_unknown():
    assert ui_extras.minimum_geometry_size(856, 1646) == (856, ui_extras.MIN_HEIGHT)
    assert ui_extras.minimum_geometry_size(1366, 768) == (ui_extras.MIN_WIDTH, ui_extras.MIN_HEIGHT)
    assert ui_extras.minimum_geometry_size(1920, 1080) == (ui_extras.MIN_WIDTH, ui_extras.MIN_HEIGHT)
    assert ui_extras.minimum_geometry_size(3840, 2160) == (ui_extras.MIN_WIDTH, ui_extras.MIN_HEIGHT)
    assert ui_extras.minimum_geometry_size(700, 500) == (700, 500)
    assert ui_extras.minimum_geometry_size(0, 0) == (ui_extras.MIN_WIDTH, ui_extras.MIN_HEIGHT)
    assert ui_extras.minimum_geometry_size(-100, 0) == (ui_extras.MIN_WIDTH, ui_extras.MIN_HEIGHT)
    assert ui_extras.minimum_geometry_size(None, None) == (ui_extras.MIN_WIDTH, ui_extras.MIN_HEIGHT)


def test_ui_settings_survive_garbage_and_round_trip(veri_klasoru):
    assert ui_extras.load_ui_settings() == {"geometry": None, "maximized": True, "ui_scale": 100}
    (veri_klasoru / ui_extras.UI_SETTINGS_NAME).write_text('{"geometry": "x", "maximized": "evet", "ui_scale": 9999}', encoding="utf-8")
    assert ui_extras.load_ui_settings() == {"geometry": None, "maximized": True, "ui_scale": 100}
    (veri_klasoru / ui_extras.UI_SETTINGS_NAME).write_text("[1, 2]", encoding="utf-8")
    assert ui_extras.load_ui_settings()["ui_scale"] == 100

    saved = ui_extras.save_ui_settings(geometry="1300x820+40+30", maximized=False, ui_scale=130)
    assert saved == {"geometry": "1300x820+40+30", "maximized": False, "ui_scale": 130}
    assert ui_extras.load_ui_settings() == saved
    assert ui_extras.save_ui_settings(ui_scale="bozuk")["ui_scale"] == 100
    assert ui_extras.load_ui_settings()["geometry"] == "1300x820+40+30", "diğer ayarlar korunur"


def test_initial_geometry_fits_small_and_large_screens():
    for screen in ((1366, 768), (1920, 1080), (3840, 2160)):
        geom = ui_extras.initial_geometry(*screen)
        width, rest = geom.split("x")
        height = rest.split("+")[0]
        assert ui_extras.MIN_WIDTH <= int(width) <= screen[0]
        assert ui_extras.MIN_HEIGHT <= int(height) <= screen[1]
        assert ui_extras.valid_geometry(geom, *screen)

    portrait = (856, 1646)
    geom = ui_extras.initial_geometry(*portrait)
    width, rest = geom.split("x")
    height = rest.split("+")[0]
    min_w, min_h = ui_extras.minimum_geometry_size(*portrait)
    assert (min_w, min_h) == (856, ui_extras.MIN_HEIGHT)
    assert min_w <= int(width) <= portrait[0]
    assert min_h <= int(height) <= portrait[1]
    assert ui_extras.valid_geometry(geom, *portrait)

    compact_geom = ui_extras.initial_geometry(720, 540)
    compact_w, compact_rest = compact_geom.split("x")
    compact_h = compact_rest.split("+")[0]
    assert int(compact_w) <= 720
    assert int(compact_h) <= 540
    assert ui_extras.valid_geometry(compact_geom, 720, 540)


def test_draft_is_saved_loaded_and_cleared(veri_klasoru):
    assert ui_extras.load_draft() is None
    assert ui_extras.save_draft({"staff": "Yalnız Personel"}) is False, "boş form taslak olmaz"
    assert not (veri_klasoru / ui_extras.DRAFT_NAME).exists()

    snapshot = {"drug": "PAROL", "patient": "Ayşe", "instructions": "Günde 2x1", "copies": 3, "warning_tags": ["Çalkalayınız"],
                "dose_times": {"sabah": True}, "food_status": "ac", "print_barcode": 1}
    assert ui_extras.save_draft(snapshot) is True
    draft = ui_extras.load_draft()
    assert draft["drug"] == "PAROL" and draft["copies"] == 3 and draft["food_status"] == "ac"
    assert draft["dose_times"] == {"sabah": True, "ogle": False, "aksam": False, "gece": False}
    assert draft["warning_tags"] == ["Çalkalayınız"] and draft["print_barcode"] is True
    assert "PAROL" in ui_extras.draft_title(draft) and "Ayşe" in ui_extras.draft_title(draft)

    assert ui_extras.save_draft({"drug": ""}) is False, "form boşalınca taslak silinir"
    assert ui_extras.load_draft() is None


def test_broken_draft_file_is_ignored_and_values_are_bounded(veri_klasoru):
    yol = veri_klasoru / ui_extras.DRAFT_NAME
    for bozuk in ("{bozuk", "[1]", '"metin"', "null"):
        yol.write_text(bozuk, encoding="utf-8")
        assert ui_extras.load_draft() is None, bozuk
    clean = ui_extras.clean_snapshot({"drug": "x" * 5000, "copies": "abc", "warning_tags": "liste değil", "dose_times": [1], "food_status": "bilinmeyen"})
    assert len(clean["drug"]) == 2000 and clean["copies"] == 1 and clean["warning_tags"] == []
    assert clean["food_status"] == "tok" and clean["dose_times"]["sabah"] is False
    assert ui_extras.clean_snapshot({"drug": "A", "copies": 999})["copies"] == 50
    ui_extras.clear_draft()
    ui_extras.clear_draft()  # dosya yokken hata vermez


def test_filter_commands_matches_all_words_and_prefers_name_prefix():
    commands = [("Etiketi yazdır", "F12", None), ("Son etiketi tekrar yazdır", "Ctrl+L", None), ("Formu temizle", "Esc", None), ("Yazı boyutu", "", None)]
    assert ui_extras.filter_commands(commands, "") == commands
    assert [c[0] for c in ui_extras.filter_commands(commands, "yaz")] == ["Yazı boyutu", "Etiketi yazdır", "Son etiketi tekrar yazdır"]
    assert [c[0] for c in ui_extras.filter_commands(commands, "YAZDIR son")] == ["Son etiketi tekrar yazdır"]
    assert [c[0] for c in ui_extras.filter_commands(commands, "ctrl+l")] == ["Son etiketi tekrar yazdır"]
    assert ui_extras.filter_commands(commands, "olmayan komut") == []
