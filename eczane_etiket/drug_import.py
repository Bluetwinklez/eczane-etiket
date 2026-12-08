"""Resmi ilaç listesini (SGK/Sağlık Bakanlığı CSV/Excel) içe aktarma.

API'den bağımsız, her zaman çalışan bir yedek yoldur. Sütun adları
dosyadan dosyaya değişebildiği için başlıklar anahtar kelimeyle eşleştirilir;
kullanıcı isterse eşlemeyi elle de belirtebilir (`column_map`).
"""

import csv
from pathlib import Path
from typing import Optional

from .data import DEFAULT_SAKLAMA_KOSULU, Drug, load_drug_list, save_drug_list

NAME_HEADER_HINTS = ["ilaç adı", "ilac adi", "ürün adı", "urun adi", "name", "adı", "adi", "ad"]
FORM_HEADER_HINTS = ["form", "farmasötik şekil", "farmasotik sekil", "şekil", "sekil"]
PURPOSE_HEADER_HINTS = ["kullanım amacı", "kullanim amaci", "endikasyon"]
PROSPEKTUS_HEADER_HINTS = ["prospektüs", "prospektus", "kısa bilgi", "kisa bilgi", "açıklama", "aciklama"]
SAKLAMA_HEADER_HINTS = ["saklama", "storage"]
BARCODE_HEADER_HINTS = ["barkod", "barcode", "gtin"]

FORM_KEYWORDS = {
    "tablet": ["TABLET", "DRAJE", "ÇİĞNEME", "CIGNEME"],
    "kapsul": ["KAPSUL", "KAPSÜL"],
    "surup": ["ŞURU", "SURU"],  # "şurup"/"şurubu" gibi çekimli halleri de yakalar
    "damla": ["DAMLA"],
    "merhem_krem": ["KREM", "MERHEM", "POMAD", "JEL", "GEL"],
    "supozituvar": ["SUPOZITUVAR", "SÜPOZİTUVAR", "FITIL"],
    "sprey": ["SPREY", "SPRAY"],
}


def guess_form_from_name(name: str) -> str:
    upper = name.upper()
    for form, keywords in FORM_KEYWORDS.items():
        if any(kw in upper for kw in keywords):
            return form
    return "tablet"


def _normalize_header(header: str) -> str:
    # Türkçe büyük harfler elle çevrilir: "İlaç Adı".casefold() noktalı i'yi iki karakter yapar ve eşleşmez
    return str(header).strip().replace("İ", "i").replace("I", "ı").lower()


def guess_column_mapping(headers: list) -> dict:
    """Başlık listesinden {logical_field: original_header} eşlemesi tahmin eder."""
    normalized = {_normalize_header(h): h for h in headers if h is not None and str(h).strip()}
    mapping = {}
    for logical, hints in (
        ("name", NAME_HEADER_HINTS),
        ("form", FORM_HEADER_HINTS),
        ("kullanim_amaci", PURPOSE_HEADER_HINTS),
        ("kisa_prospektus", PROSPEKTUS_HEADER_HINTS),
        ("saklama_kosulu", SAKLAMA_HEADER_HINTS),
        ("barcode", BARCODE_HEADER_HINTS),
    ):
        # İpuçları öncelik sırasıyla denenir: "İlaç Adı" varken "Adet" ya da "Adres" sütunu ad sanılmaz.
        # Kısa ipuçları ("ad", "name", "form") yalnızca tam sözcük olarak eşleşir.
        found = None
        for hint in hints:
            for norm_header, original in normalized.items():
                words = norm_header.replace("_", " ").replace("-", " ").split()
                if (hint in norm_header if len(hint) > 4 else hint in words):
                    found = original
                    break
            if found:
                break
        if found:
            mapping[logical] = found
    return mapping


def _decode_text(raw: bytes) -> str:
    """UTF-8 değilse Türkçe Windows (1254) olarak okur: Excel'in "CSV olarak kaydet" çıktısı çoğunlukla böyledir."""
    try:
        return raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        return raw.decode("cp1254", errors="replace")


def _guess_delimiter(header_line: str) -> str:
    """Türkçe Excel CSV'leri noktalı virgülle ayrılır; başlık satırında en çok geçen ayraç seçilir."""
    counts = {d: header_line.count(d) for d in (";", ",", "\t", "|")}
    best = max(counts, key=counts.get)
    return best if counts[best] > 0 else ","


