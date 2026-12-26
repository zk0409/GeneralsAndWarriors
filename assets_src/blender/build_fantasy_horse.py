"""Adapt the animation-ready Quaternius horse with compact heraldic tack.

Connection map (metres, before the single uniform asset-root normalization):
  back -> quilted pad (0.025m overlap); pad -> saddle (0.015m);
  saddle wings -> stirrup straps (continuous); bridle -> cheek straps;
  noseband -> gold chamfron (0.008m); caparison upper seam -> back (0.02m).
All open cloth sheets are solidified and checked. Original horse skin, authored
Idle/Gallop animations and hierarchical joints remain source-authored.
"""
from pathlib import Path
import sys,json,math,hashlib
import bpy
import bmesh
from mathutils import Matrix,Vector
from PIL import Image,ImageDraw
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(Path(__file__).parent))
from v6_asset_utils import Mesh,audit,bounds,overlap,triangulate_count
OUT=ROOT/"public/models/horses/fantasy-horse.glb"
COL="COL_V6_FantasyHorse"

def make_atlas():
    colors=[(235,226,207),(128,149,175),(187,172,154),(175,157,144),
            (35,31,40),(238,196,119),(19,24,37),(252,239,197),
            (203,131,70),(160,121,87),(58,108,183),(166,50,75),
            (234,214,168),(82,53,47),(230,231,225),(43,82,140)]
    atlas=Image.new("RGB",(1024,1024),(244,235,214));regions=[]
    for index,color in enumerate(colors):
        x=index%4*128;y=index//4*256
        tile=Image.new("RGB",(128,256),color)
        draw=ImageDraw.Draw(tile)
        # Soft painted form shading; no random pixel noise or striped coat.
        pixels=tile.load()
        for py in range(256):
            for px in range(128):
                light=.93+.07*math.sin(math.pi*px/127)+.035*py/255
                pixels[px,py]=tuple(min(255,int(c*light)) for c in color)
        atlas.paste(tile,(x,y))
        regions.append((x/1024,(1024-y-256)/1024,.125,.25))
    draw=ImageDraw.Draw(atlas)
    for y,color in ((0,(38,92,175)),(512,(171,45,75))):
        panel=Image.new("RGB",(512,512),color)
        pix=panel.load()
        for x in range(512):
            light=.84+.12*math.cos(x/512*math.tau*3)
            for yy in range(512):
                if yy<256:pix[x,yy]=tuple(min(255,int(c*light)) for c in color)
                else:pix[x,yy]=tuple(min(255,int(c*light)) for c in color)
        atlas.paste(panel,(512,y))
        draw=ImageDraw.Draw(atlas)
        draw.rounded_rectangle((521,y+8,1015,y+503),18,outline=(248,211,126),width=12)
        draw.rounded_rectangle((537,y+24,999,y+487),12,outline=(255,241,199),width=3)
        for cx in (648,894):
            draw.polygon([(cx,y+80),(cx+18,y+149),(cx+72,y+171),(cx+21,y+195),
                          (cx,y+280),(cx-21,y+195),(cx-72,y+171),(cx-18,y+149)],
                         fill=(248,208,115))
            for side in (-1,1):
                draw.polygon([(cx,y+176),(cx+side*91,y+125),(cx+side*64,y+188),
                              (cx+side*18,y+211)],fill=(255,240,189))
    regions.extend([(.5,.5,.5,.5),(.5,0,.5,.5)])
    path=ROOT/"public/textures/horse/T_RoyalHorse_BaseColor.png"
    path.parent.mkdir(parents=True,exist_ok=True);atlas.save(path)
    image=bpy.data.images.load(str(path),check_existing=False);image.pack()
    mat=bpy.data.materials.new("MAT_RoyalHorse_HandPaintedAtlas");mat.use_nodes=True
    shader=next(n for n in mat.node_tree.nodes if n.type=="BSDF_PRINCIPLED")
    node=mat.node_tree.nodes.new("ShaderNodeTexImage");node.image=image
    mat.node_tree.links.new(node.outputs["Color"],shader.inputs["Base Color"])
    shader.inputs["Roughness"].default_value=.56
    return mat,regions

