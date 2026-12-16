"""Paket 16 hız bütçesi: ilaç listesi açılışı, arama, ilaç seçimi ve 3 etiket PDF'i.

Her ölçüm 20 tekrardır (ECZAM_HIZ_TEKRAR ile artırılabilir). Varsayılan eşikler paylaşılan CI
makineleri için gevşektir; plan hedefleri (docs/HIZLANDIRMA-PLANI.md, Paket 16) ECZAM_HIZ_MUTLAK=1
ile denetlenir. Hız geri gitmesin diye ayrıca süreden bağımsız yapısal testler vardır.
"""

import json
import os
import statistics
import time

import pytest

from eczane_etiket import data

TEKRAR = max(20, int(os.environ.get("ECZAM_HIZ_TEKRAR") or 20))
MUTLAK = os.environ.get("ECZAM_HIZ_MUTLAK") == "1"
KAYIT_SAYISI = 20000
FORMLAR = ["tablet", "kapsul", "surup", "damla", "merhem_krem", "sprey"]

# (plan hedefi, CI eşiği) ms, ortanca üzerinden.
BUTCE = {
    "load_drug_list": (120, 600),
    "search_drugs": (60, 400),
    "uc_etiket_pdf": (250, 1000),
}


def _esik(ad):
    mutlak, ci = BUTCE[ad]
    return mutlak if MUTLAK else ci


def _ortanca_p95(sureler):
    sirali = sorted(sureler)
    return statistics.median(sirali), sirali[min(len(sirali) - 1, round(0.95 * (len(sirali) - 1)))]


def _deneme_kayitlari():
    return [
        {
            "name": f"DENEME ÜRÜN {i} {(i % 9 + 1) * 50}MG {(i % 4 + 1) * 10} TABLET",
            "form": FORMLAR[i % len(FORMLAR)],
            "kullanim_amaci": "Deneme amaç",
            "kisa_prospektus": "Deneme açıklama metni.",
            "saklama_kosulu": None,
            "barcode": f"8690000{i:06d}",
            "use_count": (i * 7919) % 97,
        }
        for i in range(KAYIT_SAYISI)
    ]


@pytest.fixture
def buyuk_liste(tmp_path, monkeypatch):
    dosya = tmp_path / "drugs.json"
    monkeypatch.setattr(data, "DRUGS_FILE", dosya)
    dosya.write_text(json.dumps(_deneme_kayitlari(), ensure_ascii=False, indent=2), encoding="utf-8")
    return dosya


def test_ilac_listesi_acilisi_butcede(buyuk_liste):
    data.load_drug_list()  # ısınma: işletim sistemi dosya önbelleği
    sureler = []
    for _ in range(TEKRAR):
        bas = time.perf_counter()
        liste = data.load_drug_list()
        sureler.append((time.perf_counter() - bas) * 1000)
    assert len(liste) == KAYIT_SAYISI
    ortanca, p95 = _ortanca_p95(sureler)
    print(f"load_drug_list {KAYIT_SAYISI} kayıt: ortanca {ortanca:.1f} ms, p95 {p95:.1f} ms")
    assert ortanca <= _esik("load_drug_list"), f"ortanca {ortanca:.1f} ms, p95 {p95:.1f} ms"


def test_ilac_aramasi_20_farkli_sorguda_butcede(buyuk_liste):
    liste = data.load_drug_list()
    sorgular = ["ur", "deneme", "tab", "mg", "50", "20", "ürün", "DENEME", "tablet", "1",
                "2", "3", "4", "5", "6", "7", "8", "9", "0", "ÜRÜN 1"][:TEKRAR]
    sorgular += [liste[(k * 997) % len(liste)]["name"] for k in range(TEKRAR - len(sorgular))]
    data.search_drugs("ısınma", liste)
    sureler = []
    for sorgu in sorgular:
        bas = time.perf_counter()
        data.search_drugs(sorgu, liste)
        sureler.append((time.perf_counter() - bas) * 1000)
    ortanca, p95 = _ortanca_p95(sureler)
    print(f"search_drugs {KAYIT_SAYISI} kayıt: ortanca {ortanca:.1f} ms, p95 {p95:.1f} ms")
    assert ortanca <= _esik("search_drugs"), f"ortanca {ortanca:.1f} ms, p95 {p95:.1f} ms"


