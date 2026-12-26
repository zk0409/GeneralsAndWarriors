"""Render reproducible four-view QA sheets from the actual exported game GLBs."""
from pathlib import Path
import json
import math
import bpy
from mathutils import Vector
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "output/blender/v6-final"
ACTORS = ("hero_ally", "troop_ally", "ranger_ally", "hero_enemy", "troop_enemy", "ranger_enemy")


def studio():
    scene = bpy.data.scenes.get("COL_V6_FinalReview") or bpy.data.scenes.new("COL_V6_FinalReview")
    bpy.context.window.scene = scene
    if not scene.world:
        scene.world = bpy.data.worlds.new("WORLD_V6_FinalReview")
    scene.world.use_nodes = True
    background = next(n for n in scene.world.node_tree.nodes if n.type == "BACKGROUND")
    background.inputs["Color"].default_value = (.68, .76, .88, 1)
    background.inputs["Strength"].default_value = .7
    for obj in list(scene.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for name, location, power, color in [
        ("Key", (3, -4, 5), 450, (1, .90, .78)),
        ("Fill", (-3, -2, 3), 320, (.78, .88, 1)),
        ("Rim", (2, 3, 4), 550, (1, .92, .76)),
    ]:
        data = bpy.data.lights.new("LGT_V6_Review_" + name, "AREA")
        data.energy = power
        data.shape = "DISK"
        data.size = 4
        obj = bpy.data.objects.new(data.name, data)
        scene.collection.objects.link(obj)
        obj.location = location
        obj.rotation_euler = (Vector((0, 0, 1.1)) - obj.location).to_track_quat("-Z", "Y").to_euler()
    data = bpy.data.cameras.new("CAM_V6_FinalReview")
    camera = bpy.data.objects.new(data.name, data)
    scene.collection.objects.link(camera)
    scene.camera = camera
    data.type = "ORTHO"
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 640
    scene.render.resolution_y = 640
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.film_transparent = False
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = -.55
    return scene


def import_model(scene, path):
    previous = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(path))
    objects = [o for o in bpy.data.objects if o not in previous]
    for obj in objects:
        obj.hide_set(False)
        obj.hide_render = False
    for rig in [o for o in objects if o.type == "ARMATURE"]:
        rig.data.pose_position = "POSE"
        if rig.animation_data:
            rig.animation_data.action = None
            for track in rig.animation_data.nla_tracks:
                track.mute = track.name != "Idle"
            scene.frame_set(1)
    bpy.context.view_layer.update()
    return objects


def render_views(scene, label, target, scale):
    target = Vector(target)
    camera = scene.camera
    camera.data.ortho_scale = scale
    paths = []
    for view, direction in [
        ("front", (0, -6, .5)), ("back", (0, 6, .5)),
        ("side", (6, 0, .5)), ("three-quarter", (4, -6, 1.8)),
    ]:
        camera.location = target + Vector(direction)
        camera.rotation_euler = (target - camera.location).to_track_quat("-Z", "Y").to_euler()
        path = OUTPUT / f"{label}-{view}.png"
        scene.render.filepath = str(path)
        bpy.ops.render.render(write_still=True)
        paths.append(path)
    sheet = Image.new("RGB", (1280, 1280), "#e0e6ef")
    for index, path in enumerate(paths):
        tile = Image.open(path).convert("RGB")
        sheet.paste(tile, (index % 2 * 640, index // 2 * 640))
    sheet.save(OUTPUT / f"{label}-sheet.jpg", quality=93)
    return [str(path.relative_to(ROOT)).replace("\\", "/") for path in paths]


def review(actor_ids=ACTORS, horse=True):
    OUTPUT.mkdir(parents=True, exist_ok=True)
    scene = studio()
    report = {}
    for actor_id in actor_ids:
        objects = import_model(scene, ROOT / f"public/models/actors/{actor_id}.glb")
        report[actor_id] = render_views(scene, actor_id, (0, 0, .97), 2.22)
        for obj in objects:
            bpy.data.objects.remove(obj, do_unlink=True)
    if horse:
        objects = import_model(scene, ROOT / "public/models/horses/fantasy-horse.glb")
        report["fantasy-horse"] = render_views(scene, "fantasy-horse", (0, -.28, 1.18), 3.55)
        for obj in objects:
            bpy.data.objects.remove(obj, do_unlink=True)
    (OUTPUT / "screenshots.json").write_text(json.dumps(report, indent=2), encoding="utf8")
    print("V6_FINAL_REVIEW_RENDERED", list(report))
    return report


if __name__ == "__main__":
    review()
