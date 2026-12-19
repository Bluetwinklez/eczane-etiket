from types import SimpleNamespace
from unittest.mock import Mock, MagicMock, call

import pytest
from PIL import Image, ImageTk

from eczane_etiket import drug_api, profiles, theme
from eczane_etiket.label_pdf import LabelEntry, build_label_pdf
from eczane_etiket.main import App


@pytest.fixture
def logo(tmp_path):
    yol = tmp_path / "logo.png"
    Image.new("RGB", (800, 100), "#123456").save(yol)
    return str(yol)


@pytest.mark.parametrize("sablon", ["thermal_50x30", "a4_grid_6"])
def test_logo_pdf_etikete_sigdirilir(tmp_path, logo, sablon, monkeypatch):
    from reportlab.pdfgen.canvas import Canvas

    cizilen = []
    asli = Canvas.drawImage

    def kaydet(self, image, x, y, width=None, height=None, **kwargs):
        cizilen.append((x, y, width, height))
        return asli(self, image, x, y, width, height, **kwargs)

    monkeypatch.setattr(Canvas, "drawImage", kaydet)
    profil = {"name": "Deneme", "label_template": sablon, "logo_path": logo}
    yol = tmp_path / "etiket.pdf"
    build_label_pdf(profil, [LabelEntry(drug_name="Örnek")], str(yol))
    (x, y, w, h), = cizilen
    assert x >= 0 and y >= 0
    assert w / h == pytest.approx(8)
    assert w <= (27 if sablon.startswith("thermal") else 52) and h < 11
    yol_bozuk = tmp_path / "bozuk.png"
    yol_bozuk.write_text("bozuk")
    for gecersiz in [yol_bozuk, tmp_path / "yok.png"]:
        build_label_pdf(dict(profil, logo_path=str(gecersiz)), [LabelEntry(drug_name="Örnek")], str(yol))
    assert len(cizilen) == 1


def test_profil_degisimi_ve_logo_onizleme(monkeypatch, logo):
    uygulama = SimpleNamespace(
        _update_profile_display=Mock(), _apply_profile_theme=Mock(), _refresh_preview=Mock(),
        selected_printer_var=Mock(), theme_var=Mock(), header_template_var=Mock(),
        drug_combo={}, staff_combo={}
    )
    profil = {"name": "Deneme", "default_printer": "Deneme yazıcı", "theme": "dark",
              "label_template": "a4_grid_6", "logo_path": logo}
    monkeypatch.setattr(profiles, "get_active_profile", lambda: profil)
    App._on_admin_panel_closed(uygulama)
    uygulama.selected_printer_var.set.assert_called_once_with("Deneme yazıcı")
    uygulama.theme_var.set.assert_called_once_with(theme.THEME_LABELS["dark"])
    uygulama.header_template_var.set.assert_called_once_with(profiles.LABEL_TEMPLATES["a4_grid_6"])
    uygulama._apply_profile_theme.assert_called_once_with("dark")

    onizleme = Mock()
    photo = Mock()
    monkeypatch.setattr(ImageTk, "PhotoImage", photo)
    App._render_preview(uygulama, onizleme, LabelEntry(drug_name="Örnek"))
    onizleme.image_create.assert_called_once_with("end", image=photo.return_value, padx=4)
    assert photo.call_args.args[0].width <= 64
    profil.update(default_printer=None, logo_path="yok.png", theme="light")
    App._on_admin_panel_closed(uygulama)
    App._render_preview(uygulama, onizleme, LabelEntry(drug_name="Örnek"))
    assert uygulama.selected_printer_var.set.call_args == call("(Varsayılan Yazıcı)")
    assert onizleme.image_create.call_count == 1
    assert onizleme._label_logo is None


def test_dil_degisiminde_turkce_kaynak_korunur(monkeypatch):
    ozgun = "Günde 2 defa tok karnına"
    metin = Mock()
    metin.get.return_value = ozgun
    uygulama = SimpleNamespace(instructions_text=metin, header_lang_var=Mock(), _refresh_preview=Mock())
    uygulama._translate_instructions = lambda dil: App._translate_instructions(uygulama, dil)
    monkeypatch.setattr("eczane_etiket.main.show_toast", Mock())
    uygulama.header_lang_var.get.return_value = "🇬🇧 English"
    App._on_language_selected(uygulama)
    ceviri = metin.insert.call_args.args[1]
    assert ceviri != ozgun
    metin.get.return_value = ceviri
    uygulama.header_lang_var.get.return_value = "🇹🇷 Türkçe"
    App._on_language_selected(uygulama)
    metin.insert.assert_called_with("1.0", ozgun)


def test_ilk_kurulum_bos_bilgiyi_yazmaz(monkeypatch):
    from eczane_etiket import main

    kaydet = Mock()
    pencere = MagicMock()
    monkeypatch.setattr(profiles, "update_profile", kaydet)
    monkeypatch.setattr(main.tk, "Toplevel", Mock(return_value=pencere))
    monkeypatch.setattr(main.tk, "StringVar", Mock(return_value=Mock(**{"get.return_value": "  "})))
    uyari = Mock()
    monkeypatch.setattr(main.messagebox, "showwarning", uyari)
    for alan in ("Frame", "Label", "Entry", "Button"):
        monkeypatch.setattr(main.ttk, alan, Mock())
    uygulama = SimpleNamespace(_update_profile_display=Mock(), _refresh_preview=Mock())
    App._open_first_run_dialog(uygulama, {"id": "deneme", "name": "", "phone": ""})
    dugme = main.ttk.Button.call_args_list[0].kwargs["command"]
    dugme()
    kaydet.assert_not_called()
    pencere.destroy.assert_not_called()
    uyari.assert_called_once()


def test_gecersiz_ilac_api_adresi_ayari_degistirmez(tmp_path, monkeypatch):
    monkeypatch.setattr(drug_api, "API_CONFIG_FILE", tmp_path / "api.json")
    iyi = drug_api.ApiConfig(base_url="http://localhost:3000")
    drug_api.save_api_config(iyi)
    for adres in ["   ", "localhost", "file:///tmp/test"]:
        with pytest.raises(ValueError):
            drug_api.save_api_config(drug_api.ApiConfig(base_url=adres))
    assert drug_api.load_api_config() == iyi
    drug_api.save_api_config(drug_api.ApiConfig(), devre_disi=True)
    assert drug_api.load_api_config() == drug_api.ApiConfig()