def test_arama_anahtari_her_sorguda_yeniden_hesaplanmaz(monkeypatch):
    """Ad anahtarı (tr_fold) bir kez hesaplanır; sonraki sorgular yalnızca sorguyu sadeleştirir."""
    liste = [{"name": f"DENEME ÜRÜN {i}", "form": "tablet", "use_count": 0} for i in range(500)]
    data._folded_name.cache_clear()
    gercek = data.tr_fold
    cagri = []

    def sayan(metin):
        cagri.append(metin)
        return gercek(metin)

    monkeypatch.setattr(data, "tr_fold", sayan)
    ilk = data.search_drugs("ürün 1", liste)
    cagri.clear()
    ikinci = data.search_drugs("URUN 2", liste)
    assert len(cagri) <= 1, f"ikinci aramada {len(cagri)} kez tr_fold çağrıldı"
    assert ilk and ikinci
    # Önbellek sonucu değiştirmez: Türkçe harf ve büyük/küçük farkı gözetilmez.
    assert [d["name"] for d in ikinci] == [d["name"] for d in data.search_drugs("ürün 2", liste)]
    assert data.find_drug("deneme ürün 7", liste)["name"] == "DENEME ÜRÜN 7"


def test_arama_sonucu_onbellekle_ayni_kalir():
    liste = [
        {"name": "IŞIK DENEME", "use_count": 1},
        {"name": "İŞİK DENEME 2", "use_count": 5},
        {"name": None, "use_count": 0},
        {"name": 12345, "use_count": 0},
        {"name": "ISIK", "use_count": 0},
    ]
    assert [d["name"] for d in data.search_drugs("isik", liste)] == ["ISIK", "İŞİK DENEME 2", "IŞIK DENEME"]
    assert [d["name"] for d in data.search_drugs("234", liste)] == [12345]
    assert data.find_drug("ışık", liste)["name"] == "ISIK"


def _eski_normalize(d):
    """Hızlandırmadan önceki _normalize_drug_dict; çıktı eşitliği için referans."""
    raw_name = d.get("name")
    name = raw_name if isinstance(raw_name, str) else ""
    form = d.get("form") if isinstance(d.get("form"), str) and d.get("form") else "tablet"
    if form == "merhem":
        form = "merhem_krem"
    return {
        "name": name,
        "form": form,
        "kullanim_amaci": d.get("kullanim_amaci") or d.get("banner"),
        "kisa_prospektus": d.get("kisa_prospektus") or d.get("detail"),
        "saklama_kosulu": d.get("saklama_kosulu") or data.DEFAULT_SAKLAMA_KOSULU,
        "barcode": d.get("barcode"),
        "use_count": data._safe_use_count(d.get("use_count", d.get("usage_count", 0))),
    }


def test_ilac_listesi_normalizasyonu_eski_kuralla_ayni(buyuk_liste):
    kayitlar = [
        {"name": "A", "form": "merhem", "use_count": True, "banner": "b", "detail": "d"},
        {"name": "B", "form": "", "usage_count": "4"},
        {"name": "C", "use_count": -3},
        {"name": 5, "form": 7, "use_count": None, "usage_count": 9},
        {"name": "D", "use_count": 2.7, "saklama_kosulu": "Serin yerde"},
        {"name": "E", "use_count": 3, "barcode": "8690000000001"},
        {"name": "F", "use_count": "x", "kullanim_amaci": "", "banner": "yedek"},
        "kayıt değil",
    ]
    buyuk_liste.write_text(json.dumps(kayitlar, ensure_ascii=False), encoding="utf-8")
    beklenen = sorted(
        (_eski_normalize(d) for d in kayitlar if isinstance(d, dict)),
        key=lambda d: d.get("use_count", 0),
        reverse=True,
    )
    assert data.load_drug_list() == beklenen
    for d in _deneme_kayitlari()[:200]:
        assert data._normalize_drug_dict(d) == _eski_normalize(d)


