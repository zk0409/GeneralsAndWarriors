"""下载固定版本的官方 VRM 样例，并核对模型自身的许可和 GLB 完整性。"""

from __future__ import annotations

import hashlib
import json
import pathlib
import struct
import urllib.request


ROOT = pathlib.Path(__file__).resolve().parent
REVISION = "94e82dd346fa6cf0337c4421728640e5252dd38e"
REPOSITORY = "vrm-c/vrm-specification"
MODEL_IDS = ("VRM1_Constraint_Twist_Sample", "Seed-san")


def fetch(url: str) -> bytes:
    request = urllib.request.Request(
        url, headers={"User-Agent": "GeneralsAndWarriors-AssetAudit/1.0"}
    )
    with urllib.request.urlopen(request, timeout=120) as response:
        return response.read()


def download() -> None:
    records = []
    for model_id in MODEL_IDS:
        relative = f"samples/{model_id}/vrm/{model_id}.vrm"
        download_url = (
            f"https://raw.githubusercontent.com/{REPOSITORY}/{REVISION}/{relative}"
        )
        data = fetch(download_url)
        magic, version, total = struct.unpack_from("<4sII", data, 0)
        assert magic == b"glTF" and version == 2 and total == len(data)
        json_length, json_type = struct.unpack_from("<II", data, 12)
        assert json_type == 0x4E4F534A
        document = json.loads(data[20 : 20 + json_length])
        vrm = document["extensions"]["VRMC_vrm"]
        meta = vrm["meta"]
        assert meta["commercialUsage"] == "corporation"
        assert meta["allowRedistribution"] is True
        assert meta["modification"] == "allowModificationRedistribution"
        assert meta["allowExcessivelyViolentUsage"] is True
        assert document.get("skins") and vrm["humanoid"]["humanBones"]
        assert all(
            "TEXCOORD_0" in primitive["attributes"]
            for mesh in document["meshes"]
            for primitive in mesh["primitives"]
        )
        sha256 = hashlib.sha256(data).hexdigest()
        previous = ROOT / f"{model_id}.meta.json"
        if previous.exists():
            expected = json.loads(previous.read_text(encoding="utf-8"))["sha256"]
            assert expected == sha256, f"{model_id}: 固定版本哈希不匹配"
        (ROOT / f"{model_id}.vrm").write_bytes(data)
        (ROOT / f"{model_id}.gltf.json").write_text(
            json.dumps(document, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
        source_url = (
            f"https://github.com/{REPOSITORY}/blob/{REVISION}/{relative}"
        )
        record = {
            "id": model_id,
            "file": f"{model_id}.vrm",
            "source": source_url,
            "download": download_url,
            "license": "VRM Public License 1.0",
            "licenseUrl": "https://vrm.dev/en/licenses/1.0/",
            "authors": meta["authors"],
            "copyright": meta.get("copyrightInformation", ""),
            "attributionRequired": meta.get("creditNotation") == "required",
            "bytes": len(data),
            "sha256": sha256,
            "triangles": sum(
                document["accessors"][primitive["indices"]]["count"] // 3
                for mesh in document["meshes"]
                for primitive in mesh["primitives"]
            ),
            "materials": len(document.get("materials", [])),
            "meshes": len(document.get("meshes", [])),
            "skinCount": len(document.get("skins", [])),
            "humanoidBoneCount": len(vrm["humanoid"]["humanBones"]),
            "hasUV": True,
            "meta": meta,
        }
        (ROOT / f"{model_id}.meta.json").write_text(
            json.dumps(record, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
        readme_url = (
            f"https://raw.githubusercontent.com/{REPOSITORY}/{REVISION}/"
            f"samples/{model_id}/README.md"
        )
        (ROOT / f"{model_id}.README.md").write_bytes(fetch(readme_url))
        # 原文件内嵌的作者预览，作为 Blender 加工前的造型对照。
        image = document["images"][meta["thumbnailImage"]]
        view = document["bufferViews"][image["bufferView"]]
        start = 20 + json_length + 8 + view.get("byteOffset", 0)
        extension = "png" if image["mimeType"] == "image/png" else "jpg"
        (ROOT / f"{model_id}.preview.{extension}").write_bytes(
            data[start : start + view["byteLength"]]
        )
        records.append(record)
        print(f"{model_id}: {len(data):,} bytes; SHA-256 {sha256}")
    (ROOT / "source_licenses.json").write_text(
        json.dumps(
            {"verifiedDate": "2026-12-26", "models": records},
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    (ROOT / "VRM_PUBLIC_LICENSE_1.0.html").write_bytes(
        fetch("https://vrm.dev/en/licenses/1.0/")
    )


if __name__ == "__main__":
    download()
