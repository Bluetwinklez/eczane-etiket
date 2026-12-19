"""Kısa ekranda (1366x768 dizüstü) "Son Yazdırılanlar" listesinde satır görünür.

Önceden önizleme sabit 13 satır yer kaplıyordu; 675 piksellik pencerede listeden yalnızca başlık kalıyordu.
Önizleme yüksekliği sağ sütunun boyuna göre ayarlanır. Test, pencere yöneticisine ve ekran boyutuna bağlı
kalmasın diye sütun yüksekliğini doğrudan verir.
"""


class _Sutun:
    def __init__(self, yukseklik):
        self.yukseklik = yukseklik

    def winfo_height(self):
        return self.yukseklik


def test_onizleme_yuksekligi_sag_sutuna_gore_ayarlanir(app_olusturucu):
    from tkinter import font as tkfont

    from eczane_etiket.main import App

    app = app_olusturucu(App)
    try:
        satir_px = tkfont.Font(font=app.preview_text.cget("font")).metrics("linespace")
        # 1366x768 ekrandaki pencerede sağ sütun yaklaşık 450 piksel
        app._preview_column = _Sutun(450)
        app._fit_preview_height()
        satir = int(app.preview_text.cget("height"))
        assert App.PREVIEW_MIN_LINES <= satir < App.PREVIEW_MAX_LINES
        # Önizleme küçülünce geçmiş listesine en az HISTORY_MIN_PX kalır (önizleme en küçüğe inmediyse)
        assert 450 - satir * satir_px - 110 >= App.HISTORY_MIN_PX or satir == App.PREVIEW_MIN_LINES

        app._preview_column = _Sutun(1000)
        app._fit_preview_height()
        assert int(app.preview_text.cget("height")) == App.PREVIEW_MAX_LINES, "uzun ekranda önizleme küçülmez"

        app._preview_column = _Sutun(200)
        app._fit_preview_height()
        assert int(app.preview_text.cget("height")) == App.PREVIEW_MIN_LINES, "çok kısa ekranda en az 5 satır"
    finally:
        app.destroy()
