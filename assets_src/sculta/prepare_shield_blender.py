"""Bake Sculta's parametric kite shield into one toon-ready vertex-color GLB."""

from __future__ import annotations

import json
import math
import struct
from pathlib import Path

import bmesh
import bpy
from mathutils import Vector


ROOT = Path(r"C:\Users\19506\orca\workspaces\GeneralsAndWarriors\melusine")
SOURCE = ROOT / "assets_src" / "sculta" / "generated" / "knight_kite.raw.glb"
DEST = ROOT / "public" / "models" / "equipment" / "sculta_kite_shield.glb"
REPORT = ROOT / "assets_src" / "sculta" / "generated" / "blender-audit.json"
SOURCE_BLEND = ROOT / "assets_src" / "blender" / "sculta_kite_shield.blend"
PREVIEW_DIR = ROOT / "output" / "blender"
PIVOT_WORLD = Vector((0.0, 0.047, 0.0))
ROOT_NAME = "ASSET_sculta-kite-shield-v51"
MESH_NAME = "SM_sculta_kite_shield-v51"
COLLECTION_NAME = "COL_V51_ScultaShield"

before = set(bpy.data.objects)
bpy.ops.import_scene.gltf(filepath=str(SOURCE))
source_meshes = [obj for obj in bpy.data.objects if obj not in before and obj.type == "MESH"]
if not source_meshes:
    raise RuntimeError("Sculta GLB did not import any meshes")

vertices = []
faces = []
colors = []
for source in source_meshes:
    source.data.calc_loop_triangles()
    transform = source.matrix_world.copy()
    first_vertex = len(vertices)
    vertices.extend(tuple(transform @ vertex.co - PIVOT_WORLD) for vertex in source.data.vertices)
    material_colors = [
        tuple(material.diffuse_color[:3]) if material else (1.0, 1.0, 1.0)
        for material in source.data.materials
    ]
    for polygon in source.data.polygons:
        faces.append(tuple(first_vertex + index for index in polygon.vertices))
        slot = source.material_slots[polygon.material_index].material
        material_color = tuple(slot.diffuse_color[:3]) if slot else (1.0, 1.0, 1.0)
        colors.extend([material_color] * len(polygon.vertices))

mesh = bpy.data.meshes.new("SM_sculta_kite_shield_Mesh")
mesh.from_pydata(vertices, [], faces)
mesh.update()
color_attribute = mesh.color_attributes.new(name="Color", type="FLOAT_COLOR", domain="CORNER")
for index, color in enumerate(colors):
    color_attribute.data[index].color = (*color, 1.0)
bm = bmesh.new()
bm.from_mesh(mesh)
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
bm.to_mesh(mesh)
bm.free()
mesh.update()

for name in (ROOT_NAME, MESH_NAME):
    old = bpy.data.objects.get(name)
    if old:
        bpy.data.objects.remove(old, do_unlink=True)

