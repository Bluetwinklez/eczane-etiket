"""Reçete metni ayrıştırma — "Hızlı Yapıştır".

ÖNEMLİ: Bu bir Medula ENTEGRASYONU DEĞİLDİR. Medula'nın eczane/provizyon
tarafı için genel, dokümante edilmiş bir API bulunmadığından (yalnızca
eczanenin kendi SGK kimlik bilgileriyle giriş yaptığı kapalı bir portaldır),
bu proje Medula'ya canlı/otomatik bağlanmaz (bkz. README).

Bunun yerine eczacı, Medula ekranındaki (ya da elle yazılmış/başka bir
kaynaktan kopyalanmış) reçete metnini kopyalayıp buraya yapıştırır. Bu
modül metni satır satır ayrıştırır, her satırı bilinen ilaç listesiyle
eşleştirmeye çalışır ve toplu etiket moduna aktarılabilecek taslak
girişler üretir. Eşleşme SEZGİSELDİR ve kesin değildir — eczacı sonucu
her zaman gözden geçirip yazdırmadan önce düzeltmelidir.
"""

import re
import unicodedata
from dataclasses import dataclass
from typing import Optional

from . import data
from .metin import tr_fold

_LEADING_NUMBER_RE = re.compile(r"^\s*\d+[\.\)\-]\s*")
_SEPARATORS = (" - ", " – ", ": ", " : ")

# Reçete başlık/üstveri satırları (ilaç olarak algılanmamalıdır)
_TANI_RE = re.compile(r"^(?:tan[ıi](?:lar[ıi]?)?|te[şs]his(?:ler)?)\s*[:\-]\s*(.+)$", re.IGNORECASE)

_METADATA_PATTERNS = [
    re.compile(r"^(?:hasta\s*ad[ıi]\s*soyad[ıi]|hasta\s*ad[ıi]|hasta|say[ıi]n|ad[ıi]\s*soyad[ıi])\s*[:\-]\s*(.+)$", re.IGNORECASE),
    # "Hasta T.C. Kimlik No:", "Hasta Yaşı:" gibi hastaya ait her başlık
    re.compile(r"^hasta\b[^:]{0,30}:", re.IGNORECASE),
    re.compile(r"^(?:t\.?c\.?\s*(?:kimlik)?(?:\s*no)?)\s*[:\-]\s*(.+)$", re.IGNORECASE),
    re.compile(r"^(?:e-?re[çc]ete\s*no|re[çc]ete\s*no|protokol(?:\s*no)?|takip\s*no)\s*[:\-]\s*(.+)$", re.IGNORECASE),
    re.compile(r"^(?:re[çc]ete\s*tarihi|tarih)\s*[:\-]\s*(.+)$", re.IGNORECASE),
    # "Doktor Adı Soyadı:", "Hekim Adı:" — eskiden ilaç sanılıp doktorun adıyla etiket taslağı çıkıyordu
    re.compile(r"^(?:doktor|hekim)(?:\s*ad[ıi])?(?:\s*soyad[ıi])?\s*[:\-]\s*(.+)$", re.IGNORECASE),
    re.compile(r"^(?:dr\.?|uzm\.?\s*dr\.?|prof\.?\s*dr\.?|do[çc]\.?\s*dr\.?|op\.?\s*dr\.?)\s*[:\-]\s*(.+)$", re.IGNORECASE),
    # Unvanla başlayan satır ("Dr. Ali Veli", "Uzm. Dr. ...") ilaç değil hekim adıdır
    re.compile(r"^(?:(?:uzm|prof|do[çc]|op)\.?\s*)?dr\.\s*\S", re.IGNORECASE),
    _TANI_RE,
    # Medula reçete ekranındaki diğer başlıklar (hasta, hekim ve tesis bilgileri)
    re.compile(
        r"^(?:re[çc]ete\s*(?:alt\s*)?t[üu]r[üu]|do[ğg]um\s*tarihi|cinsiyet[iı]?|ya[şs][ıi]?|tesis(?:\s*(?:kodu|ad[ıi]))?"
        r"|diploma(?:\s*no)?|tescil(?:\s*no)?|bran[şs][ıi]?|uzmanl[ıi]k|kapsam|kurum|telefon|tel|cep|adresi?"
        r"|rapor\s*(?:no|tarihi|t[üu]r[üu])|ila[çc]\s*say[ıi]s[ıi]|provizyon\s*tipi|takip\s*tipi)\s*[:\-]",
        re.IGNORECASE,
    ),
    re.compile(r"^(?:sgk|medula|provizyon|sosyal\s+güvenlik\s+kurumu)", re.IGNORECASE),
    re.compile(r"^(?:s[ıi]ra\s+)?(?:barkod\s+)?(?:ila[çc]\s*ad[ıi])", re.IGNORECASE),
    re.compile(r"^(?:ila[çc]\s*kodu|kullan[ıi]m\s*dozu|kullan[ıi]m\s*periyodu|ila[çc]\s*a[çc][ıi]klama)", re.IGNORECASE),
    re.compile(r"^(?:teslim\s*alan|teslim\s*eden|toplam\s*tutar|eczane\s*pay[ıi]|katk[ıi]\s*pay[ıi])", re.IGNORECASE),
    re.compile(r"^(?:re[çc]ete\s*ila[çc]\s*listesi|kay[ıi]tl[ıi]\s*ila[çc]lar)", re.IGNORECASE),
]

_DOSAGE_INLINE_RE = re.compile(
    r"\s+((?:günde\s+)?\d+\s*[xX\*]\s*\d+.*|(?:sabah|öğle|akşam|gece)\s+.*)$",
    re.IGNORECASE,
)


