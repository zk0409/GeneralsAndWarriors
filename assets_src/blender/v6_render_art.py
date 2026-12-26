"""Render the six licensed actors as ten portraits.

Run with Blender 4.2+ after auto_process_vrm.py has exported all six high GLBs:

    blender --background --python assets_src/blender/v6_render_art.py -- --limit 3
    blender --background --python assets_src/blender/v6_render_art.py
    blender --background --python assets_src/blender/v6_render_art.py -- --only empire,noble --force

The first command renders at most three unfinished images; the next resumes.
In Blender's Text Editor, open this file and use Run Script, or edit
TEXT_EDITOR_ARGS below. --save-scenes writes standalone .blend review scenes
without saving over the user's open file. --check and --list also work with
ordinary Python and never import or render a Blender scene.

No downloads, add-on installation, mesh reduction, UV edits, or replacement face
geometry are performed. Existing scenes remain intact. The menu illustration is
owned by scripts/build-menu-illustration.*; this pipeline never publishes into
public/art/keyart/ and preserves its independently authored source records.
Only this pipeline's temporary scene and newly imported datablocks are removed.
Each PNG is checked before atomic publication; a failed render retains the
previous published image. The public portrait manifest lists verified images.
"""

from __future__ import annotations

import argparse
import ast
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import json
import math
import os
from pathlib import Path
import re
import struct
import sys
import time
import zlib

try:
    import bpy
    from bpy_extras.object_utils import world_to_camera_view
    from mathutils import Matrix, Vector
except ImportError:
    bpy = None


TEXT_EDITOR_ARGS: list[str] = []
ACTOR_IDS = (
    "hero_ally", "troop_ally", "ranger_ally",
    "hero_enemy", "troop_enemy", "ranger_enemy",
)
PORTRAITS = (
    {"id": "empire", "actor": "hero_ally", "alt": "帝国将领", "yaw": -12, "phase": .12,
     "colors": ["#ece3cf", "#526b80"]},
    {"id": "vlandia", "actor": "troop_ally", "alt": "瓦兰迪亚骑士", "yaw": 14, "phase": .35,
     "colors": ["#e9ddc8", "#865b59"]},
    {"id": "sturgia", "actor": "hero_enemy", "alt": "斯特吉亚将领", "yaw": -18, "phase": .55,
     "colors": ["#e6eef2", "#526989"]},
    {"id": "khuzait", "actor": "ranger_enemy", "alt": "库赛特游骑", "yaw": 20, "phase": .20,
     "colors": ["#e8e5ce", "#65785e"]},
    {"id": "aserai", "actor": "troop_enemy", "alt": "阿塞莱武士", "yaw": -16, "phase": .68,
     "colors": ["#f0dfbf", "#9b7654"]},
    {"id": "battania", "actor": "ranger_ally", "alt": "巴旦尼亚游侠", "yaw": 16, "phase": .40,
     "colors": ["#e5e8d6", "#4b7469"]},
    {"id": "commander", "actor": "hero_ally", "alt": "披风统帅", "yaw": 12, "phase": .75,
     "colors": ["#f0e5ca", "#435970"]},
    {"id": "ranger", "actor": "ranger_ally", "alt": "森林斥候", "yaw": -22, "phase": .70,
     "colors": ["#e6e4c9", "#5c705a"]},
    {"id": "noble", "actor": "troop_ally", "alt": "贵族骑士", "yaw": -10, "phase": .85,
     "colors": ["#f2e6cf", "#776184"]},
    {"id": "enemy", "actor": "hero_enemy", "alt": "敌军将领", "yaw": 22, "phase": .80,
     "colors": ["#e8d8d3", "#72546e"]},
)
KEYART_CAST = (
    # One large foreground commander and two smaller allies on the same meadow.
    # The commander samples Idle, then poses the existing right arm at the hilt.
    {"actor": "ranger_ally", "position": [4.90, 2.50, 0], "scale": .92, "yaw": 23, "phase": .40},
    {"actor": "troop_ally", "position": [7.52, 2.65, 0], "scale": .87, "yaw": -27, "phase": .35},
    {"actor": "hero_ally", "position": [5.97, -.10, 0], "scale": 1.34, "yaw": -22, "phase": .42, "action": "Idle"},
)
JOBS = [
    {**item, "kind": "portrait", "resolution": [1024, 1024],
     "file": f"public/art/portraits/{item['id']}.png"}
    for item in PORTRAITS
]
# This is the exact script that produced the existing portrait PNGs. It is only
# accepted for migration while every rendering definition has the pinned AST
# fingerprint below. Subsequent rendering edits invalidate that compatibility.
LEGACY_SCRIPT_SHA256 = "52c9c3728ab51035da5bca6181affa250e71f27543d4397f46d9b3f397307c26"
LEGACY_RENDER_CODE_SHA256 = "45bdac9eeba19941aa971d7c08874ea00f711247247f13fef0d30d0092b7a4e7"
ALIASES = {
    "hero_ally": "commander", "troop_ally": "noble", "ranger_ally": "ranger",
    "hero_enemy": "enemy", "troop_enemy": "aserai", "ranger_enemy": "khuzait",
}


def log(message: str) -> None:
    print(f"[v6-art] {message}", flush=True)


