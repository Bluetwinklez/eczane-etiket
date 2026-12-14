"""Theme engine ve renk paleti testleri."""

from eczane_etiket import theme


def test_theme_keys_and_tokens():
    expected_themes = ["light", "dark", "emerald"]
    for th in expected_themes:
        assert th in theme.THEMES
        t_data = theme.THEMES[th]
        assert "bg_app" in t_data
        assert "bg_card" in t_data
        assert "bg_header" in t_data
        assert "primary" in t_data
        assert "success" in t_data
        assert "border" in t_data
        assert "text_primary" in t_data


def test_theme_switching_logic(monkeypatch):
    class MockRoot:
        def __init__(self):
            self.cfg = {}

        def configure(self, **kwargs):
            self.cfg.update(kwargs)

    class MockStyle:
        def __init__(self):
            self.configured = {}
            self.states = {}

        def theme_names(self):
            return ["clam", "default"]

        def theme_use(self, name):
            pass

        def configure(self, name, **kwargs):
            self.configured[name] = kwargs

        def map(self, name, **kwargs):
            self.states[name] = kwargs

    monkeypatch.setattr(theme, "enable_high_dpi", lambda: None)
    style = MockStyle()
    monkeypatch.setattr(theme.ttk, "Style", lambda: style)

    root = MockRoot()

    colors_dark = theme.apply_theme(root, "dark")
    assert colors_dark["bg_app"] == "#000000"
    assert theme.BG_APP == "#000000"
    assert root.cfg.get("bg") == "#000000"

    assert style.configured["TEntry"]["fieldbackground"] == "#12151d"
    assert style.states["Treeview"]["background"] == [("selected", "#111e33")]
    assert style.states["TNotebook.Tab"]["foreground"][0] == ("selected", "#93c5fd")
    assert theme.status_colors()["warn_fg"] == "#fbbf24"

    colors_emerald = theme.apply_theme(root, "emerald")
    assert colors_emerald["primary"] == "#059669"
    assert theme.PRIMARY == "#059669"

    colors_light = theme.apply_theme(root, "light")
    assert colors_light["bg_app"] == "#f4f6fa"
    assert theme.BG_APP == "#f4f6fa"
    assert root.cfg.get("bg") == "#f4f6fa"

    assert style.configured["HeaderTitle.TLabel"]["foreground"] == "#0b0e14"
    assert style.configured["TEntry"]["fieldbackground"] == "#eef1f6"
    assert style.configured["Status.TLabel"]["foreground"] == "#4b5567"
    assert theme.status_colors()["warn_bg"] == "#fef3c7"
    assert theme.status_colors()["ok_fg"] == "#166534"

    # Geçersiz tema anahtarında güvenle light'a düşmeli
    # Bilinmeyen tema adı varsayılan temaya düşer
    fallback = theme.apply_theme(root, "non_existent_theme")
    assert fallback["key"] == theme.DEFAULT_THEME
    assert fallback["bg_app"] == theme.THEMES[theme.DEFAULT_THEME]["bg_app"]


def test_canli_temalar_tanimli_ve_secicide_gorunur():
    for anahtar in ("sun", "sky", "coral", "lila"):
        palet = theme.THEMES[anahtar]
        assert palet["vivid"] is True
        for alan in ("bg_app", "bg_card", "primary", "success", "accent", "accent_text", "tree_select_bg"):
            assert palet[alan].startswith("#") and len(palet[alan]) == 7, (anahtar, alan)
        assert anahtar in theme.THEME_LABELS
    assert set(theme.THEME_LABELS) == set(theme.THEMES), "her temanın seçicide bir adı var"
    # Varsayılan "Gündüz" teması (eczacının kararı, 9 Aralık 2026)
    assert theme.DEFAULT_THEME == "light"
    from eczane_etiket import profiles

    assert profiles.DEFAULT_PROFILE_THEME == theme.DEFAULT_THEME, "yeni profil varsayılan temayla (Gündüz) açılır"
    assert profiles.Profile(id="x").theme == theme.DEFAULT_THEME
    assert theme.theme_key_for_label(theme.THEME_LABELS["sky"]) == "sky"
    assert theme.theme_key_for_label("bilinmeyen ad") == theme.DEFAULT_THEME


