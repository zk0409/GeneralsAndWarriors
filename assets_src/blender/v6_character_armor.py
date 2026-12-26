"""Fitted fantasy equipment, weighted to the source VRM humanoid rig.

Connection map: breastplate overlaps source garment 8mm; shoulder lames overlap
upper arm 10mm; tassets overlap waist 12mm; quiver clips overlap back 8mm.
Source face/hair/body are never replaced with generated primitives.
"""
import json
import math
import bpy
from mathutils import Vector
from v6_asset_utils import Mesh, bounds, overlap


def make_armor(rig, variant, plate, cloth):
    bones=json.loads(rig["humanoidBones"])
    get=lambda role: rig.data.bones[bones[role]].head_local
    collection=bpy.context.scene.collection
    mesh=Mesh()
    hips=get("hips"); chest=get("chest")
    knight=variant["role"]!="ranger"
    # A peaked cuirass with a central convex ridge and flared articulated waist.
    if knight:
        rows=[]
        for level,(z,width,depth) in enumerate([
            (hips.z-.015,.18,.135),(hips.z+.10,.165,.13),
            (chest.z-.07,.205,.16),(chest.z+.06,.22,.145),
            (chest.z+.145,.17,.115)]):
            row=[]
            for i in range(24):
                a=i*math.tau/24
                x=math.cos(a)*width
                y=math.sin(a)*depth
                if y<0:y-=.025*(1-abs(math.cos(a)))
                row.append((x,y,z))
            rows.append(row)
        mesh.surface(rows,0,bones["chest"],True)
        for side in (-1,1):
            role="leftUpperArm" if side>0 else "rightUpperArm"
            shoulder=get(role)
            # Three overlapping swept lames form an actual metal pauldron.
            for layer in range(3):
                rows=[]
                for j in range(5):
                    t=j/4
                    x=shoulder.x+side*(.005+layer*.048+t*.083)
                    rows.append([(x,
                        math.sin(a)*(.13-.024*t),
                        shoulder.z+math.cos(a)*(.10-.016*layer)-layer*.018)
                        for a in [(-.15+i/10*1.30)*math.pi for i in range(11)]])
                mesh.surface(rows,0,bones[role])
            # Pointed faulds/tassets attach to the waist and keep a split saddle.
            rows=[]
            for j in range(6):
                t=j/5
                rows.append([(side*(.10+.06*t)+s*(.07+.026*t),
                              -.13-.038*t-.012*math.cos(s*math.pi),
                              hips.z-.02-.28*t+.045*abs(s)*t)
                             for s in [-1,-.5,0,.5,1]])
            mesh.surface(rows,0,bones["hips"])
    else:
        # Close leather cuirass with a high collar; this changes ranger silhouette.
        rows=[]
        for z,w,d in [(hips.z,.16,.12),(chest.z-.07,.195,.145),
                       (chest.z+.11,.16,.125)]:
            rows.append([(math.cos(a)*w,math.sin(a)*d,z)
                         for a in [i*math.tau/20 for i in range(20)]])
        mesh.surface(rows,1,bones["chest"],True)
        # Diagonal quiver with a closed base and five colored flight feathers.
        mesh.loft([(.17,.15,chest.z-.34),(.13,.19,chest.z-.15),
                   (.07,.23,chest.z+.12)],[.065,.069,.072],1,bones["chest"],12)
        for arrow in range(5):
            x=.035+(arrow%3)*.026; y=.21+(arrow//3)*.028
            top=chest.z+.28+(arrow%2)*.034
            mesh.tube([(x,y,chest.z-.05),(x,y,top)],.003,0,bones["chest"],5)
            mesh.surface([[(x-.018,y,top-.065),(x+.018,y,top-.065)],
                          [(x-.004,y,top),(x+.004,y,top)]],1,bones["chest"])
    obj=mesh.object(f"SM_{variant['id']}_FittedArmor",collection,[plate,cloth],rig)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True);bpy.context.view_layer.objects.active=obj
    solid=obj.modifiers.new("Armor_LinedThickness","SOLIDIFY")
    solid.thickness=.004;solid.offset=0
    bpy.ops.object.modifier_apply(modifier=solid.name)
    bounds(obj)
    obj.select_set(False)
    return [obj]
