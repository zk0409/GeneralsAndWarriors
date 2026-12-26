"""Build a stylized, step-gait fantasy horse from connected ellipse sections.

Connection map (1 Blender unit = 1 metre; local horse forward = +Y):
  Horse_Body ellipse chain: continuous rump -> barrel -> withers -> neck root.
  Horse_Head lozenge sections begin inside the neck end by 0.035m.
  Horse_Leg_*: tapered shoulder/hip roots embedded 0.12m into the torso; each leg
      is a continuous tapered ellipse loft ending in a hoof that reaches Z=0.
  Horse_Tail: first section embedded 0.06m into the rump.
  Mane/forelock strands: first section embedded at least 0.01m into body/head.
  Barding loops are authored later as surface details over the body shell.
"""

from __future__ import annotations

import json
import math
import struct
import zlib
from pathlib import Path

import bmesh
import bpy
from PIL import Image as PillowImage
from mathutils import Vector


ROOT = Path(r"C:\Users\19506\orca\workspaces\GeneralsAndWarriors\melusine")
DEST = ROOT / "public" / "models" / "horses" / "fantasy-horse.glb"
REPORT = ROOT / "assets_src" / "blender" / "fantasy-horse-audit.json"
PREVIEW_DIR = ROOT / "output" / "blender"
COLLECTION_NAME = "COL_V51_FantasyHorse"
REFERENCE_IMAGE = ROOT / "assets_src" / "references" / "horse" / "horse-side-reference.png"
COAT_SIDE = ROOT / "assets_src" / "references" / "horse" / "horse-coat-side.png"
COAT_BACK = ROOT / "assets_src" / "references" / "horse" / "horse-coat-back.png"
SCALE = 1.0
RING_SEGMENTS = 10

PALETTE = {
    "bay": (0.82, 0.43, 0.22),
    "bay_light": (0.95, 0.64, 0.36),
    "bay_shadow": (0.40, 0.20, 0.15),
    "mane": (0.075, 0.026, 0.040),
    "mane_light": (0.19, 0.053, 0.060),
    "hoof": (0.10, 0.060, 0.065),
    "sock": (0.93, 0.82, 0.64),
    "eye": (0.045, 0.02, 0.032),
    "eye_glint": (1.0, 0.91, 0.66),
    "blaze": (0.96, 0.84, 0.67),
}


def color_at(name: str, point: Vector, top=1.45, scale=0.28) -> tuple[float, float, float]:
    base = PALETTE[name]
    if name not in {"bay", "mane", "blanket"}:
        return base
    if name == "bay":
        upper = min(1.0, max(0.0, (point.z - (top - scale)) / (scale * 2)))
        upper = 0.53 + upper * 0.46
        return tuple(min(1.0, channel * upper) for channel in base)
    if name == "mane":
        upper = min(1.0, max(0.0, (point.z - (top - scale)) / (scale * 2)))
        factor = 0.78 + upper * 0.25
        return tuple(min(1.0, channel * factor) for channel in base)
    return base


def catmull(a: float, b: float, c: float, d: float, t: float) -> float:
    return 0.5 * ((2 * b) + (-a + c) * t
                  + (2 * a - 5 * b + 4 * c - d) * t * t
                  + (-a + 3 * b - 3 * c + d) * t * t * t)


def sample_sections(sections, steps=3):
    result = []
    for index in range(len(sections) - 1):
        previous = sections[max(0, index - 1)]
        start = sections[index]
        end = sections[index + 1]
        following = sections[min(len(sections) - 1, index + 2)]
        for step in range(steps):
            t = step / steps
            result.append(tuple(catmull(previous[col], start[col], end[col], following[col], t)
                                for col in range(len(start))))
    result.append(sections[-1])
    return result