def build(preview=False):
    # Export from an isolated scene. Hidden selected objects in another scene
    # must never become part of this horse's GLB.
    scene=bpy.data.scenes.get("SCENE_V6_HorseExport") or bpy.data.scenes.new("SCENE_V6_HorseExport")
    bpy.context.window.scene=scene
    for obj in list(scene.objects):
        bpy.data.objects.remove(obj,do_unlink=True)
    scene.unit_settings.system="METRIC";scene.unit_settings.scale_length=1
    scene.render.fps=30
    collection=bpy.data.collections.get(COL)
    if collection:
        for obj in list(collection.objects):bpy.data.objects.remove(obj,do_unlink=True)
    else:collection=bpy.data.collections.new(COL);scene.collection.children.link(collection)
    if collection.name not in {item.name for item in scene.collection.children}:
        scene.collection.children.link(collection)
    before=set(bpy.data.objects)
    with bpy.context.temp_override(window=bpy.context.window,scene=scene,
                                  view_layer=bpy.context.view_layer):
        bpy.ops.import_scene.gltf(filepath=str(ROOT/"assets_src/horse_raw/Quaternius_Horse.glb"))
    imported=[obj for obj in bpy.data.objects if obj not in before]
    for obj in imported:
        for owner in list(obj.users_collection):
            owner.objects.unlink(obj)
        collection.objects.link(obj)
    rig=next(obj for obj in imported if obj.type=="ARMATURE")
    body=next(obj for obj in imported if obj.type=="MESH" and obj.parent==rig)
    source_root=next(obj for obj in imported if obj.type=="EMPTY" and obj.parent is None)
    rig.animation_data.action=None
    for track in rig.animation_data.nla_tracks:track.mute=True
    for pose_bone in rig.pose.bones:pose_bone.matrix_basis.identity()
    scene.frame_set(0)
    bpy.context.view_layer.update()
    # The primary sculpt/rig/animations are preserved exactly. A single asset
    # root gives a real 2.38m body scale while the source rig remains coherent.
    coordinates=[body.matrix_world@v.co for v in body.data.vertices]
    minz=min(v.z for v in coordinates);maxz=max(v.z for v in coordinates)
    factor=2.38/(maxz-minz)
    root=bpy.data.objects.new("ASSET_fantasy-horse",None);root.empty_display_type="PLAIN_AXES"
    collection.objects.link(root);root.scale=(factor,)*3
    source_root.parent=root;source_root.matrix_parent_inverse=Matrix.Identity(4)
    root.location.z=-minz*factor
    root["sourceAuthor"]="Quaternius";root["license"]="CC0 1.0"
    root["forwardAxis"]="Three.js +Z";root["mountedSeatHeight"]=1.85
    bpy.context.view_layer.update()
    # Weld the source exporter?s flat-shaded split vertices without reducing its
    # professional silhouette; preserve skin weights via the bmesh deform layer.
    bm=bmesh.new();bm.from_mesh(body.data)
    bmesh.ops.remove_doubles(bm,verts=bm.verts,dist=.000005)
    bmesh.ops.recalc_face_normals(bm,faces=bm.faces)
    bm.to_mesh(body.data);bm.free();body.data.update()
    for polygon in body.data.polygons:polygon.use_smooth=True
    # Ignore the unrelated demonstration sphere shipped with this sample.
    for obj in imported:
        if obj.type=="MESH" and obj is not body:
            bpy.data.objects.remove(obj,do_unlink=True)
    atlas,regions=make_atlas()
    original_names=[material.name.split(".")[0] for material in body.data.materials]
    material_region={"Main":0,"Hair":1,"Main_Dark":2,"Muzzle":3,"Hooves":4,
                     "Main_Light":5,"Eye_Black":6,"Eye_White":7}
    layer=body.data.uv_layers.active or body.data.uv_layers.new(name="UVMap")
    bpy.context.view_layer.update()
    projected=[body.matrix_world@v.co for v in body.data.vertices]
    z0,z1=min(v.z for v in projected),max(v.z for v in projected)
    y0,y1=min(v.y for v in projected),max(v.y for v in projected)
    for polygon in body.data.polygons:
        material_name=original_names[polygon.material_index]
        region=regions[material_region.get(material_name,0)]
        for li in polygon.loop_indices:
            point=body.matrix_world@body.data.vertices[body.data.loops[li].vertex_index].co
            u=.06+.88*(point.y-y0)/(y1-y0)
            v=.06+.88*(point.z-z0)/(z1-z0)
            layer.data[li].uv=(region[0]+region[2]*u,region[1]+region[3]*v)
        polygon.material_index=0
    body.data.materials.clear();body.data.materials.append(atlas)
    # Tack vertices are authored in normalized Blender-space, converted to the
    # root's local space for export while preserving metrical placement.
    tack=Mesh()
    # Recessed padded blanket: central back panel and continuous rounded skirts.
    rows=[]
    for j in range(15):
        y=-.55+1.52*j/14;row=[]
        back_height=max(p.z for p in projected if abs(p.y-y)<.13)+.045
        for i in range(21):
            t=-1+2*i/20;side=abs(t)
            z=back_height-.74*(1-math.cos(side*math.pi/2))**1.4+.012*math.cos(y*7)*side
            x=math.sin(t*math.pi/2)*(.425+.012*math.cos(y*3))
            row.append((x,y,z))
        rows.append(row)
    tack.surface(rows,16,"Back")
    # Swept leather pad, cantle and pommel follow the barrel without boxy masses.
    tack.loft([(0,-.35,1.73),(0,-.22,1.76),(0,-.02,1.77),(0,.16,1.75),(0,.30,1.73)],
              [(.25,.03),(.29,.035),(.29,.035),(.28,.04),(.23,.03)],13,"Back",14)
    tack.loft([(0,-.31,1.77),(0,-.24,1.84),(0,-.06,1.82),(0,.13,1.85),(0,.22,1.92)],
              [(.19,.03),(.21,.04),(.22,.035),(.22,.045),(.18,.04)],13,"Back",14)
    tread_centres={}
    for side in (-1,1):
        tack.loft([(side*.19,-.2,1.63),(side*.30,-.15,1.49),(side*.35,-.13,1.30)],
                  [(.12,.03),(.10,.025),(.07,.02)],13,"Back",10)
        # Connection map: the leather descends to the arch apex. The metal
        # branches meet both ends of a transverse tread, open fore/aft for
        # the boot. The foot target lies on the tread, not at the ankle.
        foot_x=side*.473
        foot_y=-.208
        tread_z=1.145
        apex=(foot_x,foot_y,tread_z+.235)
        tack.tube([(side*.26,-.13,1.73),(side*.38,-.16,1.57),apex],.016,13,"Back",8)
        for branch in (-1,1):
            tack.tube([apex,(foot_x+branch*.064,foot_y,tread_z+.208),
                       (foot_x+branch*.082,foot_y,tread_z+.155),
                       (foot_x+branch*.086,foot_y,tread_z+.048),
                       (foot_x+branch*.08,foot_y,tread_z)],.013,5,"Back",8)
        tread_start=len(tack.vertices)
        tack.loft([(foot_x+offset,foot_y,tread_z) for offset in (-.094,-.08,.08,.094)],
                  [(.026,.01),(.043,.014),(.043,.014),(.026,.01)],14,"Back",8)
        tread=tack.vertices[tread_start:]
        tread_centres["Stirrup_L" if side==1 else "Stirrup_R"]=(
            foot_x,foot_y,max(v[2] for v in tread)+.007)
        tack.tube([(side*.28,-.27,1.60),(side*.34,-.50,1.39),(side*.25,-.70,1.36)],.023,3,"Back",7)
        tack.tube([(side*.105,-1.04,2.12),(side*.13,-1.28,1.96),(side*.12,-1.49,1.80)],.016,3,"Head",8)
        tack.tube([(side*.12,-1.46,1.82),(side*.26,-1.08,1.64),(side*.28,-.55,1.82),
                   (side*.35,-.17,1.94)],.009,3,"Back",6)
        for index in range(5):
            y=-.55-index*.09
            tack.loft([(side*.02,y,1.80+index*.045),(side*.06,y+.09,1.78+index*.045),
                       (side*.08,y+.15,1.64+index*.045)],[.027,.022,.002],1,"Neck1",7)
    tack.loft([(0,-1.10,2.13),(0,-1.22,2.04),(0,-1.36,1.94),(0,-1.49,1.84)],
              [(.073,.015),(.083,.018),(.062,.018),(.03,.012)],14,"Head",10)
    tack.tube([(0,-1.10,2.15),(0,-1.25,2.06),(0,-1.39,1.95)],.012,8,"Head",8)
    # Silk forelock, cheek tassels and tail ribbons reinforce flow at movement.
    for side in (-1,1):
        tack.loft([(side*.035,.89,1.56),(side*.09,1.14,1.36),(side*.13,1.25,1.02),
                   (side*.07,1.16,.76)],[.044,.037,.025,.002],1,"Tail2",8)
    tack_obj=tack.object("SM_RoyalHorse_Tack",collection,[atlas],rig,regions)
    bpy.context.view_layer.update()
    tack_obj.data.transform(rig.matrix_world.inverted())
    solid=tack_obj.modifiers.new("SilkBarding_Thickness","SOLIDIFY")
    solid.thickness=.014/rig.matrix_world.to_scale().x;solid.offset=0;solid.use_rim=True
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active=tack_obj;tack_obj.select_set(True)
    bpy.ops.object.modifier_apply(modifier=solid.name)
    # Intentional open garment panels are closed by Solidify; validate seam
    # overlap in authored local metres before root scale.
    overlap(body,tack_obj,"y")
    for name,position in {"SaddleSeat":(0,-.055,1.85),**tread_centres}.items():
        anchor=bpy.data.objects.new(name,None);collection.objects.link(anchor)
        anchor.parent=rig;anchor.parent_type="BONE";anchor.parent_bone="Back"
        bpy.context.view_layer.update()
        anchor.matrix_world.translation=Vector(position)
        bpy.context.view_layer.update()
        if (anchor.matrix_world.translation-Vector(position)).length>.001:
            raise RuntimeError(f"Incorrect bind location for {name}")
    # Keep only source-authored idle and gallop cycles, in-place, with no extra
    # default 13-clip sample content in the mobile build.
    for track in list(rig.animation_data.nla_tracks):
        if track.name.endswith("|Idle"):track.name="Idle";track.mute=False
        elif track.name.endswith("|Gallop"):track.name="Gallop";track.mute=False
        else:rig.animation_data.nla_tracks.remove(track)
    result=audit(body)
    result["tack"]=audit(tack_obj)
    if result["nonManifoldEdges"] or result["tack"]["nonManifoldEdges"]:
        raise RuntimeError(f"horse open topology requires cleanup: {result}")
    tris=result["triangles"]+triangulate_count(tack_obj)
    if not 4000<=tris<=8000:raise RuntimeError(f"horse triangle budget: {tris}")
    result.update({"triangles":tris,"bodyTriangles":result["triangles"],
       "tackTriangles":triangulate_count(tack_obj),"source":"Quaternius CC0 1.0",
       "sourceFile":"assets_src/horse_raw/Quaternius_Horse.glb","materials":1,
       "animations":["Idle","Gallop"],"seatWorld":[0,1.85,.055],
       "stirrupSoles":{k:[x,z,-y] for k,(x,y,z) in tread_centres.items()},
       "uniformRootScale":factor,"forwardAxis":"+Z","rootScaleAppliedToWholeRig":True,
       "texture":"public/textures/horse/T_RoyalHorse_BaseColor.png"})
    if preview:
        for track in rig.animation_data.nla_tracks:track.mute=track.name!="Idle"
        scene.frame_set(15)
        print(json.dumps(result,indent=2))
        return root
    for obj in scene.objects:
        obj.select_set(False)
    for obj in [root]+list(root.children_recursive):obj.select_set(True)
    bpy.context.view_layer.objects.active=root
    OUT.parent.mkdir(parents=True,exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(OUT),export_format="GLB",use_selection=True,
        use_active_scene=True,
        export_yup=True,export_animations=True,export_animation_mode="NLA_TRACKS",
        export_force_sampling=True,export_extras=True)
    result["bytes"]=OUT.stat().st_size
    (ROOT/"assets_src/blender/fantasy-horse-audit.json").write_text(json.dumps(result,indent=2),encoding="utf8")
    manifest_path=ROOT/"public/models/manifest.json";manifest=json.loads(manifest_path.read_text(encoding="utf8"))
    pack=next(x for x in manifest["packs"] if x["id"]=="fantasy-horse-v51");pack["bytes"]=result["bytes"]
    asset=next(x for x in manifest["assets"] if x["id"]=="fantasy-horse")
    asset.update({"root":root.name,"triangles":tris,"sourceForward":"+Z","engineRotationYDegrees":0,
                  "nodes":["SM_RoyalHorse_Tack","SaddleSeat",*tread_centres],"animations":["Idle","Gallop"],
                  "seatHeight":1.85,"authoredRootScale":factor})
    manifest_path.write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+"\n",encoding="utf8")
    sources=ROOT/"assets_src/horse_raw/source.json"
    record=json.loads(sources.read_text(encoding="utf8"))
    record["derivative"].update(bytes=result["bytes"],sha256=hashlib.sha256(OUT.read_bytes()).hexdigest(),
                                triangles=tris,tack_triangles=result["tackTriangles"])
    sources.write_text(json.dumps(record,ensure_ascii=False,indent=2)+"\n",encoding="utf8")
    for track in rig.animation_data.nla_tracks:track.mute=track.name!="Idle"
    for pose_bone in rig.pose.bones:pose_bone.matrix_basis.identity()
    scene.frame_set(15)
    bpy.context.view_layer.update()
    for obj in scene.objects:
        if obj==root or obj.parent==root or (obj.parent and obj.parent.parent==root):
            obj.hide_set(False);obj.hide_render=False
        elif obj not in root.children_recursive:obj.hide_set(True);obj.hide_render=True
    # Archive the horse scene and its dependencies without unrelated actor or
    # review scenes from the live Blender session.
    bpy.data.libraries.write(str(ROOT/"assets_src/blender/fantasy_horse.blend"),
                             {scene},fake_user=True,compress=True)
    print(json.dumps(result,indent=2))
    return root

if __name__=="__main__":build()
