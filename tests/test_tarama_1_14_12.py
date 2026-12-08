"""1.14.12 hata taraması düzeltmeleri için regresyon testleri.

Saf mantık (drug_api, stats, stock) ekransız ve ağsız test edilir.
Tkinter testlerinde modal diyaloglar (messagebox, simpledialog, filedialog)
monkeypatch ile taklit edilir.
"""

import json
import sys
import types
import tkinter as tk
from tkinter import ttk

import pytest

from eczane_etiket import admin_panel, data, drug_api, history, paths, profiles, stats, stock


# ----------------------------------------------------------------------
# Yardımcılar
# ----------------------------------------------------------------------
class _FakeResponse:
    def __init__(self, status_code=200, payload=None, json_exc=None):
        self.status_code = status_code
        self._payload = payload
        self._json_exc = json_exc

    def json(self):
        if self._json_exc is not None:
            raise self._json_exc
        return self._payload


def _install_fake_requests(monkeypatch, handler):
    fake_mod = types.ModuleType("requests")
    fake_mod.get = handler
    monkeypatch.setitem(sys.modules, "requests", fake_mod)


def _walk_widgets(widget):
    yield widget
    for child in widget.winfo_children():
        yield from _walk_widgets(child)


def _find_button(root_widget, text_substring):
    for w in _walk_widgets(root_widget):
        if isinstance(w, ttk.Button) and text_substring in str(w.cget("text")):
            return w
    raise AssertionError(f"Düğme bulunamadı: {text_substring!r}")


@pytest.fixture(scope="module")
def tk_root(app_olusturucu):
    root = app_olusturucu(tk.Tk)
    root.withdraw()
    yield root
    try:
        root.destroy()
    except Exception:
        pass


# ----------------------------------------------------------------------
# Madde 2: drug_api.py kısmi liste dönmemeli, totalPages & payload/record güvenli
# ----------------------------------------------------------------------
def test_fetch_drug_list_http_error_mid_pagination_returns_empty(monkeypatch, tmp_path):
    drugs_file = tmp_path / "drugs.json"
    existing = [{"name": "MEVCUT İLAÇ", "form": "tablet", "use_count": 7}]
    drugs_file.write_text(json.dumps(existing, ensure_ascii=False), encoding="utf-8")
    monkeypatch.setattr(paths, "DRUGS_FILE", drugs_file)

    def fake_get(url, params=None, headers=None, timeout=None):
        if params["page"] == 1:
            return _FakeResponse(200, {"data": [{"name": "PAROL 500MG"}], "totalPages": 3})
        return _FakeResponse(500, {"error": "server error"})

    _install_fake_requests(monkeypatch, fake_get)
    cfg = drug_api.ApiConfig(base_url="http://fake.local")

    assert drug_api.fetch_drug_list(cfg) == []
    assert drug_api.refresh_drug_cache(cfg) is False
    assert json.loads(drugs_file.read_text(encoding="utf-8")) == existing


def test_fetch_drug_list_timeout_and_bad_json_mid_pagination_return_empty(monkeypatch):
    cfg = drug_api.ApiConfig(base_url="http://fake.local")

    def fake_get_timeout(url, params=None, headers=None, timeout=None):
        if params["page"] == 1:
            return _FakeResponse(200, {"data": [{"name": "İLAÇ 1"}], "totalPages": 2})
        raise TimeoutError("zaman aşımı")

    _install_fake_requests(monkeypatch, fake_get_timeout)
    assert drug_api.fetch_drug_list(cfg) == []

    def fake_get_bad_json(url, params=None, headers=None, timeout=None):
        if params["page"] == 1:
            return _FakeResponse(200, {"data": [{"name": "İLAÇ 1"}], "totalPages": 2})
        return _FakeResponse(200, json_exc=ValueError("bozuk json"))

    _install_fake_requests(monkeypatch, fake_get_bad_json)
    assert drug_api.fetch_drug_list(cfg) == []