def test_bom_ve_bozuk_ilac_dosyasi_cokertmez(buyuk_liste):
    buyuk_liste.write_text("[{bozuk", encoding="utf-8")
    assert len(data.load_drug_list()) == len(data.DRUGS_SEED)
    buyuk_liste.write_bytes(b"\xef\xbb\xbf" + json.dumps([{"name": "DENEME ÜRÜN"}], ensure_ascii=False).encode("utf-8"))
    assert isinstance(data.load_drug_list(), list)


def test_uc_etiket_pdf_butcede(tmp_path):
    pytest.importorskip("reportlab")
    from eczane_etiket.label_pdf import LabelEntry, build_label_pdf

    profil = {"name": "DENEME ECZANESİ", "phone": "0000", "label_template": "thermal_50x30"}
    adlar = [f"DENEME ÜRÜN {i} 500MG 20 TABLET" for i in range(20)]

    def uc(k):
        return [
            LabelEntry(drug_name=adlar[(k + j) % 20], kullanim_amaci_tani="Deneme amaç",
                       instructions="Günde 3x1 tok karnına yutulacak", patient_name="Deneme Hasta",
                       detail_note="Deneme açıklama")
            for j in range(3)
        ]

    build_label_pdf(profil, uc(0), str(tmp_path / "isinma.pdf"))
    sureler = []
    for k in range(TEKRAR):
        yol = tmp_path / f"e{k}.pdf"
        bas = time.perf_counter()
        build_label_pdf(profil, uc(k), str(yol))
        sureler.append((time.perf_counter() - bas) * 1000)
        assert yol.stat().st_size > 0
    ortanca, p95 = _ortanca_p95(sureler)
    print(f"3 etiket PDF: ortanca {ortanca:.1f} ms, p95 {p95:.1f} ms")
    assert ortanca <= _esik("uc_etiket_pdf"), f"ortanca {ortanca:.1f} ms, p95 {p95:.1f} ms"


def _dugmeler(app):
    return list(app.instr_buttons_frame.winfo_children())


def test_ayni_formda_ilac_secimi_talimat_dugmelerini_yeniden_kurmaz(app_olusturucu):
    """Düğmeleri silip kurmak tüm pencereyi yeniden yerleştirir; aynı formda dokunulmamalı."""
    from eczane_etiket.main import App

    app = app_olusturucu(App)
    try:
        app._refresh_instruction_buttons("tablet")
        ilk = _dugmeler(app)
        assert ilk
        app._refresh_instruction_buttons("tablet")
        assert _dugmeler(app) == ilk
        assert all(w.winfo_exists() for w in ilk)

        # Form değişince yazılar yeni formun şablonları olur, başlık da değişir.
        app._refresh_instruction_buttons("surup")
        surup = data.get_instruction_templates("surup")
        assert [w.cget("text") for w in _dugmeler(app)] == surup
        assert "Şurup" in app.instr_buttons_frame.cget("text")

        # Pediatrik düğmelerden sonra aynı forma dönüş düğmeleri yeniden kurar.
        app._refresh_pediatric_instruction_buttons()
        assert "Pediatrik" in app.instr_buttons_frame.cget("text")
        app._refresh_instruction_buttons("surup")
        assert [w.cget("text") for w in _dugmeler(app)] == surup
        assert all(str(w.cget("style")) == "Pill.TButton" for w in _dugmeler(app))

        # Şablon elle değişirse (kaydedilen talimatlar) düğmeler güncellenir.
        tablet = data.get_instruction_templates("tablet")
        app._refresh_instruction_buttons("tablet")
        assert [w.cget("text") for w in _dugmeler(app)] == tablet

        # Düğmeye basmak doğru talimatı yazar.
        app.instructions_text.delete("1.0", "end")
        _dugmeler(app)[0].invoke()
        assert app.instructions_text.get("1.0", "end").strip() == tablet[0]
    finally:
        app.destroy()
