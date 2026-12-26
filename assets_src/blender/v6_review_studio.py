"""Reusable local Eevee cameras for screenshot-backed asset QA and portraits."""
from pathlib import Path
import math
import bpy
from mathutils import Vector

ROOT=Path(__file__).resolve().parents[2]


def studio(scene, transparent=False):
    for obj in list(scene.objects):
        if obj.name.startswith(("CAM_V6","LGT_V6")):bpy.data.objects.remove(obj,do_unlink=True)
    world=bpy.data.worlds.new("WORLD_V6_CreamStudio");world.use_nodes=True
    background=next(n for n in world.node_tree.nodes if n.type=="BACKGROUND")
    background.inputs["Color"].default_value=(.63,.73,.87,1)
    background.inputs["Strength"].default_value=.65
    scene.world=world
    for name,loc,power,size,color in [
        ("Key",(3,-4,6),650,5,(1,.88,.74)),
        ("Fill",(-3,-2,3),450,4,(.73,.86,1)),
        ("Rim",(2,3,4),700,3,(1,.91,.72))]:
        data=bpy.data.lights.new("LGT_V6_"+name,"AREA")
        data.energy=power;data.shape="DISK";data.size=size;data.color=color
        obj=bpy.data.objects.new(data.name,data);scene.collection.objects.link(obj)
        obj.location=loc;obj.rotation_euler=(Vector((0,0,1.2))-obj.location).to_track_quat("-Z","Y").to_euler()
    data=bpy.data.cameras.new("CAM_V6_Review")
    obj=bpy.data.objects.new(data.name,data);scene.collection.objects.link(obj)
    scene.camera=obj;data.type="ORTHO";data.ortho_scale=2.15
    engine_property=bpy.types.RenderSettings.bl_rna.properties.get("engine")
    engines={item.identifier for item in engine_property.enum_items} if engine_property else set()
    engine=next((name for name in ("BLENDER_EEVEE","BLENDER_EEVEE_NEXT") if name in engines),None)
    if engine is None:
        raise RuntimeError(f"Eevee is unavailable in Blender {bpy.app.version_string}: {sorted(engines)}")
    scene.render.engine=engine
    if hasattr(scene,"eevee") and hasattr(scene.eevee,"taa_render_samples"):
        scene.eevee.taa_render_samples=32
    scene.render.film_transparent=transparent
    scene.render.resolution_x=768;scene.render.resolution_y=768
    scene.render.resolution_percentage=100
    scene.render.image_settings.file_format="PNG"
    scene.view_settings.view_transform="Standard"
    scene.view_settings.look="None"
    scene.view_settings.exposure=-.4
    return obj


def render(scene, path, position, target=(0,0,1.2), scale=2.15, resolution=(768,768)):
    camera=scene.camera
    camera.location=position;camera.rotation_euler=(Vector(target)-camera.location).to_track_quat("-Z","Y").to_euler()
    camera.data.ortho_scale=scale
    scene.render.resolution_x,scene.render.resolution_y=resolution
    path=Path(path);path.parent.mkdir(parents=True,exist_ok=True)
    scene.render.filepath=str(path)
    bpy.ops.render.render(write_still=True)
    return str(path)