@dataclass
class ParsedLine:
    raw_line: str
    drug_name: str
    instructions: str
    matched_drug: Optional[dict]


def is_metadata_line(line: str) -> bool:
    """Satırın hasta adı, reçete no, tarih veya SGK başlığı olup olmadığını belirler."""
    stripped = line.strip()
    return any(p.search(stripped) for p in _METADATA_PATTERNS)


def extract_prescription_metadata(text: str) -> dict:
    """Yapıştırılan reçete metninden hasta adı ve tanı gibi bilgileri çıkarır."""
    meta = {"patient_name": None, "diagnosis": None}
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        p_match = re.search(r"^(?:hasta\s*ad[ıi]\s*soyad[ıi]|hasta\s*ad[ıi]|hasta|say[ıi]n|ad[ıi]\s*soyad[ıi])\s*[:\-]\s*(.+)$", line, re.IGNORECASE)
        if p_match and not meta["patient_name"]:
            meta["patient_name"] = p_match.group(1).strip()
            continue
        d_match = _TANI_RE.search(line)
        if d_match and not meta["diagnosis"]:
            meta["diagnosis"] = d_match.group(1).strip()
    return meta


def _split_name_and_instructions(line: str) -> tuple:
    # 0. Tab ayrımı (HTML tablolardan kopyalama)
    if "\t" in line:
        parts = [p.strip() for p in line.split("\t") if p.strip()]
        filtered = []
        for p in parts:
            if re.match(r"^\d+$", p) and len(p) <= 3:  # sıra no (1, 2)
                continue
            if re.match(r"^86\d{11}$", p):  # barkod
                continue
            filtered.append(p)
        if len(filtered) >= 2:
            return filtered[0], " ".join(filtered[1:])
        elif len(filtered) == 1:
            line = filtered[0]

    for sep in _SEPARATORS:
        if sep in line:
            name, _, rest = line.partition(sep)
            return name.strip(), rest.strip()

    # Dozaj deseni eşleşmesi (ör. "AUGMENTIN BID 1000MG 14 TB 2x1 tok")
    dosage_match = _DOSAGE_INLINE_RE.search(line)
    if dosage_match:
        name = line[:dosage_match.start()].strip()
        instructions = dosage_match.group(1).strip()
        if name:
            return name, instructions

    # Ayırıcı yoksa: ilk birkaç kelimeyi ilaç adı, gerisini talimat kabul et
    parts = line.split()
    if len(parts) > 4:
        return " ".join(parts[:4]), " ".join(parts[4:])
    return line.strip(), ""


def _match_drug(name_guess: str, drugs: list) -> Optional[dict]:
    if not name_guess:
        return None
    # Türkçe harfler doğru katlanır: casefold "İ"yi "i̇" (noktalı) yapar, eşleşme kaçardı
    q = tr_fold(name_guess)
    for d in drugs:
        if tr_fold(d["name"]) == q:
            return d

    q_norm = data.turkish_normalize(name_guess)
    for d in drugs:
        if data.turkish_normalize(d["name"]) == q_norm:
            return d

    contains = [d for d in drugs if q in tr_fold(d["name"]) or tr_fold(d["name"]) in q or q_norm in data.turkish_normalize(d["name"])]
    if len(contains) == 1:
        return contains[0]

    first_word = q.split()[0] if q.split() else q
    first_norm = data.turkish_normalize(first_word)
    if len(first_word) >= 3:
        starts_with = [d for d in drugs if tr_fold(d["name"]).startswith(first_word) or data.turkish_normalize(d["name"]).startswith(first_norm)]
        if len(starts_with) == 1:
            return starts_with[0]
    return None


def _temizle(satir: str) -> str:
    """Görünmez karakterleri (BOM, yön işaretleri, kontrol karakterleri) atar; sekme korunur."""
    return "".join(c for c in satir if c == "\t" or unicodedata.category(c) not in ("Cc", "Cf"))


def parse_prescription_text(text: str, drugs: Optional[list] = None) -> list:
    """Yapıştırılan reçete metnini satır satır ayrıştırır.

    Her boş olmayan ilaç satırı bağımsız bir ilaç kabul edilir.
    Hasta adı, reçete no, tarih gibi başlık satırları otomatik atlanır.
    Baştaki "1-", "2)" gibi sıra numaraları ve barkodlar temizlenir.
    """
    if drugs is None:
        drugs = data.load_drug_list()
    results = []
    for raw_line in text.splitlines():
        line = _temizle(raw_line).strip()
        if not line:
            continue
        if is_metadata_line(line):
            continue
        line = _LEADING_NUMBER_RE.sub("", line)

        # Barkod eşleşmesi kontrolü (ör: 8699525095328)
        barcode_match = re.search(r"\b(86\d{11})\b", line)
        matched = None
        if barcode_match:
            bc = barcode_match.group(1)
            for d in drugs:
                if d.get("barcode") == bc:
                    matched = d
                    break
            line = line.replace(bc, " ").strip()

        # Harf içermeyen satır (yalnızca sıra no, tanınmayan barkod, "-----", tutar) ilaç değildir
        if not matched and not any(c.isalpha() for c in line):
            continue

        name_guess, instructions = _split_name_and_instructions(line)
        if not matched:
            matched = _match_drug(name_guess, drugs)

        drug_name = matched["name"] if matched else name_guess
        results.append(
            ParsedLine(
                raw_line=_temizle(raw_line).strip(),
                drug_name=drug_name,
                instructions=instructions,
                matched_drug=matched,
            )
        )
    return results