def test_fetch_drug_list_string_total_pages_and_non_dict_records(monkeypatch):
    cfg = drug_api.ApiConfig(base_url="http://fake.local")

    def fake_get(url, params=None, headers=None, timeout=None):
        if params["page"] == 1:
            return _FakeResponse(
                200,
                {
                    "data": [None, "bozuk_satir", 123, {"name": "İLAÇ 1", "form": "TABLET"}],
                    "totalPages": "2",
                },
            )
        return _FakeResponse(
            200,
            {
                "data": [{"name": "İLAÇ 2", "form": "ŞURUP"}],
                "totalPages": "2",
            },
        )

    _install_fake_requests(monkeypatch, fake_get)
    result = drug_api.fetch_drug_list(cfg)
    assert [d["name"] for d in result] == ["İLAÇ 1", "İLAÇ 2"]


def test_fetch_drug_list_non_dict_payload_mid_pagination_returns_empty(monkeypatch):
    cfg = drug_api.ApiConfig(base_url="http://fake.local")

    def fake_get(url, params=None, headers=None, timeout=None):
        if params["page"] == 1:
            return _FakeResponse(200, {"data": [{"name": "İLAÇ 1"}], "totalPages": 2})
        return _FakeResponse(200, ["dict_degil"])

    _install_fake_requests(monkeypatch, fake_get)
    assert drug_api.fetch_drug_list(cfg) == []


# ----------------------------------------------------------------------
# Madde 6: drug_api.py Türkçe farmasötik form tr_fold ve FORM_LABELS eşleşmesi
# ----------------------------------------------------------------------
def test_record_to_drug_turkish_forms_match_form_labels():
    cases = [
        ("ŞURUP", "surup"),
        ("KAPSÜL", "kapsul"),
        ("SÜPOZİTUVAR", "supozituvar"),
        ("KREM", "merhem_krem"),
        ("MERHEM", "merhem_krem"),
        ("İNHALER", "inhaler"),
    ]
    for raw_form, expected in cases:
        drug = drug_api._record_to_drug({"name": "TEST İLAÇ", "form": raw_form})
        assert drug is not None
        assert drug.form == expected
        assert "\u0307" not in drug.form

    for key in ("surup", "kapsul", "supozituvar", "merhem_krem"):
        assert key in data.FORM_LABELS


# ----------------------------------------------------------------------
# Madde 3: stats.py patient_count Türkçe büyük/küçük harf katlama (tr_fold)
# ----------------------------------------------------------------------
def test_patient_count_merges_turkish_case_variants():
    records = [
        {"timestamp": "2026-12-08T09:00:00", "patient_name": "İsmail Yılmaz"},
        {"timestamp": "2026-12-08T10:00:00", "patient_name": "ismail yılmaz"},
        {"timestamp": "2026-12-08T11:00:00", "patient_name": "IŞIK DEMİR"},
        {"timestamp": "2026-12-08T12:00:00", "patient_name": "ışık demir"},
    ]
    assert stats.patient_count(day="2026-12-08", records=records) == 2


# ----------------------------------------------------------------------
# Madde 5 (saf mantık): stock.py import_stock_csv cp1254 ve ';' ayracı
# ----------------------------------------------------------------------
def test_import_stock_csv_cp1254_and_semicolon(tmp_path, monkeypatch):
    monkeypatch.setattr(stock, "STOCK_FILE", tmp_path / "stock.json")
    csv_path = tmp_path / "excel_tr.csv"
    content = "Ürün Adı;Miktar;SKT;Not;Min Stok\nŞurup 100ml;12;2027-05-01;Soğuk dolap;3\n"
    csv_path.write_bytes(content.encode("cp1254"))

    imported = stock.import_stock_csv(str(csv_path))
    assert len(imported) == 1
    assert imported[0]["name"] == "Şurup 100ml"
    assert imported[0]["quantity"] == 12
    assert imported[0]["min_quantity"] == 3
    assert imported[0]["note"] == "Soğuk dolap"


def test_import_stock_csv_utf8_semicolon(tmp_path, monkeypatch):
    monkeypatch.setattr(stock, "STOCK_FILE", tmp_path / "stock.json")
    csv_path = tmp_path / "utf8_semi.csv"
    csv_path.write_text(
        "Ürün Adı;Miktar;SKT\nParol 500mg;8;2027-01-01\n",
        encoding="utf-8-sig",
    )

    imported = stock.import_stock_csv(str(csv_path))
    assert len(imported) == 1
    assert imported[0]["name"] == "Parol 500mg"
    assert imported[0]["quantity"] == 8


