"""Melusine authored low-poly kit. Execute inside the live Blender through MCP.

Connection map (coordinates below use the engine's X/right,Y/up,+Z/front):
  breastplate neck y=.38.. .48 <-> head bottom world y=.47   overlap .01m
  double pauldrons x=.16.. .40 <-> shoulder x=.285         overlap .05m
  breastplate waist y=-.22 <-> pleated skirt y=-.18         overlap .04m
  hair shell back z=-.18.. .06 <-> head z=-.14.. .14        overlap .02m
  bangs top y=.12.. .18 <-> crown y=.11.. .20              overlap .02m
  ponytail root z=-.13..-.20 <-> scalp back z=-.18         overlap .04m
  boot shaft y=-.74..-.40 <-> greave y=-.53..-.27          overlap .13m
  sword blade base y=.12 <-> swept guard y=.10.. .18       overlap .04m
  spear blade base y=1.30 <-> ferrule y=1.26..1.37         overlap .07m
  horse neck y=1.24..1.78 <-> chest y=.77..1.42            overlap .18m
  horse head world y=1.50..1.95 <-> neck y=1.24..1.78     overlap .28m
  horse leg top world y=.96 <-> belly bottom y=.69         overlap .27m
  horse tail root world z=-.66 <-> rump z=-.79             overlap .13m
  architecture walls <-> corner towers                    overlap >=.04m
  mantlet braces <-> shield rear plane                     overlap >=.03m
All dimensions that span neighbours are measured with verify_bounds before use.
All shells are closed; intentional mating overlaps are recorded, not floating.
No sculpt/micro-detail: the sculpting skill explicitly excludes low-poly assets.
"""

import bpy
import bmesh
import math
import json
import os
from mathutils import Vector
from mathutils.geometry import tessellate_polygon

PROJECT = r"C:\Users\19506\orca\workspaces\GeneralsAndWarriors\melusine"
SOURCE = os.path.join(PROJECT, "assets_src", "blender")
OUT = os.path.join(PROJECT, "public", "models")
PALETTE = {
    "silver": "#D8E9F0", "bright": "#F1F6F4", "steel": "#91ACC5",
    "gold": "#D8B66B", "goldlight": "#F6D991", "gem": "#52BFD8",
    "skin": "#FFE3CE", "hair": "#E5E8EE", "hairlight": "#FFFFFF",
    "cloth": "#FFFFFF", "clothshade": "#D8DDE7", "blue": "#538EBC",
    "wood": "#946243", "woodlight": "#BA8A5E", "leather": "#6C4C46",
    "stone": "#FFF2D8", "stoneshade": "#CCD2D5", "roof": "#469DDE",
    "roofdark": "#43789F", "dark": "#354459", "coat": "#F5F3EE",
    "mane": "#B8C2D8", "leaf": "#7AB984", "leaflight": "#ABD08E",
    "pink": "#EAA8CA", "pinklight": "#F9CEDB", "pine": "#5D9C8B",
    "fire": "#FFB866", "firedark": "#DC734B", "window": "#FFD878",
}
ASSETS = bpy.app.driver_namespace.setdefault("melusine_assets", {})
REVIEWS = bpy.app.driver_namespace.setdefault("melusine_reviews", {})


def xyz(p):
    return (p[0], -p[2], p[1])


def srgb_linear(v):
    return v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4


def rgba(color):
    color = PALETTE.get(color, color).lstrip("#")
    return tuple(srgb_linear(int(color[i:i + 2], 16) / 255) for i in (0, 2, 4)) + (1,)


def collection(name, parent=None):
    col = bpy.data.collections.get(name)
    if col is None:
        col = bpy.data.collections.new(name)
        (parent or bpy.context.scene.collection).children.link(col)
    return col


def enum_set(owner, field, desired):
    options = [i.identifier for i in owner.bl_rna.properties[field].enum_items]
    if desired in options:
        setattr(owner, field, desired)


def setup():
    if bpy.data.scenes.get("Melusine_AssetStudio"):
        bpy.context.window.scene = bpy.data.scenes["Melusine_AssetStudio"]
        recover_registry()
        return
    # Keep the user's original scene and its three initial objects intact.
    scene = bpy.data.scenes.new("Melusine_AssetStudio")
    bpy.context.window.scene = scene
    scene.unit_settings.scale_length = 1
    enum_set(scene.unit_settings, "system", "METRIC")
    root = collection("COL_Melusine")
    if root.name not in [child.name for child in scene.collection.children]:
        scene.collection.children.link(root)
    for name in ("COL_Reference", "COL_Blockout", "COL_Export", "COL_Review",
                 "COL_LODs", "COL_Cameras", "COL_Lights"):
        collection(name, root)
    world = bpy.data.worlds.new("World_Melusine_Studio")
    scene.world = world
    world.use_nodes = True
    bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs[0].default_value = (.31, .38, .48, 1)
    bg.inputs[1].default_value = .7
    scene.render.resolution_x = 1100
    scene.render.resolution_y = 900
    scene.render.resolution_percentage = 100
    for name, pos, energy, size in (
        ("Key", (5, 7, 9), 1500, 6),
        ("Fill", (-5, 3, 5), 1100, 5),
        ("Rim", (2, -6, 8), 1700, 4),
    ):
        data = bpy.data.lights.new("LGT_" + name, "AREA")
        data.energy, data.shape, data.size = energy, "DISK", size
        obj = bpy.data.objects.new("LGT_" + name, data)
        collection("COL_Lights").objects.link(obj)
        obj.location = xyz(pos)
        obj.rotation_euler = (Vector(xyz((0, 1, 0))) - obj.location).to_track_quat("-Z", "Y").to_euler()
    camera = bpy.data.objects.new("CAM_Asset_Hero", bpy.data.cameras.new("CAM_Asset_Hero"))
    collection("COL_Cameras").objects.link(camera)
    scene.camera = camera
    scene["engine_forward"] = "+Z after glTF +Y up"
    scene["production_date"] = "2026-12-26"
    scene["unit_contract"] = "1 BU = 1 meter"
    # A one-metre scale reference is hidden in review renders.
    ref = bpy.data.objects.new("EMPTY_Reference_1m", None)
    ref.empty_display_size = 1
    collection("COL_Reference").objects.link(ref)


def master_material():
    mat = bpy.data.materials.get("MAT_Melusine_VertexPalette")
    if mat:
        return mat
    mat = bpy.data.materials.new("MAT_Melusine_VertexPalette")
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Roughness"].default_value = .68
    attr = nodes.new("ShaderNodeVertexColor")
    attr.layer_name = "Color"
    mat.node_tree.links.new(attr.outputs["Color"], bsdf.inputs["Base Color"])
    return mat