def ellipse_loft(sections, color, radial_segments=RING_SEGMENTS, steps=3, cap=True):
    """Sections are (x, y, z, side-radius, normal-radius), interpolated then triangulated."""
    samples = sample_sections(sections, steps)
    vertices: list[tuple[float, float, float]] = []
    faces: list[tuple[int, ...]] = []
    vertex_colors: list[tuple[float, float, float]] = []
    for index, section in enumerate(samples):
        center = Vector(section[:3])
        before = Vector(samples[max(0, index - 1)][:3])
        after = Vector(samples[min(len(samples) - 1, index + 1)][:3])
        tangent = (after - before).normalized()
        side = Vector((1.0, 0.0, 0.0))
        if abs(tangent.dot(side)) > 0.94:
            side = Vector((0.0, 1.0, 0.0))
        side = (side - tangent * side.dot(tangent)).normalized()
        normal = side.cross(tangent).normalized()
        radius_side, radius_normal = section[3:]
        for ring_index in range(radial_segments):
            angle = ring_index * math.tau / radial_segments
            point = (center
                     + side * (radius_side * math.cos(angle))
                     + normal * (radius_normal * math.sin(angle)))
            vertices.append(tuple(point))
            vertex_colors.append(color(point))
    for ring_index in range(len(samples) - 1):
        for side_index in range(radial_segments):
            a = ring_index * radial_segments + side_index
            b = ring_index * radial_segments + (side_index + 1) % radial_segments
            c = (ring_index + 1) * radial_segments + (side_index + 1) % radial_segments
            d = (ring_index + 1) * radial_segments + side_index
            if (ring_index + side_index) % 2:
                faces.extend([(a, b, d), (b, c, d)])
            else:
                faces.extend([(a, b, c), (a, c, d)])
    if cap:
        first_center = len(vertices)
        vertices.append(tuple(samples[0][:3]))
        vertex_colors.append(color(Vector(samples[0][:3])))
        last_center = len(vertices)
        vertices.append(tuple(samples[-1][:3]))
        vertex_colors.append(color(Vector(samples[-1][:3])))
        last_ring = (len(samples) - 1) * radial_segments
        for side_index in range(radial_segments):
            following = (side_index + 1) % radial_segments
            faces.append((first_center, following, side_index))
            faces.append((last_center, last_ring + side_index, last_ring + following))
    return vertices, faces, vertex_colors


class MeshBuilder:
    def __init__(self):
        self.vertices = []
        self.faces = []
        self.colors = []
        self.face_materials = []

    def add_loft(self, sections, palette, projection=False, **kwargs):
        color_function = palette if callable(palette) else lambda point: color_at(palette, point)
        vertices, faces, colors = ellipse_loft(sections, color_function, **kwargs)
        offset = len(self.vertices)
        self.vertices.extend(vertices)
        self.faces.extend(tuple(index + offset for index in face) for face in faces)
        self.colors.extend(colors)
        self.face_materials.extend([1 if projection else 0] * len(faces))

    def add_ellipsoid(self, center, radii, palette, segments=12, rings=8):
        x, y, z = center
        sx, sy, sz = radii
        sections = []
        for index in range(rings + 1):
            angle = -math.pi / 2 + math.pi * index / rings
            sections.append((x, y + sy * math.sin(angle), z,
                             sx * max(0.01, math.cos(angle)), sz * max(0.01, math.cos(angle))))
        self.add_loft(sections, palette, radial_segments=segments, steps=1)

    def create(self, name: str, collection, material, coat_images, uv_offset=(0, 0, 0)):
        mesh = bpy.data.meshes.new(f"{name}_Mesh")
        mesh.from_pydata(self.vertices, [], self.faces)
        mesh.update()
        mesh.materials.append(material)
        uv_side = mesh.uv_layers.new(name="UVSide")
        uv_back = mesh.uv_layers.new(name="UVBack")
        for loop in mesh.loops:
            point = mesh.vertices[loop.vertex_index].co
            world_x = point.x + uv_offset[0]
            world_y = point.y + uv_offset[1]
            world_z = point.z + uv_offset[2]
            uv_side.data[loop.index].uv = (
                (world_y + 1.70) / 3.50,
                1.0 - world_z / 2.45,
            )
            uv_back.data[loop.index].uv = (
                (world_y + 1.70) / 3.50,
                (world_x + 0.55) / 1.10,
            )
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(mesh)
        bm.free()
        mesh.update()
        for poly in mesh.polygons:
            poly.use_smooth = True
        mesh.calc_loop_triangles()
        color_layer = mesh.color_attributes.new(name="Color", type="FLOAT_COLOR", domain="CORNER")
        for polygon in mesh.polygons:
            projected = self.face_materials[polygon.index] == 1
            for loop_index in polygon.loop_indices:
                loop = mesh.loops[loop_index]
                base_color = self.colors[loop.vertex_index]
                if projected:
                    side_color = sample_projection(coat_images["side"], uv_side.data[loop_index].uv)
                    back_color = sample_projection(coat_images["back"], uv_back.data[loop_index].uv)
                    smooth_up = mesh.vertices[loop.vertex_index].normal.z
                    weight = max(0.0, min(1.0, (smooth_up + 0.10) / 0.92))
                    weight = weight * weight * (3.0 - 2.0 * weight)
                    base_color = tuple(
                        side_color[channel] * (1.0 - weight) + back_color[channel] * weight
                        for channel in range(3)
                    )
                    # The source maps are sRGB; glTF COLOR_0 is linear.
                base_color = tuple(
                    channel / 12.92 if channel <= 0.04045 else ((channel + 0.055) / 1.055) ** 2.4
                    for channel in base_color
                )
                color_layer.data[loop_index].color = (*base_color, 1.0)
        obj = bpy.data.objects.new(name, mesh)
        collection.objects.link(obj)
        return obj