# ----------------------------------------------------------------------
# Madde 8: stock.py eksik id kalıcı olmalı, SKT/güncelle/sil çalışmalı
# ----------------------------------------------------------------------
def test_load_stock_persists_missing_id(tmp_path, monkeypatch):
    stock_file = tmp_path / "stock.json"
    monkeypatch.setattr(stock, "STOCK_FILE", stock_file)
    stock_file.write_text(
        json.dumps([{"name": "Eski İlaç", "quantity": 4, "expiry_date": "2020-01-01"}]),
        encoding="utf-8",
    )

    first = stock.load_stock()
    second = stock.load_stock()
    grouped = stock.get_expiring_items()

    assert len(first) == 1
    item_id = first[0]["id"]
    assert item_id == second[0]["id"]
    assert item_id == grouped["expired"][0]["id"]

    updated = stock.update_item(item_id, quantity=2)
    assert updated is not None and updated["quantity"] == 2

    stock.delete_item(item_id)
    assert stock.load_stock() == []


# ----------------------------------------------------------------------
# Madde 1: admin_panel.py set_pin İptal (None) mevcut PIN'i silmemeli
# ----------------------------------------------------------------------
def test_admin_set_pin_cancel_preserves_existing_pin(tk_root, tmp_path, monkeypatch):
    monkeypatch.setattr(profiles, "PROFILES_FILE", tmp_path / "profiles.json")
    created = profiles.add_profile("Test Eczanesi")
    profiles.set_pin(created, "1234")
    profiles.update_profile(created["id"], pin_hash=created["pin_hash"])
    original_hash = created["pin_hash"]

    nb = ttk.Notebook(tk_root)
    try:
        admin_panel._build_profiles_tab(nb)
        tree = next(w for w in _walk_widgets(nb) if isinstance(w, ttk.Treeview))
        tree.selection_set(created["id"])

        monkeypatch.setattr(admin_panel.simpledialog, "askstring", lambda *a, **kw: None)
        pin_btn = _find_button(nb, "PIN Kodu")
        pin_btn.invoke()

        reloaded = next(p for p in profiles.load_profiles() if p["id"] == created["id"])
        assert reloaded["pin_hash"] == original_hash
        assert profiles.verify_pin(reloaded, "1234") is True
    finally:
        nb.destroy()


# ----------------------------------------------------------------------
# Madde 4: admin_panel.py stok penceresi boş/harf/eksi miktarda çökmemeli
# ----------------------------------------------------------------------
def test_stock_dialog_rejects_invalid_and_negative_quantities(tk_root, tmp_path, monkeypatch):
    monkeypatch.setattr(stock, "STOCK_FILE", tmp_path / "stock.json")
    warnings = []
    monkeypatch.setattr(admin_panel.messagebox, "showwarning", lambda *a, **kw: warnings.append(a))
    monkeypatch.setattr(tk.Toplevel, "grab_set", lambda self: None)

    before_children = set(tk_root.winfo_children())
    admin_panel._open_stock_dialog(None)
    dialogs = [w for w in tk_root.winfo_children() if w not in before_children and isinstance(w, tk.Toplevel)]
    assert len(dialogs) == 1
    top = dialogs[0]

    try:
        entries = [w for w in _walk_widgets(top) if type(w) is ttk.Entry]
        spinboxes = [w for w in _walk_widgets(top) if isinstance(w, ttk.Spinbox)]
        save_btn = _find_button(top, "Kaydet")

        name_entry = entries[0]
        qty_spin, min_spin = spinboxes[0], spinboxes[1]
        name_entry.insert(0, "Test Ürün")

        for qty_val, min_val in (("", "0"), ("5a", "0"), ("-3", "0"), ("5", "-1"), ("5", "abc")):
            qty_spin.delete(0, "end")
            qty_spin.insert(0, qty_val)
            min_spin.delete(0, "end")
            min_spin.insert(0, min_val)
            prev_warn_count = len(warnings)
            save_btn.invoke()
            assert len(warnings) == prev_warn_count + 1
            assert stock.load_stock() == []
    finally:
        if top.winfo_exists():
            top.destroy()


