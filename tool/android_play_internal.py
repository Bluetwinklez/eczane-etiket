"""Upload an already signed bundle to the Google Play internal track."""

import base64
import json
import os
import sys
from pathlib import Path

from google.oauth2.service_account import Credentials
from googleapiclient.discovery import build
from googleapiclient.http import MediaFileUpload


def upload(bundle: Path):
    if not bundle.is_file():
        raise SystemExit("İmzalı AAB dosyası bulunamadı")
    key = os.environ.get("ANDROID_PLAY_SERVICE_ACCOUNT_BASE64")
    if not key:
        raise SystemExit("ANDROID_PLAY_SERVICE_ACCOUNT_BASE64 tanımlanmalı")
    credentials = Credentials.from_service_account_info(
        json.loads(base64.b64decode(key, validate=True)),
        scopes=["https://www.googleapis.com/auth/androidpublisher"],
    )
    publisher = build("androidpublisher", "v3", credentials=credentials, cache_discovery=False)
    package = "com.bluetwinklez.eczam"
    edits = publisher.edits()
    edit_id = edits.insert(packageName=package, body={}).execute()["id"]
    try:
        uploaded = edits.bundles().upload(
            packageName=package, editId=edit_id,
            media_body=MediaFileUpload(str(bundle), mimetype="application/octet-stream", resumable=True),
        ).execute()
        version_code = str(uploaded["versionCode"])
        edits.tracks().update(
            packageName=package, editId=edit_id, track="internal",
            body={"track": "internal", "releases": [{"status": "completed", "versionCodes": [version_code]}]},
        ).execute()
        edits.commit(packageName=package, editId=edit_id).execute()
        print(f"İç test kanalına yüklendi: {version_code}")
    except Exception:
        try:
            edits.delete(packageName=package, editId=edit_id).execute()
        except Exception:
            pass
        raise


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Kullanım: android_play_internal.py imzali.aab")
    upload(Path(sys.argv[1]))
