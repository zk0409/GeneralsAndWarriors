"""Shared Blender mesh construction and verification utilities."""
import math
import bpy
import bmesh
from mathutils import Vector


class Mesh:
    def __init__(self):
        self.vertices, self.faces, self.uvs, self.regions, self.weights = [], [], [], [], []

    def surface(self, rows, region=0, bone=None, closed=False):
        start, width, height = len(self.vertices), len(rows[0]), len(rows)
        for row in rows:
            for point in row:
                self.vertices.append(tuple(point))
                self.weights.append(bone)
        for j in range(height - 1):
            for i in range(width if closed else width - 1):
                n = (i + 1) % width
                self.faces.append((start+j*width+i, start+j*width+n,
                                   start+(j+1)*width+n, start+(j+1)*width+i))
                self.uvs.append(((i/width,j/(height-1)),((i+1)/width,j/(height-1)),
                                ((i+1)/width,(j+1)/(height-1)),(i/width,(j+1)/(height-1))))
                self.regions.append(region)

    def loft(self, centers, radii, region=0, bone=None, sides=12):
        rows=[]
        for i,center in enumerate(centers):
            c=Vector(center)
            tangent=Vector(centers[min(i+1,len(centers)-1)])-Vector(centers[max(i-1,0)])
            tangent.normalize()
            axis=Vector((1,0,0))
            if abs(tangent.dot(axis))>.96: axis=Vector((0,1,0))
            u=(axis-tangent*axis.dot(tangent)).normalized();v=tangent.cross(u).normalized()
            rx,ry=radii[i] if isinstance(radii[i],tuple) else (radii[i],radii[i])
            rows.append([c+u*rx*math.cos(j*math.tau/sides)+v*ry*math.sin(j*math.tau/sides)
                         for j in range(sides)])
        self.surface(rows,region,bone,True)

    def tube(self, points, radius, region=0, bone=None, sides=8):
        self.loft(points,[radius]*len(points),region,bone,sides)

    def object(self,name,collection,materials,rig=None,regions=None):
        mesh=bpy.data.meshes.new(name+"_Mesh")
        mesh.from_pydata(self.vertices,[],self.faces);mesh.update()
        for m in materials:mesh.materials.append(m)
        layer=mesh.uv_layers.new(name="UVMap")
        for poly,coords,index in zip(mesh.polygons,self.uvs,self.regions):
            poly.material_index=0 if regions else min(index,len(materials)-1)
            r=regions[index] if regions else (0,0,1,1)
            for li,(u,v) in zip(poly.loop_indices,coords):
                layer.data[li].uv=(r[0]+(.015+.97*u)*r[2],r[1]+(.015+.97*v)*r[3])
            poly.use_smooth=True
        bm=bmesh.new();bm.from_mesh(mesh);bmesh.ops.recalc_face_normals(bm,faces=bm.faces);bm.to_mesh(mesh);bm.free()
        obj=bpy.data.objects.new(name,mesh);collection.objects.link(obj)
        if rig:
            for bone in {x for x in self.weights if x}:
                group=obj.vertex_groups.new(name=bone)
                group.add([i for i,w in enumerate(self.weights) if w==bone],1,"REPLACE")
            obj.parent=rig;obj.modifiers.new("ARM_Deform","ARMATURE").object=rig
        return obj


def bounds(obj):
    bpy.context.view_layer.update()
    points=[obj.matrix_world@v.co for v in obj.data.vertices]
    value={a:[min(p[i] for p in points),max(p[i] for p in points)] for i,a in enumerate("xyz")}
    print("verify_bounds",obj.name,value)
    return value


def overlap(a,b,axis="z",minimum=.005):
    ba,bb=bounds(a),bounds(b)
    amount=min(ba[axis][1],bb[axis][1])-max(ba[axis][0],bb[axis][0])
    if amount<minimum:raise RuntimeError(f"verify_overlap {a.name}/{b.name}: {amount}")
    print("verify_overlap",a.name,b.name,axis,amount,"PASS")
    return amount


def triangulate_count(obj):
    obj.data.calc_loop_triangles()
    return len(obj.data.loop_triangles)


def audit(obj):
    bm=bmesh.new();bm.from_mesh(obj.data)
    report={"triangles":triangulate_count(obj),"vertices":len(bm.verts),
            "boundaryEdges":sum(e.is_boundary for e in bm.edges),
            "nonManifoldEdges":sum(not e.is_manifold for e in bm.edges),
            "rotation":list(obj.rotation_euler),"scale":list(obj.scale),"bounds":bounds(obj)}
    bm.free()
    return report