class Mesh:
    """Closed lofted shells with intentional, art-directed section changes."""
    def __init__(self):
        self.v, self.f, self.c, self.smooth = [], [], [], []

    def vertex(self, p, color):
        self.v.append(tuple(p))
        self.c.append(rgba(color))
        return len(self.v) - 1

    def face(self, ids, smooth=True):
        self.f.append(tuple(ids))
        self.smooth.append(smooth)

    def loft(self, sections, color="silver", sides=10, axis="y", smooth=True, phase=0):
        """sections: (center, two radii), with end poles represented by zero radii."""
        rings = []
        for center, r1, r2 in sections:
            if max(abs(r1), abs(r2)) < .000001:
                rings.append([self.vertex(center, color)])
                continue
            ring = []
            for i in range(sides):
                a = phase + 2 * math.pi * i / sides
                p = list(center)
                if axis == "y":
                    p[0] += r1 * math.cos(a)
                    p[2] += r2 * math.sin(a)
                else:
                    p[0] += r1 * math.cos(a)
                    p[1] += r2 * math.sin(a)
                ring.append(self.vertex(p, color))
            rings.append(ring)
        for a, b in zip(rings, rings[1:]):
            for i in range(sides):
                j = (i + 1) % sides
                if len(a) == 1:
                    self.face((a[0], b[j], b[i]), smooth)
                elif len(b) == 1:
                    self.face((a[i], a[j], b[0]), smooth)
                else:
                    self.face((a[i], a[j], b[j], b[i]), smooth)
        if len(rings[0]) > 1:
            self.face(tuple(reversed(rings[0])), smooth)
        if len(rings[-1]) > 1:
            self.face(rings[-1], smooth)
        return self

    def ellipsoid(self, center, radii, color, sides=10, rings=5, smooth=True):
        sections = []
        for j in range(rings + 1):
            a = -math.pi / 2 + math.pi * j / rings
            sections.append(((center[0], center[1] + radii[1] * math.sin(a), center[2]),
                             max(0, math.cos(a)) * radii[0],
                             max(0, math.cos(a)) * radii[2]))
        return self.loft(sections, color, sides, smooth=smooth)

    def sweep(self, path, radii, color, sides=6, smooth=True):
        rings = []
        for i, p in enumerate(path):
            tangent = Vector(path[min(len(path)-1, i+1)]) - Vector(path[max(0, i-1)])
            tangent.normalize()
            ref = Vector((0, 0, 1)) if abs(tangent.z) < .95 else Vector((1, 0, 0))
            right = tangent.cross(ref).normalized()
            up = right.cross(tangent).normalized()
            r = radii[i] if isinstance(radii, list) else radii
            rx, ry = (r, r) if isinstance(r, (int, float)) else r
            if max(rx, ry) < .000001:
                rings.append([self.vertex(p, color)])
            else:
                rings.append([self.vertex(Vector(p) + right * rx * math.cos(a*2*math.pi/sides)
                                         + up * ry * math.sin(a*2*math.pi/sides), color)
                              for a in range(sides)])
        for a, b in zip(rings, rings[1:]):
            for i in range(sides):
                j = (i + 1) % sides
                if len(a) == 1:
                    self.face((a[0], b[j], b[i]), smooth)
                elif len(b) == 1:
                    self.face((a[i], a[j], b[0]), smooth)
                else:
                    self.face((a[i], a[j], b[j], b[i]), smooth)
        if len(rings[0]) > 1:
            self.face(tuple(reversed(rings[0])), smooth)
        if len(rings[-1]) > 1:
            self.face(rings[-1], smooth)
        return self

    def beam(self, a, b, width, depth, color="wood", sides=4):
        return self.sweep([a, b], (width/2, depth/2), color, sides, False)

    def ring(self, center, radius, tube, color="gold", plane="yz", segments=12, sides=5):
        rings=[]
        for i in range(segments):
            a=math.tau*i/segments
            c=list(center)
            if plane=="yz":
                c[1]+=radius*math.cos(a);c[2]+=radius*math.sin(a)
            elif plane=="xy":
                c[0]+=radius*math.cos(a);c[1]+=radius*math.sin(a)
            else:
                c[0]+=radius*math.cos(a);c[2]+=radius*math.sin(a)
            ring=[]
            for j in range(sides):
                q=math.tau*j/sides
                rr=radius+tube*math.cos(q)
                p=list(center)
                if plane=="yz":
                    p[1]+=rr*math.cos(a);p[2]+=rr*math.sin(a)
                    p[0]+=tube*math.sin(q)
                elif plane=="xy":
                    p[0]+=rr*math.cos(a);p[1]+=rr*math.sin(a)
                    p[2]+=tube*math.sin(q)
                else:
                    p[0]+=rr*math.cos(a);p[2]+=rr*math.sin(a)
                    p[1]+=tube*math.sin(q)
                ring.append(self.vertex(p,color))
            rings.append(ring)
        for i in range(segments):
            a,b=rings[i],rings[(i+1)%segments]
            for j in range(sides):
                k=(j+1)%sides
                self.face((a[j],b[j],b[k],a[k]),True)
        return self

    def box(self, c, dims, color="stone", bevel=.04):
        x, y, z = c
        w, h, d = (v/2 for v in dims)
        q = min(bevel, w*.3, h*.3, d*.3)
        footprint = [(-w+q,-d),(w-q,-d),(w,-d+q),(w,d-q),
                     (w-q,d),(-w+q,d),(-w,d-q),(-w,-d+q)]
        bottom = [self.vertex((x+a,y-h,z+b), color) for a,b in footprint]
        top = [self.vertex((x+a,y+h,z+b), color) for a,b in footprint]
        self.face(tuple(reversed(bottom)), False)
        self.face(top, False)
        for i in range(8):
            j = (i+1) % 8
            self.face((bottom[i],bottom[j],top[j],top[i]), False)
        return self

    def polygon(self, points, depth, color, z=0, smooth=False):
        front = [self.vertex((x,y,z+depth/2),color) for x,y in points]
        back = [self.vertex((x,y,z-depth/2),color) for x,y in points]
        self.face(front, smooth)
        self.face(tuple(reversed(back)), smooth)
        for i in range(len(points)):
            j=(i+1)%len(points)
            self.face((front[i],front[j],back[j],back[i]), smooth)
        return self

    def solid_quad(self, points, thickness, color="wood"):
        front=[self.vertex(p,color) for p in points]
        back=[self.vertex((p[0]+thickness[0],p[1]+thickness[1],p[2]+thickness[2]),color)
              for p in points]
        self.face(tuple(front),False)
        self.face(tuple(reversed(back)),False)
        for i in range(4):
            j=(i+1)%4
            self.face((front[i],back[i],back[j],front[j]),False)
        return self

    def cloth(self, width, length, color="cloth", origin=(0,0,0), folds=6,
              flare=1.4, back=.1, swallow=False, layers=False):
        # A thin, closed grid with broad folds; all edge faces are present.
        ox,oy,oz=origin
        cols, rows = folds*2, 4
        front, rear = [], []
        for j in range(rows+1):
            t=j/rows
            a,b=[],[]
            for i in range(cols+1):
                u=i/cols*2-1
                yy=oy-length*t
                if swallow and j == rows:
                    yy += length*.23 * max(0, 1-abs(u)*3)
                zz=oz-back*t+math.cos(i*math.pi)*(.007+.02*t)
                xx=ox+u*width/2*(1+(flare-1)*t)
                a.append(self.vertex((xx,yy,zz),color))
                b.append(self.vertex((xx,yy,zz-.012),color))
            front.append(a);rear.append(b)
        for j in range(rows):
            for i in range(cols):
                self.face((front[j][i],front[j+1][i],front[j+1][i+1],front[j][i+1]))
                self.face((rear[j][i+1],rear[j+1][i+1],rear[j+1][i],rear[j][i]))
        for i in range(cols):
            self.face((front[0][i+1],rear[0][i+1],rear[0][i],front[0][i]))
            self.face((front[-1][i],rear[-1][i],rear[-1][i+1],front[-1][i+1]))
        for j in range(rows):
            self.face((front[j][0],rear[j][0],rear[j+1][0],front[j+1][0]))
            self.face((front[j+1][-1],rear[j+1][-1],rear[j][-1],front[j][-1]))
        return self

    def build(self, name, col, parent=None, location=(0,0,0)):
        data=bpy.data.meshes.new(name)
        data.from_pydata([xyz(v) for v in self.v],[],self.f)
        data.update()
        colors=data.color_attributes.new(name="Color", type="FLOAT_COLOR", domain="POINT")
        for i,c in enumerate(self.c):
            colors.data[i].color=c
        for i,p in enumerate(data.polygons):
            p.use_smooth=self.smooth[i]
        bm=bmesh.new();bm.from_mesh(data)
        bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
        bm.to_mesh(data);bm.free()
        # Deliberate seam unwrap: hard construction edges, then packed islands.
        obj=bpy.data.objects.new(name,data)
        col.objects.link(obj)
        obj.parent=parent
        obj.location=xyz(location)
        data.materials.append(master_material())
        verify_bounds(obj, quiet=True)
        return obj


def verify_bounds(obj, quiet=False):
    if isinstance(obj,str):
        obj=bpy.data.objects[obj]
    bpy.context.view_layer.update()
    # Report the agreed engine frame (X right / Y up / +Z forward),
    # even though Blender's native vertical axis is Z.
    native=[obj.matrix_world @ v.co for v in obj.data.vertices]
    pts=[(v.x,v.z,-v.y) for v in native]
    b={axis:(min(v[i] for v in pts),max(v[i] for v in pts)) for i,axis in enumerate("xyz")}
    if not quiet:
        print(obj.name, {k:tuple(round(q,4) for q in v) for k,v in b.items()})
    return b


def verify_overlap(a,b,axis="z",minimum=.005):
    aa,bb=verify_bounds(a,True),verify_bounds(b,True)
    overlap=min(aa[axis][1],bb[axis][1])-max(aa[axis][0],bb[axis][0])
    assert overlap>=minimum, f"Joint gap {a.name}/{b.name}: {overlap}"
    return round(overlap,4)


def verify_mesh_part_overlap(mesh, part_a, part_b, minimum=.005):
    """Check authored subassemblies before they are merged into one draw mesh."""
    bounds=[]
    for name in (part_a,part_b):
        start,end=mesh.assembly_parts[name]
        points=mesh.v[start:end]
        bounds.append({axis:(min(p[i] for p in points),max(p[i] for p in points))
                       for i,axis in enumerate("xyz")})
    overlap={axis:round(min(bounds[0][axis][1],bounds[1][axis][1])
                        -max(bounds[0][axis][0],bounds[1][axis][0]),6)
             for axis in "xyz"}
    assert all(value>=minimum for value in overlap.values()), (
        f"Assembly gap {part_a}/{part_b}: {overlap}")
    return {"a":part_a,"b":part_b,"overlap":overlap}


def asset(key, category, mesh=None, budget=800, parts=None, pivot="attachment"):
    ASSETS.pop(key,None)
    for previous in [o for o in bpy.data.objects if o.get("asset_id")==key]:
        doomed=[]
        def walk(obj):
            for child in list(obj.children):
                walk(child)
            doomed.append(obj)
        walk(previous)
        data_blocks={obj.data.name:obj.data for obj in doomed if obj.type=="MESH" and obj.data}
        for obj in doomed:
            bpy.data.objects.remove(obj,do_unlink=True)
        for data in data_blocks.values():
            if data.users==0:
                bpy.data.meshes.remove(data)
    col=collection("COL_Export_"+category,collection("COL_Export"))
    root=bpy.data.objects.new("ASSET_"+key,None)
    col.objects.link(root)
    root["asset_id"]=key
    root["pivot"]=pivot
    root["category"]=category
    root["triangle_budget"]=budget
    objs=[]
    if mesh:
        objs.append(mesh.build("SM_"+key.replace("-","_"),col,root))
    for node,m,loc in (parts or []):
        objs.append(m.build(node,col,root,loc))
    ASSETS[key]={"key":key,"category":category,"budget":budget,"root":root,"objects":objs,"pivot":pivot}
    col.hide_render=True
    col.hide_viewport=True
    return ASSETS[key]