def test_eski_tema_anahtari_yeni_adina_yonlenir_ve_koyu_temalar_isaretli():
    assert "titan_dark" not in theme.THEMES
    assert theme.normalize_theme_key("titan_dark") == "oled_dark"
    assert theme.normalize_theme_key(None) == theme.DEFAULT_THEME
    assert theme.normalize_theme_key(["x"]) == theme.DEFAULT_THEME
    for anahtar in ("dark", "cosmic", "eczam_dark", "oled_dark"):
        assert theme.is_dark_theme(anahtar), anahtar
    for anahtar in ("light", "eczam", "emerald", "sun"):
        assert not theme.is_dark_theme(anahtar), anahtar


def test_her_temada_dugme_ve_yazilar_okunur(monkeypatch):
    """Her temada düğme, etiket ve giriş kutularında yazı/zemin kontrastı en az 4,5."""
    import tkinter as tk
    from tkinter import ttk

    import pytest

    try:
        root = tk.Tk()
    except tk.TclError:
        pytest.skip("Tk ekranı yok")
    try:
        root.withdraw()
        # Yuvarlak düğme resimleri düğmenin zeminini resme taşır; denetim gerçek zemin rengine bakar
        monkeypatch.setattr(theme, "_apply_rounded_buttons", lambda *a, **k: False)
        for anahtar in theme.THEMES:
            theme.apply_theme(root, anahtar)
            sorunlar = theme.okunurluk_sorunlari(ttk.Style(root), theme.SON_STIL_ADLARI)
            assert sorunlar == [], (anahtar, sorunlar)
            assert "TButton" in theme.SON_STIL_ADLARI and "Success.TButton" in theme.SON_STIL_ADLARI
        # Bildirilen örnekler: gece temasında gri düğme yazısı açık, gündüz temasında "Yazdır" yazısı beyaz
        stil = ttk.Style(root)
        theme.apply_theme(root, "eczam_dark")
        assert theme.contrast_ratio(stil.lookup("TButton", "foreground"), stil.lookup("TButton", "background")) >= 4.5
        assert theme.contrast_ratio(stil.lookup("Header.TButton", "foreground"), stil.lookup("Header.TButton", "background")) >= 4.5
        theme.apply_theme(root, "eczam")
        assert theme.contrast_ratio(stil.lookup("Success.TButton", "foreground"), stil.lookup("Success.TButton", "background")) >= 4.5
    finally:
        root.destroy()


def test_vurgu_dugmesi_her_temada_gorunur_ve_okunur(monkeypatch):
    """"Medula Çekim" (Accent.TButton) her temada kart renginden farklı zemin ve okunur yazı taşır."""
    import tkinter as tk
    from tkinter import ttk

    import pytest

    try:
        root = tk.Tk()
    except tk.TclError:
        pytest.skip("Tk ekranı yok")
    try:
        root.withdraw()
        monkeypatch.setattr(theme, "_apply_rounded_buttons", lambda *a, **k: False)
        stil = ttk.Style(root)
        for anahtar in theme.THEMES:
            renkler = theme.apply_theme(root, anahtar)
            zemin = stil.lookup("Accent.TButton", "background")
            yazi = stil.lookup("Accent.TButton", "foreground")
            assert zemin and zemin.lower() != renkler["bg_card"].lower(), (anahtar, zemin)
            assert theme.contrast_ratio(yazi, zemin) >= 4.5, (anahtar, yazi, zemin)
            assert "Accent.TButton" in theme.SON_STIL_ADLARI
    finally:
        root.destroy()


def test_koyu_temayla_acilista_talimat_alanlari_okunur(app_olusturucu, monkeypatch):
    """Program koyu temayla açılınca talimat ve prospektüs yazı alanları beyaz zeminde açık yazı kalmaz."""
    from eczane_etiket import main, profiles

    aktif = dict(profiles.get_active_profile(), theme="eczam_dark")
    monkeypatch.setattr(profiles, "get_active_profile", lambda: dict(aktif))
    monkeypatch.setattr(main.profiles, "get_active_profile", lambda: dict(aktif))
    uygulama = app_olusturucu(main.App)
    try:
        uygulama.update_idletasks()
        for alan in (uygulama.instructions_text, uygulama.detail_text):
            zemin, yazi = alan.cget("bg"), alan.cget("fg")
            assert zemin.lower() == theme.THEMES["eczam_dark"]["bg_card"].lower(), zemin
            assert theme.contrast_ratio(yazi, zemin) >= 4.5, (yazi, zemin)
    finally:
        uygulama.destroy()
