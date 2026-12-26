# /// script
# requires-python = ">=3.10"
# dependencies = ["resvg-py==0.6.0", "Pillow==13.0.0"]
# ///
"""uv run scripts/build-menu-illustration.py [--proof | --check]

Edit the standalone SVG in assets_src/art. --proof makes a private contact
sheet there without publishing anything; --check compares a fresh raster
against the published file and source records without writing.
"""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
from xml.etree import ElementTree

import PIL
from PIL import Image, ImageOps
import resvg_py


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "assets_src/art/menu-keyart.svg"
IMAGE = ROOT / "public/art/keyart/menu-keyart.png"
INDEX = IMAGE.with_name("manifest.json")
CREDITS = IMAGE.parent.parent / "render-sources.json"
SIZE = 2304, 1296


def digest(data):
    return hashlib.sha256(data).hexdigest()


def render(svg):
    tree = ElementTree.fromstring(svg)
    for item in tree.iter():
        if item.tag.split("}")[-1] in ("image", "text", "script", "foreignObject"):
            raise ValueError("Illustration must contain only native vector art")
        for name, value in item.items():
            if (name.endswith("href") and not value.startswith("#")) or (
                "url(" in value and not value.startswith("url(#")
            ):
                raise ValueError("External reference in SVG")
    data = resvg_py.svg_to_bytes(svg_string=svg.decode("utf-8"), skip_system_fonts=True,
                                 width=2 * SIZE[0], height=2 * SIZE[1])
    with Image.open(io.BytesIO(data)) as image:
        image.load()
        if image.getchannel("A").getextrema() != (255, 255):
            raise ValueError("Unexpected transparency in background")
        return image.convert("RGB").resize(SIZE, Image.Resampling.LANCZOS)


def proof(image):
    sheet = Image.new("RGB", (1280, 1120), "#242b42")
    sheet.paste(image.resize((1280, 720), Image.Resampling.LANCZOS))
    sheet.paste(ImageOps.fit(image, (844, 390), centering=(.65, .50)), (0, 730))
    # Detail of the face, after a more extreme 20% top crop.
    sheet.paste(image.crop((1536, 260, 1962, 650)), (854, 730))
    sheet.save(SOURCE.with_name("menu-keyart.proof.png"))


def save(path, data, check):
    if path.exists() and path.read_bytes() == data:
        return
    if check:
        raise ValueError(f"Stale asset: {path}")
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    try:
        tmp.write_bytes(data)
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    flags = parser.add_mutually_exclusive_group()
    flags.add_argument("--proof", action="store_true")
    flags.add_argument("--check", action="store_true")
    options = parser.parse_args()
    svg = SOURCE.read_bytes()
    image = render(svg)
    if options.proof:
        proof(image)
        return
    buffer = io.BytesIO()
    image.save(buffer, format="PNG", compress_level=9)
    raster = buffer.getvalue()
    with Image.open(io.BytesIO(raster)) as check:
        check.load()
        if check.size != SIZE or check.mode != "RGB":
            raise ValueError("Unexpected PNG format")
    source = {
        "id": "menu-illustration", "file": SOURCE.relative_to(ROOT).as_posix(),
        "sha256": digest(svg), "bytes": len(svg), "sourceAuthor": "Project authors",
        "sourceType": "Original editable vector illustration",
        "licenseName": "No separate asset license declared by the project",
    }
    record = {
        "id": "menu-keyart", "file": IMAGE.relative_to(ROOT).as_posix(),
        "sha256": digest(raster), "source": source["id"],
        "generator": Path(__file__).resolve().relative_to(ROOT).as_posix(),
        "generatorSha256": digest(Path(__file__).read_bytes()),
        "rasterizer": f"resvg-py {resvg_py.__version__}, Pillow {PIL.__version__}",
    }
    index = {"version": 1, "images": [{
        "id": record["id"], "src": "/" + record["file"].removeprefix("public/"),
        "resolution": list(SIZE), "safeTextArea": "left 44%",
    }]}
    credits = json.loads(CREDITS.read_text(encoding="utf-8-sig"))
    # Keep unrelated project source records (for example, the overworld kit)
    # available for audit history; only replace the menu SVG source itself.
    old = {source["id"]}
    credits["sources"] = [s for s in credits["sources"] if s["id"] not in old] + [source]
    credits["images"] = [s for s in credits["images"] if s["id"] != record["id"]] + [record]
    credits["menuGenerator"] = record["generator"]
    credits["menuGeneratorSha256"] = record["generatorSha256"]
    credits["menuRasterizer"] = record["rasterizer"]
    save(IMAGE, raster, options.check)
    for path, value in ((INDEX, index), (CREDITS, credits)):
        save(path, (json.dumps(value, indent=2, ensure_ascii=False) + "\n").encode(), options.check)
    print(f"{SIZE[0]}x{SIZE[1]} RGB, {len(raster):,} bytes, SHA256: {record['sha256']}")


if __name__ == "__main__":
    main()