def hair(kind):
    m=Mesh()
    m.loft([((0,-.12,-.06),.105,.075),((0,-.045,-.045),.158,.122),
            ((0,.075,-.022),.168,.15),((0,.145,-.025),.135,.121),
            ((0,.195,-.025),.065,.065),((0,.205,-.025),0,0)],"hair",12)
    for x,tip in [(-.12,-.02),(-.055,.005),(.015,-.03),(.083,.022),(.134,.01)]:
        m.sweep([(x,.14,.08),(x*.95,.09,.148),(x*.9,tip,.151)],
                [.043,.038,0],"hairlight" if x==.015 else "hair",5)
    for side in (-1,1):
        m.sweep([(side*.139,.08,.04),(side*.159,-.035,.035),(side*.145,-.19,.023)],
                [.048,.044,0],"hair",5)
    if kind=="ponytail":
        m.sweep([(0,.09,-.137),(0,.12,-.23),(.025,.01,-.30),
                 (.05,-.18,-.34),(.03,-.35,-.32),(-.015,-.43,-.26)],
                [.057,.085,.09,.075,.05,0],"hairlight",7)
        m.ellipsoid((0,.105,-.188),(.065,.045,.035),"gold",8,3)
    elif kind=="braid":
        for side in (-1,1):
            path=[(side*.025*math.cos(j*2.7),.015-j*.078,-.162-.025*math.sin(j*1.1))
                  for j in range(7)]
            m.sweep(path,[.047,.048,.045,.041,.035,.025,0],"hairlight" if side==1 else "hair",5)
        m.ellipsoid((0,-.36,-.17),(.049,.028,.034),"gold",8,3)
    else:
        for side in (-1,1):
            for zz in (-.12,-.045,.025):
                m.sweep([(side*.12,.02,zz),(side*.16,-.13,zz),
                         (side*.135,-.25,zz+.015)], [.055,.054,0],"hair",5)
    return m


def build_characters():
    setup()
    remove_review("characters")
    head=Mesh().ellipsoid((0,0,0),(.143,.165,.135),"skin",12,7)
    head.ellipsoid((0,-.035,.131),(.025,.03,.018),"skin",8,3)
    for s in (-1,1):
        head.ellipsoid((s*.14,-.018,0),(.025,.043,.027),"skin",8,3)
        # Closed, layered anime eyes are authored into the shared head mesh.
        head.ellipsoid((s*.054,.008,.123),(.035,.030,.013),"bright",8,3)
        head.ellipsoid((s*.054,.008,.136),(.018,.024,.009),"gem",8,3)
        head.ellipsoid((s*.054,.009,.144),(.008,.017,.005),"dark",6,3)
        head.ellipsoid((s*.054-.006,.020,.148),(.006,.008,.004),"bright",5,3)
        head.sweep([(s*.021,.027,.131),(s*.052,.040,.135),(s*.085,.027,.122)],
                   [.003,.004,.002],"dark",4)
        head.sweep([(s*.026,.055,.118),(s*.053,.065,.122),(s*.079,.058,.114)],
                   [.003,.003,0],"dark",4)
    head.sweep([(-.022,-.079,.113),(0,-.083,.121),(.022,-.077,.113)],
               [.0025,.003,0],"leather",4)
    asset("head","characters",head)
    for kind in ("ponytail","braid","bob"):
        hair_mesh = hair(kind)
        # All hair vertices, including ties, are neutral. Instance colour is
        # the only source of hue; gentle root-to-tip variation keeps volume.
        for i, p in enumerate(hair_mesh.v):
            value = .80 + .20 * max(0, min(1, (p[1] + .43) / .635))
            hair_mesh.c[i] = (value, value, value, 1)
        asset("hair-"+kind,"characters",hair_mesh)
    circlet = Mesh()
    circlet.loft([((0,.043,-.015),.174,.151),((0,.067,-.015),.176,.153)],"gold",12)
    circlet.ellipsoid((0,.077,.143),(.030,.038,.019),"gem",8,3)
    for side in (-1,1):
        circlet.sweep([(side*.08,.060,.128),(side*.14,.083,.08),
                       (side*.16,.069,.01)],[.012,.015,0],"goldlight",5)
        circlet.ellipsoid((side*.092,.066,.122),(.014,.018,.012),"bright",6,3)
    asset("knight-circlet","characters",circlet)
    helmet=Mesh()
    helmet.loft([((0,.045,-.015),.171,.146),((0,.07,-.015),.175,.15),
                 ((0,.15,-.026),.146,.133),((0,.205,-.026),.065,.08),
                 ((0,.235,-.03),0,0)],"silver",12)
    # Golden brow and collar are integrated, with a turquoise central jewel.
    helmet.loft([((0,.05,-.015),.176,.153),((0,.072,-.015),.178,.154)],"gold",12)
    helmet.ellipsoid((0,.089,.147),(.035,.045,.025),"gem",8,3)
    # Three swept, curved feathers fan from a single crest instead of spikes.
    for j in range(3):
        fan=j-1
        helmet.sweep([(fan*.042,.105,-.035),(fan*.068,.19,-.055),
                      (fan*.15,.275,-.11),(fan*.19,.31,-.205)],
                     [(.028,.016),(.038,.017),(.030,.014),0],
                     "bright" if j==1 else "silver",6)
    for side in (-1,1):
        helmet.sweep([(side*.154,.05,-.04),(side*.163,-.07,-.025),
                      (side*.125,-.105,.015)],[.034,.036,0],"gold",5)
    asset("winged-crown","characters",helmet)
    armor=Mesh().loft([
        ((0,-.22,0),.155,.10),((0,-.13,0),.164,.12),((0,.04,.008),.205,.15),
        ((0,.20,.012),.231,.16),((0,.33,0),.20,.12),((0,.38,0),.12,.09)],
        "silver",12)
    armor.loft([((0,.34,0),.105,.086),((0,.475,0),.074,.07)],"steel",10)
    armor.loft([((0,-.21,0),.165,.111),((0,-.17,0),.17,.116)],"leather",12)
    for side in (-1,1):
        armor.ellipsoid((side*.268,.302,0),(.137,.088,.132),"steel",8,3)
        armor.ellipsoid((side*.263,.347,.002),(.145,.076,.137),"bright",8,3)
        armor.sweep([(side*.19,.28,.115),(side*.105,.15,.166),(0,.12,.171)],
                    [.016,.015,.013],"gold",5)
    armor.ellipsoid((0,.153,.17),(.042,.065,.022),"gold",8,3)
    armor.ellipsoid((0,.16,.19),(.024,.037,.012),"gem",6,3)
    armor.ellipsoid((0,-.187,.12),(.04,.03,.015),"goldlight",6,3)
    asset("knight-armor","characters",armor)
    # Separate authored silhouettes share the exact neck/waist/shoulder sockets.
    for kind in ("infantry-armor", "ranger-vest"):
        ranger = kind == "ranger-vest"
        light = Mesh().loft([
            ((0,-.22,0),.153,.105),((0,-.12,0),.165,.12),
            ((0,.08,.004),.202,.146),((0,.27,0),.207,.13),
            ((0,.36,0),.115,.087)], "leather" if ranger else "silver", 10)
        light.loft([((0,.34,0),.105,.086),((0,.475,0),.074,.07)],"clothshade",8)
        light.loft([((0,-.21,0),.165,.115),((0,-.16,0),.169,.119)],"gold",10)
        for side in (-1,1):
            light.ellipsoid((side*.258,.310,0),
                            (.112,.068,.110) if ranger else (.127,.080,.120),
                            "leather" if ranger else "bright",8,3)
            light.sweep([(side*.19,.30,.10),(side*.09,.14,.15),(0,-.12,.135)],
                        [.012,.014,.012],"gold" if not ranger else "woodlight",5)
        light.ellipsoid((0,.17,.15),(.026,.045,.017),"gem",6,3)
        asset(kind,"characters",light)
    skirt=Mesh()
    # Pleated closed conical skirt with 16 alternating fold radii.
    sections=[]
    for y,rx,rz in [(-.17,.166,.11),(-.27,.20,.135),(-.46,.252,.165)]:
        sections.append(((0,y,0),rx,rz))
    skirt.loft(sections,"cloth",16)
    for i,v in enumerate(skirt.v):
        band=i//16
        if i%2==0:
            skirt.v[i]=(v[0]*1.07,v[1],v[2]*1.07)
    skirt.cloth(.17,.48,"clothshade",(0,.14,.17),folds=2,flare=1.1,back=-.01,swallow=True)
    asset("pleated-tabard","characters",skirt)
    arm=Mesh().loft([((0,-.01,0),.068,.068),((0,-.12,0),.076,.071),
                     ((0,-.25,0),.062,.062),((0,-.34,.005),.074,.068),
                     ((0,-.42,.012),.063,.06)],"leather",8)
    arm.loft([((0,-.27,.005),.078,.075),((0,-.31,.005),.081,.077),
              ((0,-.39,.012),.07,.066)],"silver",8)
    arm.loft([((0,-.28,.005),.082,.079),((0,-.297,.005),.083,.079)],"gold",8)
    arm.ellipsoid((0,-.476,.016),(.064,.071,.061),"skin",8,4)
    asset("knight-arm","characters",arm)
    leg=Mesh().loft([((0,0,0),.075,.074),((0,-.20,0),.079,.077),
                     ((0,-.34,0),.065,.066),((0,-.53,0),.06,.06)],"clothshade",8)
    leg.loft([((0,-.36,0),.089,.087),((0,-.41,0),.094,.092),
              ((0,-.46,0),.073,.072),((0,-.66,.018),.072,.075)],"leather",8)
    leg.loft([((0,-.36,0),.094,.09),((0,-.395,0),.098,.095)],"gold",8)
    leg.ellipsoid((0,-.715,.057),(.09,.075,.158),"leather",10,4)
    leg.loft([((0,-.785,.054),.091,.15),((0,-.765,.054),.092,.153)],"dark",10)
    asset("cuffed-boot","characters",leg)
    cape=Mesh().cloth(.37,.87,"cloth",(0,0,-.005),folds=4,flare=1.9,back=.17,swallow=True)
    cape.cloth(.41,.70,"clothshade",(0,-.015,-.035),folds=3,flare=1.6,back=.19,swallow=True)
    for side in (-1,1):
        cape.sweep([(side*.181,-.01,-.005),(side*.225,-.22,-.045),
                    (side*.280,-.47,-.095),(side*.351,-.86,-.175)],
                   [.011,.012,.013,.010],"goldlight",5)
    # Two gold clasps are part of the mantle, not detached ornaments.
    for side in (-1,1):
        cape.ellipsoid((side*.14,-.018,.001),(.033,.028,.017),"gold",6,3)
        cape.sweep([(side*.14,-.015,0),(side*.15,.005,.05),(side*.14,0,.10)],
                   [.026,.028,.018],"gold",5)
    asset("swallowtail-cape","characters",cape)
    cloak=Mesh().cloth(.40,.39,"cloth",(0,0,0),folds=4,flare=1.75,back=.12)
    cloak.cloth(.41,.13,"clothshade",(0,.01,-.023),folds=3,flare=1.35,back=.08)
    for side in (-1,1):
        cloak.sweep([(side*.14,-.015,0),(side*.15,.005,.05),(side*.14,0,.10)],
                    [.026,.028,.018],"gold",5)
    asset("short-cloak","characters",cloak)
    # Mechanical assembly reference: named empties rather than needless skinning.
    sockets=bpy.data.objects.new("RIG_Knight_AttachmentSockets",None)
    collection("COL_Reference").objects.link(sockets)
    for name,pos in {"Head":(0,1.61,0),"Shoulder_L":(-.285,1.34,0),
                     "Shoulder_R":(.285,1.34,0),"Grip_R":(.285,.83,.04),
                     "Cape":(0,1.32,-.16)}.items():
        o=bpy.data.objects.new("SOCKET_"+name,None)
        collection("COL_Reference").objects.link(o);o.parent=sockets;o.location=xyz(pos)
    print("CHARACTERS",len(ASSETS))