def material():
    result = bpy.data.materials.get("MAT_Horse_Vertex_Toon") or bpy.data.materials.new("MAT_Horse_Vertex_Toon")
    result.use_nodes = True
    nodes = result.node_tree.nodes
    shader = next(node for node in nodes if node.type == "BSDF_PRINCIPLED")
    attribute = nodes.new("ShaderNodeVertexColor")
    attribute.layer_name = "Color"
    result.node_tree.links.new(attribute.outputs["Color"], shader.inputs["Base Color"])
    shader.inputs["Roughness"].default_value = 0.72
    shader.inputs["Specular IOR Level"].default_value = 0.24
    return result


def load_coat_projections():
    def load(path):
        image = PillowImage.open(path).convert("RGB")
        return {"pixels": image.load(), "width": image.width, "height": image.height}

    return {"side": load(COAT_SIDE), "back": load(COAT_BACK)}


def sample_projection(image, uv):
    u = max(0.0, min(1.0, uv.x))
    v = max(0.0, min(1.0, uv.y))
    x = u * (image["width"] - 1)
    y = v * (image["height"] - 1)
    x0, y0 = int(x), int(y)
    x1, y1 = min(x0 + 1, image["width"] - 1), min(y0 + 1, image["height"] - 1)
    tx, ty = x - x0, y - y0
    top_left = image["pixels"][x0, y0]
    top_right = image["pixels"][x1, y0]
    bottom_left = image["pixels"][x0, y1]
    bottom_right = image["pixels"][x1, y1]
    return tuple(
        ((top_left[channel] * (1.0 - tx) + top_right[channel] * tx) * (1.0 - ty)
         + (bottom_left[channel] * (1.0 - tx) + bottom_right[channel] * tx) * ty) / 255.0
        for channel in range(3)
    )


def verify_bounds(name, obj):
    bpy.context.view_layer.update()
    coordinates = [obj.matrix_world @ vertex.co for vertex in obj.data.vertices]
    bounds = {
        axis: [
            min(point[index] for point in coordinates),
            max(point[index] for point in coordinates),
        ]
        for index, axis in enumerate("xyz")
    }
    print(f"verify_bounds {name}: {bounds}")
    return bounds


def mesh_is_watertight(mesh):
    bm = bmesh.new()
    try:
        bm.from_mesh(mesh)
        return bool(bm.faces) and all(edge.is_manifold for edge in bm.edges)
    finally:
        bm.free()


def verify_overlap(name_a, bounds_a, name_b, bounds_b, axis, minimum=0.005):
    overlap = min(bounds_a[axis][1], bounds_b[axis][1]) - max(bounds_a[axis][0], bounds_b[axis][0])
    if overlap < minimum:
        raise RuntimeError(f"verify_overlap failed: {name_a}<->{name_b} on {axis}: {overlap:.5f}m")
    print(f"verify_overlap {name_a}<->{name_b} {axis.upper()}={overlap:.4f}m PASS")
    return overlap


