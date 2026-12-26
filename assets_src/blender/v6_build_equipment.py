"""V6 equipment detail pass. Run main() through the live Blender MCP.

Production brief
----------------
Seven stylized fantasy hand props, 800-1800 triangles each, meters, grip at
the unchanged local origin. Preserve source silhouette, attachment direction,
root/mesh names, and a single shared vertex-color material. No textures,
subdivision, characters, horse, global scene cleanup, or global manifest rebuild.

Active skills: blender-director -> hard-surface / prop-artist ->
blender-assembly -> qa-review. Authoring is engine-space (+Y up, +Z forward);
the one conversion to Blender coordinates is (x, -z, y).

Connection map (all lengths in meters; checked below, before export)
------------------------------------------------------------------
Sword/greatsword:
  grip/source -> raised helical leather wrap          overlap >= .005
  original guard -> two swept, open gold scrolls      overlap >= .005
  original front gem -> recessed eight-sided bezel   overlap >= .005
  blade/source -> two raised silver/gold ridge inlays overlap >= .005
  pommel/source -> gold cap bezel and inset gem       overlap >= .005
Spear/lance:
  shaft/source -> socket collars, handwrap, butt cap  overlap >= .005
  spearhead/source -> central ridge + wing engravings overlap >= .005
  ferrule/source -> four curved socket brackets      overlap >= .005
  lance guard/source -> raised radial gold flutes     overlap >= .005
Composite bow:
  limbs/source -> horn-tip sleeves + inlaid limb ribs overlap >= .005
  grip/source -> raised helical wrap and gem bezel    overlap >= .005
  limb tips/source -> doubled twisted bowstring ends overlap >= .005
Crossbow:
  stock/source -> cheek plates, butt ring, windlass   overlap >= .005
  prod/source -> gold end sleeves + raised inlay      overlap >= .005
  rail/source -> sights, bolt keeper and bolt         overlap >= .005
  trigger/source -> finger guard loop                overlap >= .005
Shield:
  shield/source -> curved swept feather relief       overlap >= .005
  shield/source -> raised border, studs, boss bezel   overlap >= .005
  shield/source -> inset grip plates on back          overlap >= .005

The original source surface is retained, including its existing authored bevels
and diamond blade ridges. New parts are closed meshes with real cross sections,
not triangulated coplanar subdivision. Fine wire attachments use an explicit
radius-aware test rather than pretending their diameter is .005 on every axis.

This file deliberately imports bpy only inside build_in_blender(). Pure Python:
    python assets_src/blender/v6_build_equipment.py --audit-only
Blender MCP:
    import runpy
    ns = runpy.run_path(r".../assets_src/blender/v6_build_equipment.py")
    result = ns["main"]()
Parent task owns screenshot review and final visual acceptance.
"""

from __future__ import annotations

import collections
import hashlib
import json
import math
import os
from pathlib import Path
import struct
import sys


PROJECT = Path(__file__).resolve().parents[2]
MODEL_DIR = PROJECT / "public" / "models"
SOURCE_DIR = Path(__file__).resolve().parent
PACK_ID = "equipment-v6"
PACK_FILE = "equipment/equipment_v6.glb"
AUDIT_PATH = SOURCE_DIR / "v6_equipment_audit.json"
PLANNED_AUDIT_PATH = SOURCE_DIR / "v6_equipment_geometry_audit.json"
BLEND_PATH = SOURCE_DIR / "v6_equipment.blend"
EPS = 1e-8

PALETTE = {
    "silver": "D8E9F0", "bright": "F1F6F4", "steel": "91ACC5",
    "gold": "D8B66B", "goldlight": "F6D991", "gem": "52BFD8",
    "wood": "946243", "woodlight": "BA8A5E", "leather": "6C4C46",
    "blue": "538EBC", "dark": "354459", "cloth": "FFFFFF",
}

SPECS = {
    "sword": ("equipment/equipment.glb", "ASSET_sword", "SM_sword", 298),
    "greatsword": ("equipment/equipment.glb", "ASSET_greatsword", "SM_greatsword", 338),
    "spear": ("equipment/equipment.glb", "ASSET_spear", "SM_spear", 168),
    "lance": ("equipment/equipment.glb", "ASSET_lance", "SM_lance", 204),
    "composite-bow": ("equipment/equipment.glb", "ASSET_composite-bow", "SM_composite_bow", 296),
    "crossbow": ("equipment/equipment.glb", "ASSET_crossbow", "SM_crossbow", 164),
    "kite-shield": (
        "equipment/sculta_kite_shield.glb", "ASSET_sculta-kite-shield-v51",
        "SM_sculta_kite_shield-v51", 724,
    ),
}


def add(a, b):
    return tuple(x + y for x, y in zip(a, b))


def sub(a, b):
    return tuple(x - y for x, y in zip(a, b))


def mul(a, scalar):
    return tuple(x * scalar for x in a)


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0])


def norm(a):
    length = math.sqrt(dot(a, a))
    if length < EPS:
        raise ValueError("Zero-length directed geometry")
    return mul(a, 1 / length)


