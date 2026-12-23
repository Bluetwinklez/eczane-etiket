"""Kurulum sihirbazı Windows'ta derlenir ve GitHub'da gerçekten kurulup denenir
(.github/workflows/kurulum-sihirbazi.yml). Burada yalnızca dosyaların yapısı denetlenir."""
import re
from pathlib import Path

import pytest

KOK = Path(__file__).resolve().parents[1]
SIHIRBAZ = KOK / "kurulum" / "sihirbaz"
ISS = SIHIRBAZ / "eczam.iss"
PAKET = SIHIRBAZ / "paket-hazirla.ps1"
DENEME = SIHIRBAZ / "deneme.ps1"
AKIS = KOK / ".github" / "workflows" / "kurulum-sihirbazi.yml"


def _oku(yol: Path) -> str:
    return yol.read_bytes().decode("utf-8-sig")


def test_turkce_dosyalar_bom_ile_kayitli():
    # Inno Setup ve Windows PowerShell 5.1, BOM yoksa dosyayı ANSI sanar; Türkçe harfler bozulur.
    for yol in (ISS, SIHIRBAZ / "bilgi.txt", PAKET, DENEME):
        assert yol.read_bytes().startswith(b"\xef\xbb\xbf"), yol.name


def test_sihirbaz_gorselleri_dogru_boyutta():
    from PIL import Image

    for ad, boyut in (("buyuk.bmp", (164, 314)), ("buyuk-2x.bmp", (328, 628)), ("kucuk.bmp", (55, 58)), ("kucuk-2x.bmp", (110, 116))):
        with Image.open(SIHIRBAZ / ad) as resim:
            assert resim.size == boyut and resim.format == "BMP", ad
    iss = _oku(ISS)
    assert "WizardImageFile=buyuk.bmp,buyuk-2x.bmp" in iss
    assert "WizardSmallImageFile=kucuk.bmp,kucuk-2x.bmp" in iss


def test_iss_kaynak_dosyalari_var():
    iss = _oku(ISS)
    for ad in re.findall(r"(?m)^(?:SetupIconFile|InfoBeforeFile)=(.+)$", iss):
        assert (SIHIRBAZ / ad.strip().replace("\\", "/")).resolve().is_file(), ad
    assert "MessagesFile: \"compiler:Languages\\Turkish.isl\"" in iss


def test_kurulum_yonetici_yetkisi_istemez_ve_kimligi_sabittir():
    iss = _oku(ISS)
    assert "PrivilegesRequired=lowest" in iss
    # Kimlik değişirse üzerine kurulum yerine ikinci bir kurulum oluşur
    assert "AppId={{1A8B31AA-6576-4F25-9BAA-F4C2EDEE943A}" in iss
    assert "{1A8B31AA-6576-4F25-9BAA-F4C2EDEE943A}_is1" in _oku(DENEME)


def test_veriler_kurulumda_ve_kaldirmada_korunur():
    iss = _oku(ISS)
    bolum = re.search(r"\[InstallDelete\](.*?)\n\[", iss, re.S).group(1)
    silinenler = "\n".join(satir for satir in bolum.splitlines() if satir.startswith("Type:"))
    assert "web\\data" not in silinenler and ".env" not in silinenler
    for klasor in ("web\\node_modules", "web\\server", "web\\public", "{app}\\node", "{app}\\etiket"):
        assert klasor in silinenler, klasor
    assert re.search(r'Name: "\{app\}\\web\\data"; Flags: uninsneveruninstall', iss)
    assert 'Excludes: "\\data\\*,\\.env"' in iss
    # Veri silme yalnızca kullanıcıya sorularak yapılır; varsayılan "Hayır", sessiz kaldırmada hiç silinmez
    kaldirma = iss[iss.index("procedure CurUninstallStepChanged"):]
    assert "not UninstallSilent()" in kaldirma and "MB_DEFBUTTON2" in kaldirma
    assert kaldirma.count("DelTree(") == 1 and kaldirma.index("MsgBox(") < kaldirma.index("DelTree(")


