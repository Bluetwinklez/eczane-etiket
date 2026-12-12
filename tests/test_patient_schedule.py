"""Unit tests for patient medication schedule A4 PDF generation and history autocomplete."""

import os
import tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock
from eczane_etiket.label_pdf import LabelEntry, build_patient_schedule_pdf
from eczane_etiket.history import log_label, get_recent_patients, get_patient_last_entries


def test_build_patient_schedule_pdf(tmp_path: Path):
    entries = [
        LabelEntry(
            drug_name="PAROL 500 MG TABLET",
            instructions="Günde 3 defa 1 tablet tok karnına",
            patient_name="AYŞE YILMAZ",
            patient_note="Ağrı ve ateş durumunda",
            storage_note="25°C altında",
            warning_tags=["tok", "bol_su"],
            dose_grid={"sabah": "1", "öğle": "1", "akşam": "1", "gece": "-"},
            refill_date="15.10.2026",
            lot_number="P12345",
            expiry_date="31.12.2026",
        ),
        LabelEntry(
            drug_name="AUGMENTIN-BID 1000 MG FILM TABLET",
            instructions="12 saatte bir 1 tablet tok karnına",
            patient_name="AYŞE YILMAZ",
            patient_note="Antibiyotik kürü bitene kadar düzenli alınız",
            storage_note="25°C altında",
            warning_tags=["tok", "bol_su", "surdur"],
            dose_grid={"sabah": "1", "öğle": "-", "akşam": "1", "gece": "-"},
            refill_date="05.10.2026",
            lot_number="AUG998",
            expiry_date="30.06.2027",
        ),
    ]

    out_pdf = tmp_path / "hasta_cizelgesi.pdf"
    res = build_patient_schedule_pdf(
        patient_name="AYŞE YILMAZ",
        pharmacy_name="ŞİFA ECZANESİ",
        phone="0212 555 0123",
        entries=entries,
        output_path=out_pdf,
    )

    assert Path(res).exists()
    assert os.path.getsize(res) > 2000  # PDF contains multiple elements and is valid


def test_patient_history_helpers(tmp_path: Path, monkeypatch):
    test_hist_file = tmp_path / "test_history.json"
    import eczane_etiket.history as hist_mod

    monkeypatch.setattr(hist_mod, "HISTORY_FILE", test_hist_file)

    log_label(
        {
            "patient_name": "MEHMET DEMİR",
            "drug_name": "CORASPIN 100 MG",
            "instructions": "Günde 1 tablet",
            "staff_name": "Eczacı Ali",
        }
    )
    log_label(
        {
            "patient_name": "FATMA ÇELİK",
            "drug_name": "NEXIUM 40 MG",
            "instructions": "Sabah aç",
            "staff_name": "Eczacı Ali",
        }
    )
    log_label(
        {
            "patient_name": "MEHMET DEMİR",
            "drug_name": "LIPITOR 20 MG",
            "instructions": "Akşam 1 tablet",
            "staff_name": "Eczacı Ali",
        }
    )

    patients = get_recent_patients(limit=10)
    assert "MEHMET DEMİR" in patients
    assert "FATMA ÇELİK" in patients
    assert patients[0] == "MEHMET DEMİR"

    mehmet_entries = get_patient_last_entries("MEHMET DEMİR", limit=5)
    assert len(mehmet_entries) == 2
    drug_names = [e.get("drug_name") for e in mehmet_entries]
    assert "LIPITOR 20 MG" in drug_names
    assert "CORASPIN 100 MG" in drug_names


def _make_schedule_app(entries=None, form_patient="ORNEK HASTA"):
    if entries is None:
        entries = [
            LabelEntry(
                drug_name="ORNEK ILAC 500 MG",
                instructions="Gunde 2x1",
                patient_name="ORNEK HASTA",
            )
        ]
    return SimpleNamespace(
        _flush_pending_preview=Mock(),
        _entries_to_print=Mock(return_value=entries),
        patient_var=SimpleNamespace(get=lambda: form_patient),
        active_profile={"name": "ORNEK ECZANE", "phone": "0000 000 0000"},
        _show_status=Mock(),
    )