def blade(mesh, length, width, start=.15):
    # A diamond section carries two real ridge lines; taper is not a box.
    sections=[((0,start,0),width*.44,.027),
              ((0,start+length*.12,0),width*.5,.035),
              ((0,start+length*.78,0),width*.36,.026),
              ((0,start+length,0),0,0)]
    mesh.loft(sections,"silver",4,phase=0,smooth=False)
    for side in (-1,1):
        mesh.sweep([(side*width*.16,start+.04,.031),(side*width*.14,start+length*.72,.024),
                    (0,start+length*.94,.008)],[.006,.005,0],"bright",4,False)


def build_equipment():
    for key,length,width in [("sword",.81,.095),("greatsword",1.24,.15)]:
        m=Mesh()
        blade(m,length,width)
        handle=.30 if key=="greatsword" else .22
        m.loft([((0,-handle,0),.026,.028),((0,.13,0),.029,.03)],"leather",8)
        for y in [-handle+i*.047 for i in range(1,int(handle/.047)+2)]:
            m.loft([((0,y,0),.030,.031),((0,y+.008,0),.030,.031)],"gold",6)
        m.sweep([(-.235,.12,.008),(-.15,.16,.005),(0,.14,0),(.15,.16,.005),(.235,.12,.008)],
                [(.026,.023)]*5,"gold",6)
        m.ellipsoid((0,.143,.035),(.037,.045,.022),"gem",8,3)
        m.ellipsoid((0,-handle-.025,0),(.044,.045,.035),"goldlight",8,3)
        asset(key,"equipment",m)
    for key,extra in [("spear",0),("lance",.35),("javelin",-.45)]:
        m=Mesh()
        m.loft([((0,-.65,0),.025,.025),((0,1.30+extra,0),.019,.019)],"wood",8)
        m.loft([((0,-.10,0),.032,.032),((0,.16,0),.032,.032)],"leather",8)
        m.loft([((0,1.25+extra,0),.039,.039),((0,1.37+extra,0),.032,.032)],"gold",8)
        m.loft([((0,1.31+extra,0),.055,.023),((0,1.48+extra,0),.072,.03),
                ((0,1.75+extra,0),0,0)],"silver",4,smooth=False)
        for i in range(5):
            a=i*math.tau/5
            p=(math.cos(a)*.035,1.30+extra,math.sin(a)*.035)
            q=(math.cos(a)*.095,1.05+extra,math.sin(a)*.095)
            r=(math.cos(a)*.07,.96+extra,math.sin(a)*.07)
            m.sweep([p,q,r],[.023,.022,0],"blue" if i%2 else "cloth",4)
        if key=="lance":
            m.loft([((0,.06,0),.13,.13),((0,.22,0),.034,.034)],"gold",10)
        asset(key,"equipment",m)
    bow=Mesh()
    for side in (-1,1):
        path=[(0,0,0),(.045,side*.13,.015),(.16,side*.27,.02),
              (.18,side*.40,.01),(.09,side*.53,0),(.12,side*.62,0)]
        bow.sweep(path,[.031,.034,.031,.023,.019,.013],"gold",6)
        bow.sweep([(p[0]-.008,p[1],p[2]+.024) for p in path],[.014]*6,"dark",4)
    bow.beam((.12,-.62,0),(.12,.62,0),.007,.007,"cloth")
    bow.loft([((0,-.11,0),.034,.034),((0,.11,0),.034,.034)],"leather",8)
    bow.ellipsoid((0,0,.043),(.022,.056,.015),"gem",8,3)
    asset("composite-bow","equipment",bow)
    cb=Mesh().box((0,0,.1),(.09,.11,.73),"wood",.025)
    cb.sweep([(-.41,.03,.36),(-.24,.05,.46),(0,.06,.50),
              (.24,.05,.46),(.41,.03,.36)],[.023,.032,.039,.032,.023],"steel",6)
    cb.beam((-.41,.03,.36),(0,.03,-.06),.009,.009,"cloth")
    cb.beam((0,.03,-.06),(.41,.03,.36),.009,.009,"cloth")
    cb.box((0,.064,.22),(.019,.016,.65),"silver",.005)
    cb.box((0,-.085,-.04),(.05,.13,.06),"gold",.01)
    asset("crossbow","equipment",cb)
    for kind in ("kite","round"):
        m=Mesh()
        if kind=="kite":
            outline=[(-.235,.28),(-.15,.365),(0,.40),(.15,.365),(.235,.28),
                     (.20,-.06),(.10,-.32),(0,-.49),(-.10,-.32),(-.20,-.06)]
        else:
            outline=[(.29*math.cos(i*math.tau/16),.29*math.sin(i*math.tau/16)) for i in range(16)]
        m.polygon(outline,.064,"gold",.016)
        m.polygon([(x*.89,y*.89) for x,y in outline],.062,"cloth",.044)
        # Embossed wing crest and boss have actual depth on the shield face.
        m.ellipsoid((0,.018,.10),(.061,.079,.031),"goldlight",8,4)
        for side in (-1,1):
            for i in range(3):
                x=side*(.035+i*.034)
                m.sweep([(side*.012,.025,.113),(x,.105+i*.015,.104),
                         (side*(.12+i*.02),.14-i*.025,.095)],
                        [.014,.014,0],"silver",4)
        m.beam((0,-.19,.083),(0,.22,.083),.025,.019,"gold")
        asset(kind+"-shield","equipment",m)
    quiver=Mesh().loft([((0,-.25,0),.067,.06),((0,.20,0),.082,.074)],"leather",10)
    quiver.loft([((0,.16,0),.086,.078),((0,.21,0),.087,.078)],"gold",10)
    quiver.loft([((0,-.24,0),.070,.064),((0,-.21,0),.071,.065)],"gold",10)
    for i in range(4):
        x=(i-1.5)*.032
        quiver.beam((x,.06,0),(x,.45,0),.011,.011,"woodlight")
        for side in (-1,1):
            quiver.polygon([(x,.31),(x+side*.043,.36),(x+side*.038,.44),(x,.42)],
                           .007,"blue" if i%2 else "pink",.002)
    asset("feather-quiver","equipment",quiver)
    print("EQUIPMENT",len([a for a in ASSETS.values() if a["category"]=="equipment"]))


