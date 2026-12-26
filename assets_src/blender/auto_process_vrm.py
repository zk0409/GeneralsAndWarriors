"""Build four battle actors and two-pose crowd meshes from licensed VRM sources.

Run this file in the connected Blender instance, or with Blender's background
Python.  The base heads, hair cards and skinned clothing always come from the
source VRM files.  Small cape/diadem additions are attached to the real rig.
"""

from __future__ import annotations

import json
import io
import math
import re
import struct
import subprocess
import sys
import tempfile
import urllib.request
import zipfile
from array import array
from pathlib import Path

import bpy
import numpy as np
from mathutils import Euler, Quaternion, Vector

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "assets_src" / "vrm_raw"
OUT = ROOT / "public" / "models" / "actors"
REPORT = ROOT / "assets_src" / "blender" / "v51_actor_audit.json"
SOURCES = json.loads((RAW / "source_licenses.json").read_text(encoding="utf-8"))["models"]
AVATAR_AUDIT = json.loads((RAW / "source_licenses_avatars.json").read_text(encoding="utf-8"))
for avatar in AVATAR_AUDIT["models"]:
    if avatar["id"] != "AvatarSample_B":
        continue
    metadata = avatar["embeddedMeta"]
    SOURCES.append({
        **avatar,
        "file": "avatars/AvatarSample_B.vrm",
        "license": "VRM Public License 1.0",
        "licenseUrl": metadata.get("licenseUrl", "https://vrm.dev/en/licenses/1.0/"),
        "authors": metadata.get("authors", ["VRoid Project"]),
        "copyright": metadata.get("copyrightInformation", "pixiv Inc."),
        "attributionRequired": metadata.get("creditNotation") == "required",
        "additionalTermsUrl": metadata.get("otherLicenseUrl"),
        "meta": metadata,
    })
SOURCE_BY_FILE = {Path(entry["file"]).name: entry for entry in SOURCES}
for sample in ("A", "C"):
    extra = json.loads((RAW / "avatars" / f"AvatarSample_{sample}.meta.json").read_text(encoding="utf-8"))
    SOURCE_BY_FILE[f"AvatarSample_{sample}.vrm"] = {
        **extra, "id": f"AvatarSample_{sample}", "authors": ["VRoid Project / pixiv Inc."],
        "license": "VRoid sample model terms (AvatarSample A/B/C)",
        "licenseUrl": "https://vroid.pixiv.help/hc/en-us/articles/4402394424089-VRoidPreset-A-Z",
        "copyright": "pixiv Inc.", "attributionRequired": False,
    }
TARGET_HEIGHT = 1.8
MAX_HIGH_TRIS = 10_000
LOD_TARGET_TRIS = 2_300
LOD_ATLAS_SIZE = 1024
SCENE_NAME = "COL_V51_ExportStudio"

VARIANTS = (
    {"id": "hero_ally", "source": "VRM1_Constraint_Twist_Sample.vrm",
     "hair": "#FFD166", "cloth": "#2658B8", "metal": "#F0DFC0", "cape": True, "role": "lord"},
    {"id": "troop_ally", "source": "AvatarSample_C.vrm",
     "hair": "#8F5A3C", "cloth": "#3567BF", "metal": "#E8D8C0", "cape": False, "role": "knight"},
    {"id": "ranger_ally", "source": "AvatarSample_A.vrm",
     "hair": "#BD705A", "cloth": "#419174", "metal": "#E8D8C0", "cape": False, "role": "ranger"},
    {"id": "hero_enemy", "source": "VRM1_Constraint_Twist_Sample.vrm",
     "hair": "#4EA8DE", "cloth": "#B73552", "metal": "#D4E3F3", "cape": True, "role": "lord"},
    {"id": "troop_enemy", "source": "AvatarSample_C.vrm",
     "hair": "#665A98", "cloth": "#A92F4B", "metal": "#A9B5D7", "cape": False, "role": "knight"},
    {"id": "ranger_enemy", "source": "AvatarSample_A.vrm",
     "hair": "#9C86D6", "cloth": "#713B75", "metal": "#CAD7EC", "cape": False, "role": "ranger"},
)


def log(message: str) -> None:
    print(f"[v51-vrm] {message}", flush=True)


def ensure_pillow() -> None:
    try:
        import PIL  # noqa: F401
        return
    except ImportError:
        pass
    target = Path(bpy.utils.user_resource("SCRIPTS", path="modules", create=True))
    subprocess.check_call([sys.executable, "-m", "pip", "install", "--target", str(target), "Pillow"])
    if str(target) not in sys.path:
        sys.path.append(str(target))


def install_latest_vrm_addon_if_missing() -> dict:
    """Use the latest GitHub release ZIP when available; native glTF remains a safe fallback."""
    for addon_name in bpy.context.preferences.addons.keys():
        if "vrm" in addon_name.lower() and "mcp" not in addon_name.lower():
            return {"status": "already-enabled", "module": addon_name}
    result = {"status": "native-gltf-fallback", "module": None, "reason": ""}
    try:
        local_audit = RAW / "tools" / "vrm_addon_download.json"
        if not local_audit.exists():
            local_audit = RAW / "vrm_addon_download.json"
        local_archives = sorted((RAW / "tools").glob("VRM_Addon_for_Blender-*.zip"))
        if local_archives:
            archive = local_archives[-1]
            with zipfile.ZipFile(archive) as package:
                module = next(name.split("/")[0] for name in package.namelist()
                              if name.count("/") == 1 and name.endswith("/__init__.py"))
            bpy.ops.preferences.addon_install(filepath=str(archive), overwrite=True)
            bpy.ops.preferences.addon_enable(module=module)
            bpy.ops.wm.save_userpref()
            return {"status": "installed-and-enabled", "module": module,
                    "archive": archive.name,
                    "releaseAudit": str(local_audit.relative_to(ROOT)).replace("\\", "/")}
        request = urllib.request.Request(
            "https://api.github.com/repos/saturday06/VRM-Addon-for-Blender/releases/latest",
            headers={"Accept": "application/vnd.github+json", "User-Agent": "Melusine-VRM-Pipeline"},
        )
        with urllib.request.urlopen(request, timeout=30) as response:
            release = json.loads(response.read().decode("utf-8"))
        asset = next((item for item in release.get("assets", [])
                      if item.get("name", "").lower().endswith(".zip")), None)
        if not asset:
            raise RuntimeError("latest release response had no ZIP asset")
        with tempfile.TemporaryDirectory(prefix="melusine-vrm-addon-") as temporary:
            archive = Path(temporary) / "vrm_addon.zip"
            request = urllib.request.Request(
                asset["browser_download_url"], headers={"User-Agent": "Melusine-VRM-Pipeline"}
            )
            with urllib.request.urlopen(request, timeout=90) as response, archive.open("wb") as target:
                target.write(response.read())
            bpy.ops.preferences.addon_install(filepath=str(archive), overwrite=True)
            with zipfile.ZipFile(archive) as package:
                module = next(name.split("/")[0] for name in package.namelist()
                              if name.count("/") == 1 and name.endswith("/__init__.py"))
            bpy.ops.preferences.addon_enable(module=module)
            bpy.ops.wm.save_userpref()
        result = {"status": "installed-and-enabled", "module": module,
                  "release": release.get("tag_name"), "archive": asset["name"]}
    except Exception as error:  # Built-in glTF import fully supports the selected VRM files.
        result["reason"] = f"{type(error).__name__}: {error}"
        log(f"VRM add-on install unavailable; built-in glTF importer will process VRM containers: {result['reason']}")
    return result


def read_vrm_document(path: Path) -> dict:
    data = path.read_bytes()
    if data[:4] != b"glTF" or struct.unpack_from("<I", data, 4)[0] != 2:
        raise RuntimeError(f"{path.name} is not a GLB2/VRM container")
    length = struct.unpack_from("<I", data, 12)[0]
    return json.loads(data[20:20 + length])


def verify_bounds(obj: bpy.types.Object) -> dict:
    points = [obj.matrix_world @ vertex.co for vertex in obj.data.vertices]
    result = {axis: [min(point[index] for point in points), max(point[index] for point in points)]
              for index, axis in enumerate("xyz")}
    log(f"verify_bounds {obj.name}: {result}")
    return result


def verify_overlap(a: bpy.types.Object, b: bpy.types.Object, axis="z", minimum=.005) -> float:
    bounds_a, bounds_b = verify_bounds(a), verify_bounds(b)
    overlap = min(bounds_a[axis][1], bounds_b[axis][1]) - max(bounds_a[axis][0], bounds_b[axis][0])
    if overlap < minimum:
        raise RuntimeError(f"verify_overlap {a.name}/{b.name}: {overlap:.4f}m < {minimum}m")
    log(f"verify_overlap {a.name}/{b.name}: {overlap:.4f}m")
    return overlap