def test_kurulum_calisan_programi_once_kapatir():
    iss = _oku(ISS)
    hazirlik = iss[iss.index("function PrepareToInstall"):iss.index("function KlasorKopyala")]
    kurulum = hazirlik.index("Kurulum := ExpandConstant('{app}');")
    hata_cikisi = r"Result := '[^']+'(?:\s*\+\s*'[^']*')*;\s+Exit;\s+end;"
    kapatma = re.search(
        r"(?m)^ +if not CalisanlariKapat\(Kurulum\) then\s+begin\s+" + hata_cikisi,
        hazirlik,
    )
    yedek = re.search(
        r"(?m)^ +if VeritabaniDosyasiVar\(Veri \+ '\\eczane\.db'\) then\s+"
        r"if not VeritabaniYedekle\('yedek', Veri \+ '\\eczane\.db', Veri \+ '\\yedekler'\) then\s+"
        r"begin\s+EskiSunucuyuAc\(Kurulum\);\s+" + hata_cikisi,
        hazirlik,
    )
    assert kapatma and yedek, "Kapatma veya yedek başarısızsa kurulum durmalı"
    assert kurulum < kapatma.start() < yedek.start(), "Yedekten önce çalışan program kapatılmalı"
    # node.exe başka süreçte açıksa eski dosyalar silinmeden vazgeçilir ve eski sürüm açılır
    kilit = hazirlik.index("if not DosyaSerbest(Kurulum + '\\node\\node.exe') then")
    assert kapatma.start() < kilit < yedek.start()
    assert "EskiSunucuyuAc(Kurulum);" in hazirlik[kilit:yedek.start()] and "Exit;" in hazirlik[kilit:yedek.start()]
    assert "eczam-durdur.bat" in iss and "/F /IM EczaneEtiket.exe" in iss
    assert re.search(r"\[UninstallRun\].*eczam-durdur\.bat", iss, re.S)


def test_paketlenen_betikler_depoda_var_ve_kisayollar_onlari_gosterir():
    paket = _oku(PAKET)
    liste = re.search(r"foreach \(\$d in ([^)]*eczam-baslat\.bat[^)]*)\)", paket).group(1)
    adlar = re.findall(r"'([^']+)'", liste)
    assert {"eczam-baslat.bat", "eczam-sunucu.bat", "eczam-durdur.bat", "eczam-guncelle.bat", "eczam-gizli-baslat.vbs", "eczam.ico"} <= set(adlar)
    for ad in adlar:
        assert (KOK / "kurulum" / ad).is_file(), ad
    iss = _oku(ISS)
    for hedef in re.findall(r"\{app\}\\kurulum\\([\w.-]+)", iss):
        assert hedef in adlar, hedef


def test_telefon_baglantisi_icin_guvenlik_duvari_izni_yerel_agla_sinirli():
    betik = _oku(KOK / "kurulum" / "eczam-guvenlik-duvari.bat")
    ekle = [s for s in betik.splitlines() if "firewall add rule" in s]
    assert len(ekle) == 1
    # Yalnizca gelen TCP, yalnizca ayni yerel ag; program portlari .env'den okunabilir
    assert "dir=in" in ekle[0] and "protocol=TCP" in ekle[0] and "remoteip=localsubnet" in ekle[0]
    assert "localport=%PORT%,%HTTPS_PORT%" in ekle[0]
    assert "-Verb RunAs" in betik and "net session" in betik
    # Ayni ad once silinir: tekrar calistirmak kural cogaltmaz
    assert betik.index("firewall delete rule") < betik.index("firewall add rule")
    iss = _oku(ISS)
    run = re.search(r"\[Run\](.*?)\n\[", iss, re.S).group(1)
    satir = next(s for s in run.splitlines() if "eczam-guvenlik-duvari.bat" in s)
    assert "postinstall" in satir and "skipifsilent" in satir and "unchecked" not in satir
    assert re.search(r"\[UninstallRun\].*eczam-guvenlik-duvari\.bat\"; Parameters: \"kaldir\"", iss, re.S)
    assert "Telefon Bağlantısına İzin Ver" in iss