def _patch_temp_pdf(monkeypatch, main_mod, tmp_path: Path):
    created = []
    real_named_tmp = tempfile.NamedTemporaryFile

    def _fake_named_tmp(*args, **kwargs):
        kwargs["dir"] = str(tmp_path)
        tmp = real_named_tmp(*args, **kwargs)
        created.append(Path(tmp.name))
        return tmp

    monkeypatch.setattr(main_mod.tempfile, "NamedTemporaryFile", _fake_named_tmp)
    return created


def test_patient_schedule_preview_cleans_up_temp_pdf_on_partial_write_error(tmp_path: Path, monkeypatch):
    import eczane_etiket.label_pdf as label_pdf_mod
    import eczane_etiket.main as main_mod

    app = _make_schedule_app()
    sentinel = tmp_path / "mevcut_dosya.pdf"
    sentinel.write_bytes(b"%PDF-sentinel")
    created = _patch_temp_pdf(monkeypatch, main_mod, tmp_path)

    def _failing_build(patient, pharmacy_name, phone, entries, output_path):
        Path(output_path).write_bytes(b"%PDF-partial")
        raise RuntimeError("yazma hatasi")

    startfile_mock = Mock()
    showerror_mock = Mock()
    beep_mock = Mock()
    monkeypatch.setattr(label_pdf_mod, "build_patient_schedule_pdf", _failing_build)
    monkeypatch.setattr(main_mod.os, "startfile", startfile_mock, raising=False)
    monkeypatch.setattr(main_mod.messagebox, "showerror", showerror_mock)
    monkeypatch.setattr(main_mod, "_beep_success", beep_mock)

    main_mod.App._on_print_patient_schedule(app)

    assert len(created) == 1
    assert not created[0].exists()
    assert sentinel.exists()
    startfile_mock.assert_not_called()
    beep_mock.assert_not_called()
    app._show_status.assert_not_called()
    showerror_mock.assert_called_once_with("Hata", "Çizelge oluşturulamadı: yazma hatasi")


def test_patient_schedule_preview_cleans_up_temp_pdf_on_startfile_error(tmp_path: Path, monkeypatch):
    import eczane_etiket.label_pdf as label_pdf_mod
    import eczane_etiket.main as main_mod

    app = _make_schedule_app()
    sentinel = tmp_path / "mevcut_dosya.pdf"
    sentinel.write_bytes(b"%PDF-sentinel")
    created = _patch_temp_pdf(monkeypatch, main_mod, tmp_path)

    def _fake_build(patient, pharmacy_name, phone, entries, output_path):
        Path(output_path).write_bytes(b"%PDF-1.4\n%ok\n")
        return output_path

    startfile_mock = Mock(side_effect=OSError("pdf okuyucu yok"))
    showerror_mock = Mock()
    beep_mock = Mock()
    monkeypatch.setattr(label_pdf_mod, "build_patient_schedule_pdf", _fake_build)
    monkeypatch.setattr(main_mod.os, "startfile", startfile_mock, raising=False)
    monkeypatch.setattr(main_mod.messagebox, "showerror", showerror_mock)
    monkeypatch.setattr(main_mod, "_beep_success", beep_mock)

    main_mod.App._on_print_patient_schedule(app)

    assert len(created) == 1
    startfile_mock.assert_called_once_with(str(created[0]))
    assert not created[0].exists()
    assert sentinel.exists()
    beep_mock.assert_not_called()
    app._show_status.assert_not_called()
    showerror_mock.assert_called_once_with("Hata", "PDF açılamadı: pdf okuyucu yok")


