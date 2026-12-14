import pytest
import time
import urllib.request
import urllib.parse
import json
from eczane_etiket import medula_watcher


def test_is_medula_prescription_text():
    # Medula formatı 1: Başlıklar ve reçete no
    t1 = """
    T.C. Kimlik No: 12345678901
    Hasta Adı: Mehmet Kaya
    E-Reçete No: 4A1B2C
    PAROL 500 MG 20 TB 3x1 Tok
    """
    assert medula_watcher.is_medula_prescription_text(t1) is True

    # Medula formatı 2: Çoklu ilaç ve doz kalıpları
    t2 = """
    AUGMENTIN BID 1000MG 14 TB 2x1 tok
    PAROL 500MG 20 TABLET 3x1
    """
    assert medula_watcher.is_medula_prescription_text(t2) is True

    # Normal metin (reçete değil)
    t3 = "Sayın veli, yarın saat 10:00'da okulumuzda toplantı yapılacaktır. Katılımınızı rica ederiz."
    assert medula_watcher.is_medula_prescription_text(t3) is False

    # Çok kısa metin
    assert medula_watcher.is_medula_prescription_text("kısa") is False


@pytest.mark.parametrize("text", [
    "Etiket tablası 60x40 mm\nTablet kılıfı raf 3",
    "Ölçü bilgisi: 40 x 60 cm, kutu ölçüsü",
    "Stok çizelgesi: 2x1 damlalık ayracı",
])
def test_etiket_olcusu_ve_ayri_satir_notu_recete_sayilmaz(text):
    assert not medula_watcher.is_medula_prescription_text(text)


def test_bitisik_mg_ile_yazilan_basliksiz_recete_satiri_taninir():
    assert medula_watcher.is_medula_prescription_text("Deneme ilacı 500mg 3x1 tok")


def test_bookmarklet_and_userscript_generators():
    bm = medula_watcher.get_bookmarklet_code(18888)
    assert "javascript:" in bm
    assert "18888/medula" in bm

    us = medula_watcher.get_userscript_code(18888)
    assert "// ==UserScript==" in us
    assert "medula.sgk.gov.tr" in us
    assert "18888/medula" in us


@pytest.mark.parametrize("allowed_origin", medula_watcher.MEDULA_ORIGINS)
def test_medula_server_lifecycle_and_post(allowed_origin):
    received_texts = []

    def on_rx(txt):
        received_texts.append(txt)

    # Test için serbest bir port deneyelim
    server = medula_watcher.MedulaServer(port=18895, on_prescription_received=on_rx)
    started = server.start()
    assert started is True
    assert server.is_running is True

    try:
        url = f"http://127.0.0.1:{server.port}/medula"
        test_payload = "Hasta: Zeynep Çelik\nPAROL 500MG 20 TABLET 3x1"
        req = urllib.request.Request(
            url,
            data=test_payload.encode("utf-8"),
            headers={"Origin": allowed_origin, "X-Medula-Key": medula_watcher.bridge_key(), "Content-Type": "text/plain; charset=utf-8"},
            method="POST"
        )
        for origin, key in [("https://example.invalid", medula_watcher.bridge_key()), (allowed_origin, "")]:
            refused = urllib.request.Request(url, data=b"test", headers={"Origin": origin, "X-Medula-Key": key})
            with pytest.raises(urllib.error.HTTPError) as error:
                urllib.request.urlopen(refused, timeout=3)
            assert error.value.code == 403
        preflight = urllib.request.Request(url, method="OPTIONS", headers={"Origin": allowed_origin})
        with urllib.request.urlopen(preflight, timeout=3) as response:
            assert response.headers["Access-Control-Allow-Origin"] == allowed_origin
            assert "X-Medula-Key" in response.headers["Access-Control-Allow-Headers"]
        assert not received_texts
        with urllib.request.urlopen(req, timeout=3) as resp:
            assert resp.status == 200
            data = json.loads(resp.read().decode("utf-8"))
            assert data["status"] == "OK"

        # Gelen veriyi kontrol et
        time.sleep(0.1)
        assert len(received_texts) == 1
        assert "PAROL" in received_texts[0]
        assert "Zeynep Çelik" in received_texts[0]

        # GET /status kontrolü
        get_url = f"http://127.0.0.1:{server.port}/status"
        with urllib.request.urlopen(get_url, timeout=3) as resp:
            assert resp.status == 200
            st_data = json.loads(resp.read().decode("utf-8"))
            assert st_data["status"] == "ONLINE"

    finally:
        server.stop()
        assert server.is_running is False


def test_web_labels_preserve_approved_text_and_copies():
    rows = [{"ad": "Örnek ürün", "kullanim": "Örnek talimat", "adet": 2}]
    assert medula_watcher.label_rows(medula_watcher.LABEL_PREFIX + json.dumps(rows)) == rows
    rows[0]["adet"] = 0
    with pytest.raises(ValueError):
        medula_watcher.label_rows(medula_watcher.LABEL_PREFIX + json.dumps(rows))


def test_medula_text_in_turkish_capitals_is_recognised():
    # Medula ekrani basliklari BUYUK harfle yazar; Python'un .lower()'i "İ"yi "i" + birlesen nokta yapar,
    # bu yuzden "KİMLİK", "TESLİM", "İLAÇ", "PERİYODU" eskiden hic eslesmiyordu.
    assert medula_watcher.is_medula_prescription_text("T.C. KİMLİK NO: 12345678901\nTESLİM ALAN: AYŞE YILMAZ")
    assert medula_watcher.is_medula_prescription_text("İLAÇ ADI: XYZ\nKULLANIM PERİYODU: GÜNLÜK")
    assert medula_watcher.is_medula_prescription_text("REÇETE NO: 1A2B3C\nPAROL 500 MG 20 TABLET 3X1")
    # Tek baslik + doz satiri olmayan sade metin reçete sayilmaz
    assert not medula_watcher.is_medula_prescription_text("TESLİM ALAN: AYŞE YILMAZ ve bir not daha")


def test_huge_or_garbage_clipboard_is_not_a_prescription():
    # Panoya kopyalanan cok buyuk metin (Excel sayfasi, log dosyasi) her 800 ms'de taranmaz
    dev = ("T.C. Kimlik No: 1\nHasta Adı: X\nPAROL 500 MG 3x1\n" * 20000)
    assert len(dev) > medula_watcher.MAX_CLIPBOARD_CHARS
    assert not medula_watcher.is_medula_prescription_text(dev)
    assert not medula_watcher.is_medula_prescription_text("\x00\x01\x02" * 100)
    assert not medula_watcher.is_medula_prescription_text("")
    assert not medula_watcher.is_medula_prescription_text(None)