def test_gomulen_node_dogrulanmadan_kullanilmaz():
    paket = _oku(PAKET)
    surum = re.search(r"\$NodeSurum = '(\d+)\.(\d+)\.(\d+)'", paket)
    assert surum and (int(surum.group(1)), int(surum.group(2))) >= (22, 5), "node:sqlite için Node 22.5+ gerekir"
    assert re.search(r"\$NodeSha256 = '[0-9a-f]{64}'", paket)
    assert "https://nodejs.org/dist/v$NodeSurum/" in paket
    indirme, denetim, acma = paket.index("Invoke-WebRequest"), paket.index("-ne $NodeSha256"), paket.index("Expand-Archive")
    assert indirme < denetim < acma, "özet, arşiv açılmadan önce denetlenir"
    assert "npm.cmd ci --omit=dev" in paket


def test_sunucu_betigi_gomulen_node_u_kullanir():
    sunucu = (KOK / "kurulum" / "eczam-sunucu.bat").read_bytes().decode("utf-8")
    assert 'if exist "%~dp0..\\node\\node.exe" set "NODE=%~dp0..\\node\\node.exe"' in sunucu
    assert '"%NODE%" server\\index.js' in sunucu
    guncelle = (KOK / "kurulum" / "eczam-guncelle.bat").read_bytes().decode("utf-8")
    assert 'if not exist ".git" goto sihirbaz' in guncelle and ":sihirbaz" in guncelle
    assert guncelle.index('if not exist ".git" goto sihirbaz') < guncelle.index("git pull")
    for ad in ("eczam-sunucu.bat", "eczam-guncelle.bat"):
        ham = (KOK / "kurulum" / ad).read_bytes()
        assert ham.count(b"\n") == ham.count(b"\r\n"), ad


def _uses_sabitleme_kuralina_uyar(basvuru: str) -> bool:
    return basvuru.startswith("./") or bool(re.search(r"@[0-9a-f]{40}$", basvuru))


@pytest.mark.parametrize(
    ("basvuru", "beklenen"),
    [
        ("./.github/workflows/web-test.yml", True),
        ("./.github/actions/deneme", True),
        ("actions/checkout@" + "a" * 40, True),
        ("actions/checkout@v7", False),
        ("actions/checkout@" + "a" * 39, False),
        ("ornek/depo/.github/workflows/web-test.yml@main", False),
    ],
)
def test_uses_sabitleme_kurali(basvuru, beklenen):
    assert _uses_sabitleme_kuralina_uyar(basvuru) is beklenen


def test_is_akisi_kurulumu_gercekten_dener_ve_izinleri_dardir():
    akis = AKIS.read_text(encoding="utf-8")
    assert "./kurulum/sihirbaz/paket-hazirla.ps1" in akis
    assert "./kurulum/sihirbaz/deneme.ps1" in akis
    assert akis.index("deneme.ps1") < akis.index("name: Eczam-Kurulum\n"), "denenmeden yüklenmez"
    assert re.search(r"(?m)^permissions:\n  contents: read$", akis)
    assert "persist-credentials: false" in akis
    for satir in re.findall(r"uses: (\S+)", akis):
        assert _uses_sabitleme_kuralina_uyar(satir), f"eylem sürümü sabitlenmeli: {satir}"
    deneme = _oku(DENEME)
    for adim in ("Sessiz kurulum", "Üzerine kurulum", "Kaldırma", "veri taşıma"):
        assert adim in deneme, adim


def test_etiket_spec_klasor_bicimini_destekler():
    spec = (KOK / "eczane_etiket.spec").read_text(encoding="utf-8")
    assert "ECZANE_ETIKET_KLASOR" in spec and "COLLECT(" in spec
    assert "$env:ECZANE_ETIKET_KLASOR = '1'" in _oku(PAKET)
