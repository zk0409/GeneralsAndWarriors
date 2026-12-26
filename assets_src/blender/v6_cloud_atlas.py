"""Render an authored four-bank cumulus atlas through the live Blender MCP.

Production brief:
  Mobile sky backdrop, warm ivory sunlight and periwinkle shade, no noise.
  Source units are metres. Four separately composed clusters fit 1024px bands.
  Only the RGBA atlas ships to Three.js: the existing sky pass samples it.
Connection map:
  Each named billow overlaps its neighbours by at least 0.8m in X and Z.
  The joining remesh is for this offline image only, not exported geometry.
"""
from pathlib import Path
import json
import math

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "public/textures/sky/T_Cumulus_Atlas.png"
SOURCE = ROOT / "assets_src/blender/v6_cumulus_atlas.blend"


def bounds(obj):
    points = [obj.matrix_world @ point.co for point in obj.data.vertices]
    return {
        axis: [min(point[index] for point in points), max(point[index] for point in points)]
        for index, axis in enumerate("xyz")
    }


def build():
    scene = bpy.data.scenes.new("SCENE_V6_CumulusAtlas")
    bpy.context.window.scene = scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = scene.render.resolution_y = 1024
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.film_transparent = True
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.world = bpy.data.worlds.new("WORLD_CumulusAtlas")
    collection = bpy.data.collections.new("COL_CumulusAtlas")
    scene.collection.children.link(collection)

    material = bpy.data.materials.new("MAT_Cumulus_WarmIvoryPeriwinkle")
    material.use_nodes = True
    nodes = material.node_tree.nodes
    nodes.clear()
    geometry = nodes.new("ShaderNodeNewGeometry")
    dot = nodes.new("ShaderNodeVectorMath")
    dot.operation = "DOT_PRODUCT"
    dot.inputs[1].default_value = Vector((-0.46, -0.35, 0.82)).normalized()
    remap = nodes.new("ShaderNodeMapRange")
    remap.inputs["From Min"].default_value = -0.8
    remap.inputs["From Max"].default_value = 0.95
    ramp = nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.interpolation = "EASE"
    stops = [
        (0.00, (0.47, 0.59, 0.76, 1)),
        (0.29, (0.65, 0.75, 0.87, 1)),
        (0.52, (0.86, 0.89, 0.94, 1)),
        (0.70, (0.98, 0.97, 0.92, 1)),
        (0.91, (1.00, 0.99, 0.94, 1)),
    ]
    ramp.color_ramp.elements.remove(ramp.color_ramp.elements[1])
    ramp.color_ramp.elements[0].position = stops[0][0]
    ramp.color_ramp.elements[0].color = stops[0][1]
    for position, color in stops[1:]:
        ramp.color_ramp.elements.new(position).color = color
    emission = nodes.new("ShaderNodeEmission")
    output = nodes.new("ShaderNodeOutputMaterial")
    links = material.node_tree.links
    links.new(geometry.outputs["Normal"], dot.inputs[0])
    links.new(dot.outputs["Value"], remap.inputs["Value"])
    links.new(remap.outputs["Result"], ramp.inputs[0])
    links.new(ramp.outputs["Color"], emission.inputs["Color"])
    links.new(emission.outputs[0], output.inputs["Surface"])

    compositions = [
        [(-17, -1.0, 3.6, 2.1), (-12, 0.2, 5.1, 3.0), (-5.5, 1.9, 6.0, 4.1),
         (1.2, 2.3, 5.5, 4.7), (7.1, 0.3, 5.4, 3.2), (13.5, -0.4, 4.6, 2.5),
         (17.5, -1.4, 3.1, 1.6), (0, -1.9, 14, 2.0)],
        [(-17, -1.6, 3.0, 1.6), (-12, -0.5, 4.8, 2.5), (-6, 0.4, 5.7, 3.8),
         (0, 1.0, 5.8, 4.2), (5.7, 0.6, 5.3, 3.6), (11.9, -0.4, 4.6, 2.4),
         (17, -1.5, 3.8, 1.6), (-1, -2.1, 13.5, 1.8)],
        [(-17, -1.5, 3.1, 1.7), (-12.5, -0.5, 5.0, 2.5), (-7, 0.7, 5.6, 3.2),
         (-1, 2.0, 5.4, 4.8), (5.0, 0.9, 5.1, 3.9), (11.0, -0.5, 4.5, 2.7),
         (16.4, -1.5, 3.9, 1.8), (0, -2.0, 14.6, 1.7)],
        [(-16.6, -1.0, 3.7, 1.8), (-11.3, 0.2, 4.9, 3.2), (-5.5, 1.4, 5.2, 3.9),
         (0.2, 1.1, 5.8, 4.1), (6.6, 1.4, 5.1, 3.9), (12.3, -0.5, 4.3, 2.3),
         (17, -1.3, 3.2, 1.6), (0, -2.0, 14, 1.6)],
    ]
    audit = []
    for bank, composition in enumerate(compositions):
        # Keep the first silhouette inside the 50m orthographic frame; the
        # original 25.7m crest clipped the top two pixels of the atlas.
        center_z = (17.5 if bank == 0 else 18.75 - bank * 12.5)
        billows = []
        for index, (x, z, width, height) in enumerate(composition):
            bpy.ops.mesh.primitive_uv_sphere_add(
                segments=32, ring_count=20, radius=1, location=(x, math.sin(index * 1.7) * 0.7, center_z + z)
            )
            obj = bpy.context.object
            obj.name = f"SM_CloudBank_{bank + 1}_Billow_{index + 1}"
            obj.scale = (width, 3.2 if index < 7 else 2.0, height)
            bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
            for old_collection in list(obj.users_collection):
                old_collection.objects.unlink(obj)
            collection.objects.link(obj)
            billows.append(obj)
        for obj in scene.objects:
            obj.select_set(False)
        for obj in billows:
            obj.select_set(True)
        bpy.context.view_layer.objects.active = billows[0]
        bpy.ops.object.join()
        bank_obj = bpy.context.object
        bank_obj.name = f"SM_CloudBank_{bank + 1}"
        bank_obj.data.remesh_voxel_size = 0.14
        bpy.ops.object.voxel_remesh()
        smooth = bank_obj.modifiers.new("Cloud silhouette softening", "SMOOTH")
        smooth.factor = 1.2
        smooth.iterations = 4
        bpy.ops.object.modifier_apply(modifier=smooth.name)
        bank_obj.data.materials.append(material)
        for polygon in bank_obj.data.polygons:
            polygon.use_smooth = True
        audit.append({"name": bank_obj.name, "bounds": bounds(bank_obj), "billows": len(composition)})

    camera_data = bpy.data.cameras.new("CAM_CumulusAtlas")
    camera = bpy.data.objects.new("CAM_CumulusAtlas", camera_data)
    collection.objects.link(camera)
    camera.location = (0, -70, 0)
    camera.rotation_euler = (Vector((0, 0, 0)) - camera.location).to_track_quat("-Z", "Y").to_euler()
    camera_data.type = "ORTHO"
    camera_data.ortho_scale = 50
    scene.camera = camera
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(OUTPUT)
    bpy.ops.render.render(write_still=True)
    bpy.data.libraries.write(str(SOURCE), {scene}, fake_user=True, compress=True)
    report = {"source": str(SOURCE.relative_to(ROOT)), "texture": str(OUTPUT.relative_to(ROOT)),
              "resolution": [1024, 1024], "regions": "four equal horizontal RGBA bands, top to bottom",
              "method": "authored smooth cloud volumes, directional warm/cool cel bands; no noise",
              "clusters": audit}
    (ROOT / "assets_src/blender/v6_cloud_audit.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report))


if __name__ == "__main__":
    build()
