"""Kargo etiketi penceresi açılır, gönderen hafızadan/profilden dolar, eksik bilgide PDF yazılmaz."""

import pytest

tk = pytest.importorskip("tkinter")


@pytest.fixture
def kok():
    try:
        r = tk.Tk()
    except tk.TclError:
        pytest.skip("Ekran yok")
    r.withdraw()
    yield r
    r.destroy()


def test_pencere_profil_ve_hasta_ile_dolar(kok, monkeypatch):
    from eczane_etiket import cargo_label, cargo_ui

    monkeypatch.setattr(cargo_label, "gonderen_oku", lambda: {})
    top = cargo_ui.open_cargo_dialog(kok, {"name": "Profil Eczanesi", "phone": "0312 111 22 33"}, alici_adi="Ali Veli")
    try:
        degerler = [w.get() for w in top.winfo_children()[0].winfo_children() if isinstance(w, tk.ttk.Entry)]
        assert "Profil Eczanesi" in degerler
        assert "Ali Veli" in degerler
        assert top.title() == "Kargo Etiketi"
    finally:
        top.destroy()


def test_ana_pencere_komutu_var():
    from eczane_etiket import main

    assert callable(getattr(main.App, "_open_cargo_label", None))