def test_patient_schedule_preview_keeps_temp_pdf_on_successful_open(tmp_path: Path, monkeypatch):
    import eczane_etiket.label_pdf as label_pdf_mod
    import eczane_etiket.main as main_mod

    app = _make_schedule_app()
    created = _patch_temp_pdf(monkeypatch, main_mod, tmp_path)
    pdf_bytes = b"%PDF-1.4\n%ornek\n"

    def _fake_build(patient, pharmacy_name, phone, entries, output_path):
        Path(output_path).write_bytes(pdf_bytes)
        return output_path

    startfile_mock = Mock()
    showerror_mock = Mock()
    beep_mock = Mock()
    monkeypatch.setattr(label_pdf_mod, "build_patient_schedule_pdf", _fake_build)
    monkeypatch.setattr(main_mod.os, "startfile", startfile_mock, raising=False)
    monkeypatch.setattr(main_mod.messagebox, "showerror", showerror_mock)
    monkeypatch.setattr(main_mod, "_beep_success", beep_mock)

    main_mod.App._on_print_patient_schedule(app)

    assert len(created) == 1
    startfile_mock.assert_called_once_with(str(created[0]))
    assert created[0].exists()
    assert created[0].read_bytes() == pdf_bytes
    showerror_mock.assert_not_called()
    beep_mock.assert_called_once_with()
    app._show_status.assert_called_once_with("✓ Hasta İlaç Kullanım Çizelgesi (A4) açıldı.")


def test_patient_schedule_preview_reports_temp_file_creation_error(monkeypatch):
    import eczane_etiket.label_pdf as label_pdf_mod
    import eczane_etiket.main as main_mod

    app = _make_schedule_app()
    build_mock = Mock()
    startfile_mock = Mock()
    showerror_mock = Mock()
    beep_mock = Mock()

    monkeypatch.setattr(
        main_mod.tempfile,
        "NamedTemporaryFile",
        Mock(side_effect=PermissionError("temp dizini salt okunur")),
    )
    monkeypatch.setattr(label_pdf_mod, "build_patient_schedule_pdf", build_mock)
    monkeypatch.setattr(main_mod.os, "startfile", startfile_mock, raising=False)
    monkeypatch.setattr(main_mod.messagebox, "showerror", showerror_mock)
    monkeypatch.setattr(main_mod, "_beep_success", beep_mock)

    main_mod.App._on_print_patient_schedule(app)

    build_mock.assert_not_called()
    startfile_mock.assert_not_called()
    beep_mock.assert_not_called()
    app._show_status.assert_not_called()
    showerror_mock.assert_called_once_with("Hata", "Çizelge oluşturulamadı: temp dizini salt okunur")


def test_patient_schedule_uses_batch_patient_identity_over_form_patient(tmp_path: Path, monkeypatch):
    import eczane_etiket.label_pdf as label_pdf_mod
    import eczane_etiket.main as main_mod

    entries = [
        LabelEntry(
            drug_name="ORNEK ILAC A",
            instructions="Gunde 2x1",
            patient_name="  İsmail   Işıl  ",
        ),
        LabelEntry(
            drug_name="ORNEK ILAC B",
            instructions="Gunde 1x1",
            patient_name="ismail ışıl",
        ),
        LabelEntry(
            drug_name="ORNEK ILAC C",
            instructions="Gunde 3x1",
            patient_name="İSMAİL IŞIL",
        ),
    ]
    app = _make_schedule_app(entries=entries, form_patient="FARKLI FORM HASTASI")
    created = _patch_temp_pdf(monkeypatch, main_mod, tmp_path)

    captured = {}

    def _fake_build(patient, pharmacy_name, phone, schedule_entries, output_path):
        captured["patient"] = patient
        captured["entries"] = schedule_entries
        Path(output_path).write_bytes(b"%PDF-1.4\n%ok\n")
        return output_path

    startfile_mock = Mock()
    showwarning_mock = Mock()
    showerror_mock = Mock()
    beep_mock = Mock()
    monkeypatch.setattr(label_pdf_mod, "build_patient_schedule_pdf", _fake_build)
    monkeypatch.setattr(main_mod.os, "startfile", startfile_mock, raising=False)
    monkeypatch.setattr(main_mod.messagebox, "showwarning", showwarning_mock)
    monkeypatch.setattr(main_mod.messagebox, "showerror", showerror_mock)
    monkeypatch.setattr(main_mod, "_beep_success", beep_mock)

    main_mod.App._on_print_patient_schedule(app)

    assert len(created) == 1
    assert captured["patient"] == "İsmail Işıl"
    assert captured["entries"] == entries
    showwarning_mock.assert_not_called()
    showerror_mock.assert_not_called()
    startfile_mock.assert_called_once_with(str(created[0]))
    beep_mock.assert_called_once_with()
    app._show_status.assert_called_once_with("✓ Hasta İlaç Kullanım Çizelgesi (A4) açıldı.")