def _read_csv_rows(path: Path) -> tuple:
    text = _decode_text(path.read_bytes())
    lines = text.splitlines()
    first = next((line for line in lines if line.strip()), "")
    reader = csv.DictReader(lines, delimiter=_guess_delimiter(first))
    rows = list(reader)
    headers = [h for h in (reader.fieldnames or []) if h is not None]
    return headers, rows


def _read_excel_rows(path: Path) -> tuple:
    import openpyxl

    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    sheet = wb.active
    rows_iter = sheet.iter_rows(values_only=True)
    first = next(rows_iter, None)
    if first is None:
        return [], []
    headers = [str(h) if h is not None else "" for h in first]
    rows = []
    for values in rows_iter:
        row = {headers[i]: values[i] for i in range(len(headers)) if i < len(values)}
        rows.append(row)
    return headers, rows


def read_file_rows(path: str) -> tuple:
    """Dosyayı okuyup (headers, rows) döner. .csv ve .xlsx destekler."""
    p = Path(path)
    if p.suffix.lower() in (".xlsx", ".xlsm"):
        return _read_excel_rows(p)
    return _read_csv_rows(p)


def import_drug_list(path: str, column_map: Optional[dict] = None, save: bool = True) -> list:
    """CSV/Excel dosyasından ilaç listesi içe aktarır.

    `column_map` verilmezse başlıklar otomatik tahmin edilir. `name` sütunu
    bulunamayan satırlar atlanır. Form belirtilmemişse ilaç adından tahmin edilir.
    """
    headers, rows = read_file_rows(path)
    mapping = column_map or guess_column_mapping(headers)
    name_col = mapping.get("name")
    if not name_col:
        raise ValueError(
            "İlaç adı sütunu bulunamadı. Lütfen sütun eşlemesini elle belirtin."
        )
    form_col = mapping.get("form")
    purpose_col = mapping.get("kullanim_amaci")
    prospektus_col = mapping.get("kisa_prospektus")
    saklama_col = mapping.get("saklama_kosulu")
    barcode_col = mapping.get("barcode")

    drugs = []
    for row in rows:
        name = row.get(name_col)
        if not name:
            continue
        name = str(name).strip()
        form = str(row.get(form_col)).strip().lower() if form_col and row.get(form_col) else None
        if not form:
            form = guess_form_from_name(name)
        purpose = row.get(purpose_col) if purpose_col else None
        purpose = str(purpose).strip() if purpose else None
        prospektus = row.get(prospektus_col) if prospektus_col else None
        prospektus = str(prospektus).strip() if prospektus else None
        saklama = row.get(saklama_col) if saklama_col else None
        saklama = str(saklama).strip() if saklama else DEFAULT_SAKLAMA_KOSULU
        barcode = row.get(barcode_col) if barcode_col else None
        barcode = _clean_barcode(barcode)
        drugs.append(Drug(
            name=name, form=form, kullanim_amaci=purpose,
            kisa_prospektus=prospektus, saklama_kosulu=saklama, barcode=barcode,
        ).to_dict())

    if not drugs:
        # Boş ya da yanlış ayraçlı dosya mevcut ilaç listesini silmesin
        raise ValueError("Dosyada ilaç adı dolu olan hiçbir satır bulunamadı; mevcut liste değiştirilmedi.")

    drugs = _merge_with_existing(drugs)
    if save:
        save_drug_list(drugs)
    return drugs


def _clean_barcode(value) -> Optional[str]:
    """Barkodu yazıya çevirir; Excel'in sayı olarak tuttuğu "8699...0.0" biçimini düzeltir."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    text = str(value).strip()
    if text.endswith(".0") and text[:-2].isdigit():
        text = text[:-2]
    return text or None


def _merge_with_existing(drugs: list) -> list:
    """Aynı ad dosyada iki kez geçiyorsa tek kayıt kalır; mevcut listedeki kullanım sayısı ve
    dosyada boş bırakılan bilgiler (amaç, prospektüs, barkod) korunur."""
    existing = {str(d.get("name", "")).strip().casefold(): d for d in load_drug_list()}
    merged = {}
    for drug in drugs:
        key = drug["name"].strip().casefold()
        if key in merged:
            continue
        old = existing.get(key)
        if old:
            drug["use_count"] = old.get("use_count", 0)
            for field in ("kullanim_amaci", "kisa_prospektus", "barcode"):
                if not drug.get(field) and old.get(field):
                    drug[field] = old[field]
        merged[key] = drug
    return list(merged.values())
