import unittest.mock as mock
from types import SimpleNamespace

import pytest
import tkinter as tk
from eczane_etiket.main import App
from eczane_etiket import medula_watcher


@pytest.fixture
def app(app_olusturucu):
    # Tkinter root başlat
    try:
        root = app_olusturucu(App)
    except tk.TclError:
        pytest.skip("Tkinter display not available")
    root.withdraw()
    yield root
    try:
        root._on_app_close()
    except Exception:
        pass


def test_handle_auto_medula_rx_loads_batch_and_prompts(app):
    raw_rx = """
    T.C. Kimlik No: 12345678901
    Hasta Adı: Fatma Şahin
    Tanı: Akut Tonsillit
    E-Reçete No: MED9988
    1- PAROL 500MG 20 TABLET - Günde 3x1 Tok
    2- AUGMENTIN BID 1000MG 14 TABLET - 2x1 Tok
    """

    # messagebox.askyesno mock'layarak kullanıcı onayını test edelim
    with mock.patch("tkinter.messagebox.askyesno", return_value=True) as mock_ask, \
         mock.patch.object(app, "_on_print") as mock_print:

        handled = app._handle_auto_medula_rx(raw_rx, source="Test Medula")
        assert handled is True
        assert app.patient_var.get() == "Fatma Şahin"
        assert app.purpose_var.get() == "Akut Tonsillit"
        assert app.batch_mode.get() is True
        assert len(app.batch_entries) == 2

        # Yazdırma sorusunun sorulduğunu ve onaylanınca yazdırıldığını doğrula
        assert mock_ask.called
        assert "Medula Reçetesi Yazdırılsın mı?" in mock_ask.call_args[0][0]
        assert mock_print.called


def test_okunamayan_medula_recetesi_forma_hasta_ve_tani_yazmaz(app):
    raw_rx = "Hasta Adı: Sentetik Hasta\nTanı: Deneme Tanısı\nE-Reçete No: DENEME-17"
    app.patient_var.set("")
    app.purpose_var.set("")

    with mock.patch("eczane_etiket.main.prescription_parser.parse_prescription_text", return_value=[]), \
         mock.patch.object(app, "deiconify") as pencere_ac, \
         mock.patch("tkinter.messagebox.askyesno") as onay:
        assert app._handle_auto_medula_rx(raw_rx, source="Deneme") is False

    assert app.patient_var.get() == ""
    assert app.purpose_var.get() == ""
    assert not app.batch_entries
    pencere_ac.assert_not_called()
    onay.assert_not_called()


def test_handle_auto_medula_rx_declined_print(app):
    raw_rx = """
    Hasta Adı: Kemal Sunal
    1- PAROL 500MG 20 TABLET 3x1
    """
    with mock.patch("tkinter.messagebox.askyesno", return_value=False) as mock_ask, \
         mock.patch.object(app, "_on_print") as mock_print:

        handled = app._handle_auto_medula_rx(raw_rx, source="Test Medula")
        assert handled is True
        assert len(app.batch_entries) == 1
        assert mock_ask.called
        assert not mock_print.called


def test_poll_clipboard_for_medula_detects_rx(app):
    clip_text = """
    Hasta Adı: Ali Veli
    E-Reçete No: RECT001
    1- PAROL 500MG 20 TABLET - 3x1 Tok
    """
    app._last_medula_hash = "different_hash"

    with mock.patch.object(app, "clipboard_get", return_value=clip_text), \
         mock.patch.object(app, "_handle_auto_medula_rx") as mock_handle:

        # Tek bir döngü adımı çalıştır
        app.auto_medula_var.set(True)
        # after çağrısını engellemek için mock'layabiliriz
        with mock.patch.object(app, "after"):
            app._poll_clipboard_for_medula()

        assert mock_handle.called
        assert clip_text.strip() == mock_handle.call_args[0][0]


@pytest.fixture
def fake_clipboard_app():
    app = SimpleNamespace(
        auto_medula_var=SimpleNamespace(get=lambda: True),
        clipboard_get=mock.Mock(),
        _last_clipboard_sequence=None,
        _last_medula_hash="",
        _handle_auto_medula_rx=mock.Mock(),
        _closing=False,
        after=mock.Mock(),
        _clipboard_poll_interval_ms=lambda: 800,
    )
    app._poll_clipboard_for_medula = App._poll_clipboard_for_medula.__get__(app)
    return app


def test_poll_clipboard_reads_large_text_only_when_sequence_changes(fake_clipboard_app):
    app = fake_clipboard_app
    app.clipboard_get.return_value = "x" * (medula_watcher.MAX_CLIPBOARD_CHARS + 1)
    with mock.patch.object(medula_watcher, "clipboard_sequence_number", side_effect=[10, 10, 11]):
        app._poll_clipboard_for_medula()
        app.clipboard_get.assert_called_once_with()

        app._poll_clipboard_for_medula()
        app.clipboard_get.assert_called_once_with()
        app.after.assert_called_with(800, app._poll_clipboard_for_medula)

        app._poll_clipboard_for_medula()
        assert app.clipboard_get.call_count == 2

    app._handle_auto_medula_rx.assert_not_called()


@pytest.mark.parametrize("sequences", [(None, None), (10, 11)])
def test_poll_clipboard_reads_again_but_does_not_handle_same_rx_twice(fake_clipboard_app, sequences):
    app = fake_clipboard_app
    rx = "Reçete No: DENEME01\nHasta Adı: Deneme Hasta\nDeneme Urun 1 tablet 2x1"
    app.clipboard_get.return_value = rx
    with mock.patch.object(medula_watcher, "clipboard_sequence_number", side_effect=sequences):
        app._poll_clipboard_for_medula()
        app._poll_clipboard_for_medula()

    assert app.clipboard_get.call_count == 2
    app._handle_auto_medula_rx.assert_called_once_with(rx, source="Canlı Pano (Otomatik)")


def test_poll_clipboard_retries_failed_read(fake_clipboard_app):
    app = fake_clipboard_app
    app.clipboard_get.side_effect = [tk.TclError(), "Deneme pano metni"]
    with mock.patch.object(medula_watcher, "clipboard_sequence_number", return_value=10):
        for _ in range(3):
            app._poll_clipboard_for_medula()

    assert app.clipboard_get.call_count == 2


@pytest.mark.parametrize(
    ("platform", "number", "error", "expected"),
    [("linux", 10, None, None), ("win32", 10, None, 10),
     ("win32", 0, None, None), ("win32", None, OSError, None)],
)
def test_clipboard_sequence_number(platform, number, error, expected):
    get_sequence_number = mock.Mock(return_value=number, side_effect=error)
    windll = SimpleNamespace(user32=SimpleNamespace(GetClipboardSequenceNumber=get_sequence_number))
    with mock.patch.object(medula_watcher.sys, "platform", platform), \
         mock.patch.object(medula_watcher.ctypes, "windll", windll, create=True):
        assert medula_watcher.clipboard_sequence_number() == expected

    assert get_sequence_number.call_count == int(platform == "win32")


def test_open_medula_bridge_dialog(app):
    app._open_medula_bridge_dialog()
    # Açılan toplevel pencereleri bul
    children = [w for w in app.winfo_children() if isinstance(w, tk.Toplevel)]
    assert len(children) >= 1
    dlg = children[-1]
    assert "Medula" in dlg.title()
    dlg.destroy()
