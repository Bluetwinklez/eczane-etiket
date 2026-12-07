"""baslat.bat Windows'ta çalışır; burada yalnızca yapısı denetlenir (gerçek kurulum denenmez)."""
import re
from pathlib import Path

BAT = Path(__file__).resolve().parents[1] / "baslat.bat"


def _metin():
    return BAT.read_bytes().decode("utf-8")


def test_satir_sonlari_windows_bicimindedir():
    ham = BAT.read_bytes()
    assert b"\r\n" in ham
    assert ham.count(b"\n") == ham.count(b"\r\n"), "tek başına LF satır sonu olmamalı"


def test_cagrilan_her_etiket_tanimlidir():
    metin = _metin()
    etiketler = set(re.findall(r"(?m)^:([a-z_]+)\s*$", metin))
    cagrilar = set(re.findall(r"call :([a-z_]+)", metin)) | set(re.findall(r"goto ([a-z_]+)", metin))
    assert cagrilar and cagrilar <= etiketler, cagrilar - etiketler


def test_python_yoksa_kurulur_ve_surum_denetlenir():
    metin = _metin()
    assert "sys.version_info >= (3, 11)" in metin, "eski Python kabul edilmez"
    assert "import sys, tkinter" in metin, "Tkinter'sız Python kabul edilmez"
    assert "winget install -e --id Python.Python." in metin
    assert "InstallAllUsers=0" in metin and "Include_tcltk=1" in metin, "yönetici yetkisi istemez, Tkinter kurulur"
    assert "https://www.python.org/ftp/python/%PY_SURUM%/" in metin, "yalnızca resmi adresten indirilir"


def test_indirilen_kurucu_dogrulanmadan_calistirilmaz():
    metin = _metin()
    surum = re.search(r'set "PY_SURUM=(\d+\.\d+\.\d+)"', metin).group(1)
    assert tuple(int(p) for p in surum.split(".")[:2]) >= (3, 11)
    for ad in ("PY_SHA_AMD64", "PY_SHA_ARM64"):
        assert re.search(rf'set "{ad}=[0-9a-f]{{64}}"', metin), ad
    indirme = metin.index("Invoke-WebRequest")
    calistirma = metin.index('"%PY_KURUCU%" /quiet')
    dogrulama = metin[indirme:calistirma]
    assert "Get-FileHash -Algorithm SHA256" in dogrulama and "$env:PY_SHA" in dogrulama
    assert "Get-AuthenticodeSignature" in dogrulama and "Python Software Foundation" in dogrulama
    assert "if errorlevel 1 exit /b 1" in dogrulama, "doğrulama başarısızsa kurucu çalışmaz"


def test_blok_icindeki_echo_satirlarinda_korunmasiz_parantez_yok():
    """Parantezli if bloğu içindeki korunmasız ")" bloğu erken kapatır ve betiği bozar."""
    derinlik = 0
    for no, satir in enumerate(_metin().splitlines(), 1):
        temiz = re.sub(r'"[^"]*"', '""', satir).replace("^(", "").replace("^)", "")
        if derinlik > 0 and temiz.strip().lower().startswith("echo"):
            assert "(" not in temiz and ")" not in temiz, f"{no}: {satir}"
            continue
        derinlik += temiz.count("(") - temiz.count(")")
        assert derinlik >= 0, f"{no}: {satir}"
    assert derinlik == 0
