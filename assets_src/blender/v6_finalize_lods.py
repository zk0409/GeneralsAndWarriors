"""Remove duplicate pose atlases from already exported actor LODs via Blender."""
from pathlib import Path
import json
import runpy
import bpy

ROOT = Path(__file__).resolve().parents[2]
ACTORS = ("hero_ally", "troop_ally", "ranger_ally",
          "hero_enemy", "troop_enemy", "ranger_enemy")


def finalize():
    pipeline = runpy.run_path(str(ROOT / "assets_src/blender/auto_process_vrm.py"),
                             run_name="v6_lod_finalize")
    previous_scene = bpy.context.window.scene
    scene = bpy.data.scenes.new("SCENE_V6_LodAtlasFinalize")
    bpy.context.window.scene = scene
    sizes = {}
    try:
        for actor_id in ACTORS:
            path = ROOT / f"public/models/actors/{actor_id}_lod.glb"
            bpy.ops.import_scene.gltf(filepath=str(path))
            objects = list(scene.objects)
            meshes = [obj for obj in objects if obj.type == "MESH"]
            if len(meshes) != 2:
                raise RuntimeError(f"{actor_id}: expected exactly two LOD poses")
            common = meshes[0].data.materials[0]
            for obj in meshes:
                obj.data.materials.clear()
                obj.data.materials.append(common)
            pipeline["write_glb"](path, objects, "NONE")
            sizes[actor_id] = path.stat().st_size
            for obj in objects:
                bpy.data.objects.remove(obj, do_unlink=True)
        manifest_path = ROOT / "public/models/manifest.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf8"))
        for actor in manifest["actors"]:
            if actor["id"] in sizes:
                actor["lodBytes"] = sizes[actor["id"]]
                actor["lodMaterials"] = 1
        manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n",
                                 encoding="utf8")
        for name in ("v51_actor_audit.json", "v6_actor_audit.json"):
            audit_path = ROOT / "assets_src/blender" / name
            audit = json.loads(audit_path.read_text(encoding="utf8"))
            for actor_id, size in sizes.items():
                if actor_id in audit.get("assets", {}):
                    audit["assets"][actor_id]["lodBytes"] = size
                    audit["assets"][actor_id]["lodMaterials"] = 1
            audit_path.write_text(json.dumps(audit, indent=2, ensure_ascii=False) + "\n",
                                  encoding="utf8")
        print("V6_LOD_SHARED_ATLASES", sizes)
    finally:
        bpy.context.window.scene = previous_scene
        bpy.data.scenes.remove(scene)


if __name__ == "__main__":
    finalize()