def create_scene_assets():
    existing = bpy.data.collections.get(COLLECTION_NAME)
    if existing:
        for obj in list(existing.objects):
            bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.collections.remove(existing)
    collection = bpy.data.collections.new(COLLECTION_NAME)
    bpy.context.scene.collection.children.link(collection)
    root = bpy.data.objects.new("ASSET_fantasy-horse-v51", None)
    root.empty_display_type = "PLAIN_AXES"
    root.empty_display_size = 0.12
    collection.objects.link(root)
    mat = material()
    coat_images = load_coat_projections()
    objects = {}

    body = MeshBuilder()
    body.add_loft([
        (0, -1.00, 1.43, 0.012, 0.012),
        (0, -0.91, 1.46, 0.24, 0.255),
        (0, -0.70, 1.49, 0.35, 0.34),
        (0, -0.40, 1.48, 0.39, 0.34),
        (0, -0.08, 1.47, 0.36, 0.315),
        (0, 0.22, 1.48, 0.335, 0.315),
        (0, 0.44, 1.53, 0.30, 0.30),
        (0, 0.59, 1.60, 0.265, 0.28),
        (0, 0.71, 1.72, 0.225, 0.25),
        (0, 0.84, 1.86, 0.195, 0.235),
        (0, 0.98, 1.98, 0.165, 0.21),
        (0, 1.13, 2.035, 0.125, 0.16),
        (0, 1.22, 2.025, 0.075, 0.095),
        (0, 1.26, 2.00, 0.010, 0.015),
    ], "bay", projection=True, radial_segments=7, steps=2)
    # A rounded crest lock follows the neck and lifts clear of the coat;
    # two narrower side locks add a readable layered mane in profile.
    body.add_loft([
        (0, 0.28, 1.81, 0.052, 0.045),
        (0, 0.44, 1.90, 0.078, 0.052),
        (0, 0.61, 2.00, 0.082, 0.055),
        (0, 0.78, 2.11, 0.065, 0.048),
        (0, 0.93, 2.20, 0.038, 0.034),
        (0, 1.02, 2.205, 0.004, 0.010),
    ], "mane", radial_segments=8, steps=1)
    for side in (-1, 1):
        body.add_loft([
            (side * 0.045, 0.38, 1.84, 0.018, 0.020),
            (side * 0.064, 0.53, 1.96, 0.021, 0.021),
            (side * 0.058, 0.69, 2.06, 0.018, 0.018),
            (side * 0.034, 0.85, 2.16, 0.012, 0.014),
            (side * 0.010, 0.94, 2.19, 0.003, 0.006),
        ], "mane_light", radial_segments=4, steps=1)
    objects["Horse_Body_V51"] = body.create(
        "Horse_Body_V51", collection, mat, coat_images, uv_offset=(0, 0, 0))
    objects["Horse_Body_V51"].parent = root
    body_bounds = verify_bounds("Horse_Body_V51", objects["Horse_Body_V51"])

    head = MeshBuilder()
    head_pivot = Vector((0.0, 0.94, 1.73))
    head.add_loft([
        (0, -0.20, 0.08, 0.095, 0.11),
        (0, -0.08, 0.18, 0.145, 0.16),
        (0, 0.07, 0.23, 0.165, 0.19),
        (0, 0.24, 0.20, 0.154, 0.17),
        (0, 0.40, 0.12, 0.125, 0.13),
        (0, 0.53, 0.035, 0.102, 0.105),
        (0, 0.66, -0.045, 0.112, 0.090),
        (0, 0.75, -0.070, 0.072, 0.065),
        (0, 0.78, -0.070, 0.012, 0.015),
    ], "bay", projection=True, radial_segments=8, steps=1)
    for side in (-1, 1):
        head.add_loft([
            (side * 0.074, -0.035, 0.22, 0.042, 0.045),
            (side * 0.080, -0.015, 0.32, 0.032, 0.034),
            (side * 0.092, 0.020, 0.40, 0.023, 0.028),
            (side * 0.102, 0.055, 0.46, 0.005, 0.009),
        ], "bay", projection=True, radial_segments=5, steps=1)
        head.add_ellipsoid((side * 0.151, 0.17, 0.255), (0.018, 0.035, 0.023), "eye", segments=5, rings=2)
        head.add_ellipsoid((side * 0.164, 0.178, 0.268), (0.004, 0.010, 0.007), "eye_glint", segments=4, rings=2)
        head.add_ellipsoid((side * 0.083, 0.572, 0.11), (0.024, 0.018, 0.014), "eye", segments=5, rings=2)
    # One centered blaze avoids a doubled stripe in the front orthographic.
    head.add_loft([
        (0, 0.34, 0.347, 0.028, 0.014),
        (0, 0.50, 0.238, 0.032, 0.014),
        (0, 0.63, 0.104, 0.026, 0.012),
        (0, 0.73, 0.025, 0.015, 0.008),
        (0, 0.76, 0.015, 0.003, 0.004),
    ], "blaze", radial_segments=5, steps=1)
    for strand in range(3):
        offset = (strand - 1) * 0.052
        head.add_loft([
            (offset, 0.01, 0.36, 0.022, 0.025),
            (offset, 0.15, 0.38, 0.025, 0.027),
            (offset * 0.8, 0.28, 0.34, 0.014, 0.020),
            (offset * 0.5, 0.38, 0.26, 0.003, 0.006),
        ], "mane", radial_segments=4, steps=1)
    head_obj = head.create("Horse_Head_V51", collection, mat, coat_images, uv_offset=head_pivot)
    head_obj.location = head_pivot
    head_obj.parent = root
    objects["Horse_Head_V51"] = head_obj

    leg_origins = {
        "Horse_Leg_0_0_V51": (-0.18, 0.48, 1.31, "front", "near"),
        "Horse_Leg_0_1_V51": (0.18, 0.69, 1.31, "front", "far"),
        "Horse_Leg_1_0_V51": (-0.18, -0.60, 1.30, "hind", "near"),
        "Horse_Leg_1_1_V51": (0.18, -0.85, 1.30, "hind", "far"),
    }
    for name, (x, y, z, kind, side) in leg_origins.items():
        leg = MeshBuilder()
        if kind == "front" and side == "near":
            points = [
                (0, 0, 0, 0.125, 0.11), (0, 0.04, -0.49, 0.075, 0.071),
                (0, 0.10, -0.96, 0.052, 0.052), (0, 0.16, -1.17, 0.052, 0.052),
                (0, 0.20, -1.29, 0.095, 0.09),
            ]
        elif kind == "front":
            points = [
                (0, 0, 0, 0.12, 0.105), (0, 0.20, -0.42, 0.074, 0.068),
                (0, 0.29, -0.68, 0.052, 0.05), (0, 0.20, -0.91, 0.081, 0.065),
                (0, 0.25, -0.95, 0.09, 0.065),
            ]
        elif side == "near":
            points = [
                (0, 0, 0, 0.18, 0.16), (0, 0.15, -0.39, 0.12, 0.11),
                (0, -0.02, -0.75, 0.080, 0.075), (0, 0.025, -0.96, 0.058, 0.057),
                (0, 0.16, -1.29, 0.092, 0.088),
            ]
        else:
            points = [
                (0, 0, 0, 0.17, 0.15), (0, -0.23, -0.48, 0.11, 0.10),
                (0, -0.37, -0.72, 0.078, 0.072), (0, -0.48, -0.92, 0.060, 0.058),
                (0, -0.57, -1.29, 0.093, 0.089),
            ]
        # The distal sock is localized to the final 20cm, and the broad hoof
        # toe follows the stepped side silhouette rather than a cylinder.
        def leg_color(point):
            world_z = point.z + z
            if world_z < 0.105:
                return PALETTE["hoof"]
            if world_z < 0.25:
                return PALETTE["sock"]
            return sample_projection(coat_images["side"], Vector((
                (point.y + y + 1.70) / 3.50, 1.0 - world_z / 2.45)))

        # Scapula and croup blend into the barrel; fetlock and hoof stay readable.
        points[0] = (0, 0, 0, 0.14 if kind == "front" else 0.18,
                     0.15 if kind == "front" else 0.17)
        points.insert(0, (0, 0, 0.18, 0.045, 0.05))
        # Add a smooth intermediate ring at the shoulder/stifle transition;
        # preserve the independently authored lower-leg stride.
        upper = points[1]
        lower = points[2]
        points.insert(2, tuple((a + b) * 0.5 for a, b in zip(upper, lower)))
        leg.add_loft(points, leg_color, radial_segments=7, steps=2)
        if not (kind == "front" and side == "far"):
            minimum = min(point[2] + z for point in leg.vertices)
            for index, (vx, vy, vz) in enumerate(leg.vertices):
                world_z = vz + z
                if world_z < 0.24:
                    grounded_z = 0.24 * (world_z - minimum) / (0.24 - minimum)
                    leg.vertices[index] = (vx, vy, grounded_z - z)
        leg_obj = leg.create(name, collection, mat, coat_images, uv_offset=(x, y, z))
        leg_obj.location = (x, y, z)
        leg_obj.parent = root
        objects[name] = leg_obj

    tail_pivot = Vector((0.0, -0.84, 1.45))
    tail = MeshBuilder()
    for strand in range(3):
        x = (strand - 1.0) * 0.026
        sway = (strand - 1.0) * 0.024
        tail.add_loft([
            (x * 0.14, 0, 0.0, 0.062, 0.065),
            (x * 0.28, -0.14 + sway * 0.2, -0.18, 0.080, 0.084),
            (x * 0.48, -0.32 + sway * 0.4, -0.35, 0.09, 0.10),
            (x * 0.72, -0.51 + sway * 0.62, -0.47, 0.075, 0.09),
            (x, -0.67 + sway, -0.48, 0.038, 0.050),
            (x * 1.05, -0.78 + sway * 1.1, -0.46, 0.003, 0.005),
        ], "mane" if strand % 2 else "mane_light", radial_segments=3, steps=1)
    tail_obj = tail.create("Horse_Tail_V51", collection, mat, coat_images, uv_offset=tail_pivot)
    tail_obj.location = tail_pivot
    tail_obj.parent = root
    objects["Horse_Tail_V51"] = tail_obj
    body_bounds = verify_bounds("Horse_Body_V51", objects["Horse_Body_V51"])
    head_bounds = verify_bounds("Horse_Head_V51", head_obj)
    verify_overlap("Horse_Body_V51", body_bounds, "Horse_Head_V51", head_bounds, "z", 0.005)
    for name, obj in objects.items():
        if "Leg" in name or "Tail" in name:
            bounds = verify_bounds(name, obj)
            for axis in "xyz":
                verify_overlap("Horse_Body_V51", body_bounds, name, bounds, axis, 0.005)
    return root, objects