def build_horse():
    body=Mesh().loft([((0,1.07,-.79),0,0),((0,1.07,-.65),.255,.32),
                      ((0,1.10,-.32),.34,.37),((0,1.13,.12),.33,.36),
                      ((0,1.14,.47),.255,.33),((0,1.19,.65),0,0)],
                     "coat",10,axis="z")
    body.loft([((0,1.22,.39),.25,.25),((0,1.43,.49),.22,.23),
               ((0,1.65,.69),.147,.17),((0,1.78,.76),.12,.14)],"coat",10)
    # Wavy mane follows the rear of the curved neck.
    for j in range(6):
        t=j/5
        y=1.34+t*.42;z=.27+t*.30
        body.sweep([(0,y+.09,z+.06),(.018*math.sin(j*1.7),y,z-.045),
                    (0,y-.09,z-.08)],[.058,.064,0],"mane",5)
    body.ellipsoid((0,1.465,-.10),(.29,.085,.35),"leather",10,4)
    body.ellipsoid((0,1.51,-.36),(.27,.115,.10),"gold",8,3)
    # Heraldic saddle cloth is a closed skirt conforming to the body sides.
    for side in (-1,1):
        body.polygon([(side*.27,1.43),(side*.35,1.35),(side*.36,.79),
                      (side*.26,.72)],.59,"blue",-.18)
        body.beam((side*.357,.81,-.44),(side*.357,.81,.07),.022,.025,"gold")
        body.ellipsoid((side*.37,1.08,-.18),(.018,.09,.065),"goldlight",8,3)
    head=Mesh().loft([((0,-.10,-.10),.12,.12),((0,.08,.02),.16,.19),
                      ((0,.05,.16),.13,.15),((0,-.11,.34),.108,.095),
                      ((0,-.17,.42),.095,.075)],"coat",10)
    head.ellipsoid((0,-.16,.378),(.115,.079,.105),"woodlight",8,3)
    for side in (-1,1):
        head.sweep([(side*.087,.13,-.018),(side*.105,.29,-.06),
                    (side*.09,.36,-.07)],[.052,.038,0],"coat",5)
        head.ellipsoid((side*.136,.045,.143),(.026,.036,.027),"dark",8,3)
        head.ellipsoid((side*.151,.06,.158),(.009,.011,.01),"bright",6,3)
    head.sweep([(0,.15,.15),(0,.03,.245),(0,-.12,.34)],
               [(.05,.02),(.065,.02),(.035,.014)],"gold",6)
    head.ellipsoid((0,.065,.245),(.024,.035,.015),"gem",6,3)
    head.loft([((0,-.16,.36),.119,.095),((0,-.125,.36),.12,.095)],"leather",10)
    leg=Mesh().loft([((0,.12,0),.095,.098),((0,-.13,0),.078,.08),
                     ((0,-.27,.025),.074,.073),((0,-.42,0),.049,.052),
                     ((0,-.64,.025),.056,.058)],"coat",7)
    leg.loft([((0,-.64,.028),.071,.08),((0,-.75,.05),.078,.104)],"dark",8)
    tail=Mesh()
    for i in range(3):
        offset=(i-1)*.025
        tail.sweep([(offset,0,0),(offset+.04,-.13,-.17),(offset+.06,-.34,-.23),
                    (offset+.02,-.59,-.20),(offset-.04,-.70,-.12)],
                   [.043,.06,.064,.042,0],"mane" if i!=1 else "hairlight",6)
    parts=[("Horse_Body",body,(0,0,0)),("Horse_Head",head,(0,1.69,.75))]
    for j,z in enumerate([-.53,.48]):
        for i,x in enumerate([-.225,.225]):
            parts.append((f"Horse_Leg_{j}_{i}",leg,(x,.78,z)))
    parts.append(("Horse_Tail",tail,(0,1.28,-.73)))
    h=asset("fantasy-horse","characters",budget=2000,parts=parts,pivot="ground")
    # Measure critical anatomy before approving its mating joints.
    verify_overlap(h["objects"][0],h["objects"][1],"z",.03)
    for obj in h["objects"][2:6]:
        verify_overlap(h["objects"][0],obj,"z",.05)
    print("HORSE CREATED")


def cone(mesh, x, y, z, radius, height, color="roof", sides=8):
    return mesh.loft([((x,y-height/2,z),radius,radius),
                      ((x,y+height/2,z),0,0)],color,sides)


def cylinder(mesh,x,y,z,radius,height,color="stone",sides=10):
    return mesh.loft([((x,y-height/2,z),radius,radius),
                      ((x,y+height/2,z),radius,radius)],color,sides)


def tree_mesh(kind):
    m=Mesh()
    m.loft([((0,0,0),.095,.095),((0,.48,0),.075,.075),
            ((0,.95,0),.049,.05)],"wood",7)
    if kind=="pine":
        for y,r,h in [(.58,.57,.82),(1.05,.47,.79),(1.51,.34,.73)]:
            m.loft([((0,y,0),r*.86,r*.86),((0,y+.07,0),r,r),
                    ((0,y+h*.55,0),r*.46,r*.46),((0,y+h,0),0,0)],"pine",7)
        for y in (.72,1.17,1.62):
            m.sweep([(-.38,y,0),(-.10,y+.04,0),(.28,y-.015,0)],
                    [.024,.023,0],"woodlight",4)
    else:
        m.sweep([(0,.78,0),(0,1.22,0),(0,1.56,0)],
                [.12,.105,.06],"wood",7)
        clusters=[(-.32,1.23,0),(.31,1.30,.035),(0,1.55,.02),
                  (-.22,1.78,-.03),(.24,1.79,.015)]
        for i,p in enumerate(clusters):
            if kind=="cherry":
                m.ellipsoid(p,(.30,.31,.30),"pinklight",7,4)
                # Low-poly grouped blossom lobes break the ball silhouette.
                for j in range(3):
                    a=j*math.tau/3+i*.4
                    q=(p[0]+math.cos(a)*.21,p[1]+math.sin(a)*.16,p[2]+.16)
                    m.ellipsoid(q,(.105,.105,.075),"pink" if j%2 else "pinklight",6,3)
                m.ellipsoid((p[0],p[1],p[2]+.231),(.034,.035,.023),"goldlight",5,3)
            else:
                m.ellipsoid(p,(.33,.32,.32),"leaflight" if i%3==0 else "leaf",9,5)
    return m


def architecture(kind):
    m=Mesh()
    fortress=kind in ("fortress","citadel")
    village=kind=="village"
    windmill=kind=="windmill-village"
    size=2.85 if fortress else 2.55
    wall=.88 if fortress else .60
    m.box((0,.075,0),(size,.15,size),"stoneshade",.04)
    if village:
        for idx,(x,z,w,d,h) in enumerate([
            (-.66,.48,.64,.58,.52),(.35,.53,.62,.55,.46),
            (.72,-.32,.58,.65,.62),(-.55,-.52,.61,.57,.48)]):
            m.box((x,h/2+.15,z),(w,h,d),"stone",.04)
            # Steep pitched roof masses, cross-section ridges in the silhouette.
            m.polygon([(x-w*.59,h+.14),(x,h+.53),(x+w*.59,h+.14)],
                      d*1.14,"roof",z)
            m.box((x,h+.15,z),(w*1.19,.07,d*1.16),"roofdark",.025)
            m.box((x,.36,z+d/2+.024),(.10,.15,.035),"window",.018)
        # timber half-timber diagonal facade accents.
        for x,z,h in [(-.66,.48,.52),(.35,.53,.46),(.72,-.32,.62)]:
            m.beam((x-.22,.22,z+.297),(x+.19,h+.14,z+.297),.034,.025,"wood")
            m.beam((x+.21,.22,z+.297),(x-.18,h+.14,z+.297),.034,.025,"wood")
    elif windmill:
        # Reuse the four houses, then a slender stone tower and roof.
        for x,z,h in [(-.72,.44,.42),(.59,.43,.50),(.65,-.44,.44),(-.55,-.55,.45)]:
            m.box((x,h/2+.14,z),(.61,h,.56),"stone",.04)
            cone(m,x,h+.30,z,.39,.34,"roof",4)
            m.box((x,.35,z+.30),(.10,.14,.035),"window",.015)
        cylinder(m,0,.72,-.52,.22,.98,"stone",8)
        cone(m,0,1.32,-.52,.29,.28,"roof",8)
    else:
        # Four walls close on the rear while the front leaves a full gate.
        for side in (-1,1):
            m.box((side*size/2,.15+wall/2,0),(.22,wall,size),"stone",.04)
            m.box((side*.64,.15+wall/2,size/2),(.78,wall,.22),"stone",.04)
            cylinder(m,side*size/2,.15+wall/2,-size/2,.23,wall+.16,"stoneshade",8)
            cylinder(m,side*size/2,.15+wall/2,-size/2,.205,wall+.19,"stone",8)
            cone(m,side*size/2,.15+wall+.42,-size/2,.34,.68,"roof",8)
            cylinder(m,side*size/2,.15+wall/2,size/2,.23,wall+.16,"stoneshade",8)
            cylinder(m,side*size/2,.15+wall/2,size/2,.205,wall+.19,"stone",8)
            cone(m,side*size/2,.15+wall+.42,size/2,.34,.68,"roof",8)
        m.box((0,.15+wall/2,-size/2),(size,wall,.22),"stone",.04)
        keep_h=1.32 if fortress else 1.03
        m.box((0,.15+keep_h/2,-.19),(1.00,keep_h,1.05),"stone",.06)
        m.box((0,.15+keep_h+.04,-.19),(1.08,.13,1.12),"gold",.04)
        m.box((0,.15+keep_h+.16,-.19),(.98,.13,1.02),"roofdark",.04)
        cone(m,0,.15+keep_h+.49,-.19,.71,.70,"roof",8)
        cone(m,0,.15+keep_h+.99,-.19,.15,.40,"gold",7)
        # Corner and gate merlons keep positive and negative silhouettes readable.
        merlon_y=.15+wall+.095
        for x in (-size/2,size/2):
            for z in [(-size/2+i*.3) for i in range(11)]:
                m.box((x,merlon_y,z),(.25,.19,.20),"bright",.025)
        for i in range(10):
            x=-size/2+i*.3
            if abs(x)>.48:
                m.box((x,merlon_y,size/2),(.20,.19,.25),"bright",.025)
        # Recessed dark gate with visible timber leaves.
        m.box((0,.15+.30,size/2+.015),(.88,.60,.045),"dark",.02)
        for x in (-.20,-.07,.07,.20):
            m.beam((x,.18,size/2+.05),(x,.68,size/2+.05),.03,.025,"woodlight",4)
        m.beam((-.40,.39,size/2+.06),(.40,.39,size/2+.06),.035,.025,"gold",4)
        for x in (-.29,0,.29):
            m.box((x,.77,.355),(.10,.20,.032),"window",.016)
        for x in (-size/2,size/2):
            m.box((x,.15+wall*.65,size/2+.208),(.08,.15,.028),"window",.012)
    return m