def test_patient_schedule_rejects_multiple_distinct_patients_without_pdf_or_viewer(monkeypatch):
    import eczane_etiket.label_pdf as label_pdf_mod
    import eczane_etiket.main as main_mod

    entries = [
        LabelEntry(
            drug_name="ORNEK ILAC A",
            instructions="Gunde 2x1",
            patient_name="HASTA BIR",
        ),
        LabelEntry(
            drug_name="ORNEK ILAC B",
            instructions="Gunde 1x1",
            patient_name="HASTA IKI",
        ),
    ]
    app = _make_schedule_app(entries=entries, form_patient="HASTA BIR")

    temp_mock = Mock()
    build_mock = Mock()
    startfile_mock = Mock()
    showwarning_mock = Mock()
    showerror_mock = Mock()
    beep_mock = Mock()
    monkeypatch.setattr(main_mod.tempfile, "NamedTemporaryFile", temp_mock)
    monkeypatch.setattr(label_pdf_mod, "build_patient_schedule_pdf", build_mock)
    monkeypatch.setattr(main_mod.os, "startfile", startfile_mock, raising=False)
    monkeypatch.setattr(main_mod.messagebox, "showwarning", showwarning_mock)
    monkeypatch.setattr(main_mod.messagebox, "showerror", showerror_mock)
    monkeypatch.setattr(main_mod, "_beep_success", beep_mock)

    main_mod.App._on_print_patient_schedule(app)

    showwarning_mock.assert_called_once()
    warn_title, warn_message = showwarning_mock.call_args.args
    assert warn_title
    assert "HASTA BIR" in warn_message
    assert "HASTA IKI" in warn_message
    temp_mock.assert_not_called()
    build_mock.assert_not_called()
    startfile_mock.assert_not_called()
    showerror_mock.assert_not_called()
    beep_mock.assert_not_called()
    app._show_status.assert_not_called()


def test_patient_schedule_rejects_mixed_named_and_anonymous_entries_without_pdf_or_viewer(monkeypatch):
    import eczane_etiket.label_pdf as label_pdf_mod
    import eczane_etiket.main as main_mod

    entries = [
        LabelEntry(
            drug_name="ORNEK ILAC A",
            instructions="Gunde 2x1",
            patient_name="HASTA BIR",
        ),
        LabelEntry(
            drug_name="ORNEK ILAC B",
            instructions="Gunde 1x1",
            patient_name="   ",
        ),
    ]
    app = _make_schedule_app(entries=entries, form_patient="HASTA BIR")

    temp_mock = Mock()
    build_mock = Mock()
    startfile_mock = Mock()
    showwarning_mock = Mock()
    showerror_mock = Mock()
    beep_mock = Mock()
    monkeypatch.setattr(main_mod.tempfile, "NamedTemporaryFile", temp_mock)
    monkeypatch.setattr(label_pdf_mod, "build_patient_schedule_pdf", build_mock)
    monkeypatch.setattr(main_mod.os, "startfile", startfile_mock, raising=False)
    monkeypatch.setattr(main_mod.messagebox, "showwarning", showwarning_mock)
    monkeypatch.setattr(main_mod.messagebox, "showerror", showerror_mock)
    monkeypatch.setattr(main_mod, "_beep_success", beep_mock)

    main_mod.App._on_print_patient_schedule(app)

    showwarning_mock.assert_called_once()
    _, warn_message = showwarning_mock.call_args.args
    assert "HASTA BIR" in warn_message
    temp_mock.assert_not_called()
    build_mock.assert_not_called()
    startfile_mock.assert_not_called()
    showerror_mock.assert_not_called()
    beep_mock.assert_not_called()
    app._show_status.assert_not_called()