def timestamp() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def digest_file(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def write_json(path: Path, value: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    try:
        temporary.write_text(json.dumps(value, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        for attempt in range(6):
            try:
                os.replace(temporary, path)
                break
            except PermissionError:
                if attempt == 5:
                    raise
                time.sleep(.1 * (attempt + 1))
    finally:
        temporary.unlink(missing_ok=True)


def read_json(path: Path, fallback: dict | None = None) -> dict:
    if not path.exists() and fallback is not None:
        return fallback
    try:
        value = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as error:
        raise RuntimeError(f"Cannot read {path}: {error}") from error
    if not isinstance(value, dict):
        raise RuntimeError(f"Expected a JSON object in {path}")
    return value


def find_root(value: str | None) -> Path:
    if value:
        candidates = [Path(value).expanduser().resolve()]
    else:
        candidates = []
        script_name = globals().get("__file__")
        if script_name:
            candidates.extend(Path(script_name).resolve().parents)
        candidates.extend([Path.cwd(), *Path.cwd().parents])
    for candidate in candidates:
        if (candidate / "public/models/actors").is_dir() and (candidate / "package.json").is_file():
            return candidate
    raise RuntimeError("Project root not found. Pass --root with the melusine project directory.")


def glb_document(path: Path) -> dict:
    data = path.read_bytes()
    if len(data) < 28 or data[:4] != b"glTF":
        raise RuntimeError(f"{path.name}: not a GLB container")
    version, total = struct.unpack_from("<II", data, 4)
    if version != 2 or total != len(data):
        raise RuntimeError(f"{path.name}: invalid GLB2 length/version")
    length, kind = struct.unpack_from("<II", data, 12)
    if kind != 0x4E4F534A or 20 + length > len(data):
        raise RuntimeError(f"{path.name}: missing JSON chunk")
    document = json.loads(data[20:20 + length].decode("utf-8").rstrip(" \0"))
    for item in [*document.get("buffers", []), *document.get("images", [])]:
        uri = item.get("uri", "")
        if uri and not uri.startswith("data:"):
            raise RuntimeError(f"{path.name}: expected embedded resources, found external URI")
    return document


def inspect_sources(root: Path) -> dict:
    manifest = read_json(root / "public/models/manifest.json")
    indexed = {item.get("id"): item for item in manifest.get("actors", [])}
    missing = [f"public/models/actors/{actor}.glb" for actor in ACTOR_IDS
               if not (root / f"public/models/actors/{actor}.glb").is_file()]
    if missing:
        raise RuntimeError("Export all six high-detail actors first; missing:\n  " + "\n  ".join(missing))
    result = {}
    for actor in ACTOR_IDS:
        relative = f"public/models/actors/{actor}.glb"
        path = root / relative
        if indexed.get(actor, {}).get("file") != f"actors/{actor}.glb":
            raise RuntimeError(f"public/models/manifest.json must register high-detail actor {actor}")
        document = glb_document(path)
        animations = [entry.get("name", "") for entry in document.get("animations", [])]
        primitives = [part for mesh in document.get("meshes", []) for part in mesh.get("primitives", [])]
        if not document.get("skins") or "Idle" not in animations:
            raise RuntimeError(f"{relative}: a skinned actor with an Idle clip is required")
        if not primitives or any("TEXCOORD_0" not in part.get("attributes", {}) for part in primitives):
            raise RuntimeError(f"{relative}: source UV coordinates are missing")
        if not document.get("images"):
            raise RuntimeError(f"{relative}: embedded face/body textures are missing")
        extras = next((node.get("extras", {}) for node in document.get("nodes", [])
                       if node.get("extras", {}).get("sourceModel")), {})
        permissions = extras.get("sourcePermission")
        if isinstance(permissions, str):
            permissions = json.loads(permissions)
        result[actor] = {
            "id": actor, "file": relative, "sha256": digest_file(path),
            "bytes": path.stat().st_size, "animations": animations,
            "sourceModel": extras.get("sourceModel"),
            "sourceAuthor": extras.get("sourceAuthor"),
            "licenseName": extras.get("licenseName"),
            "licenseUrl": extras.get("licenseUrl"),
            "sourcePermission": permissions,
        }
    return result


def png_info(path: Path, expected: list[int]) -> dict:
    data = path.read_bytes()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError(f"{path.name}: not a PNG")
    offset, dimensions, ended, image_data = 8, None, False, False
    while offset < len(data):
        if offset + 12 > len(data):
            raise ValueError(f"{path.name}: truncated PNG chunk")
        length = struct.unpack_from(">I", data, offset)[0]
        kind = data[offset + 4:offset + 8]
        end = offset + 8 + length
        if end + 4 > len(data):
            raise ValueError(f"{path.name}: truncated {kind!r}")
        checksum = zlib.crc32(data[offset + 4:end]) & 0xFFFFFFFF
        if checksum != struct.unpack_from(">I", data, end)[0]:
            raise ValueError(f"{path.name}: invalid {kind!r} CRC")
        if kind == b"IHDR":
            if dimensions is not None or length != 13 or offset != 8:
                raise ValueError(f"{path.name}: invalid IHDR")
            dimensions = list(struct.unpack_from(">II", data, offset + 8))
        if kind == b"IDAT":
            image_data = True
        offset = end + 4
        if kind == b"IEND":
            ended = length == 0 and offset == len(data)
            break
    if dimensions != expected or not ended or not image_data:
        raise ValueError(f"{path.name}: expected complete {expected[0]}x{expected[1]} PNG, got {dimensions}")
    return {"resolution": dimensions, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}


def signature(job: dict, options, sources: dict, script_hash: str) -> str:
    ids = [job["actor"]] if job["kind"] == "portrait" else [entry["actor"] for entry in KEYART_CAST]
    if job["kind"] == "keyart":
        ids += ["overworld-kit", "equipment-sword"]
    payload = {
        "script": script_hash, "job": job, "samples": options.samples, "engine": options.engine,
        "sources": {actor: sources[actor]["sha256"] for actor in ids},
    }
    return hashlib.sha256(json.dumps(payload, sort_keys=True).encode("utf-8")).hexdigest()


def portrait_render_code_hash(script: Path) -> str:
    """Hash source lines that define rendering, stable across Python versions."""
    administrative = {
        "log", "timestamp", "digest_file", "write_json", "read_json", "find_root",
        "inspect_sources", "png_info", "signature", "portrait_render_code_hash",
        "migrate_legacy_signatures", "completed", "publish_manifests",
        "parse_options", "resolve_engine", "main",
    }
    settings = {
        "TEXT_EDITOR_ARGS", "JOBS", "ALIASES",
        "LEGACY_SCRIPT_SHA256", "LEGACY_RENDER_CODE_SHA256",
    }
    source = script.read_text(encoding="utf-8-sig")
    tree = ast.parse(source)
    excluded_lines: set[int] = set()
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name in administrative:
            start = min([node.lineno, *(decorator.lineno for decorator in node.decorator_list)])
            excluded_lines.update(range(start, node.end_lineno + 1))
            continue
        if isinstance(node, ast.Assign) and any(
                isinstance(target, ast.Name) and target.id in settings for target in node.targets):
            excluded_lines.update(range(node.lineno, node.end_lineno + 1))
            continue
        if isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name) and node.target.id in settings:
            excluded_lines.update(range(node.lineno, node.end_lineno + 1))
            continue
        if isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant) and isinstance(node.value.value, str):
            excluded_lines.update(range(node.lineno, node.end_lineno + 1))
            continue
        if isinstance(node, ast.If) and isinstance(node.test, ast.Compare) and isinstance(node.test.left, ast.Name):
            if node.test.left.id == "__name__":
                excluded_lines.update(range(node.lineno, node.end_lineno + 1))
    lines = source.splitlines(keepends=True)
    payload = "".join(line for number, line in enumerate(lines, 1) if number not in excluded_lines)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def migrate_legacy_signatures(root: Path, records: dict, signatures: dict,
                              options, sources: dict, rendering_hash: str) -> list[str]:
    """Upgrade verified old cache records in memory; --check remains read-only."""
    migrated = []
    if rendering_hash != LEGACY_RENDER_CODE_SHA256:
        return migrated
    for job in JOBS:
        legacy = signature(job, options, sources, LEGACY_SCRIPT_SHA256)
        if completed(root, job, records, legacy):
            records[job["id"]].update(
                signature=signatures[job["id"]], migratedFromSignature=legacy,
                renderCodeSha256=rendering_hash,
            )
            migrated.append(job["id"])
    return migrated


def completed(root: Path, job: dict, records: dict, expected_signature: str) -> bool:
    entry = records.get(job["id"], {})
    if entry.get("status") != "complete" or entry.get("signature") != expected_signature:
        return False
    try:
        return png_info(root / job["file"], job["resolution"])["sha256"] == entry.get("sha256")
    except (OSError, ValueError):
        return False


def publish_manifests(root: Path, records: dict, signatures: dict, sources: dict) -> None:
    valid = [job for job in JOBS if completed(root, job, records, signatures[job["id"]])]
    entries = [
        {"id": job["id"], "src": "/" + job["file"].removeprefix("public/"),
         "alt": job["alt"], "focalPoint": "50% 22%"}
        for job in valid if job["kind"] == "portrait"
    ]
    available = {entry["id"] for entry in entries}
    write_json(root / "public/art/portraits/manifest.json", {
        "version": 1, "portraits": entries,
        "aliases": {alias: target for alias, target in ALIASES.items() if target in available},
        "defaultPortrait": "empire" if "empire" in available else (entries[0]["id"] if entries else None),
    })
    # This document is shared with the independently authored menu illustration.
    # Only replace records owned by the portrait pipeline. In particular, never
    # rebuild or reinterpret the menu-keyart image or menu-illustration source.
    source_path = root / "public/art/render-sources.json"
    published = read_json(source_path, {"version": 1, "sources": [], "images": []})
    portrait_ids = {job["id"] for job in JOBS}
    retained_images = [entry for entry in published.get("images", [])
                       if entry.get("id") not in portrait_ids]
    retained_sources = [entry for entry in published.get("sources", [])
                        if entry.get("id") not in {*ACTOR_IDS, "overworld-kit", "equipment-sword"}]
    script_hash = digest_file(root / "assets_src/blender/v6_render_art.py")
    portrait_generator = {
        "file": "assets_src/blender/v6_render_art.py",
        "sha256": script_hash,
        "renderCodeSha256": portrait_render_code_hash(root / "assets_src/blender/v6_render_art.py"),
    }
    published.update({
        "version": 1, "generatedAt": timestamp(),
        "portraitGenerator": portrait_generator,
        "attribution": "/models/actors/ATTRIBUTION.md",
        "permissionSettings": "/models/actors/SOURCE_LICENSE_SETTINGS.json",
        "sources": list(sources.values()) + retained_sources,
        "images": [
            {"id": job["id"], "file": job["file"], "sha256": records[job["id"]]["sha256"],
             "actors": [job["actor"]], "generator": portrait_generator["file"]}
            for job in valid
        ] + retained_images,
    })
    write_json(source_path, published)


@contextmanager
def temporary_scene(name: str):
    containers = ("objects", "collections", "meshes", "curves", "armatures", "lights",
                  "cameras", "actions", "materials", "textures", "images", "worlds")
    original = {key: set(getattr(bpy.data, key)) for key in containers}
    window = bpy.context.window
    previous = window.scene if window else None
    scene = bpy.data.scenes.new("SCENE_V6_Art_" + name)
    try:
        if window:
            window.scene = scene
        with bpy.context.temp_override(scene=scene, view_layer=scene.view_layers[0], collection=scene.collection):
            yield scene
    finally:
        if window and previous:
            window.scene = previous
        for obj in list(bpy.data.objects):
            if obj not in original["objects"]:
                bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.scenes.remove(scene)
        # Ordered passes release collection/material dependencies before images.
        for _ in range(3):
            for key in containers[1:]:
                container = getattr(bpy.data, key)
                for block in list(container):
                    if block not in original[key] and block.users == 0:
                        container.remove(block)


def linear_color(value: str) -> tuple:
    rgb = [int(value.lstrip("#")[index:index + 2], 16) / 255 for index in (0, 2, 4)]
    return tuple(channel / 12.92 if channel <= .04045 else ((channel + .055) / 1.055) ** 2.4
                 for channel in rgb) + (1.0,)


def emission_material(name: str, color: str):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    nodes = material.node_tree.nodes
    nodes.clear()
    output = nodes.new("ShaderNodeOutputMaterial")
    emission = nodes.new("ShaderNodeEmission")
    emission.inputs["Color"].default_value = linear_color(color)
    emission.inputs["Strength"].default_value = 1
    material.node_tree.links.new(emission.outputs[0], output.inputs["Surface"])
    return material


def make_mesh(scene, name: str, vertices: list, faces: list, material):
    data = bpy.data.meshes.new(name + "_Mesh")
    data.from_pydata(vertices, [], faces)
    data.update()
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    data.materials.append(material)
    return obj


def backdrop(scene, colors: list, y: float, z_range=(-1.0, 4.0), half_width=8):
    material = emission_material("MAT_V6_Art_Sky", colors[0])
    nodes, links = material.node_tree.nodes, material.node_tree.links
    coordinates = nodes.new("ShaderNodeTexCoord")
    separate = nodes.new("ShaderNodeSeparateXYZ")
    ramp = nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = linear_color(colors[0])
    ramp.color_ramp.elements[1].color = linear_color(colors[1])
    ramp.color_ramp.interpolation = "EASE"
    links.new(coordinates.outputs["Generated"], separate.inputs[0])
    links.new(separate.outputs["Z"], ramp.inputs[0])
    links.new(ramp.outputs["Color"], next(node for node in nodes if node.type == "EMISSION").inputs["Color"])
    return make_mesh(scene, "BG_V6_Art_Sky",
                     [(-half_width, y, z_range[0]), (half_width, y, z_range[0]),
                      (half_width, y, z_range[1]), (-half_width, y, z_range[1])],
                     [(0, 1, 2, 3)], material)


def disc(scene, name: str, x: float, y: float, z: float, radius: float, color: str, ring=False):
    vertices, faces, count = [], [], 128
    for index in range(count):
        angle = index * math.tau / count
        for distance in ((radius - .007, radius) if ring else (0.0, radius)):
            vertices.append((x + math.cos(angle) * distance, y, z + math.sin(angle) * distance))
    for index in range(count):
        following = (index + 1) % count
        faces.append((2 * index, 2 * index + 1, 2 * following + 1, 2 * following))
    return make_mesh(scene, name, vertices, faces, emission_material("MAT_" + name, color))


def light(scene, name: str, position: tuple, target: tuple, energy: float, size: float, color: tuple):
    data = bpy.data.lights.new("LGT_V6_Art_" + name, "AREA")
    data.energy, data.shape, data.size, data.color = energy, "DISK", size, color
    obj = bpy.data.objects.new(data.name, data)
    scene.collection.objects.link(obj)
    obj.location = position
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat("-Z", "Y").to_euler()


def configure_scene(scene, job: dict, options):
    scene.render.engine = options.engine
    if options.engine == "CYCLES":
        scene.cycles.samples = options.samples
        scene.cycles.device = "CPU"
        scene.cycles.use_denoising = True
        scene.cycles.seed = 16
        scene.cycles.use_animated_seed = False
    elif hasattr(scene, "eevee") and hasattr(scene.eevee, "taa_render_samples"):
        scene.eevee.taa_render_samples = options.samples
    scene.render.resolution_x, scene.render.resolution_y = job["resolution"]
    scene.render.resolution_percentage = 100
    scene.render.pixel_aspect_x = scene.render.pixel_aspect_y = 1
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.color_depth = "8"
    scene.render.image_settings.compression = 30
    scene.render.film_transparent = False
    scene.render.use_file_extension = True
    scene.render.use_compositing = False
    scene.render.use_sequencer = False
    scene.render.fps = 30
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = -.15
    scene.view_settings.gamma = 1
    scene.world = bpy.data.worlds.new("WORLD_V6_Art")
    scene.world.use_nodes = True
    background = scene.world.node_tree.nodes.get("Background")
    background.inputs["Color"].default_value = (.65, .72, .82, 1)
    background.inputs["Strength"].default_value = .4
    light(scene, "Key", (-3.5, -4.5, 5), (0, 0, 1.5), 145, 4, (1, .88, .74))
    light(scene, "Fill", (3.5, -2.5, 3), (0, 0, 1.4), 85, 4, (.74, .85, 1))
    light(scene, "Rim", (1, 3.3, 4.2), (0, 0, 1.6), 195, 3, (1, .86, .61))


def set_camera(scene, position: tuple, target: tuple, scale: float):
    data = bpy.data.cameras.new("CAM_V6_Art")
    data.type, data.ortho_scale = "ORTHO", scale
    data.clip_start, data.clip_end = .05, 100
    obj = bpy.data.objects.new(data.name, data)
    scene.collection.objects.link(obj)
    obj.location = position
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = obj
    return obj


def evaluate_bounds(meshes: list) -> dict:
    bpy.context.view_layer.update()
    graph = bpy.context.evaluated_depsgraph_get()
    minimum, maximum = [math.inf] * 3, [-math.inf] * 3
    for obj in meshes:
        evaluated = obj.evaluated_get(graph)
        mesh = evaluated.to_mesh()
        try:
            for vertex in mesh.vertices:
                point = evaluated.matrix_world @ vertex.co
                for index in range(3):
                    minimum[index] = min(minimum[index], point[index])
                    maximum[index] = max(maximum[index], point[index])
        finally:
            evaluated.to_mesh_clear()
    if any(not math.isfinite(number) for number in minimum + maximum):
        raise RuntimeError("Actor has no finite evaluated mesh bounds")
    return {axis: [minimum[index], maximum[index]] for index, axis in enumerate("xyz")}


def choose_idle(objects: list, actions: list, phase: float, action_name: str = "Idle") -> float:
    """Sample one named source action at a normalized point without changing its curves."""
    frame = None
    action_pattern = re.compile(rf"^{re.escape(action_name)}(?:$|[._ /])", re.IGNORECASE)
    for obj in objects:
        animation = obj.animation_data
        if not animation:
            continue
        tracks = list(animation.nla_tracks)
        matches = [track for track in tracks if action_pattern.match(track.name)]
        animation.action = None
        for track in tracks:
            track.mute = True
            track.is_solo = False
        if matches:
            animation.use_nla = True
            matches[0].mute = False
            strip = matches[0].strips[0]
            strip.influence = 1.0
            if obj.type == "ARMATURE":
                frame = strip.frame_start + phase * (strip.frame_end - strip.frame_start)
        elif obj.type == "ARMATURE":
            action = next((item for item in actions
                           if action_pattern.match(item.name)), None)
            if action is None:
                raise RuntimeError(f"{obj.name}: {action_name} action was not imported")
            animation.action = action
            slots = list(getattr(action, "slots", []))
            if slots and hasattr(animation, "action_slot"):
                animation.action_slot = slots[0]
            start, end = action.frame_range
            frame = start + phase * (end - start)
    if frame is None:
        raise RuntimeError("No animated armature found; refusing to render a mannequin rest pose")
    return frame


def warm_face_materials(actor: dict) -> list:
    """Add a modest peach-grade to face atlases while retaining source UV textures."""
    changed = []
    for mesh in actor["meshes"]:
        for material in mesh.data.materials:
            if not material or "FaceSkin" not in material.name or not material.use_nodes:
                continue
            principled = next((node for node in material.node_tree.nodes
                               if node.type == "BSDF_PRINCIPLED"), None)
            if principled is None:
                continue
            base = principled.inputs.get("Base Color")
            links = list(base.links) if base else []
            if not links:
                continue
            color_source = links[0].from_socket
            for link in links:
                material.node_tree.links.remove(link)
            nodes, shader_links = material.node_tree.nodes, material.node_tree.links
            hue = nodes.new("ShaderNodeHueSaturation")
            hue.name = "V6_Keyart_WarmFace"
            hue.label = "warm face grade; source texture preserved"
            hue.inputs["Saturation"].default_value = 1.12
            hue.inputs["Value"].default_value = 1.08
            shader_links.new(color_source, hue.inputs["Color"])
            tint = nodes.new("ShaderNodeMixRGB")
            tint.blend_type = "MULTIPLY"
            tint.name = "V6_Keyart_PeachTint"
            tint.label = "subtle peach warmth"
            tint.inputs[0].default_value = .48
            tint.inputs[2].default_value = (1.22, .90, .80, 1)
            shader_links.new(hue.outputs["Color"], tint.inputs[1])
            shader_links.new(tint.outputs["Color"], base)
            changed.append(material.name)
    return sorted(set(changed))


def pose_commander_hand_on_hilt(actor: dict):
    """Bend the existing right arm toward a waist-height sword grip."""
    rig = actor["rig"]
    mapping = rig.get("humanoidBones", "{}")
    mapping = json.loads(mapping) if isinstance(mapping, str) else dict(mapping)
    upper = rig.pose.bones[mapping["rightUpperArm"]]
    lower = rig.pose.bones[mapping["rightLowerArm"]]
    hand = rig.pose.bones[mapping["rightHand"]]
    hips = rig.pose.bones[mapping["hips"]]
    bpy.context.view_layer.update()
    shoulder = upper.head.copy()
    rig_units = 1 / max(rig.matrix_world.to_scale())
    target = hips.head + Vector((-.25, -.22, .09)) * rig_units
    delta = target - shoulder
    # Imported glTF bone tails are display axes, not the next joint position.
    # Solve from joint heads so rotating the upper arm moves the actual elbow.
    upper_length = (lower.head - upper.head).length
    lower_length = (hand.head - lower.head).length
    distance = min(delta.length, upper_length + lower_length - .025 * rig_units)
    direction = delta.normalized()
    outward = Vector((-.8, -.5, .03))
    outward = (outward - direction * outward.dot(direction)).normalized()
    along = (upper_length ** 2 - lower_length ** 2 + distance ** 2) / (2 * distance)
    height = math.sqrt(max(0, upper_length ** 2 - along ** 2))
    elbow = shoulder + direction * along + outward * height
    for bone, child, endpoint in ((upper, lower, elbow), (lower, hand, target)):
        bpy.context.view_layer.update()
        current = (child.head - bone.head).normalized()
        desired = (endpoint - bone.head).normalized()
        matrix = current.rotation_difference(desired).to_matrix().to_4x4() @ bone.matrix
        matrix.translation = bone.head.copy()
        bone.matrix = matrix
    bpy.context.view_layer.update()
    error = (rig.matrix_world.to_3x3() @ (hand.head - target)).length
    if error > .025:
        raise RuntimeError(f"Commander wrist missed pose target by {error:.3f}m")
    actor["audit"]["rightArmPose"] = {
        "method": "two-joint solve on original rig",
        "wristTargetErrorMeters": round(error, 5),
    }


def import_actor(scene, root: Path, actor_id: str, phase: float, action_name: str = "Idle") -> dict:
    before, before_actions = set(bpy.data.objects), set(bpy.data.actions)
    bpy.ops.import_scene.gltf(filepath=str(root / f"public/models/actors/{actor_id}.glb"),
                              import_pack_images=True)
    # Blender creates an unlinked Icosphere for custom bone shapes. Only
    # imported objects linked to this scene belong to the rendered character.
    objects = [obj for obj in scene.objects if obj not in before]
    actions = [action for action in bpy.data.actions if action not in before_actions]
    rigs = [obj for obj in objects if obj.type == "ARMATURE"]
    meshes = [obj for obj in objects if obj.type == "MESH" and obj.find_armature() in rigs]
    if len(rigs) != 1 or not meshes:
        raise RuntimeError(f"{actor_id}: expected one humanoid rig with textured meshes")
    textures = set()
    for mesh in meshes:
        if not mesh.data.uv_layers:
            raise RuntimeError(f"{mesh.name}: imported source UVs are missing")
        for material in mesh.data.materials:
            if material and material.use_nodes:
                textures.update(node.image for node in material.node_tree.nodes
                                if node.type == "TEX_IMAGE" and node.image)
    # Packed glTF images are decoded lazily in Blender 5.3 background mode:
    # has_data can remain False until the pixel buffer is first requested.
    # Reading pixels forces the normal decoder without changing the image,
    # material graph, or source GLB. Validate the decoded buffer afterwards.
    texture_audit = []
    for image in textures:
        pixel_count = len(image.pixels)
        width, height = image.size
        if (not image.has_data or min(width, height) < 16
                or pixel_count != width * height * image.channels):
            raise RuntimeError(
                f"{actor_id}: embedded texture {image.name!r} failed to decode "
                f"({width}x{height}, channels={image.channels}, values={pixel_count})"
            )
        texture_audit.append({
            "name": image.name, "resolution": [width, height],
            "channels": image.channels, "decodedValues": pixel_count,
            "packedBytes": image.packed_file.size if image.packed_file else 0,
        })
    if not textures:
        raise RuntimeError(f"{actor_id}: embedded source textures did not load")
    # Do not modify imported vertices, UVs, skin weights, or shader graphs.
    frame = choose_idle(objects, actions, phase, action_name)
    scene.frame_set(math.floor(frame), subframe=frame % 1)
    # Freeze this sampled pose in the temporary scene, so subsequent imported
    # actors may sample a different Idle phase without moving earlier actors.
    bpy.context.view_layer.update()
    graph = bpy.context.evaluated_depsgraph_get()
    transforms = {obj: obj.evaluated_get(graph).matrix_basis.copy() for obj in objects}
    bone_transforms = {
        bone.name: bone.matrix_basis.copy()
        for bone in rigs[0].evaluated_get(graph).pose.bones
    }
    for obj in objects:
        if obj.animation_data:
            obj.animation_data_clear()
        obj.matrix_basis = transforms[obj]
    for name, matrix in bone_transforms.items():
        rigs[0].pose.bones[name].matrix_basis = matrix
    parent = bpy.data.objects.new("ROOT_V6_Art_" + actor_id, None)
    scene.collection.objects.link(parent)
    for obj in objects:
        if obj.parent not in objects:
            matrix = obj.matrix_world.copy()
            obj.parent = parent
            obj.matrix_world = matrix
    bounds = evaluate_bounds(meshes)
    height = bounds["z"][1] - bounds["z"][0]
    if not 1.35 < height < 2.4:
        raise RuntimeError(f"{actor_id}: unexpected high-model height {height:.3f}m")
    parent.location = (-(sum(bounds["x"]) / 2), -(sum(bounds["y"]) / 2), -bounds["z"][0])
    bpy.context.view_layer.update()
    rig = rigs[0]
    mapping = rig.get("humanoidBones", "{}")
    mapping = json.loads(mapping) if isinstance(mapping, str) else dict(mapping)
    head = rig.pose.bones.get(mapping.get("head", "J_Bip_C_Head"))
    if head is None:
        raise RuntimeError(f"{actor_id}: head bone missing")
    log(f"verify_bounds {actor_id}: {json.dumps(evaluate_bounds(meshes))}")
    return {
        "id": actor_id, "root": parent, "rig": rig, "meshes": meshes, "head": head,
        "audit": {"actor": actor_id, "action": action_name, "sampledFrame": frame, "heightMeters": height,
                  "meshCount": len(meshes), "uvPreserved": True,
                  "textures": texture_audit},
    }


def head_position(actor: dict):
    return actor["rig"].matrix_world @ (actor["head"].matrix.translation + Vector((0, 0, .1)))


def check_head_frame(scene, actor: dict, x_range=(.12, .88)) -> list:
    bpy.context.view_layer.update()
    point = world_to_camera_view(scene, scene.camera, head_position(actor))
    if not x_range[0] < point.x < x_range[1] or not .25 < point.y < .96 or point.z <= 0:
        raise RuntimeError(f"{actor['id']}: head is outside the safe frame: {tuple(point)}")
    return [float(point.x), float(point.y), float(point.z)]


def portrait_scene(scene, root: Path, job: dict) -> dict:
    actor = import_actor(scene, root, job["actor"], job["phase"])
    actor["root"].rotation_euler.z = math.radians(job["yaw"])
    bounds = evaluate_bounds(actor["meshes"])
    actor["root"].location.x -= sum(bounds["x"]) / 2
    actor["root"].location.y -= sum(bounds["y"]) / 2
    bounds = evaluate_bounds(actor["meshes"])
    height = bounds["z"][1]
    bottom, top = height * .46, height + .105
    center = (bottom + top) / 2
    set_camera(scene, (0, -6, center), (0, 0, center), top - bottom)
    # glTF +Z forward maps to -Y in Blender; every prop stays behind the actor.
    backdrop(scene, job["colors"], bounds["y"][1] + 1.0, (bottom - .25, top + .25))
    disc(scene, "BG_V6_Art_PortraitRing", 0, bounds["y"][1] + .55, height - .28,
         .42, "#d3bb86", ring=True)
    actor["audit"]["bounds"] = bounds
    actor["audit"]["headInFrame"] = check_head_frame(scene, actor)
    actor["audit"]["backdropClearanceMeters"] = 1
    return {"actors": [actor["audit"]], "cameraScale": top - bottom}


def ridge(scene, name: str, points: list, y: float, color: str):
    vertices = [(x, y, z) for x, z in points]
    vertices.extend([(points[-1][0], y, -2), (points[0][0], y, -2)])
    return make_mesh(scene, name, vertices, [tuple(range(len(vertices)))],
                     emission_material("MAT_" + name, color))


def polygon(scene, name: str, points: list, y: float, color: str):
    vertices = [(x, y, z) for x, z in points]
    return make_mesh(scene, name, vertices, [tuple(range(len(vertices)))],
                     emission_material("MAT_" + name, color))


def ellipse(scene, name: str, center: tuple, radii: tuple, y: float, color: str, segments=32):
    x, z = center
    rx, rz = radii
    points = [(x + math.cos(index * math.tau / segments) * rx,
               z + math.sin(index * math.tau / segments) * rz)
              for index in range(segments)]
    return polygon(scene, name, points, y, color)


def terrain_height(x: float, y: float) -> float:
    if y < 3:
        return .025 * math.sin(x * .38 + y * .24)
    return (.12 * math.sin(x * .25 + y * .31)
            + .18 * math.sin(y * .17 - x * .11)
            + .12 * math.sin(x * .47 - y * .14))


def meadow_material():
    material = bpy.data.materials.new("MAT_V6_Art_Meadow")
    material.diffuse_color = linear_color("#76a957")
    material.use_nodes = True
    nodes, links = material.node_tree.nodes, material.node_tree.links
    principled = nodes.get("Principled BSDF")
    principled.inputs["Roughness"].default_value = .88
    coordinates = nodes.new("ShaderNodeTexCoord")
    noise = nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = .22
    noise.inputs["Detail"].default_value = 1.3
    ramp = nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = .18
    ramp.color_ramp.elements[0].color = linear_color("#608c51")
    ramp.color_ramp.elements[1].position = .84
    ramp.color_ramp.elements[1].color = linear_color("#91b66b")
    middle = ramp.color_ramp.elements.new(.52)
    middle.color = linear_color("#79a35b")
    links.new(coordinates.outputs["Object"], noise.inputs["Vector"])
    links.new(noise.outputs["Fac"], ramp.inputs[0])
    links.new(ramp.outputs["Color"], principled.inputs["Base Color"])
    return material


def meadow(scene):
    x_steps, y_steps = 40, 36
    x_min, x_max, y_min, y_max = -30, 30, -12, 42
    vertices, faces = [], []
    for row in range(y_steps + 1):
        y = y_min + (y_max - y_min) * row / y_steps
        for column in range(x_steps + 1):
            x = x_min + (x_max - x_min) * column / x_steps
            vertices.append((x, y, terrain_height(x, y)))
    stride = x_steps + 1
    for row in range(y_steps):
        for column in range(x_steps):
            start = row * stride + column
            faces.append((start, start + 1, start + 1 + stride, start + stride))
    terrain = make_mesh(scene, "BG_V6_Art_RollingMeadow", vertices, faces, meadow_material())
    for face in terrain.data.polygons:
        face.use_smooth = True
    return terrain


def add_cloud_cluster(scene, name: str, x: float, y: float, z: float, scale: float):
    # Connection map: adjacent cloud puffs overlap on X/Y/Z by at least 5 mm.
    # Their centers share a soft base so the cloud reads as one volume.
    material = bpy.data.materials.get("MAT_V6_Art_Cloud")
    if material is None:
        material = bpy.data.materials.new("MAT_V6_Art_Cloud")
        material.use_nodes = True
        principled = material.node_tree.nodes.get("Principled BSDF")
        principled.inputs["Base Color"].default_value = linear_color("#fffaf0")
        principled.inputs["Roughness"].default_value = .95
        principled.inputs["Emission Color"].default_value = linear_color("#dcecf6")
        principled.inputs["Emission Strength"].default_value = .12
    puffs = []
    for index, (dx, dy, dz, rx, ry, rz) in enumerate((
        (-.78, .04, .0, .75, .62, .42), (-.30, .0, .24, .82, .72, .58),
        (.38, .08, .17, .78, .66, .48), (.92, .02, -.01, .62, .55, .34),
    ), 1):
        bpy.ops.mesh.primitive_uv_sphere_add(
            segments=32, ring_count=20, radius=1,
            location=(x + dx * scale, y + dy * scale, z + dz * scale),
        )
        obj = bpy.context.active_object
        obj.name = f"{name}_Puff_{index}"
        obj.scale = (rx * scale, ry * scale, rz * scale)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        obj.data.materials.append(material)
        for face in obj.data.polygons:
            face.use_smooth = True
        bounds = evaluate_bounds([obj])
        if puffs:
            overlap = min(min(bounds[axis][1], puffs[-1][axis][1])
                          - max(bounds[axis][0], puffs[-1][axis][0]) for axis in "xyz")
            if overlap < .005:
                raise RuntimeError(f"{name}: cloud puff {index} is disconnected")
        puffs.append(bounds)


def add_area_light(scene, name: str, position: tuple, target: tuple,
                   energy: float, size: float, color: tuple):
    data = bpy.data.lights.new("LGT_V6_Keyart_" + name, "AREA")
    data.energy, data.shape, data.size, data.color = energy, "DISK", size, color
    obj = bpy.data.objects.new(data.name, data)
    scene.collection.objects.link(obj)
    obj.location = position
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat("-Z", "Y").to_euler()


def add_sun(scene):
    data = bpy.data.lights.new("LGT_V6_Keyart_GoldenSun", "SUN")
    data.energy, data.angle = 1.65, math.radians(14)
    data.color = (1.0, .79, .53)
    obj = bpy.data.objects.new(data.name, data)
    scene.collection.objects.link(obj)
    obj.location = (-7, -9, 12)
    obj.rotation_euler = Vector((1.4, 1.0, -.7)).to_track_quat("-Z", "Y").to_euler()


def perspective_camera(scene, position: tuple, target: tuple, lens: float):
    data = bpy.data.cameras.new("CAM_V6_Art_Keyart")
    data.type = "PERSP"
    data.lens = lens
    data.sensor_fit = "AUTO"
    data.sensor_width = 36
    data.clip_start, data.clip_end = .05, 180
    obj = bpy.data.objects.new(data.name, data)
    scene.collection.objects.link(obj)
    obj.location = position
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = obj
    return obj


def clone_asset(scene, source, name: str, location: tuple, scale: float, yaw: float):
    root = bpy.data.objects.new(name, None)
    root.empty_display_type = "PLAIN_AXES"
    root.location = location
    root.scale = (scale,) * 3
    root.rotation_euler.z = math.radians(yaw)
    scene.collection.objects.link(root)
    for child in source.children:
        if child.type != "MESH":
            continue
        instance = child.copy()
        instance.data = child.data
        instance.name = f"{name}_{child.name}"
        scene.collection.objects.link(instance)
        instance.parent = root
        instance.matrix_parent_inverse = Matrix.Identity(4)
        instance.location = child.location.copy()
        instance.rotation_euler = child.rotation_euler.copy()
        instance.scale = child.scale.copy()
    return root


def import_overworld_backdrop(scene, root: Path):
    before = set(scene.objects)
    bpy.ops.import_scene.gltf(filepath=str(root / "public/models/overworld/overworld.glb"))
    imported = [obj for obj in scene.objects if obj not in before]
    templates = {
        obj.get("asset_id"): obj
        for obj in imported if obj.type == "EMPTY" and obj.get("asset_id")
    }
    required = ("ivory-fortress", "storybook-city", "windmill-village",
                "tree-round", "tree-cherry", "tree-pine")
    missing = [asset_id for asset_id in required if asset_id not in templates]
    if missing:
        raise RuntimeError("Overworld backdrop assets missing: " + ", ".join(missing))
    placements = (
        ("ivory-fortress", "BG_V6_Art_IvoryFortress", (9.90, 19.5, 0), 1.22, -8),
        ("storybook-city", "BG_V6_Art_StorybookCity", (7.40, 13.6, 0), 1.00, 10),
        ("windmill-village", "BG_V6_Art_WindmillVillage", (10.30, 15.0, 0), 1.12, -12),
        ("tree-round", "BG_V6_Art_Tree_Round_L", (5.25, 7.0, 0), .65, -10),
        ("tree-pine", "BG_V6_Art_Tree_Pine_R", (7.20, 7.8, 0), .75, 12),
        ("tree-cherry", "BG_V6_Art_Tree_Cherry_Far", (10.25, 12.0, 0), .70, -5),
    )
    placed = []
    for asset_id, name, position, scale, yaw in placements:
        ground_z = terrain_height(position[0], position[1])
        placed.append(clone_asset(
            scene, templates[asset_id], name,
            (position[0], position[1], ground_z), scale, yaw,
        ))
    for obj in reversed(imported):
        if obj.name in bpy.data.objects:
            bpy.data.objects.remove(obj, do_unlink=True)
    return placed


def add_actor_local_mesh(scene, parent, name: str, vertices: list, faces: list, material):
    obj = make_mesh(scene, name, vertices, faces, material)
    obj.parent = parent
    obj.matrix_parent_inverse = Matrix.Identity(4)
    obj.location = (0, 0, 0)
    obj.rotation_euler = (0, 0, 0)
    obj.scale = (1, 1, 1)
    return obj


def cape_material():
    material = bpy.data.materials.new("MAT_V6_Keyart_CommanderCape")
    material.use_nodes = True
    principled = material.node_tree.nodes.get("Principled BSDF")
    principled.inputs["Base Color"].default_value = linear_color("#1749a3")
    principled.inputs["Roughness"].default_value = .78
    sheen = principled.inputs.get("Sheen Weight")
    if sheen:
        sheen.default_value = .28
    return material


def add_command_cape(scene, actor: dict) -> dict:
    # Connection map: the shoulder edge embeds 4 cm into the torso; the trim
    # lies 8 mm toward camera over the cape hem to prevent a visible seam.
    rows, columns = 14, 14
    vertices = []
    for row in range(rows):
        v = row / (rows - 1)
        for column in range(columns):
            u = column / (columns - 1)
            left, right = -.14 - .10 * v, .18 + .37 * v
            vertices.append((
                left + (right - left) * u,
                .25 + .12 * v + .07 * math.sin(u * math.tau * 1.3 + v) * math.sin(v * math.pi),
                1.55 - 1.07 * v + .10 * math.sin(u * math.pi) * v,
            ))
    faces = []
    for row in range(rows - 1):
        for column in range(columns - 1):
            a = row * columns + column
            faces.append((a, a + columns, a + columns + 1, a + 1))
    cloth = add_actor_local_mesh(
        scene, actor["root"], "BG_V6_Art_CommanderCape", vertices, faces, cape_material(),
    )
    for polygon in cloth.data.polygons:
        polygon.use_smooth = True
    hem = vertices[-columns:]
    trim_vertices = [(x, y - .008, z + .016) for x, y, z in hem]
    trim_vertices += [(x, y - .008, z - .016) for x, y, z in hem]
    trim_faces = [(i, i + 1, i + columns + 1, i + columns) for i in range(columns - 1)]
    gold = emission_material("MAT_V6_Keyart_CapeTrim", "#e8cb83")
    trim = add_actor_local_mesh(
        scene, actor["root"], "BG_V6_Art_CommanderCapeTrim", trim_vertices, trim_faces, gold,
    )
    bounds = evaluate_bounds([cloth, trim])
    return {"capeBounds": bounds, "silhouetteWidthMeters": round(bounds["x"][1] - bounds["x"][0], 3)}


def import_equipment_template(scene, root: Path, asset_id: str):
    before = set(scene.objects)
    bpy.ops.import_scene.gltf(filepath=str(root / "public/models/equipment/equipment_v6.glb"))
    imported = [obj for obj in scene.objects if obj not in before]
    template = next((obj for obj in imported
                     if obj.type == "EMPTY" and obj.get("asset_id") == asset_id), None)
    if template is None or not any(child.type == "MESH" for child in template.children):
        raise RuntimeError(f"Equipment asset {asset_id!r} is missing its mesh")
    return template, imported


def add_sword_to_hand(scene, root: Path, actor: dict) -> dict:
    mapping = actor["rig"].get("humanoidBones", "{}")
    mapping = json.loads(mapping) if isinstance(mapping, str) else dict(mapping)
    hand_name = mapping.get("rightHand")
    hand = actor["rig"].pose.bones.get(hand_name)
    if hand is None:
        raise RuntimeError(f"{actor['id']}: right hand bone is missing")
    bpy.context.view_layer.update()
    hand_point = actor["rig"].matrix_world @ (hand.head + (hand.tail - hand.head) * .5)
    template, imported = import_equipment_template(scene, root, "sword")
    sword_scale = .64
    handle_center = Vector(hand_point)
    # Connection map: the grip center sits at the palm, 2 cm toward the camera.
    # Imported engine +Y is Blender +Z; rotate the sword to point downward.
    sword_origin = handle_center + Vector((0, -.02, -sword_scale * .13))
    sword = clone_asset(scene, template, "PROP_V6_Keyart_CommanderSword",
                        tuple(sword_origin), sword_scale, 0)
    sword.rotation_euler = (math.pi, 0, actor["root"].rotation_euler.z)
    for obj in reversed(imported):
        if obj.name in bpy.data.objects:
            bpy.data.objects.remove(obj, do_unlink=True)
    bounds = evaluate_bounds([child for child in sword.children if child.type == "MESH"])
    return {"hand": hand_name, "handWorld": [round(value, 3) for value in hand_point],
            "swordBounds": bounds, "scale": sword_scale}


def add_foreground_flower_cluster(scene, name: str, center_x: float, center_y: float, scale: float = 1.0):
    # Every stem ends 2 cm below its flower center; petals overlap the core by 5 mm.
    base_z = terrain_height(center_x, center_y)
    stem = emission_material(f"MAT_{name}_Stem", "#39744d")
    petal_colors = ("#f1d5d0", "#fff3c4", "#e8d9f2")
    flower_audits = []
    for bloom_index, (offset_x, height, color_index) in enumerate((
        (-.20, .34, 0), (0, .48, 1), (.20, .38, 2),
    )):
        x, z = center_x + offset_x * scale, base_z
        bloom_x, bloom_z = x + .08 * scale, z + height * scale
        y = center_y - .03
        stem_points = [
            (x - .012 * scale, y, z), (x + .014 * scale, y, z),
            (bloom_x + .012 * scale, y, bloom_z), (bloom_x - .012 * scale, y, bloom_z),
        ]
        stalk = make_mesh(scene, f"{name}_Stem_{bloom_index}", stem_points, [(0, 1, 2, 3)], stem)
        blade = polygon(scene, f"{name}_Leaf_{bloom_index}", [
            (x, z + .10 * scale), (x - .09 * scale, z + .18 * scale),
            (x - .025 * scale, z + .26 * scale), (x + .03 * scale, z + .15 * scale),
        ], y - .008, "#588c54")
        flower_parts = []
        radius = .045 * scale
        for petal in range(5):
            angle = petal * math.tau / 5
            px = bloom_x + math.cos(angle) * radius * .70
            pz = bloom_z + math.sin(angle) * radius * .70
            flower_parts.append(ellipse(
                scene, f"{name}_Petal_{bloom_index}_{petal}", (px, pz),
                (radius * .68, radius), y - .022, petal_colors[color_index], segments=16,
            ))
        core = ellipse(scene, f"{name}_Core_{bloom_index}", (bloom_x, bloom_z),
                       (radius * .42, radius * .42), y - .03, "#d9aa55", segments=16)
        bounds = evaluate_bounds([stalk, blade, *flower_parts, core])
        projected = [world_to_camera_view(scene, scene.camera, Vector((px, py, pz)))
                     for px in bounds["x"] for py in bounds["y"] for pz in bounds["z"]]
        flower_audits.append({
            "bounds": bounds,
            "projectedBounds": [round(min(point.x for point in projected), 3),
                                round(max(point.x for point in projected), 3),
                                round(min(point.y for point in projected), 3),
                                round(max(point.y for point in projected), 3)],
        })
    return flower_audits


def keyart_scene(scene, root: Path) -> dict:
    backdrop(scene, ["#addff0", "#3f9bda"], 42, (-15, 8), half_width=60)
    ridge(scene, "BG_V6_Art_DistantMountainRidge", [
        (-30, -.4), (-22, .0), (-17, .65), (-12, .2), (-7, 1.15),
        (-1, .18), (5, .95), (11, .20), (16, 1.25), (21, .18), (30, .5),
    ], 39.0, "#92b5be")
    meadow(scene)
    architecture = import_overworld_backdrop(scene, root)
    add_cloud_cluster(scene, "BG_V6_Art_Cloud_Left", -.8, 29, 3.5, 1.5)
    add_cloud_cluster(scene, "BG_V6_Art_Cloud_Mid", 4.2, 31, 4.0, 1.15)
    add_cloud_cluster(scene, "BG_V6_Art_Cloud_Right", 11.7, 31, 3.8, 1.55)
    add_sun(scene)
    add_area_light(scene, "BlueFill", (1.0, -3.0, 5.2), (5.5, 2, 1.6),
                   520, 6.5, (.47, .68, 1.0))
    add_area_light(scene, "WarmRim", (8.0, 5.0, 6.0), (5.3, 1.8, 1.8),
                   650, 5.0, (1.0, .78, .47))
    add_area_light(scene, "WarmFaceFill", (4.8, -3.2, 3.2), (6.0, -.1, 1.55),
                   65, 1.8, (1.0, .78, .64))
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.view_settings.exposure = .2
    actors = []
    for spec in KEYART_CAST:
        actor = import_actor(scene, root, spec["actor"], spec["phase"], spec.get("action", "Idle"))
        if actor["id"] == "hero_ally":
            actor["audit"]["warmFaceMaterials"] = warm_face_materials(actor)
            pose_commander_hand_on_hilt(actor)
        actor["root"].scale = (spec["scale"],) * 3
        actor["root"].rotation_euler.z = math.radians(spec["yaw"])
        bounds = evaluate_bounds(actor["meshes"])
        position = spec["position"]
        position = [position[0], position[1], terrain_height(position[0], position[1])]
        actor["root"].location += Vector((
            position[0] - sum(bounds["x"]) / 2,
            position[1] - sum(bounds["y"]) / 2,
            position[2] - bounds["z"][0],
        ))
        actor["audit"]["bounds"] = evaluate_bounds(actor["meshes"])
        actors.append(actor)
    commander = next(actor for actor in actors if actor["id"] == "hero_ally")
    cape_audit = add_command_cape(scene, commander)
    sword_audit = add_sword_to_hand(scene, root, commander)
    camera_center_x = 4.90
    perspective_camera(scene, (camera_center_x, -7.5, 2.15),
                       (camera_center_x, 0, 1.20), 50)
    flower_audit = {
        "left": add_foreground_flower_cluster(scene, "BG_V6_Art_Flowers_Left", 2.90, -.50, .68),
        "right": add_foreground_flower_cluster(scene, "BG_V6_Art_Flowers_Right", 7.00, -.50, .68),
    }
    # The left 44% is reserved for menu copy. Character and architecture
    # silhouettes remain to its right, with only sky and field in the text area.
    for actor in actors:
        actor["audit"]["headInFrame"] = check_head_frame(scene, actor, (.44, .96))
        projected = []
        bounds = actor["audit"]["bounds"]
        for x in bounds["x"]:
            for y in bounds["y"]:
                for z in bounds["z"]:
                    point = world_to_camera_view(scene, scene.camera, Vector((x, y, z)))
                    projected.append((point.x, point.y, point.z))
        actor["audit"]["projectedBounds"] = [
            round(min(point[0] for point in projected), 4),
            round(max(point[0] for point in projected), 4),
            round(min(point[1] for point in projected), 4),
            round(max(point[1] for point in projected), 4),
        ]
        if (actor["audit"]["projectedBounds"][0] < .42
                or actor["audit"]["projectedBounds"][1] > .97
                or actor["audit"]["projectedBounds"][2] < .02
                or actor["audit"]["projectedBounds"][3] > .98):
            raise RuntimeError(f"{actor['id']}: key art actor clipped or inside title area: "
                               f"{actor['audit']['projectedBounds']}")
    clearances = []
    for index, first in enumerate(actors):
        for second in actors[index + 1:]:
            a, b = first["audit"]["bounds"], second["audit"]["bounds"]
            gaps = {axis: max(a[axis][0] - b[axis][1], b[axis][0] - a[axis][1]) for axis in "xyz"}
            separation = max(gaps.values())
            if separation < .015:
                raise RuntimeError(f"Cast bounds intersect: {first['id']}/{second['id']}; adjust KEYART_CAST")
            clearances.append({"actors": [first["id"], second["id"]], "minimumGapMeters": separation})
    scenery_bounds = {}
    for asset in architecture:
        bounds = evaluate_bounds([obj for obj in asset.children if obj.type == "MESH"])
        projected = [world_to_camera_view(scene, scene.camera, Vector((x, y, z)))
                     for x in bounds["x"] for y in bounds["y"] for z in bounds["z"]]
        frame = [min(point.x for point in projected), max(point.x for point in projected),
                 min(point.y for point in projected), max(point.y for point in projected)]
        scenery_bounds[asset.name] = {"bounds": bounds, "projectedBounds": frame}
        if "Fortress" in asset.name and (frame[0] < .44 or frame[1] > .99 or frame[3] > .97):
            raise RuntimeError(f"Fortress intrudes into frame margin: {frame}")
    return {"actors": [actor["audit"] for actor in actors], "clearances": clearances,
            "camera": {"type": "PERSPECTIVE", "lensMm": 50},
            "safeTextArea": "left 44%", "allActorsGrounded": True,
            "overworldAssets": ["ivory-fortress", "storybook-city", "windmill-village",
                                "tree-round", "tree-pine", "tree-cherry"],
            "scenery": scenery_bounds, "commanderCape": cape_audit,
            "commanderSword": sword_audit, "flowers": flower_audit,
            "distantMountainRidge": True}


def render_job(root: Path, job: dict, options) -> dict:
    if job.get("kind") != "portrait" or job not in JOBS:
        raise RuntimeError("This pipeline only renders its ten registered portraits; menu artwork is managed separately.")
    output = root / job["file"]
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_name(f".{output.stem}.{os.getpid()}.render.png")
    try:
        with temporary_scene(job["id"]) as scene:
            configure_scene(scene, job, options)
            audit = portrait_scene(scene, root, job)
            if options.save_scenes:
                review = root / f"assets_src/blender/art_scenes/{job['id']}.blend"
                review.parent.mkdir(parents=True, exist_ok=True)
                bpy.data.libraries.write(str(review), {scene}, fake_user=True, compress=True)
            scene.render.filepath = str(temporary)
            result = bpy.ops.render.render(write_still=True, scene=scene.name)
            if "FINISHED" not in result:
                raise RuntimeError(f"{job['id']}: render cancelled: {result}")
            image = png_info(temporary, job["resolution"])
            os.replace(temporary, output)
            return {**image, "audit": audit, "blender": bpy.app.version_string}
    finally:
        temporary.unlink(missing_ok=True)


def parse_options():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--root", help="Project root; normally detected from this script")
    parser.add_argument("--only", help="Comma-separated image IDs (see --list)")
    category = parser.add_mutually_exclusive_group()
    category.add_argument("--portraits-only", action="store_true")
    category.add_argument("--keyart-only", action="store_true",
                          help="Retired: menu artwork is managed by scripts/build-menu-illustration.*")
    parser.add_argument("--limit", type=int, help="Maximum number of unfinished images rendered in this batch")
    parser.add_argument("--force", action="store_true", help="Re-render selected images even when current")
    parser.add_argument("--samples", type=int, default=48, help="Render samples; default 48 (Cycles uses CPU denoising)")
    # Blender 5.3 reports Eevee as BLENDER_EEVEE; newer versions may expose
    # BLENDER_EEVEE_NEXT. Keep both names usable, then validate against the
    # current build's RNA enum before creating a scene.
    parser.add_argument(
        "--engine",
        choices=("AUTO", "CYCLES", "BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"),
        default="AUTO",
        help="Render engine; AUTO prefers the Eevee identifier supported by this Blender",
    )
    parser.add_argument("--save-scenes", action="store_true", help="Write standalone .blend files for manual camera review")
    parser.add_argument("--no-manifests", action="store_true", help="Render previews without publishing asset manifests")
    parser.add_argument("--check", action="store_true", help="Validate local inputs and report progress without rendering or writing")
    parser.add_argument("--list", action="store_true", help="Print image IDs and destinations without writing")
    if "--" in sys.argv:
        argv = sys.argv[sys.argv.index("--") + 1:]
    else:
        argv = TEXT_EDITOR_ARGS if bpy is not None else sys.argv[1:]
    options = parser.parse_args(argv)
    if options.samples < 1 or (options.limit is not None and options.limit < 1):
        parser.error("--samples and --limit must be positive")
    if options.keyart_only:
        parser.error("Menu artwork is managed by scripts/build-menu-illustration.*; this pipeline only renders portraits.")
    return options


def resolve_engine(requested: str) -> str:
    """Resolve the requested engine to an identifier supported by this Blender."""
    if bpy is None:
        return requested
    engine_property = bpy.types.RenderSettings.bl_rna.properties.get("engine")
    available = {item.identifier for item in engine_property.enum_items} if engine_property else set()
    if requested == "AUTO":
        selected = next((engine for engine in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT", "CYCLES")
                         if engine in available), None)
        if selected:
            log(f"Selected available render engine {selected}")
            return selected
    if requested in available:
        return requested
    eevee_ids = ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT")
    if requested in eevee_ids:
        alternate = next((engine for engine in eevee_ids if engine in available), None)
        if alternate:
            log(f"Resolved {requested} to Blender-supported {alternate}")
            return alternate
    raise RuntimeError(
        f"Render engine {requested!r} is unavailable in Blender {bpy.app.version_string}; "
        f"available engines: {', '.join(sorted(available)) or '(unknown)'}"
    )


def main():
    options = parse_options()
    options.engine = resolve_engine(options.engine)
    if options.list:
        for job in JOBS:
            log(f"{job['id']:14} {job['resolution'][0]}x{job['resolution'][1]}  {job['file']}")
        return
    root = find_root(options.root)
    sources = inspect_sources(root)
    script = Path(__file__).resolve()
    rendering_hash = portrait_render_code_hash(script)
    signatures = {job["id"]: signature(job, options, sources, rendering_hash) for job in JOBS}
    progress_path = root / "assets_src/blender/v6_art_progress.json"
    progress = read_json(progress_path, {"version": 1, "images": {}})
    records = progress.setdefault("images", {})
    if not isinstance(records, dict):
        raise RuntimeError(f"{progress_path}: images must be a JSON object")
    migrated = migrate_legacy_signatures(root, records, signatures, options, sources, rendering_hash)
    selected = JOBS
    if options.only:
        wanted = {part.strip() for part in options.only.split(",") if part.strip()}
        unknown = wanted - {job["id"] for job in JOBS}
        if unknown:
            raise RuntimeError("Unknown image IDs: " + ", ".join(sorted(unknown)))
        selected = [job for job in selected if job["id"] in wanted]
    if options.portraits_only:
        selected = [job for job in selected if job["kind"] == "portrait"]
    if not selected:
        raise RuntimeError("No images selected")
    pending = []
    for job in selected:
        ready = completed(root, job, records, signatures[job["id"]])
        log(f"{job['id']}: {'current' if ready else 'pending'}")
        if options.force or not ready:
            pending.append(job)
    if options.check:
        log(f"Validated six textured, skinned high-detail GLBs. {len(pending)}/{len(selected)} selected images pending.")
        return
    if bpy is None:
        raise RuntimeError("Rendering requires Blender. Use blender --background --python <this file> -- <options>.")
    if bpy.app.version < (4, 2, 0):
        raise RuntimeError("Blender 4.2 or newer is required")
    if options.limit is not None:
        pending = pending[:options.limit]
    try:
        if migrated:
            write_json(progress_path, progress)
            log(f"Migrated {len(migrated)} verified portrait cache records to rendering-code signatures.")
        for job in pending:
            previous = records.get(job["id"])
            records[job["id"]] = {
                "status": "rendering", "startedAt": timestamp(), "signature": signatures[job["id"]],
                "file": job["file"], "renderCodeSha256": rendering_hash,
            }
            write_json(progress_path, progress)
            log(f"Rendering {job['id']} → {job['file']}")
            try:
                result = render_job(root, job, options)
            except BaseException as error:
                # Preserve the record of a still-valid published image on failure.
                if previous and previous.get("status") == "complete":
                    records[job["id"]] = {**previous, "lastError": f"{type(error).__name__}: {error}"}
                else:
                    records[job["id"]].update(status="failed", error=f"{type(error).__name__}: {error}")
                write_json(progress_path, progress)
                raise
            records[job["id"]].update(result, status="complete", completedAt=timestamp())
            write_json(progress_path, progress)
            if not options.no_manifests:
                publish_manifests(root, records, signatures, sources)
            log(f"Published {job['id']} ({result['bytes']:,} bytes)")
        # Repairs missing manifests after a prior completed render, even with nothing pending.
        if not options.no_manifests:
            publish_manifests(root, records, signatures, sources)
    finally:
        log("Temporary scenes cleaned; user's original scene is retained.")
    remaining = sum(not completed(root, job, records, signatures[job["id"]]) for job in JOBS)
    log(f"Batch finished. {remaining} of {len(JOBS)} images remain; rerun the same command to resume.")


if __name__ == "__main__":
    main()