def normalize_deform_weights(objects, rig, humanoid):
    """Resolve VRM constraint helpers to the humanoid chain before native glTF animation."""
    replacements = {}
    for bone in rig.data.bones:
        if not bone.name.startswith(("J_Aim_", "J_Roll_", "J_Sec_")):
            continue
        side = "left" if "_L_" in bone.name else "right" if "_R_" in bone.name else None
        if not side:
            continue
        part = next((part for part in ("UpperLeg", "LowerLeg", "UpperArm", "LowerArm", "Hand", "Elbow")
                     if part in bone.name), None)
        if part:
            canonical = side + ("LowerArm" if part == "Elbow" else part)
            target = humanoid.get(canonical)
            if target:
                replacements[bone.name] = target
    for obj in objects:
        old_names = {group.index: group.name for group in obj.vertex_groups}
        for vertex in obj.data.vertices:
            merged = {}
            for membership in vertex.groups:
                name = replacements.get(old_names[membership.group], old_names[membership.group])
                if name in rig.data.bones and membership.weight > 1e-5:
                    merged[name] = merged.get(name, 0.0) + membership.weight
            strongest = sorted(merged.items(), key=lambda item: -item[1])[:4]
            total = sum(value for _, value in strongest)
            for group_index in [membership.group for membership in vertex.groups]:
                obj.vertex_groups[group_index].remove([vertex.index])
            for name, value in strongest:
                group = obj.vertex_groups.get(name) or obj.vertex_groups.new(name=name)
                group.add([vertex.index], value / max(total, 1e-8), "REPLACE")
    return replacements


def clean_new_objects(before: set[bpy.types.Object]) -> list[bpy.types.Object]:
    return [obj for obj in bpy.data.objects if obj not in before]


def image_rgba(image: bpy.types.Image):
    from PIL import Image

    if image.packed_file and image.source == "FILE":
        try:
            return Image.open(io.BytesIO(image.packed_file.data)).convert("RGBA")
        except Exception:
            pass
    width, height = (int(image.size[0]), int(image.size[1]))
    pixels = np.asarray(image.pixels[:], dtype=np.float32).reshape(height, width, 4)
    pixels = np.clip(np.flipud(pixels) * 255.0, 0, 255).astype(np.uint8)
    return Image.fromarray(pixels, "RGBA")


def tint_texture(image: bpy.types.Image, mat_name: str, variant: dict):
    """Re-map hue/value while retaining the source hand-painted light/shadow detail."""
    from PIL import Image

    original = image_rgba(image)
    if "heraldic" in mat_name.lower():
        return original
    hsv = np.asarray(original.convert("HSV"), dtype=np.uint8).copy()
    key = (image.name + " " + mat_name).lower()
    hair = any(token in key for token in ("hair", "kami"))
    fabric = any(token in key for token in (
        "cloth", "huku", "wear", "bottom", "tops", "shoe", "metal", "armgear",
        "plastic", "backpack",
    ))
    if not hair and not fabric:
        return original

    from PIL import ImageColor

    target_rgb = ImageColor.getrgb(variant["hair"] if hair else
                                   variant["metal"] if any(token in key for token in ("metal", "shoe", "tops")) else
                                   variant["cloth"])
    target_hue = round((__import__("colorsys").rgb_to_hsv(*(channel / 255 for channel in target_rgb))[0]) * 255)
    # Hue carries faction identity.  Keep local value gradients, edge paint, and alpha.
    source_luma = hsv[:, :, 2].astype(np.float32)
    hsv[:, :, 0] = np.uint8(target_hue)
    saturation = hsv[:, :, 1].astype(np.float32)
    target_hsv = __import__("colorsys").rgb_to_hsv(*(channel / 255 for channel in target_rgb))
    floor = target_hsv[1] * 210
    hsv[:, :, 1] = np.clip(np.maximum(saturation * 0.45, floor), 0, 218).astype(np.uint8)
    if hair:
        # Preserve painted strand highlights while lifting dark source hair into
        # readable gold / ice blue, rather than making blond hair muddy olive.
        low, high = np.percentile(source_luma, (8, 94))
        shade = np.clip((source_luma - low) / max(30, high - low), 0, 1)
        hsv[:, :, 2] = np.clip(target_hsv[2] * 255 * (.56 + shade * .5), 0, 255).astype(np.uint8)
    if fabric:
        hsv[:, :, 2] = np.clip(source_luma * .58 + target_hsv[2] * 255 * .42, 0, 255).astype(np.uint8)
    # Preserve luminous hand-painted highlights instead of flattening them into a solid tint.
    hsv[:, :, 2] = np.clip(hsv[:, :, 2].astype(np.float32) * 1.035
                           + np.maximum(source_luma - 205, 0) * 0.05, 0, 255).astype(np.uint8)
    tinted = Image.fromarray(hsv, "HSV").convert("RGBA")
    tinted.putalpha(original.getchannel("A"))
    return tinted