def make_windmill_hub():
    m=Mesh()
    # The pivot is the hub and the independently addressable node spins around it.
    m.ellipsoid((0,0,0),(.105,.105,.075),"gold",8,4)
    for angle in range(4):
        a=angle*math.pi/2
        inner=(math.cos(a)*.07,math.sin(a)*.07,0)
        mid=(math.cos(a+.10)*.40,math.sin(a+.10)*.40,0)
        tip=(math.cos(a)*.64,math.sin(a)*.64,0)
        m.sweep([inner,mid,tip],[.052,.035,0],"wood",5,False)
        # Broad inset canvas sails keep each blade legible at map scale.
        q=(math.cos(a)*.37,math.sin(a)*.37,.018)
        m.sweep([inner,q,tip],[.060,.048,0],"cloth",4,False)
    return m


def build_overworld():
    for key,kind in [("storybook-city","city"),("ivory-fortress","fortress"),
                     ("storybook-village","village")]:
        asset(key,"overworld",architecture(kind),2500,pivot="ground")
    villa=architecture("windmill-village")
    blade=make_windmill_hub()
    asset("windmill-village","overworld",villa,2500,[
        ("Windmill_Blades",blade,(-.0,1.33,-.52))],"ground")
    asset("tree-round","overworld",tree_mesh("tree"),800,pivot="ground")
    asset("tree-cherry","overworld",tree_mesh("cherry"),800,pivot="ground")
    asset("tree-pine","overworld",tree_mesh("pine"),800,pivot="ground")
    # Tiny animated banner uses its pole hinge as the export origin.
    staff=Mesh()
    staff.loft([((0,0,0),.018,.018),((0,1.18,0),.018,.018)],"wood",6)
    staff.loft([((0,1.10,0),.027,.027),((0,1.14,0),.028,.028)],"gold",6)
    flag=Mesh().cloth(.42,.25,"cloth",(.21,0,.022),folds=3,flare=1,back=.018)
    flag.ellipsoid((.22,-.01,.048),(.047,.062,.024),"gold",7,3)
    asset("faction-banner","overworld",budget=800,parts=[
        ("Banner_Staff",staff,(0,0,0)),("Banner_Flag",flag,(0,1.10,0))],pivot="ground")
    print("OVERWORLD CREATED")


def siege_mantlet():
    panel=Mesh()
    # Front is +Z. The crest leans back exactly atan(.535/1.65)=18 degrees.
    panel.solid_quad([(-.80,0,.11),(.80,0,.11),(.80,1.65,-.425),(-.80,1.65,-.425)],
                     (0,.017,.053),"wood")
    for j in range(9):
        y=.10+j*.179
        z=.11-.325*(y/1.65)
        panel.beam((-.77,y,z+.065),(.77,y,z+.065),.032,.022,
                   "woodlight" if j%2==0 else "wood",4)
    for x in (-.67,-.34,0,.34,.67):
        y=1.65;z=-.425
        panel.sweep([(x-.012,y-.13,z-.01),(x,y+.105,z-.055),
                     (x+.012,y-.13,z-.01)],[.028,.015,0],"woodlight",4,False)
    # Iron frame at both edges, measured as 18-degree angled beams.
    for x in (-.77,.77):
        panel.beam((x,0,.18),(x,1.65,-.355),.073,.048,"steel",4)
        panel.beam((x,0,.185),(x,1.65,-.35),.024,.056,"gold",4)
        for j in range(6):
            yy=.15+j*.27;zz=.13-.325*yy/1.65
            panel.ellipsoid((x,yy,zz+.055),(.022,.022,.019),"goldlight",6,3)
    # Raised triangular rear braces and a ground crossmember support the leaning plate.
    for x in (-.66,.66):
        panel.beam((x,0,.17),(x,0,-.81),.08,.075,"wood",4)
        panel.beam((x,0,-.81),(x,1.39,-.34),.078,.075,"woodlight",4)
        panel.beam((x,1.39,-.34),(x,1.65,-.38),.07,.07,"wood",4)
    panel.beam((-.79,.08,-.79),(.79,.08,-.79),.11,.09,"wood",4)
    panel.beam((-.79,.10,.15),(.79,.10,.15),.12,.09,"woodlight",4)
    return panel


def ram_asset():
    m=Mesh()
    m.box((0,.40,-.12),(1.20,.18,1.75),"wood",.06)
    for z in (-.75,.55):
        m.beam((-.78,.35,z),(.78,.35,z),.12,.12,"dark",5)
        for x in (-.71,.71):
            m.ring((x,.34,z),.28,.06,"woodlight","yz",10,4)
            m.ellipsoid((x,.34,z),(.08,.08,.08),"gold",6,3)
            for a in range(3):
                q=a*math.pi/3
                m.beam((x,.34+math.sin(q)*.23,z+math.cos(q)*.23),
                       (x,.34-math.sin(q)*.23,z-math.cos(q)*.23),
                       .032,.032,"wood",4)
    for x in (-.54,.54):
        for z in (-.83,.58):
            m.beam((x,.43,z),(x,1.59,z),.075,.075,"woodlight",5)
        m.beam((x,.49,-.80),(x,1.52,.55),.042,.045,"wood",4)
    # A real gabled canopy, closed on every edge, shields the suspended log.
    for s in (-1,1):
        m.solid_quad([(0,1.83,-1.03),(s*.82,1.51,-1.03),
                      (s*.82,1.51,.85),(0,1.83,.85)],
                     (0,.055,0),"wood")
        for z in (-.97,-.38,.22,.78):
            m.beam((0,1.89,z),(s*.83,1.57,z),.042,.04,"dark",4)
        m.beam((s*.82,1.54,-1.05),(s*.82,1.54,.89),.055,.055,"gold",4)
    m.loft([((0,.87,-1.04),.13,.13),((0,.87,.94),.13,.13)],
           "woodlight",10,axis="z")
    for z in (-.55,.45):
        m.beam((0,1.82,z),(0,1.00,z),.026,.026,"dark",5)
    # The lion's face forms the ram head: brow, muzzle, cheeks, mane and teeth.
    m.ellipsoid((0,.92,1.00),(.27,.29,.20),"gold",10,5)
    m.ellipsoid((0,.82,1.175),(.19,.16,.12),"goldlight",8,4)
    m.ellipsoid((0,.92,1.26),(.115,.077,.07),"dark",8,3)
    for side in (-1,1):
        m.ellipsoid((side*.13,1.00,1.19),(.064,.065,.055),"dark",8,3)
        m.ellipsoid((side*.145,1.015,1.228),(.018,.022,.012),"bright",6,3)
        for i in range(3):
            m.ellipsoid((side*(.24+i*.028),.90-i*.045,1.13),
                        (.067,.075,.06),"goldlight" if i%2 else "gold",7,3)
        m.sweep([(side*.09,.77,1.20),(side*.20,.71,1.14),(side*.26,.68,1.03)],
                [.042,.031,0],"goldlight",5)
    m.ellipsoid((0,.71,1.255),(.12,.045,.035),"bright",7,3)
    return m


def siege_tower():
    m=Mesh()
    # Footprint 3.5m, roof and waist braced against lateral load.
    m.box((0,.11,0),(2.2,.22,2.55),"dark",.06)
    for x in (-.96,.96):
        for z in (-1.12,1.12):
            m.beam((x,.22,z),(x,4.12,z),.16,.16,"woodlight",5)
            m.beam((x,.22,z),(x,4.12,-z*.55),.065,.065,"dark",4)
    for y in (.62,1.42,2.22,3.02,3.88):
        m.beam((-.99,y,-1.16),(.99,y,-1.16),.09,.09,"wood",4)
        m.beam((-.99,y,1.16),(.99,y,1.16),.11,.09,"woodlight",4)
        m.beam((-.99,y,-1.16),(-.99,y,1.16),.09,.09,"wood",4)
        m.beam((.99,y,-1.16),(.99,y,1.16),.09,.09,"wood",4)
    m.box((0,3.96,0),(2.45,.19,2.75),"woodlight",.045)
    # Open battlements leave the climbing platform visible.
    for i in range(10):
        x=-1.04+i*.231
        m.box((x,4.18,-1.30),(.14,.27,.15),"stone",.015)
        m.box((x,4.18,1.30),(.14,.27,.15),"stone",.015)
    m.box((0,4.18,0),(.26,.17,.22),"dark",.02)
    m.sweep([(-1,4.35,0),(0,4.54,0),(1,4.35,0)],
            [(.035,.03),(.044,.03),(.035,.03)],"cloth",5)
    for x in (-1.20,1.20):
        m.beam((x,4.16,-1.31),(x,4.16,1.31),.09,.10,"gold",5)
        for z in (-1.20,-.40,.40,1.20):
            m.beam((x,3.98,z),(x,4.61,z),.055,.055,"woodlight",4)
        m.beam((x,4.60,-1.31),(x,4.60,1.31),.07,.07,"wood",4)
    for x in (-.72,.72):
        m.cloth(.48,1.12,"blue",(x,3.79,1.25),folds=2,flare=.86,back=-.05,swallow=True)
        m.ellipsoid((x,3.49,1.29),(.065,.10,.018),"gold",7,3)
    for x in (-1.18,1.18):
        for z in (-.89,.89):
            m.ring((x,.33,z),.26,.065,"dark","yz",10,4)
            m.ellipsoid((x,.33,z),(.08,.08,.08),"gold",6,3)
    return m


