# -*- mode: python ; coding: utf-8 -*-
# Windows'ta çift tıkla açılan tek dosyalık EczaneEtiket.exe üretmek için:
#   pip install -r requirements.txt -r requirements-dev.txt
#   pyinstaller eczane_etiket.spec
# Çıktı: dist/EczaneEtiket.exe (Windows'ta). PyInstaller çapraz derleme
# yapmaz — bu komut hangi işletim sisteminde çalıştırılırsa o sistemin
# çalıştırılabilir dosyasını üretir; gerçek bir .exe için Windows üzerinde
# çalıştırılmalıdır.

block_cipher = None

a = Analysis(
    ['run_app.py'],
    pathex=[],
    binaries=[],
    # DejaVu Sans fontları (Türkçe karakter desteği için) ve uygulama ikonu
    # paket içine dahil edilir.
    datas=[('eczane_etiket/medula_userscript.user.js', 'eczane_etiket'), ('eczane_etiket/fonts', 'eczane_etiket/fonts'), ('eczane_etiket/icons', 'eczane_etiket/icons')],
    hiddenimports=[],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
    cipher=block_cipher,
)
pyz = PYZ(a.pure, a.zipped_data, cipher=block_cipher)

# Kurulum sihirbazı için klasör biçimi (ECZANE_ETIKET_KLASOR=1): tek dosyalı sürüm her açılışta
# kendini geçici klasöre açtığı için yavaş başlar; kurulu programda dosyalar zaten diskte durur.
import os

KLASOR_BICIMI = os.environ.get('ECZANE_ETIKET_KLASOR') == '1'
# Hız kıyası (onedir / onefile+UPX / onefile UPX'siz) için UPX ortam değişkeniyle seçilebilir:
# ECZANE_ETIKET_UPX=0 ya da 1. Verilmezse eski davranış: klasörde kapalı, tek dosyada açık.
UPX_ACIK = os.environ.get('ECZANE_ETIKET_UPX', '0' if KLASOR_BICIMI else '1') == '1'
ORTAK = dict(
    name='EczaneEtiket',
    icon='eczane_etiket/icons/app_icon.ico',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)

if KLASOR_BICIMI:
    exe = EXE(pyz, a.scripts, [], exclude_binaries=True, upx=UPX_ACIK, **ORTAK)
    coll = COLLECT(exe, a.binaries, a.zipfiles, a.datas, strip=False, upx=UPX_ACIK, name='EczaneEtiket')
else:
    exe = EXE(
        pyz,
        a.scripts,
        a.binaries,
        a.zipfiles,
        a.datas,
        [],
        upx=UPX_ACIK,
        upx_exclude=[],
        runtime_tmpdir=None,
        **ORTAK,
    )