# ----------------------------------------------------------------------
# Madde 5 (UI): admin_panel.py stok CSV içe aktarma OSError/UnicodeError yakalar
# ----------------------------------------------------------------------
def test_stock_tab_import_csv_handles_oserror_and_unicode_error(tk_root, tmp_path, monkeypatch):
    monkeypatch.setattr(stock, "STOCK_FILE", tmp_path / "stock.json")
    errors = []
    monkeypatch.setattr(admin_panel.messagebox, "showerror", lambda *a, **kw: errors.append(a))

    nb = ttk.Notebook(tk_root)
    try:
        admin_panel._build_stock_tab(nb)
        import_btn = _find_button(nb, "CSV İçe Aktar")

        # 1) OSError: olmayan dosya
        monkeypatch.setattr(admin_panel.filedialog, "askopenfilename", lambda **kw: str(tmp_path / "yok.csv"))
        import_btn.invoke()
        assert len(errors) == 1

        # 2) UnicodeError: hem UTF-8 hem cp1254 için geçersiz baytlar
        bad_file = tmp_path / "bozuk.csv"
        bad_file.write_bytes(b"\x81\x8d\x8e\x8f")
        monkeypatch.setattr(admin_panel.filedialog, "askopenfilename", lambda **kw: str(bad_file))
        import_btn.invoke()
        assert len(errors) == 2
    finally:
        nb.destroy()


# ----------------------------------------------------------------------
# Madde 7: admin_panel.py Geçmiş sekmesi Sıfırla & CSV dışa aktarma OSError
# ----------------------------------------------------------------------
def test_history_tab_reset_clears_dates_and_export_handles_oserror(tk_root, tmp_path, monkeypatch):
    hist_file = tmp_path / "history.json"
    monkeypatch.setattr(history, "HISTORY_FILE", hist_file)
    hist_file.write_text(
        json.dumps(
            [
                {"timestamp": "2026-01-10T10:00:00", "patient_name": "Ali Kaya", "drug_name": "PAROL"},
                {"timestamp": "2026-02-20T10:00:00", "patient_name": "Veli Demir", "drug_name": "MAJEZIK"},
            ],
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    infos = []
    errors = []
    monkeypatch.setattr(admin_panel.messagebox, "showinfo", lambda *a, **kw: infos.append(a))
    monkeypatch.setattr(admin_panel.messagebox, "showerror", lambda *a, **kw: errors.append(a))

    nb = ttk.Notebook(tk_root)
    try:
        admin_panel._build_history_tab(nb)
        entries = [w for w in _walk_widgets(nb) if type(w) is ttk.Entry]
        search_entry, date_from_entry, date_to_entry = entries[0], entries[1], entries[2]
        filter_btn = _find_button(nb, "Filtrele")
        reset_btn = _find_button(nb, "Sıfırla")
        export_btn = _find_button(nb, "CSV Dışa Aktar")

        date_from_entry.insert(0, "2026-02-01")
        date_to_entry.insert(0, "2026-02-28")
        filter_btn.invoke()

        reset_btn.invoke()
        assert search_entry.get() == ""
        assert date_from_entry.get() == ""
        assert date_to_entry.get() == ""

        out_csv = tmp_path / "gecmis.csv"
        monkeypatch.setattr(admin_panel.filedialog, "asksaveasfilename", lambda **kw: str(out_csv))
        export_btn.invoke()
        exported_text = out_csv.read_text(encoding="utf-8-sig")
        assert "Ali Kaya" in exported_text
        assert "Veli Demir" in exported_text
        assert len(infos) == 1

        def _raise_perm(*a, **kw):
            raise PermissionError("dosya kilitli")

        monkeypatch.setattr(history, "export_history_csv", _raise_perm)
        export_btn.invoke()
        assert len(errors) == 1
    finally:
        nb.destroy()