def test_patient_schedule_allows_single_empty_name_entry(tmp_path: Path, monkeypatch):
    import eczane_etiket.label_pdf as label_pdf_mod
    import eczane_etiket.main as main_mod

    entries = [
        LabelEntry(
            drug_name="ORNEK ILAC A",
            instructions="Gunde 2x1",
            patient_name=None,
        )
    ]
    app = _make_schedule_app(entries=entries, form_patient="")
    created = _patch_temp_pdf(monkeypatch, main_mod, tmp_path)

    captured = {}

    def _fake_build(patient, pharmacy_name, phone, schedule_entries, output_path):
        captured["patient"] = patient
        captured["entries"] = schedule_entries
        Path(output_path).write_bytes(b"%PDF-1.4\n%ok\n")
        return output_path

    startfile_mock = Mock()
    showwarning_mock = Mock()
    showerror_mock = Mock()
    beep_mock = Mock()
    monkeypatch.setattr(label_pdf_mod, "build_patient_schedule_pdf", _fake_build)
    monkeypatch.setattr(main_mod.os, "startfile", startfile_mock, raising=False)
    monkeypatch.setattr(main_mod.messagebox, "showwarning", showwarning_mock)
    monkeypatch.setattr(main_mod.messagebox, "showerror", showerror_mock)
    monkeypatch.setattr(main_mod, "_beep_success", beep_mock)

    main_mod.App._on_print_patient_schedule(app)

    assert len(created) == 1
    assert captured["patient"] == ""
    assert captured["entries"] == entries
    showwarning_mock.assert_not_called()
    showerror_mock.assert_not_called()
    startfile_mock.assert_called_once_with(str(created[0]))
    beep_mock.assert_called_once_with()
    app._show_status.assert_called_once_with("✓ Hasta İlaç Kullanım Çizelgesi (A4) açıldı.")


def test_patient_schedule_allows_all_anonymous_batch_entries(tmp_path: Path, monkeypatch):
    import eczane_etiket.label_pdf as label_pdf_mod
    import eczane_etiket.main as main_mod

    entries = [
        LabelEntry(drug_name="ORNEK ILAC A", instructions="Gunde 2x1", patient_name=None),
        LabelEntry(drug_name="ORNEK ILAC B", instructions="Gunde 1x1", patient_name=""),
        LabelEntry(drug_name="ORNEK ILAC C", instructions="Gunde 3x1", patient_name="   "),
    ]
    app = _make_schedule_app(entries=entries, form_patient="ORNEK FORM HASTASI")
    created = _patch_temp_pdf(monkeypatch, main_mod, tmp_path)

    captured = {}

    def _fake_build(patient, pharmacy_name, phone, schedule_entries, output_path):
        captured["patient"] = patient
        captured["entries"] = schedule_entries
        Path(output_path).write_bytes(b"%PDF-1.4\n%ok\n")
        return output_path

    startfile_mock = Mock()
    showwarning_mock = Mock()
    showerror_mock = Mock()
    beep_mock = Mock()
    monkeypatch.setattr(label_pdf_mod, "build_patient_schedule_pdf", _fake_build)
    monkeypatch.setattr(main_mod.os, "startfile", startfile_mock, raising=False)
    monkeypatch.setattr(main_mod.messagebox, "showwarning", showwarning_mock)
    monkeypatch.setattr(main_mod.messagebox, "showerror", showerror_mock)
    monkeypatch.setattr(main_mod, "_beep_success", beep_mock)

    main_mod.App._on_print_patient_schedule(app)

    assert len(created) == 1
    assert captured["patient"] == "ORNEK FORM HASTASI"
    assert captured["entries"] == entries
    showwarning_mock.assert_not_called()
    showerror_mock.assert_not_called()
    startfile_mock.assert_called_once_with(str(created[0]))
    beep_mock.assert_called_once_with()
    app._show_status.assert_called_once_with("✓ Hasta İlaç Kullanım Çizelgesi (A4) açıldı.")