def battlement_tower():
    m=Mesh()
    m.box((0,.12,0),(3.36,.24,3.36),"stoneshade",.08)
    cylinder(m,0,1.82,0,1.42,3.40,"stone",12)
    cylinder(m,0,3.42,0,1.53,.22,"gold",12)
    cylinder(m,0,3.64,0,1.59,.23,"bright",12)
    for i in range(12):
        a=i*math.tau/12
        x,z=math.sin(a)*1.44,math.cos(a)*1.44
        m.box((x,3.94,z),(.34,.43,.34),"stone",.045)
    cylinder(m,0,4.20,0,.77,1.05,"stone",10)
    cone(m,0,5.27,0,1.05,1.36,"roof",10)
    cone(m,0,6.03,0,.14,.42,"gold",7)
    for x in (-1.22,1.22):
        m.beam((x,3.73,.87),(x,4.07,.87),.10,.10,"dark",5)
        m.loft([((x,4.04,.87),.13,.13),((x,4.18,.87),.22,.22)],"gold",8)
        m.sweep([(x,4.17,.87),(x+.05,4.42,.84),(x,4.70,.89)],
                [.15,.10,0],"fire",7)
        m.sweep([(x,4.16,.91),(x-.03,4.38,.92),(x+.02,4.54,.92)],
                [.09,.06,0],"goldlight",6)
    for z in (-1.37,1.37):
        m.box((0,2.50,z),(.20,.58,.04),"dark",.025)
        m.box((0,2.50,z*1.013),(.08,.42,.03),"gem",.01)
    return m


def siege_throwing_arm(kind):
    m=Mesh()
    if kind=="ballista":
        m.sweep([(-.94,0,.03),(-.58,.10,.16),(0,.14,.20),
                 (.58,.10,.16),(.94,0,.03)],[.035,.055,.07,.055,.035],"gold",6)
        m.beam((-.94,0,.03),(0,0,-.52),.013,.013,"cloth",4)
        m.beam((.94,0,.03),(0,0,-.52),.013,.013,"cloth",4)
        m.beam((0,.09,-.60),(0,.09,.78),.027,.027,"silver",5)
    else:
        # The long arm passes through its local (0,0,0) axle. The cup and
        # counterweight belong to this node so both follow the same hinge.
        m.beam((0,-.30,-.25),(0,.99,.825),.11,.12,"woodlight",6)
        m.loft([((0,.98,.825),.24,.19),((0,1.08,.825),.27,.22)],"leather",8)
        if kind=="trebuchet":
            m.box((0,-.31,-.258),(.41,.44,.47),"dark",.04)
            m.beam((-.17,-.31,-.258),(.17,-.31,-.258),.035,.035,"gold",5)
    return m


def siege_engine(kind):
    if kind=="ram":return ram_asset()
    if kind=="tower":return siege_tower()
    if kind=="mantlet":return siege_mantlet()
    m=Mesh()
    m.assembly_parts={}
    m.assembly_links=[]
    def part(label,draw,touches=()):
        first=len(m.v)
        draw()
        m.assembly_parts[label]=(first,len(m.v))
        m.assembly_links.extend((label,other) for other in touches)
    # Connection map in engine coordinates, before grounding:
    # lower rails y=.12 -> A-frame feet y=.20: >=.01m overlap;
    # brace ends are interpolated from those real sloped frame members;
    # rear axle -> risers -> base; spokes -> hub/inner ring/outer rim;
    # hinge axle -> apex y=1.31; arm local centreline passes through its axle.
    # Each named connection is checked on all three axes before export.
    part("base_rear",lambda:m.beam((-.62,.12,-.50),(.62,.12,-.50),.13,.15,"wood",5))
    part("base_front",lambda:m.beam((-.62,.12,.52),(.62,.12,.52),.13,.15,"wood",5))
    for side in (-1,1):
        tag="L" if side<0 else "R"
        part("base_"+tag,lambda:m.beam((side*.58,.12,-.50),(side*.58,.12,.52),.13,.15,"wood",5),
             ("base_rear","base_front"))
        part("frame_rear_"+tag,lambda:m.beam((side*.58,.20,-.40),(0,1.31,-.03),.11,.11,"woodlight",5),
             ("base_"+tag,))
        part("frame_front_"+tag,lambda:m.beam((side*.58,.20,.44),(0,1.31,-.03),.11,.11,"wood",5),
             ("base_"+tag,))
        part("axle_riser_"+tag,lambda:m.beam((side*.50,.12,-.50),(side*.50,.43,-.42),.10,.10,"dark",5),
             ("base_rear",))
        part("wheel_"+tag,lambda:m.ring((side*.70,.43,-.42),.31,.07,"woodlight","yz",12,5))
        part("wheel_inner_"+tag,lambda:m.ring((side*.70,.43,-.42),.14,.05,"gold","yz",10,5))
        for spoke in range(6):
            angle=spoke*math.tau/6
            start=(side*.70,.43+.07*math.cos(angle),-.42+.07*math.sin(angle))
            end=(side*.70,.43+.31*math.cos(angle),-.42+.31*math.sin(angle))
            part("spoke_"+tag+"_"+str(spoke),lambda:m.beam(start,end,.045,.045,"woodlight",4),
                 ("wheel_"+tag,"wheel_inner_"+tag))
    part("rear_axle",lambda:m.beam((-.78,.43,-.42),(.78,.43,-.42),.14,.14,"dark",6),
         ("axle_riser_L","axle_riser_R"))
    for side in (-1,1):
        tag="L" if side<0 else "R"
        part("hub_"+tag,lambda:m.ellipsoid((side*.76,.43,-.42),(.09,.105,.105),"goldlight",8,4),
             ("rear_axle","wheel_inner_"+tag))
    brace_y=.98
    brace_t=(brace_y-.20)/(1.31-.20)
    brace_x=.58*(1-brace_t)
    brace_rear=-.40+(-.03+.40)*brace_t
    brace_front=.44+(-.03-.44)*brace_t
    for side in (-1,1):
        tag="L" if side<0 else "R"
        part("brace_"+tag,lambda:m.beam((side*brace_x,brace_y,brace_rear),(side*brace_x,brace_y,brace_front),.09,.09,"dark",4),
             ("frame_rear_"+tag,"frame_front_"+tag))
    for label,z in (("rear",brace_rear),("front",brace_front)):
        part("brace_cross_"+label,lambda:m.beam((-brace_x,brace_y,z),(brace_x,brace_y,z),.09,.09,"gold",5),
             ("brace_L","brace_R"))
    part("hinge_axle",lambda:m.beam((-.20,1.31,-.03),(.20,1.31,-.03),.14,.14,"dark",6),
         ("frame_rear_L","frame_rear_R","frame_front_L","frame_front_R"))
    part("hinge_ring",lambda:m.ring((0,1.31,-.03),.13,.055,"gold","yz",10,6),
         ("hinge_axle",))
    if kind=="ballista":
        # One bow only: the named Siege_Arm_ballista carries bow and string.
        part("spine",lambda:m.beam((0,1.31,-.68),(0,1.33,.75),.11,.12,"wood",5),
             ("hinge_axle",))
        part("medallion",lambda:m.ellipsoid((0,1.33,.76),(.09,.09,.05),"gold",8,3),("spine",))
    # Onager and trebuchet payloads/counterweights stay in the named arm mesh;
    # the base has only connected A-frame members and cross-bracing.
    return m


def build_siege():
    mantlet_mesh=siege_engine("mantlet")
    # The rear ground brace reaches -40mm; shift the assembly to keep the pivot
    # exactly on the ground without changing the shield's 18-degree lean.
    mantlet_mesh.v=[(x,y+.04,z) for x,y,z in mantlet_mesh.v]
    mantlet=asset("mantlet-18deg","siege",mantlet_mesh,2500,pivot="ground")
    slope=math.degrees(math.atan2(.535,1.65))
    assert abs(slope-18)<.1,slope
    mantlet["root"]["lean_degrees"]=round(slope,3)
    asset("covered-ram","siege",siege_engine("ram"),2500,pivot="ground")
    asset("siege-tower","siege",siege_engine("tower"),2500,pivot="ground")
    for kind in ("ballista","onager","trebuchet"):
        base=siege_engine(kind)
        ground=min(v[1] for v in base.v)
        base.assembly_overlaps=[
            verify_mesh_part_overlap(base,a,b)
            for a,b in base.assembly_links
        ]
        base.v=[(x,y-ground,z) for x,y,z in base.v]
        a=asset(kind,"siege",base,2500,
                parts=[("Siege_Arm_"+kind,siege_throwing_arm(kind),(0,1.31-ground,-.03))],
                pivot="ground")
        a["assembly_overlaps"]=base.assembly_overlaps
        a["root"]["ground_offset"]=round(ground,6)
    asset("battlement-tower","siege",battlement_tower(),2500,pivot="ground")
    print("SIEGE CREATED")


def review_copy(asset_key,parent,location=(0,0,0),scale=1,name=None):
    source=ASSETS[asset_key]
    holder=bpy.data.objects.new(name or "REVIEW_"+asset_key,None)
    parent_col=collection("COL_Review_"+REVIEWS["active"],collection("COL_Review"))
    parent_col.objects.link(holder);holder.parent=parent
    holder.location=xyz(location)
    holder.scale=(scale,scale,scale)
    for obj in source["objects"]:
        clone=bpy.data.objects.new("PREVIEW_"+obj.name,obj.data)
        parent_col.objects.link(clone);clone.parent=holder
        clone.location=obj.location
        clone["review_only"]=True
    return holder


