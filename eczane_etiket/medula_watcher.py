"""Medula Otomatik Reçete Çekme ve Canlı Dinleyici Servisi (Medula Auto-Fetcher).

Bu modül eczacının Medula Eczane ekranındaki reçeteleri hiçbir zahmete girmeden
otomatik olarak etiket programına aktarmasını sağlar:

1. Akıllı Pano İzleyici (Clipboard Watcher):
   Medula'dan bir reçete seçilip kopyalandığında (Ctrl+C) veya tarayıcıda
   işlem yapıldığında metni otomatik tanır, sisteme yükler ve "Yazdırılsın mı?" diye sorar.

2. Yerel HTTP Dinleyici (Local Webhook - 127.0.0.1:18888):
   Tarayıcıdaki Medula ekranından tek tıkla reçeteyi doğrudan programa gönderen
   1-tık yer imi (bookmarklet) ve eklenti köprüsü sunar.
"""

import ctypes
import os
import secrets
import sys
from ctypes import wintypes
from urllib.parse import urlsplit
from pathlib import Path
from .paths import ensure_data_dir
from .metin import tr_fold

import hashlib
import http.server
import json
import re
import socketserver
import threading
from typing import Callable, Optional

# Medula reçete belirteçleri
MEDULA_PATTERNS = [
    re.compile(r"e-?re[çc]ete\s*no", re.IGNORECASE),
    re.compile(r"re[çc]ete\s*no", re.IGNORECASE),
    re.compile(r"takip\s*no", re.IGNORECASE),
    re.compile(r"provizyon\s*no", re.IGNORECASE),
    re.compile(r"hasta\s*ad[ıi]", re.IGNORECASE),
    re.compile(r"t\.?c\.?\s*kimlik", re.IGNORECASE),
    re.compile(r"teslim\s*alan", re.IGNORECASE),
    re.compile(r"ila[çc]\s*ad[ıi]", re.IGNORECASE),
    re.compile(r"kullan[ıi]m\s*periyodu", re.IGNORECASE),
    re.compile(r"doktor\s*ad[ıi]", re.IGNORECASE),
]

_DOSAGE_LINE_RE = re.compile(r"\b\d+\s*[xX\*]\s*\d+\b")

# Bir Medula reçete ekranının metni birkaç bin karakterdir. Panoya kopyalanan çok büyük metin
# (Excel sayfası, günlük dosyası) reçete sayılmaz ve her pano yoklamasında baştan taranmaz.
MAX_CLIPBOARD_CHARS = 200_000


def clipboard_sequence_number() -> Optional[int]:
    """Pano içeriğini okumadan Windows sıra numarasını döndürür."""
    if sys.platform != "win32":
        return None

    try:
        get_sequence_number = ctypes.windll.user32.GetClipboardSequenceNumber
        get_sequence_number.restype = wintypes.DWORD
        return get_sequence_number() or None
    except (AttributeError, OSError):
        return None


def is_medula_prescription_text(text: str) -> bool:
    """Verilen metnin Medula reçetesi veya çoklu ilaç dökümü olup olmadığını belirler."""
    if not isinstance(text, str) or len(text) > MAX_CLIPBOARD_CHARS or len(text.strip()) < 15:
        return False

    # Medula başlıkları BÜYÜK harflidir; .lower() "İ"yi "i" + birleşen nokta yapar ve "KİMLİK", "İLAÇ"
    # hiç eşleşmezdi. tr_fold Türkçe harfleri sadeleştirir ("kimlik", "ilac"); satırlar korunur.
    t_lower = "\n".join(tr_fold(line) for line in text.splitlines())

    # 1. Doğrudan Medula anahtar kelime eşleşmesi
    matches = sum(1 for p in MEDULA_PATTERNS if p.search(t_lower))
    if matches >= 2:
        return True

    # 2. İlaç + doz kalıpları içeren çoklu satır reçete (örn: "PAROL ... 3x1")
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    dose_lines = sum(1 for line in lines if _DOSAGE_LINE_RE.search(line))

    if matches >= 1 and dose_lines >= 1:
        return True

    pharma_words = (
        "tablet", "tb", "şurup", "surup", "kapsül", "kapsul", "mg", "günde",
        "gunde", "damla", "merhem", "krem", "flakon", "kutu", "poset", "saşe", "sase"
    )
    if dose_lines >= 1 and any(w in t_lower for w in pharma_words):
        return True

    return False


MEDULA_ORIGINS = ("https://medeczane.sgk.gov.tr", "https://medula.sgk.gov.tr")


def bridge_key() -> str:
    path = ensure_data_dir() / "medula-bridge.key"
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        key = path.read_text(encoding="ascii").strip()
        if not re.fullmatch(r"[a-f0-9]{64}", key):
            raise ValueError("Medula köprü anahtarı okunamadı.")
        return key
    with os.fdopen(fd, "w", encoding="ascii") as stream:
        key = secrets.token_hex(32)
        stream.write(key)
    return key


LABEL_PREFIX = "ECZAM-ETIKET/1\n"


def label_rows(text: str) -> list:
    if len(text) > 100000 or not text.startswith(LABEL_PREFIX):
        raise ValueError("Geçersiz etiket aktarımı.")
    rows = json.loads(text[len(LABEL_PREFIX):])
    if not isinstance(rows, list) or not 1 <= len(rows) <= 100:
        raise ValueError("Geçersiz etiket sayısı.")
    for row in rows:
        if (not isinstance(row, dict) or not isinstance(row.get("ad"), str)
                or not row["ad"].strip() or len(row["ad"]) > 500
                or not isinstance(row.get("kullanim"), str) or len(row["kullanim"]) > 1000
                or type(row.get("adet")) is not int or not 1 <= row["adet"] <= 10):
            raise ValueError("Etiket satırını kontrol edin.")
    return rows


