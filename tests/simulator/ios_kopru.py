"""iOS Simülatöründeki WebView'ın hata ayıklama kapısı (webinspectord) ile stdin/stdout arasında JSON satırı köprüsü.

Yalnız Python standart kütüphanesi. Kullanım: python3 ios_kopru.py <soket yolu> <bundle id>
Çıktı satırları: {"durum": "bagli", "url": ...} ve WebKit denetçi iletileri. Girdi satırları: denetçi komutları.
"""
import json
import plistlib
import socket
import struct
import sys
import threading
import uuid

yol, paket = sys.argv[1:3]
baglanti = str(uuid.uuid4()).upper()
gonderen = str(uuid.uuid4()).upper()
sok = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
sok.connect(yol)
yaz_kilidi = threading.Lock()
uygulamalar = {}
secilen = None


def gonder(secici, **arguman):
    govde = plistlib.dumps(
        {"__selector": secici, "__argument": {"WIRConnectionIdentifierKey": baglanti, **arguman}},
        fmt=plistlib.FMT_BINARY,
    )
    with yaz_kilidi:
        sok.sendall(struct.pack(">I", len(govde)) + govde)


def yaz(nesne):
    sys.stdout.write((nesne if isinstance(nesne, str) else json.dumps(nesne)) + "\n")
    sys.stdout.flush()


def oku(boy):
    veri = b""
    while len(veri) < boy:
        parca = sok.recv(boy - len(veri))
        if not parca:
            yaz({"durum": "koptu"})
            sys.exit(0)
        veri += parca
    return veri


def uygulama_ekle(bilgi):
    kimlik = bilgi.get("WIRApplicationIdentifierKey")
    uygulamalar[kimlik] = bilgi
    if paket in (bilgi.get("WIRApplicationBundleIdentifierKey"), bilgi.get("WIRHostApplicationIdentifierKey")):
        gonder("_rpc_forwardGetListing:", WIRApplicationIdentifierKey=kimlik)


def girdi():
    for satir in sys.stdin:
        satir = satir.strip()
        if satir and secilen:
            gonder(
                "_rpc_forwardSocketData:",
                WIRApplicationIdentifierKey=secilen[0],
                WIRPageIdentifierKey=secilen[1],
                WIRSenderKey=gonderen,
                WIRSocketDataKey=satir.encode("utf-8"),
            )


gonder("_rpc_reportIdentifier:")
gonder("_rpc_getConnectedApplications:")
threading.Thread(target=girdi, daemon=True).start()
while True:
    ileti = plistlib.loads(oku(struct.unpack(">I", oku(4))[0]))
    secici, arg = ileti.get("__selector", ""), ileti.get("__argument", {})
    if secici == "_rpc_reportConnectedApplicationList:":
        for bilgi in arg.get("WIRApplicationDictionaryKey", {}).values():
            uygulama_ekle(bilgi)
    elif secici in ("_rpc_applicationConnected:", "_rpc_applicationUpdated:"):
        uygulama_ekle(arg)
    elif secici == "_rpc_applicationSentListing:" and not secilen:
        for sayfa in arg.get("WIRListingKey", {}).values():
            if "Page" not in str(sayfa.get("WIRTypeKey", "")) and "Web" not in str(sayfa.get("WIRTypeKey", "")):
                continue
            secilen = (arg["WIRApplicationIdentifierKey"], sayfa["WIRPageIdentifierKey"])
            gonder(
                "_rpc_forwardSocketSetup:",
                WIRApplicationIdentifierKey=secilen[0],
                WIRPageIdentifierKey=secilen[1],
                WIRSenderKey=gonderen,
                WIRAutomaticallyPause=False,
            )
            yaz({"durum": "bagli", "url": str(sayfa.get("WIRURLKey", ""))})
            break
    elif secici == "_rpc_applicationSentData:":
        yaz(bytes(arg["WIRMessageDataKey"]).decode("utf-8", "replace").replace("\n", " "))
    elif secici == "_rpc_applicationDisconnected:" and secilen and arg.get("WIRApplicationIdentifierKey") == secilen[0]:
        yaz({"durum": "koptu"})
        sys.exit(0)