def rgba(color):
    if not isinstance(color, str):
        return tuple(color)
    raw = PALETTE.get(color, color).lstrip("#")
    values = [int(raw[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4
                 for c in values) + (1.,)


def bounds(vertices):
    return {axis: [min(v[i] for v in vertices), max(v[i] for v in vertices)]
            for i, axis in enumerate("xyz")}


def repair_source_winding(vertices, faces):
    """Orient through position seams, retaining vertices/colors/connectivity.

    Imported Sculta faces split their indices at every authored corner. Running
    recalc_face_normals on that split mesh cannot propagate orientation. This
    adjacency is geometric only; export vertices are deliberately not welded.
    """
    keys = [tuple(round(c, 6) for c in p) for p in vertices]
    edge_uses = collections.defaultdict(list)
    for i, face in enumerate(faces):
        for a, b in zip(face, face[1:] + face[:1]):
            ka, kb = keys[a], keys[b]
            edge = tuple(sorted((ka, kb)))
            edge_uses[edge].append((i, ka == edge[0]))
    neighbors = collections.defaultdict(list)
    for uses in edge_uses.values():
        if len(uses) == 2:
            (a, da), (b, db) = uses
            neighbors[a].append((b, da == db))
            neighbors[b].append((a, da == db))
    flips, components, conflicts = {}, [], 0
    for first in range(len(faces)):
        if first in flips:
            continue
        flips[first] = False
        queue, component = [first], []
        while queue:
            i = queue.pop()
            component.append(i)
            for j, same_direction in neighbors[i]:
                required = flips[i] != same_direction
                if j in flips:
                    conflicts += flips[j] != required
                else:
                    flips[j] = required
                    queue.append(j)
        components.append(component)
    result = [tuple(reversed(f)) if flips[i] else f for i, f in enumerate(faces)]
    for component in components:
        volume = sum(dot(vertices[result[i][0]],
                         cross(vertices[result[i][1]], vertices[result[i][2]])) / 6
                     for i in component)
        if volume < 0:
            for i in component:
                result[i] = tuple(reversed(result[i]))
    return result, {
        "flippedTriangles": sum(a != b for a, b in zip(faces, result)),
        "components": len(components), "adjacencyConflicts": conflicts,
        "nonManifoldPositionEdges": sum(len(use) != 2 for use in edge_uses.values()),
        "weldToleranceForAuditOnly": .000001,
    }


def read_glb(path):
    raw = Path(path).read_bytes()
    magic, version, total = struct.unpack_from("<4sII", raw)
    if magic != b"glTF" or version != 2 or total != len(raw):
        raise ValueError(f"Not a complete glTF2 GLB: {path}")
    offset, document, binary = 12, None, b""
    while offset < len(raw):
        size, kind = struct.unpack_from("<II", raw, offset)
        chunk = raw[offset + 8:offset + 8 + size]
        if kind == 0x4E4F534A:
            document = json.loads(chunk)
        elif kind == 0x004E4942:
            binary = chunk
        offset += 8 + size
    if document is None:
        raise ValueError(f"No JSON chunk: {path}")
    return document, binary, raw


def accessor(document, binary, index):
    item = document["accessors"][index]
    view = document["bufferViews"][item["bufferView"]]
    component, width = {
        5120: ("b", 1), 5121: ("B", 1), 5122: ("h", 2),
        5123: ("H", 2), 5125: ("I", 4), 5126: ("f", 4),
    }[item["componentType"]]
    count = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4,
             "MAT4": 16}[item["type"]]
    start = view.get("byteOffset", 0) + item.get("byteOffset", 0)
    stride = view.get("byteStride", width * count)
    values = [struct.unpack_from("<" + component * count, binary, start + i * stride)
              for i in range(item["count"])]
    if item.get("normalized") and component != "f":
        maximum = {5120: 127, 5121: 255, 5122: 32767,
                   5123: 65535, 5125: 4294967295}[item["componentType"]]
        values = [tuple(max(-1., c / maximum) for c in value) for value in values]
    return values


class EquipmentMesh:
    """Indexed, colored, closed-shell detail geometry in engine coordinates."""

    def __init__(self, asset_id):
        self.asset_id = asset_id
        self.vertices, self.faces, self.colors, self.smooth = [], [], [], []
        self.parts, self.connections = {}, []
        self.source_hash = ""
        self.source_winding = {}

    def part(self, name, vertices, faces, color="gold", smooth=False, colors=None):
        if name in self.parts:
            raise ValueError(f"Duplicate detail part: {self.asset_id}/{name}")
        offset = len(self.vertices)
        first_face = len(self.faces)
        self.vertices.extend(tuple(p) for p in vertices)
        self.colors.extend([rgba(color)] * len(vertices) if colors is None
                           else [rgba(c) for c in colors])
        # All triangles are authored here, so Blender and GLB count identically.
        for face in faces:
            for i in range(1, len(face) - 1):
                self.faces.append((offset + face[0], offset + face[i], offset + face[i + 1]))
                self.smooth.append(bool(smooth))
        self.parts[name] = {
            "vertexStart": offset, "vertexEnd": len(self.vertices),
            "faceStart": first_face, "faceEnd": len(self.faces),
        }
        return name

    def part_vertices(self, name):
        p = self.parts[name]
        return self.vertices[p["vertexStart"]:p["vertexEnd"]]

    def part_bounds(self, name):
        return bounds(self.part_vertices(name))

    def source_z_hits(self, x, y, part="source"):
        """Measure actual part face depths/orientations at XY."""
        result = []
        source = self.parts[part]
        for face in self.faces[source["faceStart"]:source["faceEnd"]]:
            a, b, c = (self.vertices[i] for i in face)
            determinant = ((b[1] - c[1]) * (a[0] - c[0])
                           + (c[0] - b[0]) * (a[1] - c[1]))
            if abs(determinant) < 1e-12:
                continue
            s = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / determinant
            t = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / determinant
            if s >= -1e-7 and t >= -1e-7 and s + t <= 1 + 1e-7:
                z = s * a[2] + t * b[2] + (1 - s - t) * c[2]
                nz = cross(sub(b, a), sub(c, a))[2]
                result.append((z, 1 if nz < 0 else -1))
        return sorted(set((round(z, 8), direction) for z, direction in result))

    def source_z_surfaces(self, x, y):
        result = self.source_z_hits(x, y)
        if not result:
            raise ValueError(f"{self.asset_id}: detail has no source surface at {(x, y)}")
        return [z for z, _ in result]

    def source_volume_depth(self, point, part="source"):
        """Signed-Z section test for the union of a part's closed volumes."""
        winding, start, maximum_depth = 0, None, -1.
        for z, change in self.source_z_hits(point[0], point[1], part):
            before = winding
            winding += change
            if before <= 0 < winding:
                start = z
            if before > 0 >= winding and start is not None:
                if start - 1e-7 <= point[2] <= z + 1e-7:
                    maximum_depth = max(maximum_depth, min(point[2] - start, z - point[2]))
        return maximum_depth

    def connect(self, a, b="source", minimum=.005, axis=None):
        """Numeric envelope overlap; exact contact uses authored inset dimensions."""
        ba, bb = self.part_bounds(a), self.part_bounds(b)
        overlaps = {key: min(ba[key][1], bb[key][1]) - max(ba[key][0], bb[key][0])
                    for key in "xyz"}
        tested = [overlaps[axis]] if axis else list(overlaps.values())
        ok = all(v >= minimum - 1e-7 for v in tested)
        self.connections.append({
            "parts": [a, b], "overlap": overlaps, "minimum": minimum,
            "axis": axis or "xyz", "passed": ok,
        })
        if not ok:
            raise ValueError(f"{self.asset_id}: gap in {a}/{b}: {overlaps}")
        return a

    def tube(self, name, path, radius, color="gold", sides=6, closed=False,
             radii=None, smooth=True):
        """Explicit A/B frames; no cylinder rotations or object scaling."""
        vertices, faces = [], []
        radii = radii or [radius] * len(path)
        last_right = None
        for i, point in enumerate(path):
            if closed:
                tangent = norm(sub(path[(i + 1) % len(path)], path[i - 1]))
            elif i == 0:
                tangent = norm(sub(path[1], point))
            elif i == len(path) - 1:
                tangent = norm(sub(point, path[i - 1]))
            else:
                tangent = norm(sub(path[i + 1], path[i - 1]))
            ref = (0., 0., 1.) if abs(tangent[2]) < .9 else (0., 1., 0.)
            right = norm(cross(tangent, ref))
            if last_right is not None and dot(right, last_right) < 0:
                right = mul(right, -1.)
            up = norm(cross(right, tangent))
            last_right = right
            local_radius = radii[i]
            if isinstance(local_radius, (float, int)):
                rx = ry = local_radius
            else:
                rx, ry = local_radius
            for k in range(sides):
                angle = math.tau * k / sides
                vertices.append(add(point, add(mul(right, math.cos(angle) * rx),
                                               mul(up, math.sin(angle) * ry))))
        segment_count = len(path) if closed else len(path) - 1
        for i in range(segment_count):
            following = (i + 1) % len(path)
            for k in range(sides):
                j = (k + 1) % sides
                faces.append((i * sides + k, following * sides + k,
                              following * sides + j, i * sides + j))
        if not closed:
            # Triangle fans use an interior cap center, avoiding collinear ear caps.
            for i, reverse in ((0, True), (len(path) - 1, False)):
                center = len(vertices)
                vertices.append(path[i])
                for k in range(sides):
                    a, b = i * sides + k, i * sides + (k + 1) % sides
                    faces.append((center, b, a) if reverse else (center, a, b))
        return self.part(name, vertices, faces, color, smooth)

    def band(self, name, y0, y1, radius, color="gold", sides=8, cx=0., cz=0.):
        return self.tube(name, [(cx, y0, cz), (cx, y1, cz)], radius,
                         color, sides)

    def loop(self, name, center, rx, ry, wire, color="gold", segments=12,
             sides=4, plane="xy"):
        path = []
        for i in range(segments):
            angle = i * math.tau / segments
            a, b = rx * math.cos(angle), ry * math.sin(angle)
            p = (a, b, 0.) if plane == "xy" else (
                (a, 0., b) if plane == "xz" else (0., a, b))
            path.append(add(center, p))
        return self.tube(name, path, wire, color, sides, closed=True)

    def gem(self, name, center, rx, ry, depth, color="gem", sides=8):
        # Explicit crown, girdle, pavilion, not UV-sphere subdivisions.
        vertices, faces = [], []
        for scale, z in ((.65, -depth * .52), (1., 0.), (.64, depth * .46)):
            for k in range(sides):
                a = k * math.tau / sides
                vertices.append(add(center, (math.cos(a) * rx * scale,
                                              math.sin(a) * ry * scale, z)))
        for j in range(2):
            for k in range(sides):
                n = (k + 1) % sides
                faces.append((j * sides + k, j * sides + n,
                              (j + 1) * sides + n, (j + 1) * sides + k))
        for row, z, rev in ((0, -depth * .52, True), (2, depth * .72, False)):
            c = len(vertices)
            vertices.append(add(center, (0., 0., z)))
            for k in range(sides):
                a, b = row * sides + k, row * sides + (k + 1) % sides
                faces.append((c, b, a) if rev else (c, a, b))
        return self.part(name, vertices, faces, color)

    def box(self, name, center, dimensions, color="gold", bevel=.003):
        """Eight-sided chamfered stock/plate; dimensions are full extents."""
        hx, hy, hz = (d * .5 for d in dimensions)
        b = min(bevel, hx * .7, hy * .7)
        section = [(-hx + b, -hy), (hx - b, -hy), (hx, -hy + b),
                   (hx, hy - b), (hx - b, hy), (-hx + b, hy),
                   (-hx, hy - b), (-hx, -hy + b)]
        vertices = [add(center, (x, y, z))
                    for z in (-hz, hz) for x, y in section]
        faces = []
        for k in range(8):
            j = (k + 1) % 8
            faces.append((k, j, j + 8, k + 8))
        faces.extend((tuple(reversed(range(8))), tuple(range(8, 16))))
        return self.part(name, vertices, faces, color)

    def helix(self, name, y0, y1, radius, wire, turns, color="leather",
              samples_per_turn=6, sides=4):
        count = round(turns * samples_per_turn)
        path = [(radius * math.cos(i * math.tau * turns / count),
                 y0 + (y1 - y0) * i / count,
                 radius * math.sin(i * math.tau * turns / count))
                for i in range(count + 1)]
        return self.tube(name, path, wire, color, sides)


def source_mesh(asset_id):
    file, root_name, mesh_name, expected = SPECS[asset_id]
    document, binary, raw = read_glb(MODEL_DIR / file)
    nodes = document["nodes"]
    root = next(n for n in nodes if n.get("name") == root_name)
    mesh_node = next(n for n in nodes if n.get("name") == mesh_name)
    for n in (root, mesh_node):
        for field, identity in (("translation", [0, 0, 0]), ("scale", [1, 1, 1]),
                                ("rotation", [0, 0, 0, 1])):
            if n.get(field, identity) != identity:
                raise ValueError(f"Source {mesh_name} has non-identity {field}")
        if "matrix" in n and n["matrix"] != [1, 0, 0, 0, 0, 1, 0, 0,
                                             0, 0, 1, 0, 0, 0, 0, 1]:
            raise ValueError(f"Source {mesh_name} has non-identity matrix")
    mesh = EquipmentMesh(asset_id)
    vertices, colors, faces = [], [], []
    for primitive in document["meshes"][mesh_node["mesh"]]["primitives"]:
        if primitive.get("mode", 4) != 4:
            raise ValueError("Source must be triangles")
        start = len(vertices)
        positions = accessor(document, binary, primitive["attributes"]["POSITION"])
        vertices.extend(positions)
        color_index = primitive["attributes"].get("COLOR_0")
        primitive_colors = accessor(document, binary, color_index) if color_index is not None else [
            rgba("silver")] * len(positions)
        colors.extend(tuple(c) + (1.,) if len(c) == 3 else c for c in primitive_colors)
        indices = [v[0] for v in accessor(document, binary, primitive["indices"])]
        faces.extend(tuple(start + indices[i + j] for j in range(3))
                     for i in range(0, len(indices), 3))
    if len(faces) != expected:
        raise ValueError(f"Unexpected source count for {asset_id}: {len(faces)}, expected {expected}")
    faces, mesh.source_winding = repair_source_winding(vertices, faces)
    mesh.part("source", vertices, faces, colors=colors)
    mesh.source_hash = hashlib.sha256(raw).hexdigest()
    return mesh


def detail_sword(mesh, long=False):
    hilt = .30 if long else .22
    # Recess wrap into the existing eight-sided leather grip.
    mesh.connect(mesh.helix("raised_leather_grip", -hilt + .022, .105,
                            .027, .005, 4.2 if long else 3.2, "woodlight"))
    mesh.connect(mesh.band("grip_collar_upper", .085, .113, .033, sides=10))
    mesh.connect(mesh.band("grip_collar_lower", -hilt + .004, -hilt + .029,
                           .032, sides=10))
    for side in (-1, 1):
        path = [(side * .045, .139, .009), (side * .096, .171, .012),
                (side * .160, .180, .012), (side * .214, .155, .012),
                (side * .218, .127, .012), (side * .188, .118, .012),
                (side * .173, .141, .012)]
        mesh.connect(mesh.tube(f"guard_open_scroll_{side}", path, .009,
                               "goldlight", 6))
        mesh.connect(mesh.gem(f"guard_gem_{side}", (side * .143, .160, .023),
                              .019, .016, .015, "gem", 6))
        # Four-point raised blade inlay tapers toward the existing blade ridge.
        length = 1.24 if long else .81
        width = .15 if long else .095
        x = width * .17
        mesh.connect(mesh.tube(
            f"blade_ridge_inlay_{side}",
            [(side * x, .193, .025), (side * x * .91, .25, .032),
             (side * x * .61, .15 + length * .62, .027),
             (side * x * .28, .15 + length * .78, .018)],
            .0037, "goldlight", 4, radii=[.0043, .0038, .0031, .0027]))
    mesh.connect(mesh.loop("guard_gem_bezel", (0., .143, .0275), .037,
                           .043, .006, "gold", 10, 4))
    mesh.connect(mesh.loop("pommel_crown", (0., -hilt - .025, .012),
                           .031, .032, .006, "gold", 8, 4))
    mesh.connect(mesh.gem("pommel_stone", (0., -hilt - .025, .025),
                          .023, .025, .014, "gem", 8))


def detail_polearm(mesh, lance=False):
    extra = .35 if lance else 0.
    mesh.connect(mesh.helix("woven_hand_grip", -.075, .135, .030, .0055,
                           3.5, "woodlight", 6))
    mesh.connect(mesh.band("grip_lower_collar", -.108, -.078, .034,
                           "goldlight", 10))
    mesh.connect(mesh.band("grip_upper_collar", .137, .169, .034,
                           "goldlight", 10))
    mesh.connect(mesh.band("butt_iron", -.648, -.564, .027, "steel", 10))
    mesh.connect(mesh.band("butt_gold_rim", -.589, -.563, .030, "gold", 10))
    for i, y in enumerate((.39, .78, 1.27 + extra)):
        mesh.connect(mesh.band(f"shaft_socket_{i}", y, y + .027, .026,
                               "goldlight", 8))
    # Real tapered socket ribs bridge ferrule to shaft, below the silver head.
    for i in range(4):
        a = math.tau * i / 4
        path = [(math.cos(a) * r, y + extra, math.sin(a) * r)
                for r, y in ((.019, 1.18), (.027, 1.24), (.033, 1.29),
                             (.030, 1.345))]
        mesh.connect(mesh.tube(f"ferrule_leaf_{i}", path, .007,
                               "goldlight", 5))
    for side in (-1, 1):
        mesh.connect(mesh.tube(
            f"head_ridge_inlay_{side}",
            [(side * .012, 1.34 + extra, .021),
             (side * .027, 1.47 + extra, .027),
             (side * .014, 1.585 + extra, .018)],
            .004, "goldlight", 4))
    mesh.connect(mesh.gem("socket_gem", (0., 1.295 + extra, .034),
                          .018, .031, .012, "gem", 6))
    if lance:
        for i in range(6):
            a = i * math.tau / 6
            path = [(math.cos(a) * r, y, math.sin(a) * r)
                    for r, y in ((.119, .075), (.087, .121), (.054, .184),
                                 (.030, .211))]
            mesh.connect(mesh.tube(f"guard_flute_{i}", path, .005,
                                   "goldlight", 5))
    else:
        # Gold collars and two engraved chevrons make the long shaft readable.
        for i, y in enumerate((.43, .82)):
            mesh.connect(mesh.band(f"shaft_inset_band_{i}", y, y + .023,
                                   .026, "steel", 8))


def detail_bow(mesh):
    mesh.connect(mesh.helix("braided_grip", -.093, .093, .0285, .0052,
                           3., "woodlight", 6))
    mesh.connect(mesh.band("grip_lower_collar", -.121, -.093, .034, "goldlight", 8))
    mesh.connect(mesh.band("grip_upper_collar", .093, .121, .034, "goldlight", 8))
    for side in (-1, 1):
        # A real horn laminate is raised on each curved limb. Its root is
        # seated below the gold surface, not floating above the bow.
        path = [(.029, side * .10, .022), (.080, side * .18, .034),
                (.154, side * .28, .039), (.176, side * .39, .029),
                (.125, side * .49, .022), (.094, side * .54, .011),
                (.114, side * .598, .010)]
        mesh.connect(mesh.tube(f"horn_limb_inlay_{side}", path, .0065,
                               "woodlight", 5))
        mesh.connect(mesh.tube(
            f"horn_tip_sleeve_{side}",
            [(.092, side * .542, .001), (.103, side * .578, .001),
             (.118, side * .611, .001)],
            .014, "silver", 6, radii=[.016, .014, .011]))
        # Fine, visibly twisted strands share the authored string path.
        # The existing square string remains as the unbroken load-bearing core.
        strand = [(.120 + .004 * math.cos(i * math.tau / 3),
                   side * (.10 + i * .50 / 10),
                   .004 * math.sin(i * math.tau / 3)) for i in range(11)]
        mesh.connect(mesh.tube(f"twisted_string_{side}", strand, .0025,
                               "goldlight", 3), axis="y", minimum=.005)
    mesh.connect(mesh.loop("grip_gem_bezel", (0., 0., .040),
                           .023, .052, .0055, "goldlight", 10, 4))


def detail_crossbow(mesh):
    # Chamfered plates sit into the existing .09m stock.
    for side in (-1, 1):
        mesh.connect(mesh.box(f"stock_cheek_{side}", (side * .040, -.004, .025),
                              (.018, .092, .31), "steel", .009))
        mesh.connect(mesh.tube(
            f"prod_inlay_{side}",
            [(side * .052, .079, .494), (side * .156, .076, .477),
             (side * .262, .065, .441), (side * .370, .045, .378)],
            .006, "goldlight", 5))
        mesh.connect(mesh.tube(
            f"prod_tip_binding_{side}",
            [(side * .364, .036, .387), (side * .393, .031, .371),
             (side * .409, .031, .361)], .021, "gold", 6,
            radii=[.024, .023, .016]))
        # Large rear rivet on each side, oriented explicitly along X.
        mesh.connect(mesh.tube(
            f"windlass_axle_{side}", [(side * .032, -.001, -.016),
                                      (side * .066, -.001, -.016)],
            .021, "gold", 8))
        for i, z in enumerate((-.092, .137)):
            mesh.connect(mesh.gem(f"cheek_rivet_{side}_{i}",
                                  (side * .043, .025, z), .009, .011, .012,
                                  "goldlight", 6))
    mesh.connect(mesh.box("butt_end_plate", (0., -.001, -.245),
                          (.087, .10, .027), "goldlight", .012))
    mesh.connect(mesh.box("lock_housing", (0., .071, -.025),
                          (.073, .040, .10), "gold", .011))
    mesh.connect(mesh.box("front_sight", (0., .079, .464),
                          (.037, .033, .027), "gold", .006))
    mesh.connect(mesh.box("rear_sight", (0., .079, .043),
                          (.043, .032, .029), "gold", .007))
    mesh.connect(mesh.tube("loaded_bolt", [(0., .084, -.045), (0., .084, .495)],
                           .005, "woodlight", 6))
    mesh.connect(mesh.tube(
        "trigger_finger_guard",
        [(-.018, -.073, -.005), (-.027, -.111, -.018),
         (-.020, -.137, -.058), (0., -.142, -.088),
         (.020, -.130, -.064), (.026, -.087, -.042)],
        .006, "goldlight", 5))
    for i in range(3):
        a = math.tau * i / 3
        mesh.connect(mesh.tube(
            f"windlass_spoke_{i}",
            [(.060, -.002 + math.cos(a) * r, -.016 + math.sin(a) * r)
             for r in (.010, .038)], .0045, "gold", 5), "windlass_axle_1")
    mesh.connect(mesh.loop("windlass_wheel", (.060, -.002, -.016),
                           .037, .036, .0055, "goldlight", 10, 4, plane="yz"),
                 "windlass_spoke_0")
    mesh.connect(mesh.gem("lock_stone", (0., .076, -.043),
                          .020, .015, .018, "gem", 8))


def detail_shield(mesh):
    # Measure the actual Sculta panel/cross/bevel depths. An AABB alone cannot
    # establish attachment or prevent a relief being buried inside the panel.
    def front(x, y, relief=.0):
        return min(.136, max(mesh.source_z_surfaces(x, y)) + .001 + relief)

    outline = [(-.222, .280), (-.151, .386), (0., .426), (.151, .386),
               (.222, .280), (.229, .052), (.166, -.215),
               (.073, -.395), (0., -.476), (-.073, -.395),
               (-.166, -.215), (-.229, .052)]
    mesh.connect(mesh.tube(
        "raised_border_inlay",
        [(x, y, front(x, y)) for x, y in outline],
        .006, "goldlight", 5, closed=True))
    mesh.connect(mesh.loop("boss_bezel", (0., .020, .122),
                           .070, .082, .008, "gold", 12, 5))
    mesh.connect(mesh.gem("boss_crown", (0., .020, .133),
                          .047, .058, .013, "gem", 8))
    # Heraldic wings use broad, pointed, overlapping volumes. All seven feathers
    # on each side converge into the boss, making a coherent raised device.
    for side in (-1, 1):
        for i in range(4):
            outer_x = side * (.114 + .021 * i)
            outer_y = .225 - .064 * i
            inner_x, inner_y = side * .037, .045 - i * .010
            mid_x, mid_y = side * (.080 + i * .009), .124 - i * .033
            path = [(inner_x, inner_y, front(inner_x, inner_y)),
                    (mid_x, mid_y, front(mid_x, mid_y)),
                    (outer_x, outer_y, front(outer_x, outer_y))]
            mesh.connect(mesh.tube(
                f"heraldic_feather_{side}_{i}", path, .012, "goldlight" if i % 2 else "silver",
                5, radii=[(.014, .009), (.018, .010), (.004, .004)]))
        for i, (x, y) in enumerate(((.171, .326), (.211, .139),
                                     (.150, -.207), (.067, -.386))):
            x *= side
            mesh.connect(mesh.gem(f"border_stud_{side}_{i}",
                                  (x, y, front(x, y)),
                                  .009, .012, .012, "gold", 6))
    mesh.connect(mesh.tube("crest_lower_spine",
                           [(0., y, front(0., y)) for y in (-.017, -.174, -.320)],
                           .009, "gold", 6))
    # Rear grip plates seat into measured panel back, behind the face decoration.
    for side in (-1, 1):
        x, y = side * .083, .010
        rear = min(mesh.source_z_surfaces(x, y))
        mesh.connect(mesh.box(f"rear_grip_plate_{side}", (x, y, rear + .003),
                              (.047, .108, .018), "leather", .010))


def build_meshes():
    meshes = {}
    for asset_id in SPECS:
        mesh = source_mesh(asset_id)
        if asset_id in ("sword", "greatsword"):
            detail_sword(mesh, asset_id == "greatsword")
        elif asset_id in ("spear", "lance"):
            detail_polearm(mesh, asset_id == "lance")
        elif asset_id == "composite-bow":
            detail_bow(mesh)
        elif asset_id == "crossbow":
            detail_crossbow(mesh)
        else:
            detail_shield(mesh)
        meshes[asset_id] = mesh
    return meshes


def audit_mesh(mesh):
    """Validate new detail shells separately from retained imported topology."""
    source_bounds = mesh.part_bounds("source")
    current_bounds = bounds(mesh.vertices)
    bounds_delta = {axis: [current_bounds[axis][i] - source_bounds[axis][i]
                           for i in range(2)] for axis in "xyz"}
    # A submillimeter floating-point allowance, no silent scaling to fit.
    dimensions_ok = all(current_bounds[a][0] >= source_bounds[a][0] - .001
                        and current_bounds[a][1] <= source_bounds[a][1] + .001
                        for a in "xyz")
    non_finite = [i for i, p in enumerate(mesh.vertices) if not all(math.isfinite(x) for x in p)]
    detail_degenerate, open_details, inverted_details = [], [], []
    contact_warnings = []
    part_reports = {}
    for name, part in mesh.parts.items():
        first, end = part["faceStart"], part["faceEnd"]
        faces = mesh.faces[first:end]
        edges, degenerate, volume = collections.Counter(), [], 0.
        for i, (a, b, c) in enumerate(faces, first):
            va, vb, vc = (mesh.vertices[n] for n in (a, b, c))
            area2 = math.sqrt(dot(cross(sub(vb, va), sub(vc, va)),
                                  cross(sub(vb, va), sub(vc, va))))
            if area2 < 1e-11:
                degenerate.append(i)
            for e in ((a, b), (b, c), (c, a)):
                edges[tuple(sorted(e))] += 1
            volume += dot(va, cross(vb, vc)) / 6.
        bad_edges = sum(1 for use in edges.values() if use != 2)
        if name != "source":
            detail_degenerate.extend(degenerate)
            if bad_edges:
                open_details.append(name)
            if abs(volume) < 1e-12:
                inverted_details.append(name)
        contact = None
        if name != "source":
            # Vertex and triangle-center probes make contact checks sensitive
            # to the source shape, rather than merely its global bounding box.
            vv = mesh.part_vertices(name)
            samples = vv[::max(1, len(vv) // 28)]
            samples += [tuple(sum(mesh.vertices[index][axis] for index in face) / 3
                              for axis in range(3))
                        for face in faces[::max(1, len(faces) // 20)]]
            target = next((c["parts"][1] for c in mesh.connections
                           if c["parts"][0] == name), "source")
            depths = [mesh.source_volume_depth(point, target) for point in samples]
            inside = sum(d >= -1e-7 for d in depths)
            contact = {"samples": len(samples), "insideSourceVolume": inside,
                       "maximumZInset": max(depths), "target": target,
                       "passed": inside > 0}
            if not inside:
                contact_warnings.append(name)
        part_reports[name] = {
            "triangles": end - first, "bounds": mesh.part_bounds(name),
            "nonManifoldIndexedEdges": bad_edges, "degenerateTriangles": len(degenerate),
            "signedVolume": volume,
            "attachmentVolumeContact": contact,
        }
    passed = (800 <= len(mesh.faces) <= 1800 and dimensions_ok and not non_finite
              and not detail_degenerate and not open_details and not inverted_details
              and not contact_warnings and not mesh.source_winding["adjacencyConflicts"]
              and not mesh.source_winding["nonManifoldPositionEdges"]
              and all(c["passed"] for c in mesh.connections))
    return {
        "asset": mesh.asset_id, "root": SPECS[mesh.asset_id][1],
        "node": SPECS[mesh.asset_id][2],
        "sourceFile": SPECS[mesh.asset_id][0], "sourceSha256": mesh.source_hash,
        "sourceWindingRepair": mesh.source_winding,
        "sourceTriangles": SPECS[mesh.asset_id][3],
        "triangles": len(mesh.faces), "addedTriangles": len(mesh.faces) - SPECS[mesh.asset_id][3],
        "budget": [800, 1800], "vertices": len(mesh.vertices),
        "sourceBounds": source_bounds, "bounds": current_bounds,
        "boundsDelta": bounds_delta, "boundsPreserved": dimensions_ok,
        "pivot": [0, 0, 0], "rotation": [0, 0, 0], "scale": [1, 1, 1],
        "nonFiniteVertices": len(non_finite),
        "detailDegenerateTriangles": len(detail_degenerate),
        "openDetailShells": open_details, "zeroVolumeDetailShells": inverted_details,
        "attachmentContactWarnings": contact_warnings,
        "connections": mesh.connections, "parts": part_reports, "passed": passed,
    }


def geometry_audit(meshes, path=PLANNED_AUDIT_PATH):
    reports = [audit_mesh(mesh) for mesh in meshes.values()]
    report = {
        "stage": "pure-python-authored-geometry",
        "visualReview": "pending Blender MCP screenshots by parent",
        "coordinateSystem": "glTF +Y up; Three.js +Z forward",
        "materialCount": 1, "textureCount": 0,
        "preservation": "Exact source positions/colors/connectivity retained, outward winding repaired through position seams; only closed detail shells appended",
        "sourceTopologyNote": "Retained source GLBs split vertices at authored normal/color seams; indexed-edge counts for those surfaces are reported separately from the closed new shells.",
        "passed": all(r["passed"] for r in reports), "assets": reports,
    }
    Path(path).write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return report


def make_material(bpy):
    material = bpy.data.materials.new("MAT_V6_Equipment_VertexPalette")
    material.use_nodes = True
    material.diffuse_color = (1., 1., 1., 1.)
    material.use_backface_culling = False
    nodes = material.node_tree.nodes
    principled = nodes.get("Principled BSDF")
    principled.inputs["Roughness"].default_value = .68
    principled.inputs["Metallic"].default_value = 0.
    vertex = nodes.new("ShaderNodeVertexColor")
    vertex.layer_name = "Color"
    material.node_tree.links.new(vertex.outputs["Color"], principled.inputs["Base Color"])
    return material


def validate_export(path, meshes):
    document, binary, raw = read_glb(path)
    expected_names = {spec[1] for spec in SPECS.values()} | {spec[2] for spec in SPECS.values()}
    nodes = document["nodes"]
    if {n["name"] for n in nodes} != expected_names:
        raise ValueError(f"Unexpected exported nodes: {[n.get('name') for n in nodes]}")
    if len(document.get("materials", [])) != 1:
        raise ValueError("Equipment batching requires exactly one shared material")
    if document.get("textures") or document.get("images") or document.get("skins") or document.get("animations"):
        raise ValueError("Unexpected non-equipment data in isolated export")
    exported = {}
    for asset_id, mesh in meshes.items():
        _, root_name, node_name, _ = SPECS[asset_id]
        root_index = next(i for i, n in enumerate(nodes) if n.get("name") == root_name)
        root = nodes[root_index]
        child_index = next(i for i, n in enumerate(nodes) if n.get("name") == node_name)
        child = nodes[child_index]
        if root.get("children") != [child_index]:
            raise ValueError(f"{asset_id}: root/mesh hierarchy changed")
        for n in (root, child):
            for key, value in (("translation", [0, 0, 0]), ("rotation", [0, 0, 0, 1]),
                               ("scale", [1, 1, 1])):
                if any(abs(a - b) > 1e-6 for a, b in zip(n.get(key, value), value)):
                    raise ValueError(f"{asset_id}: {key} changed")
        primitives = document["meshes"][child["mesh"]]["primitives"]
        if len(primitives) != 1 or "COLOR_0" not in primitives[0]["attributes"]:
            raise ValueError(f"{asset_id}: shared colored primitive contract failed")
        primitive = primitives[0]
        tris = document["accessors"][primitive["indices"]]["count"] // 3
        if tris != len(mesh.faces):
            raise ValueError(f"{asset_id}: triangle count changed {tris}/{len(mesh.faces)}")
        positions = accessor(document, binary, primitive["attributes"]["POSITION"])
        actual = bounds(positions)
        planned = bounds(mesh.vertices)
        maximum_error = max(abs(actual[a][i] - planned[a][i]) for a in "xyz" for i in range(2))
        if maximum_error > 2e-6:
            raise ValueError(f"{asset_id}: export axis/bounds changed ({maximum_error})")
        color = accessor(document, binary, primitive["attributes"]["COLOR_0"])
        # Blender's GLB exporter stores vertex colors as normalized U16, so
        # round-to-decimal equality is invalid after quantization. Check all
        # authored detail palette colors against exported COLOR_0 with a
        # tolerance wider than half a U16 step, while still rejecting color
        # loss, material flattening, or accidental all-white output.
        detail_start = mesh.parts["source"]["vertexEnd"]
        required = sorted({
            tuple(component for component in value[:3])
            for value in mesh.colors[detail_start:]
        })
        export_rgb = [tuple(item[:3]) for item in color]
        matches, worst_distance = [], 0.
        for expected_color in required:
            distance = min(math.sqrt(sum((actual[i] - expected_color[i]) ** 2
                                         for i in range(3)))
                           for actual in export_rgb)
            matches.append(distance <= 2e-5)
            worst_distance = max(worst_distance, distance)
        if not required or not all(matches):
            raise ValueError(
                f"{asset_id}: COLOR_0 did not preserve authored palette colors "
                f"({sum(matches)}/{len(matches)} within 2e-5; max nearest error "
                f"{worst_distance:.8g})")
        if len({tuple(round(v, 4) for v in item[:3]) for item in export_rgb}) < 2:
            raise ValueError(f"{asset_id}: COLOR_0 collapsed to one flat color")
        exported[asset_id] = {"triangles": tris, "bounds": actual,
                              "maximumBoundsError": maximum_error,
                              "colorAttribute": True, "colorValues": len(export_rgb),
                              "uniqueColors": len({tuple(round(v, 5) for v in item[:3])
                                                   for item in export_rgb}),
                              "authoredPaletteColors": len(required),
                              "paletteMatchTolerance": 2e-5,
                              "maximumPaletteError": worst_distance,
                              "primitives": 1}
    return {"bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest(),
            "nodes": sorted(expected_names), "materials": 1, "assets": exported}


def update_manifest(export_report):
    # Read at the last moment: other tasks may have just updated horse/actors.
    path = MODEL_DIR / "manifest.json"
    document = json.loads(path.read_text(encoding="utf-8-sig"))
    pack = next((p for p in document["packs"] if p["id"] == PACK_ID), None)
    pack_data = {"id": PACK_ID, "file": PACK_FILE, "bytes": export_report["bytes"]}
    if pack is None:
        document["packs"].append(pack_data)
    else:
        pack.update(pack_data)
    for asset_id in SPECS:
        asset = next(a for a in document["assets"] if a["id"] == asset_id)
        if asset["root"] != SPECS[asset_id][1] or asset["nodes"] != [SPECS[asset_id][2]]:
            raise ValueError(f"Manifest attachment contract changed for {asset_id}")
        asset["pack"] = PACK_ID
        asset["triangles"] = export_report["assets"][asset_id]["triangles"]
    temp = path.with_name("manifest.v6-equipment.tmp")
    temp.write_text(json.dumps(document, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    os.replace(temp, path)


def restore_file(path, previous_bytes):
    """Restore one publication artifact, or remove it when it was newly made."""
    path = Path(path)
    if previous_bytes is None:
        if path.exists():
            path.unlink()
        return
    temporary = path.with_name(path.name + ".rollback.tmp")
    temporary.write_bytes(previous_bytes)
    os.replace(temporary, path)


def cleanup_stale_failed_review_scenes(bpy, active_scene):
    """Remove only prior incomplete review scenes made by this exact build."""
    removed = []
    expected_roots = {spec[1] for spec in SPECS.values()}
    expected_meshes = {spec[2] for spec in SPECS.values()}
    for candidate in list(bpy.data.scenes):
        if candidate is active_scene or not candidate.name.startswith("SCENE_v6_equipment"):
            continue
        if candidate.get("v6_export_validated") is True:
            continue
        objects = list(candidate.objects)
        roots = {obj.name for obj in objects if obj.type == "EMPTY"
                 and obj.get("asset_id") in SPECS}
        meshes = {obj.name for obj in objects if obj.type == "MESH"
                  and obj.get("asset_id") in SPECS}
        if roots != expected_roots or meshes != expected_meshes:
            continue
        data_blocks = {obj.data for obj in objects if obj.type == "MESH" and obj.data}
        for obj in objects:
            bpy.data.objects.remove(obj, do_unlink=True)
        candidate_name = candidate.name
        bpy.data.scenes.remove(candidate)
        for data in data_blocks:
            if data.users == 0 and bpy.data.meshes.get(data.name) is data:
                bpy.data.meshes.remove(data)
        removed.append(candidate_name)
    for collection in list(bpy.data.collections):
        if collection.name.startswith("COL_v6_Equipment") and collection.users == 0:
            bpy.data.collections.remove(collection)
    for material in list(bpy.data.materials):
        if material.name.startswith("MAT_V6_Equipment_VertexPalette") and material.users == 0:
            bpy.data.materials.remove(material)
    return removed


def build_in_blender(meshes, report):
    import bpy

    if not report["passed"]:
        raise ValueError("Authored geometry audit failed; refusing Blender export")
    old_scene = bpy.context.window.scene
    old_active = bpy.context.view_layer.objects.active
    old_selected = list(bpy.context.selected_objects)
    scene = collection = material = None
    preserved_names, authored_objects, created_meshes = [], [], []
    output = MODEL_DIR / PACK_FILE
    output.parent.mkdir(parents=True, exist_ok=True)
    temp_output = output.with_name(output.stem + ".pending.glb")
    blend_temp = BLEND_PATH.with_name(BLEND_PATH.stem + ".pending.blend")
    audit_temp = AUDIT_PATH.with_name(AUDIT_PATH.name + ".pending")
    manifest_path = MODEL_DIR / "manifest.json"
    # Clean remnants from hard-stopped/failed prior attempts before making a
    # new export; successful review scenes remain available to the artist.
    for stale in (temp_output, blend_temp, audit_temp,
                  manifest_path.with_name("manifest.v6-equipment.tmp")):
        if stale.exists():
            stale.unlink()
    prior_files = {
        output: output.read_bytes() if output.exists() else None,
        BLEND_PATH: BLEND_PATH.read_bytes() if BLEND_PATH.exists() else None,
        manifest_path: manifest_path.read_bytes() if manifest_path.exists() else None,
        AUDIT_PATH: AUDIT_PATH.read_bytes() if AUDIT_PATH.exists() else None,
    }
    succeeded = False
    stale_scenes_removed = []
    try:
        stale_scenes_removed = cleanup_stale_failed_review_scenes(bpy, old_scene)
        scene = bpy.data.scenes.new("SCENE_v6_equipment")
        scene["v6_equipment_build_id"] = "equipment-v6"
        scene.unit_settings.system = "METRIC"
        scene.unit_settings.scale_length = 1.
        collection = bpy.data.collections.new("COL_v6_Equipment")
        scene.collection.children.link(collection)
        material = make_material(bpy)
        bpy.context.window.scene = scene
        # Exact names are temporary in the live session and permanent in the
        # exported files. Originals are restored without deleting or editing them.
        for asset_id, mesh in meshes.items():
            _, root_name, mesh_name, _ = SPECS[asset_id]
            for exact in (root_name, mesh_name):
                prior = bpy.data.objects.get(exact)
                if prior is not None:
                    prior.name = "__V6_PRESERVED_" + exact
                    preserved_names.append((prior, exact))
            root = bpy.data.objects.new(root_name, None)
            authored_objects.append(root)
            root.empty_display_type = "PLAIN_AXES"
            root.empty_display_size = .08
            collection.objects.link(root)
            root["asset_id"] = asset_id
            root["category"] = "equipment"
            root["pivot"] = "attachment"
            root["triangle_budget"] = 1800
            root["version"] = 6
            data = bpy.data.meshes.new(mesh_name + "_Geometry")
            created_meshes.append(data)
            data.from_pydata([(x, -z, y) for x, y, z in mesh.vertices], [], mesh.faces)
            data.update()
            colors = data.color_attributes.new(name="Color", type="FLOAT_COLOR", domain="POINT")
            for i, c in enumerate(mesh.colors):
                colors.data[i].color = c
            data.color_attributes.active_color_index = 0
            data.color_attributes.render_color_index = 0
            data.materials.append(material)
            obj = bpy.data.objects.new(mesh_name, data)
            authored_objects.append(obj)
            collection.objects.link(obj)
            obj.parent = root
            for polygon, smooth in zip(data.polygons, mesh.smooth):
                polygon.use_smooth = smooth
            # Outward winding was already repaired through position seams in
            # pure Python. Do not recalc disconnected imported triangles here:
            # it would lose the cross-seam orientation we just established.
            data.update()
            obj["asset_id"] = asset_id
            obj["detail_parts"] = json.dumps(list(mesh.parts))
            obj["source_positions_preserved"] = True
            # Faceted stylized metal uses authored hard face breaks. A weighted
            # normal pass preserves hard edges and avoids broad stock pinching.
            normal = obj.modifiers.new("V6_WeightedCornerNormals", "WEIGHTED_NORMAL")
            normal.keep_sharp = True
            normal.weight = 50
            if hasattr(data, "use_auto_smooth"):
                data.use_auto_smooth = True
        for obj in scene.objects:
            obj.select_set(True)
        bpy.context.view_layer.objects.active = next(o for o in authored_objects if o.type == "MESH")
        # Apply only the seven authored normal modifiers; topology is unchanged.
        for obj in authored_objects:
            if obj.type == "MESH":
                bpy.context.view_layer.objects.active = obj
                for modifier in list(obj.modifiers):
                    bpy.ops.object.modifier_apply(modifier=modifier.name)
        bpy.ops.export_scene.gltf(
            filepath=str(temp_output), export_format="GLB",
            use_selection=True, use_active_scene=True,
            export_yup=True, export_apply=True,
            export_materials="EXPORT", export_vertex_color="ACTIVE",
            export_attributes=True, export_extras=True,
            export_cameras=False, export_lights=False, export_animations=False,
        )
        exported = validate_export(temp_output, meshes)
        # Write only the equipment scene and its dependencies. save_as_mainfile
        # would also save the parent's live characters, horse, and staging data.
        bpy.data.libraries.write(str(blend_temp), {scene}, fake_user=True, compress=True)
        os.replace(temp_output, output)
        os.replace(blend_temp, BLEND_PATH)
        update_manifest(exported)
        report["stage"] = "Blender-export-validated"
        report["blend"] = str(BLEND_PATH.relative_to(PROJECT)).replace("\\", "/")
        report["pack"] = {"id": PACK_ID, "file": PACK_FILE, **exported}
        report["visualReview"] = "pending parent Blender MCP screenshot review"
        report["blenderVersion"] = bpy.app.version_string
        report["standaloneSceneObjects"] = len(scene.objects)
        scene["v6_export_validated"] = True
        report["staleFailedReviewScenesRemoved"] = stale_scenes_removed
        report["exported"] = True
        audit_temp.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        os.replace(audit_temp, AUDIT_PATH)
        succeeded = True
        return report
    finally:
        # Never strand failed GLB/BLEND/audit writes. Published outputs roll
        # back atomically to the exact bytes that were present on entry.
        for temporary in (temp_output, blend_temp, audit_temp,
                          manifest_path.with_name("manifest.v6-equipment.tmp")):
            if temporary.exists():
                temporary.unlink()
        if succeeded:
            # Preserve the isolated review scene while returning to the parent
            # scene. Restore any pre-existing global object names safely.
            for obj in authored_objects:
                if any(original == obj.name for _, original in preserved_names):
                    obj.name = "V6_REVIEW_" + obj.name
        bpy.context.window.scene = old_scene
        if not succeeded:
            for path, previous in prior_files.items():
                if path.exists() or previous is not None:
                    restore_file(path, previous)
            for obj in authored_objects:
                if bpy.data.objects.get(obj.name) is obj:
                    bpy.data.objects.remove(obj, do_unlink=True)
            for data in created_meshes:
                if data.users == 0 and bpy.data.meshes.get(data.name) is data:
                    bpy.data.meshes.remove(data)
            if material is not None and material.users == 0:
                bpy.data.materials.remove(material)
            if collection is not None and collection.users == 0:
                bpy.data.collections.remove(collection)
            if scene is not None and bpy.data.scenes.get(scene.name) is scene:
                bpy.data.scenes.remove(scene)
            for path in prior_files:
                rollback_temp = path.with_name(path.name + ".rollback.tmp")
                if rollback_temp.exists():
                    rollback_temp.unlink()
        for prior, exact in preserved_names:
            prior.name = exact
        for obj in bpy.context.selected_objects:
            obj.select_set(False)
        for obj in old_selected:
            if obj.name in old_scene.objects:
                obj.select_set(True)
        if old_active is not None and old_active.name in old_scene.objects:
            bpy.context.view_layer.objects.active = old_active


def main(audit_only=False):
    meshes = build_meshes()
    report = geometry_audit(meshes)
    if not report["passed"]:
        failed = [(a["asset"], a["triangles"], a["boundsPreserved"],
                   a["detailDegenerateTriangles"], a["openDetailShells"])
                  for a in report["assets"] if not a["passed"]]
        raise ValueError(f"Equipment geometry audit failed: {failed}")
    if not audit_only:
        report = build_in_blender(meshes, report)
    print(json.dumps({
        "passed": report["passed"], "stage": report["stage"],
        "triangles": {a["asset"]: a["triangles"] for a in report["assets"]},
        "audit": str(PLANNED_AUDIT_PATH if audit_only else AUDIT_PATH),
    }, indent=2))
    return report


if __name__ == "__main__":
    main(audit_only="--audit-only" in sys.argv)