root = bpy.data.objects.new(ROOT_NAME, None)
root.empty_display_type = "PLAIN_AXES"
root.empty_display_size = 0.08
collection = bpy.data.collections.get(COLLECTION_NAME)
if collection:
    for obj in list(collection.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.collections.remove(collection)
collection = bpy.data.collections.new(COLLECTION_NAME)
bpy.context.scene.collection.children.link(collection)
collection.objects.link(root)
shield = bpy.data.objects.new(MESH_NAME, mesh)
collection.objects.link(shield)
shield.parent = root

material = bpy.data.materials.new("MAT_Sculta_Shield_VertexColor")
material.use_nodes = True
nodes = material.node_tree.nodes
shader = next(node for node in nodes if node.type == "BSDF_PRINCIPLED")
attribute = nodes.new("ShaderNodeVertexColor")
attribute.layer_name = "Color"
material.node_tree.links.new(attribute.outputs["Color"], shader.inputs["Base Color"])
shader.inputs["Roughness"].default_value = 0.62
mesh.materials.append(material)

DEST.parent.mkdir(parents=True, exist_ok=True)
SOURCE_BLEND.parent.mkdir(parents=True, exist_ok=True)
PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
bpy.data.libraries.write(str(SOURCE_BLEND), {collection}, fake_user=True, compress=True)
# Isolate export in a temporary scene so Blender's selected-parent traversal
# cannot pull unrelated prototype objects from the shared authoring scene.
source_scene = bpy.context.window.scene
export_scene = bpy.data.scenes.new("SCULTA_KiteShield_Export")
export_scene.collection.objects.link(root)
export_scene.collection.objects.link(shield)
bpy.context.window.scene = export_scene
bpy.context.window.view_layer = export_scene.view_layers[0]
for obj in export_scene.objects:
    obj.select_set(False)
root.select_set(True)
shield.select_set(True)
bpy.context.view_layer.objects.active = shield
temporary = DEST.with_name(DEST.stem + ".tmp.glb")
bpy.ops.export_scene.gltf(
    filepath=str(temporary),
    export_format="GLB",
    use_selection=True,
    use_active_scene=True,
    export_yup=True,
    export_apply=True,
    export_animations=False,
    export_copyright="Sculta 0.5.1-generated shield geometry, combined and pivot-adjusted in Blender; see assets_src/sculta/README.md.",
)
bpy.context.window.scene = source_scene
bpy.context.window.view_layer = source_scene.view_layers[0]
bpy.data.scenes.remove(export_scene)

mesh.calc_loop_triangles()
raw = temporary.read_bytes()
if raw[:4] != b"glTF" or struct.unpack_from("<I", raw, 4)[0] != 2:
    raise RuntimeError("Blender export is not a GLB2 file")
json_length = struct.unpack_from("<I", raw, 12)[0]
document = json.loads(raw[20:20 + json_length])
expected_nodes = {ROOT_NAME, MESH_NAME}
actual_nodes = {node.get("name", "") for node in document.get("nodes", [])}
if actual_nodes != expected_nodes:
    raise RuntimeError(f"Unexpected shield nodes: expected {sorted(expected_nodes)}, got {sorted(actual_nodes)}")
if len(document.get("meshes", [])) != 1 or len(document.get("materials", [])) != 1:
    raise RuntimeError("Shield GLB must contain one mesh and one shared material")
temporary.replace(DEST)

# Capture a four-view studio sheet of the final combined geometry for QA.
scene = source_scene
original_world = scene.world
old_engine = scene.render.engine
old_resolution = (scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage)
old_path = scene.render.filepath
old_camera = scene.camera
old_transform = scene.view_settings.view_transform
hidden_states = {obj.name: obj.hide_render for obj in scene.objects if obj not in {root, shield}}
for name in hidden_states:
    scene.objects[name].hide_render = True
studio_world = bpy.data.worlds.new("WRLD_ScultaShield_WhiteStudio")
studio_world.use_nodes = True
world_nodes = studio_world.node_tree.nodes
background = next(node for node in world_nodes if node.type == "BACKGROUND")
background.inputs["Strength"].default_value = 0.55
light_path = world_nodes.new("ShaderNodeLightPath")
white = world_nodes.new("ShaderNodeBackground")
white.inputs["Color"].default_value = (1, 1, 1, 1)
white.inputs["Strength"].default_value = 1
mix = world_nodes.new("ShaderNodeMixShader")
output = next(node for node in world_nodes if node.type == "OUTPUT_WORLD")
studio_world.node_tree.links.new(light_path.outputs["Is Camera Ray"], mix.inputs[0])
studio_world.node_tree.links.new(background.outputs[0], mix.inputs[1])
studio_world.node_tree.links.new(white.outputs[0], mix.inputs[2])
studio_world.node_tree.links.new(mix.outputs[0], output.inputs["Surface"])
scene.world = studio_world
camera_data = bpy.data.cameras.new("CAM_ScultaShield_Review")
camera = bpy.data.objects.new("CAM_ScultaShield_Review", camera_data)
scene.collection.objects.link(camera)
scene.camera = camera
camera.data.type = "ORTHO"
camera.data.ortho_scale = 1.75
scene.render.engine = "BLENDER_EEVEE"
scene.render.resolution_x = 1100
scene.render.resolution_y = 850
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.film_transparent = False
scene.view_settings.view_transform = "Standard"
light_objects = []
for name, location, power, size in (
    ("LGT_ScultaShield_Key", (3.2, -3.4, 5.0), 500, 4.0),
    ("LGT_ScultaShield_Fill", (-3.0, 1.0, 2.8), 230, 3.2),
    ("LGT_ScultaShield_Rim", (1.0, 3.0, 4.2), 360, 2.7),
):
    data = bpy.data.lights.new(name, "AREA")
    data.energy = power
    data.shape = "DISK"
    data.size = size
    light = bpy.data.objects.new(name, data)
    scene.collection.objects.link(light)
    light.location = location
    light.rotation_euler = (Vector((0, 0.05, 0.35)) - light.location).to_track_quat("-Z", "Y").to_euler()
    light_objects.append(light)
world_coords = [shield.matrix_world @ vertex.co for vertex in mesh.vertices]
minimum = [min(point[index] for point in world_coords) for index in range(3)]
maximum = [max(point[index] for point in world_coords) for index in range(3)]
center = Vector(tuple((minimum[index] + maximum[index]) * 0.5 for index in range(3)))
extents = [maximum[index] - minimum[index] for index in range(3)]
depth_axis = min(range(3), key=extents.__getitem__)
view_axes = [axis for axis in range(3) if axis != depth_axis]
vertical_axis = max(view_axes, key=extents.__getitem__)
horizontal_axis = next(axis for axis in view_axes if axis != vertical_axis)
camera.data.ortho_scale = max(extents[horizontal_axis], extents[vertical_axis]) * 1.48
directions = {
    "front": Vector(tuple(-1 if axis == depth_axis else 0 for axis in range(3))),
    "back": Vector(tuple(1 if axis == depth_axis else 0 for axis in range(3))),
    "side": Vector(tuple(1 if axis == horizontal_axis else 0 for axis in range(3))),
    "three-quarter": Vector(tuple(
        -1 if axis == depth_axis else 1 for axis in range(3))).normalized(),
}
for label, direction in directions.items():
    camera.location = center + direction * 3.0
    camera.rotation_euler = (center - camera.location).to_track_quat("-Z", "Y").to_euler()
    scene.render.filepath = str(PREVIEW_DIR / f"sculta-shield-{label}.png")
    bpy.ops.render.render(write_still=True)
for obj in [camera, *light_objects]:
    bpy.data.objects.remove(obj, do_unlink=True)
scene.camera = old_camera
scene.world = original_world
bpy.data.worlds.remove(studio_world)
scene.render.engine = old_engine
scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = old_resolution
scene.render.filepath = old_path
scene.view_settings.view_transform = old_transform
for name, was_hidden in hidden_states.items():
    scene.objects[name].hide_render = was_hidden
report = {
    "source": "assets_src/sculta/knight_kite.sculta",
    "generator": "sculta-3d@0.5.1",
    "postProcessor": "Blender 5.3.1",
    "file": str(DEST.relative_to(ROOT)).replace("\\", "/"),
    "bytes": len(raw),
    "triangles": len(mesh.loop_triangles),
    "materials": len(document.get("materials", [])),
    "meshes": 1,
    "nodes": sorted(actual_nodes),
    "pivot": "grip center at world origin",
    "bounds": {
        axis: [
            min((shield.matrix_world @ Vector((v.co.x, v.co.y, v.co.z)))[index] for v in mesh.vertices),
            max((shield.matrix_world @ Vector((v.co.x, v.co.y, v.co.z)))[index] for v in mesh.vertices),
        ]
        for index, axis in enumerate("xyz")
    },
    "sourceParts": [obj.name for obj in source_meshes],
    "vertexColorAttribute": "Color / CORNER",
    "multiview": [
        "output/blender/sculta-shield-front.png",
        "output/blender/sculta-shield-back.png",
        "output/blender/sculta-shield-side.png",
        "output/blender/sculta-shield-three-quarter.png",
    ],
}
for obj in source_meshes:
    bpy.data.objects.remove(obj, do_unlink=True)
REPORT.parent.mkdir(parents=True, exist_ok=True)
REPORT.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
print(json.dumps(report))
