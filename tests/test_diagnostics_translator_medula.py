"""diagnostics.py, translator.py ve medula_watcher.py hata düzeltme testleri."""

import importlib
import json
import sys
import urllib.error
import urllib.request

from eczane_etiket import medula_watcher, translator


def test_translator_tr_case_insensitive():
    metin = "Günde 2x1 tok karnına yutulacak"
    assert translator.translate_instruction(metin, "TR") == metin
    assert translator.translate_instruction(metin, " tr ") == metin


def test_translator_acken_tokken_ve_yemek_kalibi():
    en_tok = translator.translate_instruction("Günde 2x1 tokken yutulacak", "en")
    assert "After meals" in en_tok
    en_ac = translator.translate_instruction("Sabah açken içilecek", "en")
    assert "Before meals" in en_ac
    de_sonra = translator.translate_instruction("Yemekten sonra 1 tablet", "de")
    assert "Nach den Mahlzeiten" in de_sonra
    en_once = translator.translate_instruction("Yemekten önce 1 kapsül", "en")
    assert "Before meals" in en_once


def test_diagnostics_imports_without_reportlab():
    """reportlab yokken bile diagnostics modülü içe aktarılıp FAIL raporu dönebilmeli."""
    saved = {k: sys.modules.pop(k) for k in list(sys.modules) if k == "reportlab" or k.startswith("reportlab.")}
    saved_diag = sys.modules.pop("eczane_etiket.diagnostics", None)
    saved_lpdf = sys.modules.pop("eczane_etiket.label_pdf", None)
    sys.modules["reportlab"] = None  # ImportError tetikler
    try:
        diag = importlib.import_module("eczane_etiket.diagnostics")
        res = diag.run_system_diagnostics()
        rl_check = [c for c in res["checks"] if c["component"] == "ReportLab PDF"][0]
        assert rl_check["status"] == "FAIL"
    finally:
        sys.modules.pop("reportlab", None)
        sys.modules.pop("eczane_etiket.diagnostics", None)
        sys.modules.pop("eczane_etiket.label_pdf", None)
        sys.modules.update(saved)
        if saved_lpdf is not None:
            sys.modules["eczane_etiket.label_pdf"] = saved_lpdf
        if saved_diag is not None:
            sys.modules["eczane_etiket.diagnostics"] = saved_diag


def test_medula_http_rejects_empty_json_text():
    """{"text": ""} gövdesi ham JSON metni olarak callback'e düşmemeli; 400 dönmeli."""
    gelen = []
    srv = medula_watcher.MedulaServer(port=0, on_prescription_received=lambda t: gelen.append(t))
    assert srv.start() is True
    try:
        port = srv.server.server_address[1]
        req = urllib.request.Request(
            f"http://127.0.0.1:{port}/medula",
            data=json.dumps({"text": ""}).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Origin": medula_watcher.MEDULA_ORIGINS[0],
                "X-Medula-Key": srv.server.bridge_key,
            },
            method="POST",
        )
        try:
            urllib.request.urlopen(req, timeout=3)
            assert False, "Boş text alanı 400 ile reddedilmeliydi"
        except urllib.error.HTTPError as err:
            assert err.code == 400
        assert gelen == []
    finally:
        srv.stop()