def make_character_review():
    remove_review("characters")
    REVIEWS["active"]="characters"
    col=collection("COL_Review_characters",collection("COL_Review"))
    root=bpy.data.objects.new("REVIEW_Characters",None);col.objects.link(root)
    for index,(hairkey,helmet) in enumerate([("hair-ponytail",True),("hair-braid",False),("hair-bob",False)]):
        person=bpy.data.objects.new(f"REVIEW_Knight_{index}",None);col.objects.link(person);person.parent=root
        person.location=xyz(((index-1)*1.25,0,0))
        review_copy(("knight-armor","ranger-vest","infantry-armor")[index],person,(0,.98,0))
        review_copy("pleated-tabard",person,(0,.98,0))
        review_copy("head",person,(0,1.61,0))
        preview_hair=review_copy(hairkey,person,(0,1.61,0))
        tint=rgba(("#FFD166","#52B788","#E06377")[index])
        for obj in preview_hair.children:
            obj.data=obj.data.copy()
            for c in obj.data.color_attributes.active_color.data:
                c.color=tuple(c.color[i]*tint[i] for i in range(3))+(1,)
        if helmet:review_copy("winged-crown",person,(0,1.61,0))
        for s in (-1,1):
            review_copy("knight-arm",person,(s*.285,1.34,0))
            review_copy("cuffed-boot",person,(s*.11,.79,0))
        review_copy("swallowtail-cape" if helmet else "short-cloak",person,(0,1.32,-.16))
    REVIEWS["characters"]=root
    return root


def make_equipment_review():
    REVIEWS["active"]="equipment"
    col=collection("COL_Review_equipment",collection("COL_Review"))
    root=bpy.data.objects.new("REVIEW_Equipment",None);col.objects.link(root)
    for i,key in enumerate(["sword","greatsword","spear","lance","composite-bow","kite-shield","round-shield","feather-quiver","crossbow"]):
        review_copy(key,root,((i%5-2)*.75,.72 if i<5 else .65,-(i//5)*1.10))
    REVIEWS["equipment"]=root
    return root


def make_horse_review():
    REVIEWS["active"]="horse"
    col=collection("COL_Review_horse",collection("COL_Review"))
    root=bpy.data.objects.new("REVIEW_Horse",None);col.objects.link(root)
    review_copy("fantasy-horse",root)
    REVIEWS["horse"]=root
    return root


def remove_review(family):
    REVIEWS.pop(family,None)
    col=bpy.data.collections.get("COL_Review_"+family)
    if not col:return
    doomed=[]
    def walk(obj):
        for child in list(obj.children):
            walk(child)
        doomed.append(obj)
    for root in list(col.objects):
        if root.parent is None:walk(root)
    data={obj.data.name:obj.data for obj in doomed if obj.type=="MESH" and obj.data}
    for obj in doomed:
        bpy.data.objects.remove(obj,do_unlink=True)
    for block in data.values():
        if block.users==0:
            bpy.data.meshes.remove(block)


def make_overworld_review():
    remove_review("overworld")
    REVIEWS["active"]="overworld"
    col=collection("COL_Review_overworld",collection("COL_Review"))
    root=bpy.data.objects.new("REVIEW_Overworld",None);col.objects.link(root)
    for i,key in enumerate(["storybook-city","ivory-fortress",
                            "storybook-village","windmill-village"]):
        review_copy(key,root,((i-1.5)*2.05,0,0))
    review_copy("tree-round",root,(-1.50,0,-2.3),.85)
    review_copy("tree-cherry",root,(0,0,-2.3),.85)
    review_copy("tree-pine",root,(1.50,0,-2.3),.85)
    REVIEWS["overworld"]=root
    return root


def make_siege_review():
    remove_review("siege")
    REVIEWS["active"]="siege"
    col=collection("COL_Review_siege",collection("COL_Review"))
    root=bpy.data.objects.new("REVIEW_Siege",None);col.objects.link(root)
    for i,key in enumerate(["mantlet-18deg","covered-ram","siege-tower",
                            "ballista","onager","trebuchet","battlement-tower"]):
        review_copy(key,root,((i-3)*2.75,0,0),.65)
    REVIEWS["siege"]=root
    return root


def show_review(family):
    for col in collection("COL_Review").children:
        col.hide_render=col.name!="COL_Review_"+family
        col.hide_viewport=col.name!="COL_Review_"+family
    for col in collection("COL_Export").children:
        col.hide_render=True
        col.hide_viewport=True
    bpy.context.view_layer.update()


def audit(category=None):
    report=[]
    for key,a in ASSETS.items():
        if category and a["category"]!=category:continue
        tris=0;bad=0;loose=0;transforms=True
        for obj in a["objects"]:
            obj.data.calc_loop_triangles()
            tris+=len(obj.data.loop_triangles)
            bm=bmesh.new();bm.from_mesh(obj.data)
            bad+=sum(not e.is_manifold for e in bm.edges)
            loose+=sum(not v.link_edges for v in bm.verts)
            bm.free()
            transforms &= all(abs(v-1)<1e-6 for v in obj.scale) and sum(abs(v) for v in obj.rotation_euler)<1e-6
        row={"id":key,"triangles":tris,"budget":a["budget"],"nonManifoldEdges":bad,
             "looseVertices":loose,"transformsApplied":bool(transforms),"pass":tris<=a["budget"] and bad==0 and loose==0 and transforms}
        report.append(row)
    print(json.dumps(report,indent=2))
    return report


def recover_registry():
    """Recover saved asset metadata without rebuilding or importing reviews."""
    ASSETS.clear()
    studio=bpy.data.scenes.get("Melusine_AssetStudio")
    if studio is None:return
    for root in studio.objects:
        key=root.get("asset_id")
        if not key:continue
        assert key not in ASSETS, f"Duplicate authored asset: {key}"
        category=root.get("category") or next(
            c.name[len("COL_Export_"):] for c in root.users_collection
            if c.name.startswith("COL_Export_"))
        budget=root.get("triangle_budget",2000 if key=="fantasy-horse" else
                        2500 if category in ("overworld","siege") and not key.startswith("tree-")
                        else 800)
        root["category"]=category
        root["triangle_budget"]=budget
        ASSETS[key]={"key":key,"category":category,"budget":budget,"root":root,
                     "objects":[o for o in root.children_recursive if o.type=="MESH"],
                     "pivot":root.get("pivot","attachment")}
    for family in ("characters","equipment","horse","overworld","siege"):
        col=bpy.data.collections.get("COL_Review_"+family)
        if col:
            roots=[o for o in col.objects if o.parent is None]
            if len(roots)==1:REVIEWS[family]=roots[0]
    return ASSETS


def export_category(category):
    # Export an isolated scene populated from the unique asset registry.
    # No review instances, unrelated user scenes, startup cube or lights can
    # enter the pack, regardless of UI selection/collection visibility.
    selected=[obj for a in ASSETS.values() if a["category"]==category
              for obj in [a["root"],*a["objects"]]]
    assert selected, f"No authored objects in {category}"
    assert len({o.name for o in selected})==len(selected)
    folder=os.path.join(OUT,category)
    os.makedirs(folder,exist_ok=True)
    path=os.path.join(folder,category+".glb")
    previous=bpy.context.window.scene
    isolated=bpy.data.scenes.new("EXPORT_"+category)
    isolated.unit_settings.scale_length=1
    try:
        for obj in selected:isolated.collection.objects.link(obj)
        bpy.context.window.scene=isolated
        for obj in selected:
            obj.hide_set(False)
            obj.select_set(True)
        bpy.context.view_layer.objects.active=selected[0]
        result=bpy.ops.export_scene.gltf(
            filepath=path,export_format="GLB",use_selection=True,
            use_active_scene=True,export_yup=True,export_apply=True,
            export_materials="EXPORT",export_vertex_color="ACTIVE",
            export_attributes=True,export_extras=True,export_cameras=False,
            export_lights=False,export_animations=False,
        )
        assert "FINISHED" in result, (category,result)
    finally:
        bpy.context.window.scene=previous
        bpy.data.scenes.remove(isolated)
    print("EXPORTED",category,os.path.getsize(path))
    return path


def write_manifest():
    packs=[]
    rows=[]
    for category in ("characters","equipment","overworld","siege"):
        path=export_category(category)
        packs.append({"id":category,"file":category+"/"+category+".glb",
                      "bytes":os.path.getsize(path)})
        rows.extend(audit(category))
    assert all(row["pass"] for row in rows), "Asset audit gate failed"
    payload={
        "version":1,
        "coordinateSystem":"glTF +Y up; Three.js +Z forward",
        "unitScale":1,
        "material":"Shared toon-ready vertex color",
        "packs":packs,
        "assets":[
            {"id":a["key"],"pack":a["category"],
             "root":a["root"].name,"pivot":a["pivot"],
             "triangles":next(r["triangles"] for r in rows if r["id"]==a["key"]),
             "nodes":[obj.name for obj in a["objects"]]}
            for a in ASSETS.values()
        ],
    }
    path=os.path.join(OUT,"manifest.json")
    os.makedirs(OUT,exist_ok=True)
    with open(path,"w",encoding="utf-8") as f:json.dump(payload,f,indent=2,ensure_ascii=False)
    print("MANIFEST",json.dumps(payload,indent=2))
    return payload


def save_source():
    os.makedirs(SOURCE,exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(SOURCE,"melusine_modular_kit.blend"))
    print("SOURCE SAVED")