def get_userscript_code(port: int = 18888, web_pair: str = "") -> str:
    template = Path(__file__).with_name("medula_userscript.user.js").read_text(encoding="utf-8")
    web = None
    if web_pair:
        u = urlsplit(web_pair.strip())
        if (not u.hostname or u.username or u.password or u.query or u.path != "/api/medula-kopru/aktar"
                or not re.fullmatch(r"[a-f0-9]{64}", u.fragment)
                or not (u.scheme == "https" or (u.scheme == "http" and u.hostname in ("localhost", "127.0.0.1")))):
            raise ValueError("Web programındaki eşleştirme bağlantısını kullanın.")
        web = {"url": u._replace(fragment="").geturl(), "key": u.fragment}
    return template.replace("null /* WEB_PAIR */", json.dumps(web)).replace("__BRIDGE_KEY__", bridge_key()).replace(":18888/medula", f":{port}/medula")


def get_bookmarklet_code(port: int = 18888) -> str:
    """Medula web sayfasından tek tıkla reçeteyi bu programa aktaran Bookmarklet kodu."""
    return (
        f"javascript:(function(){{"
        f"if(!{json.dumps(MEDULA_ORIGINS)}.includes(location.origin))return;"
        f"const text = document.body ? document.body.innerText : '';"
        f"if (!text) {{ alert('Sayfa içeriği okunamadı.'); return; }}"
        f"fetch('http://127.0.0.1:{port}/medula', {{"
        f"  method: 'POST',"
        f"  headers: {{'Content-Type': 'text/plain; charset=utf-8', 'X-Medula-Key': '{bridge_key()}'}},"
        f"  body: text"
        f"}})"
        f".then(res => res.ok ? res.json() : Promise.reject())"
        f".then(data => alert('✓ ' + data.message))"
        f".catch(err => alert('⚠️ Eczane Etiket Programına ulaşılamadı. Programın açık olduğundan emin olun.'));"
        f"}})();"
    )


class _MedulaHTTPHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        # Arka planda terminali meşgul etmemek için sessiz çalış
        pass

    def do_OPTIONS(self):
        origin = self.headers.get("Origin")
        if self.path != "/medula" or origin not in MEDULA_ORIGINS:
            return self.send_error(403)
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Medula-Key")
        self.end_headers()

    def do_GET(self):
        if self.path in ("/", "/status"):
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.end_headers()
            resp = {"status": "ONLINE", "app": "Eczane İlaç Etiketi - Medula Servisi"}
            self.wfile.write(json.dumps(resp, ensure_ascii=False).encode("utf-8"))
        else:
            self.send_response(404)
            self.end_headers()

    def _reddet(self, kod: int):
        # Okunmamis govdeyle soket kapanirsa Windows baglantiyi RST ile keser ve istemci
        # 403 yerine "connection aborted" gorur; once (sinirli) govde okunur.
        try:
            kalan = min(max(int(self.headers.get("Content-Length", 0) or 0), 0), 1024 * 1024)
        except ValueError:
            kalan = 0
        while kalan > 0:
            parca = self.rfile.read(min(kalan, 65536))
            if not parca:
                break
            kalan -= len(parca)
        self.close_connection = True
        return self.send_error(kod)

    def do_POST(self):
        if self.path != "/medula":
            return self._reddet(404)
        key = self.headers.get("X-Medula-Key", "")
        origin = self.headers.get("Origin")
        if origin not in MEDULA_ORIGINS or not secrets.compare_digest(key.encode(), self.server.bridge_key.encode()):
            return self._reddet(403)
        try:
            content_length = int(self.headers.get("Content-Length", 0))
        except ValueError:
            return self.send_error(400)
        if not 0 < content_length <= 1024 * 1024:
            return self.send_error(413)
        post_data = self.rfile.read(content_length).decode("utf-8", errors="ignore")

        # Gelen veri JSON ise içindeki text/body alanını al; boş gönderilmişse ham JSON'a düşme
        raw_text = post_data
        try:
            parsed_json = json.loads(post_data)
            if isinstance(parsed_json, dict):
                if "text" in parsed_json:
                    raw_text = parsed_json["text"]
                elif "body" in parsed_json:
                    raw_text = parsed_json["body"]
        except Exception:
            pass

        if not isinstance(raw_text, str) or not raw_text.strip():
            return self.send_error(400)
        callback = getattr(self.server, "rx_callback", None)
        if callback and raw_text.strip():
            callback(raw_text.strip())

        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Vary", "Origin")
        self.end_headers()
        response = {"status": "OK", "message": "Reçete Eczane Etiket programına aktarıldı."}
        self.wfile.write(json.dumps(response, ensure_ascii=False).encode("utf-8"))


class MedulaServer:
    """Arka planda Medula web isteklerini dinleyen hafif HTTP sunucusu."""

    def __init__(self, port: int = 18888, on_prescription_received: Optional[Callable[[str], None]] = None):
        self.port = port
        self.on_prescription_received = on_prescription_received
        self.server: Optional[socketserver.TCPServer] = None
        self.thread: Optional[threading.Thread] = None
        self.is_running = False

    def start(self) -> bool:
        if self.is_running:
            return True

        key = bridge_key()
        for p in (self.port, self.port + 1, self.port + 2):
            try:
                srv = socketserver.TCPServer(("127.0.0.1", p), _MedulaHTTPHandler)
                srv.bridge_key = key
                srv.rx_callback = self.on_prescription_received
                self.server = srv
                self.port = p
                break
            except OSError:
                continue

        if not self.server:
            return False

        self.is_running = True
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        return True

    def stop(self):
        if self.server:
            try:
                self.server.shutdown()
                self.server.server_close()
            except Exception:
                pass
        self.is_running = False