def render_previews(objects):
    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    previous_world = scene.world
    previous_engine = scene.render.engine
    previous_resolution = (scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage)
    previous_filepath = scene.render.filepath
    previous_color_transform = scene.view_settings.view_transform
    previous_camera = scene.camera
    hidden_states = {
        obj.name: obj.hide_render for obj in scene.objects if obj not in objects.values()
    }
    for name in hidden_states:
        obj = scene.objects.get(name)
        if obj:
            obj.hide_render = True
    camera_data = bpy.data.cameras.new("CAM_Horse_Review")
    camera = bpy.data.objects.new("CAM_Horse_Review", camera_data)
    scene.collection.objects.link(camera)
    scene.camera = camera
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = 5.0
    camera.data.lens = 55
    camera.location = (5.5, 0.23, 1.13)
    camera.rotation_euler = (Vector((0, 0.22, 1.02)) - camera.location).to_track_quat("-Z", "Y").to_euler()
    created_lights = []
    for name, location, energy, size in (
        ("LGT_Horse_Key", (3.2, -3.4, 5.0), 55, 4.0),
        ("LGT_Horse_Fill", (-3.0, -0.4, 2.6), 28, 3.2),
        ("LGT_Horse_Rim", (1.5, 3.2, 3.8), 72, 2.7),
    ):
        data = bpy.data.lights.new(name, "AREA")
        data.energy = energy
        data.shape = "DISK"
        data.size = size
        light = bpy.data.objects.new(name, data)
        scene.collection.objects.link(light)
        created_lights.append(light)
        light.location = location
        light.rotation_euler = (Vector((0, 0.3, 1.0)) - light.location).to_track_quat("-Z", "Y").to_euler()
    world = bpy.data.worlds.new("WRLD_Horse_WhiteStudio")
    world.use_nodes = True
    world.node_tree.nodes.get("Background").inputs["Color"].default_value = (1, 1, 1, 1)
    background = next(node for node in world.node_tree.nodes if node.type == "BACKGROUND")
    background.inputs["Strength"].default_value = 0.60
    # Keep lighting soft while making the camera background exactly white.
    light_path = world.node_tree.nodes.new("ShaderNodeLightPath")
    camera_white = world.node_tree.nodes.new("ShaderNodeBackground")
    camera_white.inputs["Color"].default_value = (1, 1, 1, 1)
    camera_white.inputs["Strength"].default_value = 1.0
    mix = world.node_tree.nodes.new("ShaderNodeMixShader")
    world.node_tree.links.new(light_path.outputs["Is Camera Ray"], mix.inputs[0])
    world.node_tree.links.new(background.outputs[0], mix.inputs[1])
    world.node_tree.links.new(camera_white.outputs[0], mix.inputs[2])
    output = next(node for node in world.node_tree.nodes if node.type == "OUTPUT_WORLD")
    world.node_tree.links.new(mix.outputs[0], output.inputs["Surface"])
    scene.world = world
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 900
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.film_transparent = False
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0
    scene.display.shading.light = "STUDIO"
    scene.display.shading.color_type = "MATERIAL"
    scene.render.filepath = str(PREVIEW_DIR / "horse-side-silhouette.png")
    original_materials = {obj: list(obj.data.materials) for obj in objects.values()}
    silhouette = bpy.data.materials.new("MAT_Horse_Silhouette_Review")
    silhouette.diffuse_color = (0.66, 0.68, 0.72, 1.0)
    silhouette.use_nodes = True
    silhouette_shader = next(node for node in silhouette.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
    silhouette_shader.inputs["Base Color"].default_value = silhouette.diffuse_color
    silhouette_shader.inputs["Roughness"].default_value = 0.88
    for obj in objects.values():
        obj.data.materials.clear()
        obj.data.materials.append(silhouette)
    bpy.ops.render.render(write_still=True)
    for obj, materials in original_materials.items():
        obj.data.materials.clear()
        for original in materials:
            obj.data.materials.append(original)
    bpy.data.materials.remove(silhouette)
    review_target = Vector((0, 0.22, 1.18))
    for label, direction in (
        ("front", (0, 5.2, 1.35)),
        ("back", (0, -5.2, 1.35)),
        ("side", (5.5, 0.15, 1.2)),
        ("three-quarter", (4.5, 4.3, 2.45)),
    ):
        camera.location = direction
        camera.rotation_euler = (review_target - camera.location).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = str(PREVIEW_DIR / f"horse-{label}.png")
        bpy.ops.render.render(write_still=True)
    for obj in [camera, *created_lights]:
        if obj:
            bpy.data.objects.remove(obj, do_unlink=True)
    scene.camera = previous_camera
    scene.world = previous_world
    bpy.data.worlds.remove(world)
    scene.render.engine = previous_engine
    scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = previous_resolution
    scene.render.filepath = previous_filepath
    scene.view_settings.view_transform = previous_color_transform
    for name, was_hidden in hidden_states.items():
        obj = bpy.data.objects.get(name)
        if obj:
            obj.hide_render = was_hidden


def export_glb(root, objects):
    DEST.parent.mkdir(parents=True, exist_ok=True)
    if sum(len(obj.data.loop_triangles) for obj in objects.values()) > 2000:
        raise RuntimeError("Horse exceeds the 2,000-triangle budget")
    for obj in objects.values():
        if not mesh_is_watertight(obj.data):
            raise RuntimeError(f"Non-manifold horse mesh: {obj.name}")
        if min((obj.matrix_world @ vertex.co).z for vertex in obj.data.vertices) < -0.00001:
            raise RuntimeError(f"Horse mesh extends below the ground: {obj.name}")
    for obj in objects.values():
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    source_scene = bpy.context.window.scene
    export_scene = bpy.data.scenes.new("COL_FantasyHorse_ExportOnly")
    export_scene.collection.objects.link(root)
    for obj in objects.values():
        export_scene.collection.objects.link(obj)
    bpy.context.window.scene = export_scene
    bpy.context.window.view_layer = export_scene.view_layers[0]
    for obj in export_scene.objects:
        obj.select_set(False)
    root.select_set(True)
    for obj in objects.values():
        obj.select_set(True)
    bpy.context.view_layer.objects.active = root
    temporary = DEST.with_name(DEST.stem + ".tmp.glb")
    bpy.ops.export_scene.gltf(
        filepath=str(temporary),
        export_format="GLB",
        use_selection=True,
        use_active_scene=True,
        export_yup=True,
        export_apply=True,
        export_animations=False,
        export_copyright="Original GeneralsAndWarriors horse mesh: Blender ellipse-section lofting and blended side/dorsal coat projections.",
    )
    bpy.context.window.scene = source_scene
    bpy.context.window.view_layer = source_scene.view_layers[0]
    bpy.data.scenes.remove(export_scene)
    raw = temporary.read_bytes()
    if raw[:4] != b"glTF" or struct.unpack_from("<I", raw, 4)[0] != 2:
        raise RuntimeError("Horse export did not produce a GLB2 container")
    json_length = struct.unpack_from("<I", raw, 12)[0]
    document = json.loads(raw[20:20 + json_length])
    exported_nodes = {node.get("name", "") for node in document.get("nodes", [])}
    expected = {"ASSET_fantasy-horse-v51", *objects.keys()}
    if exported_nodes != expected:
        raise RuntimeError(f"Unexpected GLB nodes: expected {sorted(expected)}, got {sorted(exported_nodes)}")
    if any(mesh.get("name", "").startswith("Cube") for mesh in document.get("meshes", [])):
        raise RuntimeError("Unrelated Blender template Cube leaked into the horse export")
    if len(document.get("materials", [])) != 1:
        raise RuntimeError(f"Expected one shared horse material, found {len(document.get('materials', []))}")
    temporary.replace(DEST)
    return len(raw)


root, nodes = create_scene_assets()
render_previews(nodes)
file_bytes = export_glb(root, nodes)
bpy.data.libraries.write(
    str(ROOT / "assets_src" / "blender" / "fantasy_horse.blend"),
    {bpy.data.collections[COLLECTION_NAME]},
    fake_user=True, compress=True,
)
triangle_total = sum(len(obj.data.loop_triangles) for obj in nodes.values())
if triangle_total > 2000:
    raise RuntimeError(f"Fantasy horse exceeds the 2,000-triangle budget: {triangle_total}")
materials = sorted({material.name for obj in nodes.values() for material in obj.data.materials})
all_vertices = [
    obj.matrix_world @ vertex.co
    for obj in nodes.values()
    for vertex in obj.data.vertices
]
report = {
    "file": str(DEST.relative_to(ROOT)).replace("\\", "/"),
    "bytes": file_bytes,
    "triangles": triangle_total,
    "boundsMeters": {
        axis: [min(point[index] for point in all_vertices), max(point[index] for point in all_vertices)]
        for index, axis in enumerate("xyz")
    },
    "materials": materials,
    "referenceImage": str(REFERENCE_IMAGE.relative_to(ROOT)).replace("\\", "/"),
    "coatProjections": [str(COAT_SIDE.relative_to(ROOT)).replace("\\", "/"),
                        str(COAT_BACK.relative_to(ROOT)).replace("\\", "/")],
    "nodes": {
        name: {
            "triangles": len(obj.data.loop_triangles),
            "vertices": len(obj.data.vertices),
            "location": list(obj.location),
            "dimensions": list(obj.dimensions),
            "watertight": mesh_is_watertight(obj.data),
            "colorAttribute": obj.data.color_attributes.get("Color") is not None,
            "uvLayers": sorted(layer.name for layer in obj.data.uv_layers),
        }
        for name, obj in nodes.items()
    },
    "screenshots": [
        "output/blender/horse-side-silhouette.png",
        "output/blender/horse-front.png",
        "output/blender/horse-back.png",
        "output/blender/horse-side.png",
        "output/blender/horse-three-quarter.png",
    ],
}
REPORT.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
print(json.dumps(report))