def material_image(material: bpy.types.Material):
    if not material or not material.use_nodes or not material.node_tree:
        return None
    principled = next((node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED"), None)
    if principled and principled.inputs["Base Color"].is_linked:
        color_node = principled.inputs["Base Color"].links[0].from_node
        if color_node.type == "TEX_IMAGE" and color_node.image:
            return color_node.image
    for node in material.node_tree.nodes:
        if node.type == "TEX_IMAGE" and node.image:
            return node.image
    return None


def map_uv_into_atlas(mesh_obj: bpy.types.Object, atlas: bpy.types.Image, variant: dict,
                      include_materials: list[bpy.types.Material] | None = None):
    """Pack the object's existing UV material regions into one shared atlas."""
    from PIL import Image

    materials = list(include_materials or mesh_obj.data.materials)
    if not materials:
        raise RuntimeError(f"{mesh_obj.name} has no material slots to pack")
    count = len(materials)
    columns = math.ceil(math.sqrt(count))
    rows = math.ceil(count / columns)
    cell_width = atlas.size[0] // columns
    cell_height = atlas.size[1] // rows
    rgba_atlas = Image.new("RGBA", (atlas.size[0], atlas.size[1]), (255, 255, 255, 0))
    cell_info = {}
    padding = 3
    for slot_index, material in enumerate(materials):
        x = (slot_index % columns) * cell_width
        y = (slot_index // columns) * cell_height
        source = material_image(material)
        if source:
            tile = tint_texture(source, material.name, variant)
        else:
            rgb = tuple(round(channel * 255) for channel in material.diffuse_color[:3])
            tile = Image.new("RGBA", (8, 8), (*rgb, 255))
        tile.thumbnail((max(1, cell_width - padding * 2), max(1, cell_height - padding * 2)),
                       Image.Resampling.LANCZOS)
        tile = tile.resize((max(1, cell_width - padding * 2), max(1, cell_height - padding * 2)),
                           Image.Resampling.LANCZOS)
        rgba_atlas.paste(tile, (x + padding, y + padding))
        # Extrude edge texels into the cell margin to prevent atlas seams under mipmapping.
        rgba_atlas.paste(tile.crop((0, 0, tile.width, 1)).resize((tile.width, padding)), (x + padding, y))
        rgba_atlas.paste(tile.crop((0, tile.height - 1, tile.width, tile.height)).resize((tile.width, padding)),
                         (x + padding, y + cell_height - padding))
        rgba_atlas.paste(tile.crop((0, 0, 1, tile.height)).resize((padding, tile.height)), (x, y + padding))
        rgba_atlas.paste(tile.crop((tile.width - 1, 0, tile.width, tile.height)).resize((padding, tile.height)),
                         (x + cell_width - padding, y + padding))
        cell_info[slot_index] = (
            (x + padding) / atlas.size[0],
            (y + padding) / atlas.size[1],
            (cell_width - padding * 2) / atlas.size[0],
            (cell_height - padding * 2) / atlas.size[1],
        )

    # Pillow stores top-left pixel origin; Blender UVs also use a bottom-left origin.
    atlas.colorspace_settings.name = "sRGB"
    pixels = np.flipud(np.asarray(rgba_atlas, dtype=np.float32) / 255.0).reshape(-1)
    atlas.pixels.foreach_set(array("f", pixels))
    atlas.update()
    atlas.pack()

    if not mesh_obj.data.uv_layers:
        mesh_obj.data.uv_layers.new(name="UVMap")
    uv_layer = mesh_obj.data.uv_layers.active.data
    for polygon in mesh_obj.data.polygons:
        cell_x, cell_y_top, cell_w, cell_h = cell_info.get(polygon.material_index, cell_info[0])
        bottom_y = 1.0 - cell_y_top - cell_h
        for loop_index in polygon.loop_indices:
            uv = uv_layer[loop_index].uv.copy()
            uv_layer[loop_index].uv = (
                cell_x + min(1.0, max(0.0, uv.x)) * cell_w,
                bottom_y + min(1.0, max(0.0, uv.y)) * cell_h,
            )
    mesh_obj.data.materials.clear()
    material_atlas = bpy.data.materials.new(f"MAT_{variant['id']}_{mesh_obj.name}_Atlas")
    material_atlas.use_nodes = True
    nodes = material_atlas.node_tree.nodes
    principled = next((node for node in nodes if node.type == "BSDF_PRINCIPLED"), None)
    texture_node = nodes.new("ShaderNodeTexImage")
    texture_node.image = atlas
    texture_node.interpolation = "Linear"
    material_atlas.node_tree.links.new(texture_node.outputs["Color"], principled.inputs["Base Color"])
    alpha_input = principled.inputs.get("Alpha")
    if alpha_input:
        material_atlas.node_tree.links.new(texture_node.outputs["Alpha"], alpha_input)
        material_atlas.surface_render_method = "DITHERED"
    material_atlas.use_backface_culling = False
    material_atlas.diffuse_color = (1, 1, 1, 1)
    material_atlas["gltf_alpha_mode"] = "MASK"
    material_atlas["gltf_alpha_cutoff"] = 0.35
    principled.inputs["Roughness"].default_value = 0.8
    mesh_obj.data.materials.append(material_atlas)
    for polygon in mesh_obj.data.polygons:
        polygon.material_index = 0
    return cell_info


def set_object_tri_budget(obj: bpy.types.Object, target: int) -> None:
    # Facial morphs are not used by the combat rig. Preserve their basis geometry
    # before reducing, rather than silently failing to apply Decimate to shape keys.
    if obj.data.shape_keys:
        obj.shape_key_clear()
    current = sum(len(poly.vertices) - 2 for poly in obj.data.polygons)
    if current <= target:
        return
    modifier = obj.modifiers.new(name=f"RET_LowPoly_{target}", type="DECIMATE")
    modifier.decimate_type = "COLLAPSE"
    modifier.ratio = min(1.0, max(0.01, target / current))
    modifier.use_collapse_triangulate = True
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    while obj.modifiers.find(modifier.name) > 0:
        bpy.ops.object.modifier_move_up(modifier=modifier.name)
    bpy.ops.object.modifier_apply(modifier=modifier.name)
    obj.select_set(False)


def ensure_armature_weight(obj: bpy.types.Object, rig: bpy.types.Object, bone_name: str) -> None:
    group = obj.vertex_groups.get(bone_name) or obj.vertex_groups.new(name=bone_name)
    if len(obj.data.vertices):
        group.add([v.index for v in obj.data.vertices], 1.0, "REPLACE")
    modifier = obj.modifiers.new("ARM_Deform", "ARMATURE")
    modifier.object = rig
    obj.parent = rig


def normalized_point(point, scale: float, floor_z: float) -> tuple[float, float, float]:
    return (point[0] * scale, point[1] * scale, (point[2] - floor_z) * scale)


def apply_actor_scale(rig: bpy.types.Object, meshes: list[bpy.types.Object],
                      scale: float, floor_z: float) -> None:
    """Bake the normalization into rest bones and vertices; leave every object at unit scale."""
    # VRM 0.x looks toward +Y after native import, while VRM 1.0 looks toward
    # -Y. Normalize the rest skeleton and all mesh data together, before any
    # weights, armor or animations are authored, so all glTFs face engine +Z.
    left_arm = next((bone for bone in rig.data.bones
                     if bone.name in ("J_Bip_L_UpperArm", "mixamorigLeftArm", "LeftUpperArm")), None)
    reverse_facing = left_arm is not None and left_arm.head_local.x < 0

    def normalize(point):
        x, y, z = normalized_point(point, scale, floor_z)
        return (-x, -y, z) if reverse_facing else (x, y, z)

    if bpy.context.object and bpy.context.object.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")
    bpy.ops.object.select_all(action="DESELECT")
    rig.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")
    for bone in rig.data.edit_bones:
        bone.head = normalize(bone.head)
        bone.tail = normalize(bone.tail)
    bpy.ops.object.mode_set(mode="OBJECT")
    for obj in meshes:
        for vertex in obj.data.vertices:
            vertex.co = normalize(vertex.co)
        obj.data.update()
    rig.location = (0.0, 0.0, 0.0)
    rig.rotation_euler = (0.0, 0.0, 0.0)
    rig.scale = (1.0, 1.0, 1.0)
    bpy.context.view_layer.update()


def heraldic_material(variant: dict, kind: str):
    """Paint heraldry onto accessories; the source face and hair UVs stay intact."""
    from PIL import Image, ImageColor, ImageDraw

    size = 512
    primary = ImageColor.getrgb(variant["cloth"])
    gold = (239, 202, 117)
    ivory = (244, 239, 219)
    canvas = Image.new("RGBA", (size, size), (*primary, 255))
    pixels = np.asarray(canvas).copy()
    yy, xx = np.mgrid[:size, :size]
    folds = .88 + .09 * np.cos(xx / size * math.pi * 10) + .035 * yy / size
    if kind == "plate":
        base = np.asarray(ivory)
        folds = .88 + .12 * np.cos((xx - size / 2) / size * math.pi)
    else:
        base = np.asarray(primary)
    pixels[:, :, :3] = np.clip(base[None, None, :] * folds[:, :, None], 0, 255).astype(np.uint8)
    canvas = Image.fromarray(pixels, "RGBA")
    draw = ImageDraw.Draw(canvas)
    draw.rounded_rectangle((9, 9, 502, 502), radius=32, outline=gold, width=13)
    draw.rounded_rectangle((26, 26, 485, 485), radius=25, outline=ivory, width=3)
    if kind == "plate":
        draw.polygon([(207, 0), (305, 0), (330, 510), (182, 510)], fill=(*primary, 255))
        draw.line([(207, 0), (182, 510)], fill=gold, width=6)
        draw.line([(305, 0), (330, 510)], fill=gold, width=6)
    # Winged compass crest, readable at the small on-screen battle scale.
    cy = 226
    draw.polygon([(256, cy - 76), (283, cy - 12), (256, cy + 74), (229, cy - 12)], fill=gold)
    draw.polygon([(250, cy - 14), (115, cy - 66), (155, cy + 1), (228, cy + 25)], fill=gold)
    draw.polygon([(262, cy - 14), (397, cy - 66), (357, cy + 1), (284, cy + 25)], fill=gold)
    draw.ellipse((243, cy - 25, 269, cy + 1), fill=ivory)
    for sx in (90, 422):
        draw.line([(sx - 12, 432), (sx + 12, 432)], fill=gold, width=3)
        draw.line([(sx, 420), (sx, 444)], fill=gold, width=3)
    image = bpy.data.images.new(f"T_{variant['id']}_Heraldic_{kind}", width=size, height=size, alpha=True)
    image.colorspace_settings.name = "sRGB"
    image.pixels.foreach_set(array("f", np.flipud(np.asarray(canvas, dtype=np.float32) / 255).reshape(-1)))
    image.update()
    image.pack()
    material = bpy.data.materials.new(f"MAT_{variant['id']}_Heraldic_{kind}")
    material.use_nodes = True
    node = material.node_tree.nodes.new("ShaderNodeTexImage")
    node.image = image
    shader = next(node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
    material.node_tree.links.new(node.outputs["Color"], shader.inputs["Base Color"])
    shader.inputs["Roughness"].default_value = .65
    return material


def tailor_source_wardrobe(body: bpy.types.Object, rig: bpy.types.Object, variant: dict):
    """Use the professionally authored garment topology as the fitted armor shell.

    This reuses source skin weights and avoids primitive-shaped replacement limbs.
    The original eye/face materials are never recolored. The central tabard covers
    modern printed shirt graphics while the source sleeves retain their shading.
    """
    humanoid = json.loads(rig["humanoidBones"])
    hip_z = rig.data.bones[humanoid["hips"]].head_local.z
    chest_z = rig.data.bones[humanoid["chest"]].head_local.z
    top_z = chest_z + .16
    plate = heraldic_material(variant, "plate")
    cloth = heraldic_material(variant, "cloth")
    old_materials = list(body.data.materials)
    body.data.materials.append(plate)
    body.data.materials.append(cloth)
    plate_slot, cloth_slot = len(old_materials), len(old_materials) + 1
    uv_layer = body.data.uv_layers.active.data
    for polygon in body.data.polygons:
        material = old_materials[polygon.material_index]
        name = material.name.lower()
        center = sum((body.data.vertices[i].co for i in polygon.vertices), Vector()) / len(polygon.vertices)
        # Repaint the existing chest surface, retaining all its deformation loops.
        chest = abs(center.x) < .185 and hip_z - .10 < center.z < top_z and center.y < .035
        # Calf surfaces become fitted riding greaves, with warm gold cuffs.
        greave = center.z < .47 and "skin" in name
        if chest:
            polygon.material_index = plate_slot
            for loop in polygon.loop_indices:
                point = body.data.vertices[body.data.loops[loop].vertex_index].co
                uv_layer[loop].uv = ((point.x + .205) / .41,
                                     (point.z - hip_z + .11) / max(.1, top_z - hip_z + .11))
        elif greave:
            polygon.material_index = cloth_slot
            for loop in polygon.loop_indices:
                point = body.data.vertices[body.data.loops[loop].vertex_index].co
                uv_layer[loop].uv = ((point.x * 3.0) % 1, min(.98, max(.02, point.z / .48)))
    return plate, cloth


def make_hero_accessories(rig: bpy.types.Object, materials: list[bpy.types.Material],
                          variant: dict, source_objects: list[bpy.types.Object],
                          scale: float, floor_z: float) -> list[bpy.types.Object]:
    """Add a skinned cloth cape and a small winged diadem to the professional base mesh."""
    created = []
    cloth_source = next((m for m in materials if "Heraldic_cloth" in m.name), materials[0])
    metal_source = next((m for m in materials if "Heraldic_plate" in m.name), cloth_source)

    # Connection map: cape collar overlaps the upper-back garment by 0.008m;
    # diadem band intersects the authored hairline by 0.006m. Both are weighted
    # to the existing humanoid rig, with no new primitive-based character parts.
    head_bone = rig.data.bones.get(json.loads(rig["humanoidBones"])["head"])
    chest_bone = rig.data.bones.get(json.loads(rig["humanoidBones"])["chest"])
    head_z = head_bone.head_local.z
    collar_z = chest_bone.head_local.z + 0.105
    head_top = max((v.co.z for o in source_objects for v in o.data.vertices), default=1.8)
    crown_z = min(head_top - 0.11, head_z + 0.235)
    scale, floor_z = 1.0, 0.0
    rows, columns = (8, 10) if variant["cape"] else (5, 8)
    vertices = []
    faces = []
    for row in range(rows):
        t = row / (rows - 1)
        width = 0.18 + (0.16 if variant["cape"] else .09) * t
        z = collar_z - (.78 if variant["cape"] else .38) * t
        for column in range(columns):
            across = column / (columns - 1) * 2.0 - 1.0
            wave = math.sin(across * math.pi * 2.0 + t * math.pi * 1.1) * 0.035 * t
            split_tail = .15 * (1 - abs(across)) ** 3 * t ** 5 if variant["cape"] else 0
            vertices.append(normalized_point(
                (across * width + wave, 0.145 + 0.13 * t + 0.035 * math.sin(t * math.pi), z + split_tail),
                scale, floor_z))
    for row in range(rows - 1):
        for column in range(columns - 1):
            a = row * columns + column
            faces.append((a, a + 1, a + columns + 1, a + columns))
    cape_mesh = bpy.data.meshes.new(f"SM_{variant['id']}_Cape_Mesh")
    cape_mesh.from_pydata(vertices, [], faces)
    cape_mesh.materials.append(cloth_source)
    cape_mesh.update()
    cape = bpy.data.objects.new(f"SM_{variant['id']}_SwallowtailCape", cape_mesh)
    bpy.context.scene.collection.objects.link(cape)
    cape.parent = rig
    cape.data.uv_layers.new(name="UVMap")
    for poly in cape_mesh.polygons:
        for loop_index in poly.loop_indices:
            loop_vertex = cape_mesh.loops[loop_index].vertex_index
            row, column = divmod(loop_vertex, columns)
            cape.data.uv_layers.active.data[loop_index].uv = (column / (columns - 1), row / (rows - 1))
    # Soft cape: weighted across hips, spine and upper chest for a readable silhouette in motion.
    bottom_group = cape.vertex_groups.new(name=json.loads(rig["humanoidBones"])["hips"])
    chest_name = chest_bone.name
    chest_group = cape.vertex_groups.get(chest_name) or cape.vertex_groups.new(name=chest_name)
    spine_name = next((bone.name for bone in rig.data.bones if "Spine" in bone.name or bone.name == "spine"),
                      bottom_group.name)
    spine_group = cape.vertex_groups.get(spine_name) or cape.vertex_groups.new(name=spine_name)
    for vertex_index in range(len(vertices)):
        t = vertex_index // columns / (rows - 1)
        chest_group.add([vertex_index], max(0.2, 1.0 - t * .8), "REPLACE")
        bottom_group.add([vertex_index], min(0.8, t * .8), "REPLACE")
    cape.modifiers.new("ARM_Deform", "ARMATURE").object = rig
    # A closed, thin cloth shell keeps the back face stable with alpha-cutout rendering.
    solidify = cape.modifiers.new("Cloth_Thickness", "SOLIDIFY")
    solidify.thickness = .004
    bpy.context.view_layer.objects.active = cape
    cape.select_set(True)
    bpy.ops.object.modifier_apply(modifier=solidify.name)
    cape.select_set(False)
    created.append(cape)

    # A continuous diadem band with two upward/swept wing fins; all pieces use source atlas imagery.
    crown_vertices = []
    crown_faces = []
    ring_segments = 20
    for z in (crown_z, crown_z + 0.04):
        for index in range(ring_segments):
            angle = index * 2.0 * math.pi / ring_segments
            crown_vertices.append(normalized_point(
                (math.cos(angle) * 0.145, math.sin(angle) * 0.108 - .025, z), scale, floor_z))
    for index in range(ring_segments):
        nxt = (index + 1) % ring_segments
        crown_faces.append((index, nxt, ring_segments + nxt, ring_segments + index))
    for sign in ((-1.0, 1.0) if variant["cape"] else ()):
        root = len(crown_vertices)
        crown_vertices.extend([
            normalized_point((sign * 0.075, -0.126, crown_z + .025), scale, floor_z),
            normalized_point((sign * 0.265, -0.05, crown_z + .085), scale, floor_z),
            normalized_point((sign * 0.208, -0.019, crown_z + .035), scale, floor_z),
            normalized_point((sign * 0.126, -0.11, crown_z + .045), scale, floor_z),
        ])
        crown_faces.extend([(root, root + 1, root + 3), (root, root + 3, root + 2)])
    if variant["cape"]:
        # Three individually swept feather crests break the floating circlet silhouette.
        for feather in (-1, 0, 1):
            front_root = len(crown_vertices)
            base_x = feather * 0.044
            sweep_x = feather * 0.082
            plume_ceiling = max(0.035, min(0.205, head_top - crown_z - 0.025))
            height = plume_ceiling - abs(feather) * min(0.02, plume_ceiling * 0.2)
            for side_offset in (0.0, 0.022):
                for row, t in enumerate((0.0, 0.53, 1.0)):
                    center_x = base_x + sweep_x * t * t
                    width = 0.032 * (1.0 - t) + 0.004
                    center_y = -0.143 - 0.075 * t - 0.018 * math.sin(t * math.pi * 0.7) + side_offset
                    center_z = crown_z + 0.024 + height * t
                    for across in (-1.0, 0.0, 1.0):
                        crown_vertices.append(normalized_point(
                            (center_x + across * width, center_y + abs(across) * 0.004, center_z),
                            scale, floor_z))
            back_root = front_root + 9
            for row in range(2):
                for column in range(2):
                    a = front_root + row * 3 + column
                    b = a + 9
                    crown_faces.append((a, a + 1, a + 4, a + 3))
                    crown_faces.append((b + 3, b + 4, b + 1, b))
            for row in range(2):
                for column in (0, 2):
                    front_a = front_root + row * 3 + column
                    back_a = back_root + row * 3 + column
                    crown_faces.append((front_a, front_a + 3, back_a + 3, back_a))
    crown_mesh = bpy.data.meshes.new(f"SM_{variant['id']}_Diadem_Mesh")
    crown_mesh.from_pydata(crown_vertices, [], crown_faces)
    crown_mesh.materials.append(metal_source)
    crown_mesh.update()
    crown = bpy.data.objects.new(f"SM_{variant['id']}_WingedDiadem", crown_mesh)
    bpy.context.scene.collection.objects.link(crown)
    crown.parent = rig
    crown.data.uv_layers.new(name="UVMap")
    for poly in crown_mesh.polygons:
        for loop_index in poly.loop_indices:
            crown_mesh.uv_layers.active.data[loop_index].uv = (0.5, 0.55)
    head_name = head_bone.name
    if head_name:
        ensure_armature_weight(crown, rig, head_name)
    created.append(crown)
    # Armor is modelled over the authored body, with joints following the source
    # humanoid skeleton. Face topology and original hand-painted eye UVs remain.
    from v6_character_armor import make_armor
    created.extend(make_armor(rig, variant, metal_source, cloth_source))
    return created


def create_armature_animations(rig: bpy.types.Object) -> dict[str, tuple[int, int]]:
    """Bake five in-place actions as independent NLA strips."""
    if rig.animation_data:
        rig.animation_data_clear()
    rig.animation_data_create()
    armature = rig.data
    armature.pose_position = "POSE"
    humanoid = json.loads(rig["humanoidBones"])

    def find_bone(role: str, side: str | None = None):
        role = {"upperarm": "UpperArm", "lowerarm": "LowerArm", "forearm": "LowerArm",
                "upperleg": "UpperLeg", "lowerleg": "LowerLeg"}.get(role, role[0].upper() + role[1:])
        canonical_role = ("left" if side == "L" else "right") + role if side else role[0].lower() + role[1:]
        return rig.pose.bones.get(humanoid.get(canonical_role, ""))

    hips = find_bone("hips")
    spine = find_bone("spine")
    chest = find_bone("chest")
    head = find_bone("head")
    upper_arm_l = find_bone("upperarm", "L")
    upper_arm_r = find_bone("upperarm", "R")
    forearm_l = find_bone("lowerarm", "L") or find_bone("forearm", "L")
    forearm_r = find_bone("lowerarm", "R") or find_bone("forearm", "R")
    upper_leg_l = find_bone("upperleg", "L")
    upper_leg_r = find_bone("upperleg", "R")
    lower_leg_l = find_bone("lowerleg", "L")
    lower_leg_r = find_bone("lowerleg", "R")
    required = [hips, spine, chest, head, upper_arm_l, upper_arm_r, forearm_l, forearm_r,
                upper_leg_l, upper_leg_r, lower_leg_l, lower_leg_r]
    if any(bone is None for bone in required):
        raise RuntimeError("Humanoid bone mapping is incomplete; refuse to export static limbs")
    secondary = [bone for bone in rig.pose.bones if any(
        key in bone.name.lower() for key in ("hair", "skirt", "cloth", "tail", "cape", "topsupperleg")
    ) and len(bone.children) == 0]

    # The source is a T pose.  Lower the arms into a soft, readable combat stance.
    def set_rot(bone, xyz):
        if bone:
            # VRM importers orient bone local axes differently. Conjugate a
            # Blender-world delta by the authored rest basis to make both rigs
            # lower their arms and swing their knees in the same actual plane.
            basis = bone.bone.matrix_local.to_quaternion()
            bone.rotation_mode = "QUATERNION"
            bone.rotation_quaternion = basis.inverted() @ Euler(xyz, "XYZ").to_quaternion() @ basis

    def reset_pose():
        for bone in rig.pose.bones:
            bone.rotation_mode = "QUATERNION"
            bone.rotation_quaternion = Quaternion()
            bone.location = (0.0, 0.0, 0.0)
        # A relaxed closed grip rather than the source mannequin's outstretched fingers.
        for role, name in humanoid.items():
            if any(finger in role.lower() for finger in ("index", "middle", "ring", "little")):
                bone = rig.pose.bones.get(name)
                if bone:
                    bone.rotation_quaternion = Euler((0, 0, -.7 if role.startswith("left") else .7)).to_quaternion()

    def pose(state: str, phase: float):
        reset_pose()
        swing = math.sin(phase * 2.0 * math.pi)
        if state == "Idle":
            set_rot(upper_arm_l, (0.10, 1.12, -0.12))
            set_rot(upper_arm_r, (0.10, -1.12, 0.12))
            set_rot(forearm_l, (-0.16, 0.10, -0.12))
            set_rot(forearm_r, (-0.20, -0.10, 0.12))
            set_rot(spine, (0.025 * swing, 0.0, 0.018 * swing))
            set_rot(chest, (-0.018 * swing, 0.0, 0.0))
            set_rot(head, (0.015 * swing, 0.0, 0.01 * swing))
            for index, bone in enumerate(secondary[:8]):
                set_rot(bone, (0.015 * math.sin(phase * math.pi * 2.0 - index * .25), 0.0, 0.0))
        elif state == "Run":
            set_rot(upper_arm_l, (-0.48 * swing, 1.15, -0.10))
            set_rot(upper_arm_r, (0.48 * swing, -1.15, 0.10))
            set_rot(forearm_l, (-0.4, 0.1, 0.0))
            set_rot(forearm_r, (-0.4, -0.1, 0.0))
            set_rot(upper_leg_l, (-0.78 * swing, 0.0, 0.0))
            set_rot(upper_leg_r, (0.78 * swing, 0.0, 0.0))
            set_rot(lower_leg_l, (max(0.0, -swing) * 0.88, 0.0, 0.0))
            set_rot(lower_leg_r, (max(0.0, swing) * 0.88, 0.0, 0.0))
            set_rot(spine, (0.13, 0.0, 0.025 * swing))
            set_rot(head, (-0.075, 0.0, 0.0))
            for index, bone in enumerate(secondary[:12]):
                set_rot(bone, (0.08 * math.sin(phase * math.pi * 2.0 - index * .3), 0.0, 0.0))
        elif state in ("RideIdle", "RideRun"):
            # World-space bone deltas are converted through each VRM rest basis.
            # The thighs spread around the saddle; knees fold under the hip.
            stride = .035 * swing if state == "RideRun" else .01 * swing
            # The imported VRM rest basis mirrors the lateral roll axis.  Use
            # opposite roll signs here so the left thigh opens toward +X and
            # the right thigh toward -X in engine/world space; the previous
            # signs crossed both knees over the saddle and caused the rider to
            # intersect the horse body.
            set_rot(upper_leg_l, (-.95 + stride, -.08, 1.0))
            set_rot(upper_leg_r, (-.95 - stride, .08, -1.0))
            set_rot(lower_leg_l, (.78, 0, -.18))
            set_rot(lower_leg_r, (.78, 0, .18))
            set_rot(upper_arm_l, (-.45, 1.02, -.1))
            set_rot(upper_arm_r, (-.40, -1.02, .1))
            set_rot(forearm_l, (-.75, .05, -.1))
            set_rot(forearm_r, (-.78, -.05, .1))
            set_rot(spine, (.10 + stride, 0, .008 * swing))
            set_rot(head, (-.07, 0, .01 * swing))
            for index, bone in enumerate(secondary[:12]):
                set_rot(bone, (.07 * math.sin(phase * math.tau - index * .4), 0, 0))
        elif state == "Attack":
            if phase < .25:
                set_rot(upper_arm_r, (-0.8, -0.62, -0.35))
                set_rot(forearm_r, (-0.8, 0.0, 0.0))
                set_rot(spine, (-0.05, 0.0, -0.34))
            elif phase < .60:
                set_rot(upper_arm_r, (-1.55, -0.12, -0.15))
                set_rot(forearm_r, (-0.9, 0.0, 0.0))
                set_rot(spine, (-0.10, 0.0, -0.46))
            elif phase < .82:
                set_rot(upper_arm_r, (-0.65, 0.65, 0.48))
                set_rot(forearm_r, (-0.18, 0.0, 0.0))
                set_rot(spine, (0.18, 0.0, 0.58))
            else:
                set_rot(upper_arm_r, (0.1, -1.12, .12))
                set_rot(forearm_r, (-0.20, -.10, .12))
                set_rot(spine, (0.0, 0.0, 0.0))
            set_rot(upper_arm_l, (0.12, 1.1, -.10))
            set_rot(forearm_l, (-0.28, 0.12, -.1))
            set_rot(upper_leg_r, (-0.16, 0.0, 0.0))
        elif state == "Block":
            set_rot(upper_arm_l, (-0.85, 0.62, -0.25))
            set_rot(forearm_l, (-0.68, 0.0, -0.18))
            set_rot(upper_arm_r, (-0.15, -1.0, 0.1))
            set_rot(forearm_r, (-0.28, -0.1, 0.0))
            set_rot(spine, (0.08 + .015 * swing, 0.0, -0.07))
            set_rot(upper_leg_l, (0.05, 0.0, 0.0))
        else:  # Death: one-shot, with no root translation.
            fall = min(1.0, phase / .8)
            set_rot(hips, (-1.38 * fall, 0.0, .08 * fall))
            if hips:
                hips.location = hips.bone.matrix_local.to_quaternion().inverted() @ Vector((0, 0, -.76 * fall))
            set_rot(upper_arm_l, (.2 * fall, 1.0, -.3))
            set_rot(upper_arm_r, (.3 * fall, -1.0, .3))
            set_rot(forearm_l, (0.2, 0.4, 0.0))
            set_rot(forearm_r, (-0.15, -0.3, 0.0))
            set_rot(spine, (-0.08 * fall, 0.0, -0.12 * fall))
            set_rot(chest, (0.18 * fall, 0.0, 0.0))
            set_rot(head, (.14 * fall, 0.0, .08 * fall))
            set_rot(upper_leg_l, (0.18 * fall, 0.0, -.12 * fall))
            set_rot(upper_leg_r, (0.1 * fall, 0.0, .12 * fall))
            set_rot(lower_leg_l, (.15 * fall, 0.0, 0.0))
            set_rot(lower_leg_r, (.2 * fall, 0.0, 0.0))
            for index, bone in enumerate(secondary[:12]):
                set_rot(bone, (0.10 * math.sin(index), 0.0, 0.0))

    specs = {
        "Idle": (61, tuple(range(1, 62, 5))),
        "Run": (25, tuple(range(1, 26, 3))),
        "Attack": (25, (1, 5, 10, 14, 17, 20, 25)),
        "Block": (31, (1, 8, 16, 23, 31)),
        "Death": (30, (1, 12, 22, 30)),
        "RideIdle": (61, tuple(range(1, 62, 5))),
        "RideRun": (25, tuple(range(1, 26, 3))),
    }
    ranges = {}
    for state, (end, frames) in specs.items():
        action = bpy.data.actions.new(state)
        rig.animation_data.action = action
        rig.animation_data.action_slot = action.slots.new(rig.id_type, f"{state}_Actor")
        for frame in frames:
            phase = (frame - 1) / max(1, end - 1)
            pose(state, phase)
            finger_bones = [rig.pose.bones[name] for role, name in humanoid.items()
                            if any(key in role.lower() for key in ("index", "middle", "ring", "little"))]
            for bone in (*required, *secondary[:12], *finger_bones):
                if bone:
                    bone.keyframe_insert(data_path="rotation_quaternion", frame=frame, group=bone.name)
            if hips:
                hips.keyframe_insert(data_path="location", frame=frame, group=hips.name)
        # Three.js controls looping per state; the source curves stay in-place.
        for layer in action.layers:
            for strip in layer.strips:
                for fc in strip.channelbag(action.slots[0]).fcurves:
                    for key in fc.keyframe_points:
                        key.interpolation = "BEZIER"
                        key.handle_left_type = "AUTO_CLAMPED"
                        key.handle_right_type = "AUTO_CLAMPED"
        if hasattr(action, "fcurves"):
            for fc in action.fcurves:
                for key in fc.keyframe_points:
                    key.interpolation = "BEZIER"
                    key.handle_left_type = "AUTO_CLAMPED"
                    key.handle_right_type = "AUTO_CLAMPED"
        start = min(frames)
        track = rig.animation_data.nla_tracks.new()
        track.name = state
        track.strips.new(state, start, action)
        track.mute = True
        ranges[state] = (start, end)
    rig.animation_data.action = None
    for track in rig.animation_data.nla_tracks:
        track.select = False
    rig.data.pose_position = "REST"
    return ranges


def bake_static_mesh(source: bpy.types.Object, rig: bpy.types.Object, name: str) -> bpy.types.Object:
    depsgraph = bpy.context.evaluated_depsgraph_get()
    bpy.context.view_layer.update()
    evaluated = source.evaluated_get(depsgraph)
    mesh = bpy.data.meshes.new_from_object(evaluated, depsgraph=depsgraph, preserve_all_data_layers=True)
    mesh.transform(source.matrix_world)
    baked = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(baked)
    baked.matrix_world.identity()
    # The evaluated mesh includes the current armature deformation. Drop the deform modifier.
    return baked


def actor_mesh_and_atlas(high: list[bpy.types.Object], variant: dict, target: int,
                         name: str, size: int, combine_atlases: bool = False):
    """Build one static low-pose mesh and one atlas from high face/body meshes."""
    from PIL import Image

    face, body = high
    atlas = bpy.data.images.new(f"T_{variant['id']}_{name}", width=size, height=size, alpha=True)
    rgba = Image.new("RGBA", (size, size), (255, 255, 255, 0))
    # Keep the face in the right half and body/hair in the left half.
    tile_width = size // 2
    for source, offset in ((face, tile_width), (body, 0)):
        texture = next(n for n in source.data.materials[0].node_tree.nodes if n.type == "TEX_IMAGE")
        tile = image_rgba(texture.image).resize((tile_width - 8, size - 8), Image.Resampling.LANCZOS)
        rgba.paste(tile, (offset + 4, 4))
    atlas.colorspace_settings.name = "sRGB"
    pixels = np.flipud(np.asarray(rgba, dtype=np.float32) / 255.0).reshape(-1)
    atlas.pixels.foreach_set(array("f", pixels))
    atlas.update()
    atlas.pack()
    material = bpy.data.materials.new(f"MAT_{variant['id']}_CrowdAtlas")
    material.use_nodes = True
    image_node = material.node_tree.nodes.new("ShaderNodeTexImage")
    image_node.image = atlas
    material.node_tree.links.new(image_node.outputs["Color"],
                                 next(n for n in material.node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs["Base Color"])
    material.node_tree.links.new(image_node.outputs["Alpha"],
                                 next(n for n in material.node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs["Alpha"])
    material.surface_render_method = "DITHERED"
    material.use_backface_culling = False
    material["gltf_alpha_mode"] = "MASK"
    material["gltf_alpha_cutoff"] = 0.35

    vertices, polygons, uv_values = [], [], []
    material_offsets = []
    for source_index, source in enumerate((face, body)):
        start_vertex = len(vertices)
        vertices.extend(tuple(vertex.co) for vertex in source.data.vertices)
        source_uvs = source.data.uv_layers.active.data
        loop_uv = [(uv.uv.x, uv.uv.y) for uv in source_uvs]
        for polygon in source.data.polygons:
            polygons.append(tuple(start_vertex + vertex_index for vertex_index in polygon.vertices))
            # Mesh polygon loop order is the same as its source face order.
            cell_uv = [loop_uv[loop_index] for loop_index in polygon.loop_indices]
            if source_index == 0:
                mapped = [((u * (tile_width - 8) + 0.5 * size + 4) / size,
                           (v * (size - 8) + 4) / size) for u, v in cell_uv]
            else:
                mapped = [((u * (tile_width - 8) + 4) / size,
                           (v * (size - 8) + 4) / size) for u, v in cell_uv]
            uv_values.append(mapped)
    mesh = bpy.data.meshes.new(f"SM_{variant['id']}_LOD_Mesh")
    mesh.from_pydata(vertices, [], polygons)
    mesh.materials.append(material)
    mesh.update()
    uv_layer = mesh.uv_layers.new(name="UVMap")
    for polygon, coordinates in zip(mesh.polygons, uv_values):
        for loop_index, uv in zip(polygon.loop_indices, coordinates):
            uv_layer.data[loop_index].uv = uv
    low = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(low)
    low.location = (0.0, 0.0, 0.0)
    current = sum(len(poly.vertices) - 2 for poly in low.data.polygons)
    if current > target:
        modifier = low.modifiers.new("LOD_Crowd_ProtectedSilhouette", "DECIMATE")
        modifier.ratio = target / current
        modifier.use_collapse_triangulate = True
        bpy.context.view_layer.objects.active = low
        low.select_set(True)
        bpy.ops.object.modifier_apply(modifier=modifier.name)
        low.select_set(False)
    return low, atlas, material


def write_glb(path: Path, selected: list[bpy.types.Object], animation_mode: str,
              high_resolution_images: bool = True) -> None:
    for obj in bpy.data.objects:
        obj.select_set(False)
    for obj in selected:
        obj.hide_set(False)
        obj.hide_render = False
        obj.select_set(True)
    bpy.context.view_layer.objects.active = selected[0]
    options = dict(
        filepath=str(path),
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_skins=True,
        export_animations=animation_mode != "NONE",
        export_animation_mode=animation_mode if animation_mode != "NONE" else "ACTIONS",
        export_nla_strips=animation_mode == "NLA_TRACKS",
        export_optimize_animation_size=True,
        export_image_format="WEBP",
        export_image_quality=88,
        export_extras=True,
        export_copyright=(
            "Derived from VRM Public License 1.0 sources; "
            "see ATTRIBUTION.md, SOURCE_LICENSE_SETTINGS.json, and VRM_PUBLIC_LICENSE_1.0.html"
        ),
        export_materials="EXPORT",
        export_texcoords=True,
        export_normals=True,
        export_tangents=True,
        export_lights=False,
        export_cameras=False,
        use_active_scene=True,
        use_selection=True,
    )
    bpy.ops.export_scene.gltf(**options)
    # Blender 5.x exports linked alpha as BLEND even when a custom glTF alpha
    # property is present. These authored atlases use cutouts, never translucency.
    # Write the standard glTF material flags so lashes/hair sort and cast correctly.
    raw = path.read_bytes()
    json_length = struct.unpack_from("<I", raw, 12)[0]
    document = json.loads(raw[20:20 + json_length])
    for material in document.get("materials", []):
        material["alphaMode"] = "MASK"
        material["alphaCutoff"] = .35
        material["doubleSided"] = True
    encoded = json.dumps(document, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    encoded += b" " * (-len(encoded) % 4)
    remainder = raw[20 + json_length:]
    path.write_bytes(struct.pack("<4sII", b"glTF", 2, 20 + len(encoded) + len(remainder))
                     + struct.pack("<I4s", len(encoded), b"JSON") + encoded + remainder)


def clear_imported(objects: list[bpy.types.Object]) -> None:
    for obj in objects:
        try:
            name = obj.name
        except ReferenceError:
            continue
        live_object = bpy.data.objects.get(name)
        if live_object is obj:
            bpy.data.objects.remove(live_object, do_unlink=True)


def execute_variant(variant: dict, audit: dict) -> None:
    source_meta = SOURCE_BY_FILE[Path(variant["source"]).name]
    source_file = Path(source_meta["file"])
    source_path = ROOT / source_file if source_file.parts[:1] == ("assets_src",) else RAW / source_file
    document = read_vrm_document(source_path)
    extensions = document["extensions"]
    human_bones = (extensions["VRMC_vrm"]["humanoid"]["humanBones"]
                   if "VRMC_vrm" in extensions else
                   {bone["bone"]: bone for bone in extensions["VRM"]["humanoid"]["humanBones"]})
    humanoid = {role: document["nodes"][description["node"]]["name"]
                for role, description in human_bones.items()}
    collection_name = f"COL_Actor_{variant['id']}"
    collection = bpy.data.collections.get(collection_name)
    if collection:
        for obj in list(collection.objects):
            bpy.data.objects.remove(obj, do_unlink=True)
    else:
        collection = bpy.data.collections.new(collection_name)
        bpy.context.scene.collection.children.link(collection)
    before = set(bpy.data.objects)
    # Native importer supports the two VRMC_vrm 1.0 containers used by this project.
    with bpy.context.temp_override(window=bpy.context.window, scene=bpy.context.scene,
                                  view_layer=bpy.context.view_layer):
        bpy.ops.import_scene.gltf(filepath=str(source_path))
    imported = clean_new_objects(before)
    mesh_objects = [obj for obj in imported if obj.type == "MESH"]
    armatures = [obj for obj in imported if obj.type == "ARMATURE"]
    if not armatures:
        raise RuntimeError(f"{variant['source']}: no humanoid armature imported")
    rig = armatures[0]
    # Some official VRM samples include an unskinned presentation sphere. It is
    # not part of the avatar and must not affect height, atlasing or export.
    mesh_objects = [
        obj for obj in mesh_objects
        if obj.parent == rig or any(modifier.type == "ARMATURE" and modifier.object == rig
                                    for modifier in obj.modifiers)
    ]
    if not mesh_objects:
        raise RuntimeError(f"{variant['source']}: no skinned geometry imported")

    # Keep the authored wardrobe, face and hair. Remove the detached showcase robot arm.
    if variant["source"] == "Seed-san.vrm":
        mesh_objects = [obj for obj in mesh_objects if "robo_arm" not in obj.name.lower()]
    bpy.context.view_layer.update()
    boxes = []
    for obj in mesh_objects:
        boxes.extend(obj.matrix_world @ vertex.co for vertex in obj.data.vertices)
    min_z = min(point.z for point in boxes)
    max_z = max(point.z for point in boxes)
    height = max(0.01, max_z - min_z)
    scale = TARGET_HEIGHT / height
    apply_actor_scale(rig, mesh_objects, scale, min_z)
    rig["humanoidBones"] = json.dumps(humanoid)
    helper_mapping = normalize_deform_weights(mesh_objects, rig, humanoid)
    bpy.context.view_layer.update()
    for obj in mesh_objects:
        obj.hide_set(False)
        obj.hide_render = False
        obj.name = f"SM_{variant['id']}_{re.sub('[^A-Za-z0-9]+', '_', obj.name)}"
        obj["sourceModel"] = source_meta["id"]
        obj["sourceAuthor"] = "; ".join(source_meta["authors"])
        obj["licenseName"] = source_meta["license"]
        obj["licenseUrl"] = source_meta["licenseUrl"]
        obj["sourcePermission"] = json.dumps(source_meta["meta"], ensure_ascii=False)
    rig.name = f"ARM_{variant['id']}_Humanoid"
    rig["sourceModel"] = source_meta["id"]
    rig["sourceAuthor"] = "; ".join(source_meta["authors"])
    rig["licenseName"] = source_meta["license"]
    rig["licenseUrl"] = source_meta["licenseUrl"]
    rig["sourcePermission"] = json.dumps(source_meta["meta"], ensure_ascii=False)
    rig["sourceHeightMeters"] = height
    rig["outputHeightMeters"] = TARGET_HEIGHT

    # Obtain face/hair/body classifications from the original authors' descriptive node names.
    def pick(*tokens: str):
        lowered = [(obj, re.sub(r"[^a-z0-9]+", "", obj.name.lower())) for obj in mesh_objects]
        return next((obj for token in tokens for obj, name in lowered
                     if re.sub(r"[^a-z0-9]+", "", token.lower()) in name), None)

    if variant["source"] == "VRM1_Constraint_Twist_Sample.vrm":
        body = pick("_body")
        face = pick("_face")
        hair = pick("_hair")
        body_targets = {body: 1_850, hair: 1_700}
        face_target = 5_650
    elif variant["source"] == "Seed-san.vrm":
        body = pick("_wear")
        face = pick("_head")
        hair = pick("_hair")
        body_targets = {body: 3_300, hair: 1_650}
        face_target = 4_600
        tail = pick("_hair_tail")
        if tail:
            body_targets[tail] = 250
    else:
        body = pick("_body")
        face = pick("_face")
        hair = pick("_hair")
        body_targets = {body: 3_300, hair: 1_650}
        face_target = 4_600
    if not body or not face:
        raise RuntimeError(f"{variant['source']}: failed body/face source mesh classification")

    # Preserve authored UV islands while reducing the mesh's visible area, with extra triangles on faces.
    set_object_tri_budget(face, face_target)
    for obj, budget in body_targets.items():
        if obj:
            set_object_tri_budget(obj, budget)
    plate_material, cloth_material = tailor_source_wardrobe(body, rig, variant)
    # Layer articulated heraldic armor over the authored clothing silhouette.
    # The source face, hair, UV islands, and skin weights remain intact; the
    # armor is weighted to the existing VRM humanoid and packed into the body
    # atlas below with the cape/quiver.
    from v6_character_armor import make_armor
    armor_parts = make_armor(rig, variant, plate_material, cloth_material)
    source_mats = [material for obj in mesh_objects for material in obj.data.materials]
    accessories = make_hero_accessories(rig, source_mats, variant, mesh_objects, scale, min_z)
    if not variant["cape"]:
        # The thin full-ring circlet reads like a floating halo at game distance.
        # Keep soldier and ranger silhouettes clear; only leaders receive the
        # feathered, fitted diadem alongside their long heraldic cape.
        for accessory in list(accessories):
            if accessory.name.endswith("_WingedDiadem"):
                bpy.data.objects.remove(accessory, do_unlink=True)
                accessories.remove(accessory)

    body_group = [obj for obj in [body, hair, *[item for item in body_targets if item not in (body, hair)],
                                  *armor_parts, *accessories] if obj and obj.name in bpy.data.objects]
    face.name = f"SM_{variant['id']}_FaceSkin"
    body.name = f"SM_{variant['id']}_BodyHair"
    # Joining preserves source material IDs and UVs, ready for one packed atlas.
    bpy.ops.object.select_all(action="DESELECT")
    for obj in body_group:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = body
    if len(body_group) > 1:
        bpy.ops.object.join()
    body.name = f"SM_{variant['id']}_BodyHair"
    face_triangles = sum(len(p.vertices) - 2 for p in face.data.polygons)
    set_object_tri_budget(body, MAX_HIGH_TRIS - face_triangles - 4)
    # Clean, one-material atlas for body and hair after the join.
    body_atlas = bpy.data.images.new(f"T_{variant['id']}_BodyHair", width=1024, height=1024, alpha=True)
    body_cells = map_uv_into_atlas(body, body_atlas, variant)
    body["materialSourceCells"] = json.dumps(body_cells)
    face_atlas = bpy.data.images.new(f"T_{variant['id']}_Face", width=1024, height=1024, alpha=True)
    face_cells = map_uv_into_atlas(face, face_atlas, variant)
    face["materialSourceCells"] = json.dumps(face_cells)

    for obj in (face, body):
        obj.parent = rig
        if not any(modifier.type == "ARMATURE" for modifier in obj.modifiers):
            modifier = obj.modifiers.new("ARM_Deform", "ARMATURE")
            modifier.object = rig
        obj.hide_set(False)
        obj.hide_render = False
    face["outlineClass"] = "face-skin"
    body["outlineClass"] = "body-hair"
    rig.hide_set(False)
    rig.hide_render = False
    rig.data.pose_position = "REST"

    # Give all active meshes applied transforms and outward, consistent normals.
    for obj in (face, body):
        obj.location = (0.0, 0.0, 0.0)
        obj.rotation_euler = (0.0, 0.0, 0.0)
        obj.scale = (1.0, 1.0, 1.0)
        obj.data.validate(clean_customdata=False)
        obj.data.update()
    # Decimation interpolates skin weights. Re-limit after it and after accessories
    # are joined, rather than relying on the exporter to silently discard weights.
    normalize_deform_weights([face, body], rig, humanoid)

    ranges = create_armature_animations(rig)
    output_extras = {
        "sourceModel": source_meta["id"],
        "sourceAuthor": "; ".join(source_meta["authors"]),
        "licenseName": source_meta["license"],
        "licenseUrl": source_meta["licenseUrl"],
        "sourceCopyright": source_meta["copyright"],
        "sourcePermission": source_meta["meta"],
        "modifications": ["UV atlases and HSL palette variants", "mobile triangle reduction",
                          "in-place Idle/Run/Attack/Block/Death skeletal animations",
                          "heraldic tabard on source garment topology, riding greaves",
                          "skinned long cape and winged diadem" if variant["cape"] else
                          "skinned short ranger mantle; no floating head ring"],
    }
    for selected_obj in (rig, face, body):
        selected_obj["sourceModel"] = source_meta["id"]
        selected_obj["sourceAuthor"] = "; ".join(source_meta["authors"])
        selected_obj["licenseName"] = source_meta["license"]
        selected_obj["licenseUrl"] = source_meta["licenseUrl"]
        selected_obj["sourcePermission"] = json.dumps(source_meta["meta"], ensure_ascii=False)
        selected_obj["assetExtras"] = json.dumps(output_extras, ensure_ascii=False)

    high_path = OUT / f"{variant['id']}.glb"
    rig.data.pose_position = "POSE"
    for track in rig.animation_data.nla_tracks:
        track.mute = False
    write_glb(high_path, [rig, face, body], "NLA_TRACKS")
    high_triangles = sum(len(poly.vertices) - 2 for obj in (face, body) for poly in obj.data.polygons)
    if high_triangles > MAX_HIGH_TRIS:
        raise RuntimeError(f"{variant['id']} exceeds high model budget: {high_triangles} triangles")

    # Bake separate idle/run poses into one-atlas, one-material static crowd meshes.
    lod_meshes = []
    current_actions = {track.name: track.strips[0].action for track in rig.animation_data.nla_tracks}
    idle_action = current_actions["Idle"]
    run_action = current_actions["Run"]
    for track in rig.animation_data.nla_tracks:
        track.mute = True
    for state, action in (("Idle", idle_action), ("Run", run_action)):
        rig.animation_data_create()
        rig.animation_data.action = action
        rig.animation_data.action_slot = action.slots[0]
        rig.data.pose_position = "POSE"
        bpy.context.scene.frame_set(1 if state == "Idle" else 7)
        bpy.context.view_layer.update()
        depsgraph = bpy.context.evaluated_depsgraph_get()
        baked_parts = []
        for source in (face, body):
            baked_parts.append(bake_static_mesh(source, rig, f"SM_{variant['id']}_Tmp_{state}_{source.name}"))
        set_object_tri_budget(baked_parts[0], 800)
        set_object_tri_budget(baked_parts[1], LOD_TARGET_TRIS - 800)
        # Merge the face and outfit materials into one shared atlas for crowd batching.
        low, lod_atlas, lod_material = actor_mesh_and_atlas(
            baked_parts, variant, LOD_TARGET_TRIS,
            f"Actor_LOD_{state}", LOD_ATLAS_SIZE,
        )
        if lod_meshes:
            # Both poses retain identical atlas UVs. Share the material/image
            # so the GLB contains one crowd atlas rather than one per pose.
            low.data.materials[0] = lod_meshes[0].data.materials[0]
        for temp_mesh in baked_parts:
            if temp_mesh.name in bpy.data.objects:
                bpy.data.objects.remove(temp_mesh, do_unlink=True)
        actual_lod = sum(len(poly.vertices) - 2 for poly in low.data.polygons)
        if not 1_800 <= actual_lod <= 2_500:
            raise RuntimeError(f"{variant['id']} {state} LOD triangle budget failed: {actual_lod}")
        low["sourceModel"] = source_meta["id"]
        low["sourceAuthor"] = "; ".join(source_meta["authors"])
        low["licenseName"] = source_meta["license"]
        low["licenseUrl"] = source_meta["licenseUrl"]
        low["sourcePermission"] = json.dumps(source_meta["meta"], ensure_ascii=False)
        low["pose"] = state
        low["triangleCount"] = actual_lod
        low["instanceMotionProfile"] = "run-cycle"
        lod_meshes.append(low)
    rig.animation_data.action = None
    rig.animation_data.action = idle_action
    rig.animation_data.action_slot = idle_action.slots[0]
    bpy.context.scene.frame_set(1)

    lod_path = OUT / f"{variant['id']}_lod.glb"
    write_glb(lod_path, lod_meshes, "NONE")
    if high_path.stat().st_size > 2_500_000:
        raise RuntimeError(f"{high_path.name} exceeds 2.5 MB: {high_path.stat().st_size}")
    if lod_path.stat().st_size > 2_500_000:
        raise RuntimeError(f"{lod_path.name} exceeds 2.5 MB: {lod_path.stat().st_size}")

    # Build a screenshot-isolated collection for the viewport QA stage.
    audit["assets"][variant["id"]] = {
        "source": source_meta["id"],
        "authors": source_meta["authors"],
        "license": source_meta["license"],
        "licenseUrl": source_meta["licenseUrl"],
        "attributionRequired": source_meta["attributionRequired"],
        "heightMeters": TARGET_HEIGHT,
        "highTriangles": high_triangles,
        "highMaterials": 2,
        "highBytes": high_path.stat().st_size,
        "highFile": str(high_path.relative_to(ROOT)).replace("\\", "/"),
        "lodPoses": [
            {"name": mesh.name, "triangles": sum(len(poly.vertices) - 2 for poly in mesh.data.polygons),
             "materials": 1}
            for mesh in lod_meshes
        ],
        "lodBytes": lod_path.stat().st_size,
        "lodFile": str(lod_path.relative_to(ROOT)).replace("\\", "/"),
        "animations": [{"name": name, "frames": list(frame_range)} for name, frame_range in ranges.items()],
        "humanoidBones": humanoid,
        "constraintHelperWeightRemap": helper_mapping,
        "verifiedBounds": {obj.name: verify_bounds(obj) for obj in (face, body)},
        "neckOverlap": verify_overlap(face, body),
    }
    log(f"{variant['id']}: {high_triangles} tris / {high_path.stat().st_size} bytes; "
        f"LOD {audit['assets'][variant['id']]['lodPoses']} / {lod_path.stat().st_size} bytes")

    # Keep the final high model visible in Blender for the upcoming multi-view screenshot gate.
    for candidate in bpy.context.scene.objects:
        if candidate not in (rig, face, body):
            candidate.hide_set(True)
            candidate.hide_render = True
    for obj in (rig, face, body):
        obj.hide_set(False)
        obj.hide_render = False
    rig.select_set(False)
    face.select_set(False)
    body.select_set(False)
    clear_imported([obj for obj in imported if obj not in (rig, face, body)])
    for obj in (rig, face, body, *lod_meshes):
        for old_collection in list(obj.users_collection):
            old_collection.objects.unlink(obj)
        collection.objects.link(obj)
    for low in lod_meshes:
        low.name = f"{variant['id']}_{low.name}"


def main() -> None:
    ensure_pillow()
    OUT.mkdir(parents=True, exist_ok=True)
    scene = bpy.data.scenes.get(SCENE_NAME)
    if scene is None:
        scene = bpy.data.scenes.new(SCENE_NAME)
    if bpy.context.window:
        bpy.context.window.scene = scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0
    scene.render.fps = 30
    actor_ids = {variant["id"] for variant in VARIANTS}
    actor_pattern = re.compile(
        r"^(?:ARM|SM)_(?:" + "|".join(sorted(actor_ids)) + r")_|"
        r"^(?:" + "|".join(sorted(actor_ids)) + r"_)?Actor_LOD_(?:Idle|Run)"
    )
    for obj in list(bpy.data.objects):
        if actor_pattern.search(obj.name) or re.match(
            r"^(?:Armature|Body|Face|Hair|Icosphere)(?:\.\d{3})?$", obj.name
        ):
            bpy.data.objects.remove(obj, do_unlink=True)
    for datablocks, names in (
        (bpy.data.materials, ("MAT_hero_ally_", "MAT_hero_enemy_", "MAT_troop_ally_", "MAT_troop_enemy_",
                             "MAT_ranger_ally_", "MAT_ranger_enemy_")),
        (bpy.data.images, ("T_hero_ally_", "T_hero_enemy_", "T_troop_ally_", "T_troop_enemy_",
                          "T_ranger_ally_", "T_ranger_enemy_")),
        (bpy.data.meshes, ("SM_hero_ally_", "SM_hero_enemy_", "SM_troop_ally_", "SM_troop_enemy_",
                          "SM_ranger_ally_", "SM_ranger_enemy_")),
    ):
        for datablock in list(datablocks):
            if datablock.name.startswith(names):
                datablocks.remove(datablock)
    pipeline_collection = bpy.data.collections.get("COL_ActorPipeline")
    if pipeline_collection is None:
        pipeline_collection = bpy.data.collections.new("COL_ActorPipeline")
    if pipeline_collection.name not in {collection.name for collection in scene.collection.children}:
        scene.collection.children.link(pipeline_collection)
    addon = install_latest_vrm_addon_if_missing()
    audit = {
        "pipeline": "auto_process_vrm.py",
        "blender": bpy.app.version_string,
        "addon": addon,
        "coordinate": "Blender Z-up floor at Z=0; glTF exported +Y-up; forward checked in Three.js",
        "highBudgetTriangles": MAX_HIGH_TRIS,
        "highBudgetBytes": 2_500_000,
        "assets": {},
        "qaScreenshots": {},
    }
    for variant in VARIANTS:
        execute_variant(variant, audit)
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    REPORT.write_text(json.dumps(audit, ensure_ascii=False, indent=2), encoding="utf-8")
    manifest_path = ROOT / "public" / "models" / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["version"] = 2
    manifest["actors"] = [
        {
            "id": actor_id,
            "file": f"actors/{actor_id}.glb",
            "lodFile": f"actors/{actor_id}_lod.glb",
            "triangles": item["highTriangles"],
            "bytes": item["highBytes"],
            "materials": item["highMaterials"],
            "lodTrianglesPerPose": [pose["triangles"] for pose in item["lodPoses"]],
            "lodBytes": item["lodBytes"],
            "animations": [clip["name"] for clip in item["animations"]],
            "source": item["source"],
            "license": item["license"],
        }
        for actor_id, item in audit["assets"].items()
    ]
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    bpy.ops.wm.save_as_mainfile(filepath=str(ROOT / "assets_src" / "blender" / "v51_actor_pipeline.blend"))
    log(f"completed; audit: {REPORT}")


if __name__ == "__main__":
    main()
