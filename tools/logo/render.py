"""
Logo de Puente, modelado y renderizado en Blender (bpy): un puente de arco con dos bloques
encima (cliente en ámbar, comercio en verde). Colores planos por cara, sin luces ni sombras,
igual que el resto de la interfaz.

Uso (desde la raíz del repo):
    blender --background --python tools/logo/render.py
    # o, con el módulo de PyPI:  pip install bpy && python tools/logo/render.py

Escribe los PNG de app/assets, tools/logo/puente.svg e imprime los polígonos del SVG
(los mismos que usan brand.tsx y html.ts).
"""
import math
import os

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ASSETS = os.path.join(ROOT, "app", "assets")

BLUE = "#2563EB"
DECK = {"front": "#FFFFFF", "top": "#DBEAFE", "side": "#93C5FD", "under": "#93C5FD"}
CLIENT = {"front": "#F59E0B", "top": "#FCD34D", "side": "#D97706"}
MERCHANT = {"front": "#10B981", "top": "#6EE7B7", "side": "#059669"}

W, H, D, R = 10.0, 4.6, 2.6, 3.0  # ancho, alto, fondo y radio del arco
CUBE, GAP = 2.3, 0.45
SEGMENTS = 48
AZIMUTH, ELEVATION = 24.0, 24.0


def faces(gap=GAP):
    """Caras en orden de pintor: (color, papel, vértices)."""
    y0, y1 = -D / 2, D / 2
    arc = [(R * math.cos(math.pi * i / SEGMENTS), R * math.sin(math.pi * i / SEGMENTS)) for i in range(SEGMENTS + 1)]
    out = []
    # Intradós: solo las caras que miran hacia la cámara (la mitad izquierda del arco).
    cam = view_dir()
    under = [(a, b) for a, b in zip(arc, arc[1:])
             if Vector((-(a[0] + b[0]), 0, -(a[1] + b[1]))).normalized().dot(cam) > 0]
    if under:
        pts = [under[0][0]] + [b for _, b in under]
        out.append((DECK["under"], "under", [(x, y0, z) for x, z in pts] + [(x, y1, z) for x, z in reversed(pts)]))
    front = [(-W / 2, 0), (-W / 2, H), (W / 2, H), (W / 2, 0)] + arc
    out.append((DECK["front"], "front", [(x, y0, z) for x, z in front]))
    out.append((DECK["top"], "top", [(-W / 2, y0, H), (W / 2, y0, H), (W / 2, y1, H), (-W / 2, y1, H)]))
    out.append((DECK["side"], "side", [(W / 2, y0, 0), (W / 2, y1, 0), (W / 2, y1, H), (W / 2, y0, H)]))
    for cx, c in ((-W / 2 + CUBE / 2, CLIENT), (W / 2 - CUBE / 2, MERCHANT)):
        a, b, lo, hi = cx - CUBE / 2, cx + CUBE / 2, H + gap, H + gap + CUBE
        p, q = -CUBE / 2, CUBE / 2
        out.append((c["front"], "cube", [(a, p, lo), (b, p, lo), (b, p, hi), (a, p, hi)]))
        out.append((c["top"], "cube", [(a, p, hi), (b, p, hi), (b, q, hi), (a, q, hi)]))
        out.append((c["side"], "cube", [(b, p, lo), (b, q, lo), (b, q, hi), (b, p, hi)]))
    return out


def view_dir():
    """Dirección desde la escena hacia la cámara (frente = -Y, lado visible = +X)."""
    a, e = math.radians(AZIMUTH), math.radians(ELEVATION)
    return Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e)))


def linear(hex_):
    def f(c):
        c /= 255
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (*[f(int(hex_[i:i + 2], 16)) for i in (1, 3, 5)], 1.0)


def material(hex_):
    m = bpy.data.materials.get(hex_)
    if m:
        return m
    m = bpy.data.materials.new(hex_)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Color"].default_value = linear(hex_)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(em.outputs[0], out.inputs[0])
    return m


def build(gap=GAP):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    for i, (color, _, verts) in enumerate(faces(gap)):
        me = bpy.data.meshes.new(f"face{i}")
        me.from_pydata(verts, [], [list(range(len(verts)))])
        me.materials.append(material(color))
        scene.collection.objects.link(bpy.data.objects.new(f"face{i}", me))
    cam = bpy.data.cameras.new("cam")
    cam.type = "ORTHO"
    obj = bpy.data.objects.new("cam", cam)
    scene.collection.objects.link(obj)
    scene.camera = obj
    obj.rotation_euler = view_dir().to_track_quat("Z", "Y").to_euler()
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 64
    scene.cycles.use_denoising = False
    scene.cycles.filter_width = 1.2
    scene.view_settings.view_transform = "Standard"
    scene.render.film_transparent = True
    scene.render.dither_intensity = 0
    return scene, obj


def bounds(rot, gap=GAP):
    inv = rot.to_matrix().inverted()
    pts = [inv @ Vector(v) for _, _, vs in faces(gap) for v in vs]
    xs, ys = [p.x for p in pts], [p.y for p in pts]
    center = rot.to_matrix() @ Vector(((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2, 0))
    return center, max(max(xs) - min(xs), max(ys) - min(ys))


def frame(scene, cam, fill, gap=GAP):
    """Centra la marca y hace que su lado mayor ocupe `fill` del lienzo cuadrado."""
    center, size = bounds(cam.rotation_euler, gap)
    cam.location = center + view_dir() * 50
    cam.data.ortho_scale = size / fill
    bpy.context.view_layer.update()


def render(scene, path, px, background=None, mode="RGBA"):
    scene.render.resolution_x = scene.render.resolution_y = px
    scene.render.film_transparent = background is None
    if background:
        world = bpy.data.worlds.new("bg")
        world.use_nodes = True
        node = world.node_tree.nodes["Background"]
        node.inputs["Color"].default_value = linear(background)
        scene.world = world
    s = scene.render.image_settings
    s.file_format, s.color_mode = "PNG", mode
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def polygons(scene, cam, size=40, fill=0.80):
    frame(scene, cam, fill)
    scene.render.resolution_x = scene.render.resolution_y = 1000
    out = []
    for color, role, verts in faces():
        pts = [world_to_camera_view(scene, cam, Vector(v)) for v in verts]
        d = "M" + "L".join(f"{p.x * size:.2f} {(1 - p.y) * size:.2f}" for p in pts) + "Z"
        out.append((color, role, d))
    return out


def recolor(mapping):
    for mat in bpy.data.materials:
        mat.node_tree.nodes["Emission"].inputs["Color"].default_value = linear(mapping(mat.name))


def main():
    # Monocromo de Android: un solo color, así que los bloques se despegan del puente.
    scene, cam = build(gap=1.6)
    frame(scene, cam, 0.56, gap=1.6)
    recolor(lambda _: "#FFFFFF")
    render(scene, os.path.join(ASSETS, "android-icon-monochrome.png"), 432)

    scene, cam = build()

    frame(scene, cam, 0.74)
    render(scene, os.path.join(ASSETS, "icon.png"), 1024, background=BLUE, mode="RGB")

    frame(scene, cam, 0.58)  # zona segura del ícono adaptable de Android
    render(scene, os.path.join(ASSETS, "android-icon-foreground.png"), 512)

    svg = polygons(scene, cam)
    body = "\n".join(f'<path d="{d}" fill="{c}"/>' for c, _, d in svg)
    with open(os.path.join(ROOT, "tools", "logo", "puente.svg"), "w") as f:
        f.write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40">\n'
                f'<rect width="40" height="40" rx="8" fill="{BLUE}"/>\n{body}\n</svg>\n')
    for c, _, d in svg:
        print("PATH", c, d)

    # Azulejos redondeados (splash y favicon) y fondo liso de Android: una placa azul detrás de la marca.
    tile(scene, cam, os.path.join(ASSETS, "splash-icon.png"), 1024)
    tile(scene, cam, os.path.join(ASSETS, "favicon.png"), 48)
    for o in scene.collection.objects:
        if o.type == "MESH":
            o.hide_render = True
    render(scene, os.path.join(ASSETS, "android-icon-background.png"), 512, background=BLUE)


def tile(scene, cam, path, px):
    frame(scene, cam, 0.80)
    side = cam.data.ortho_scale
    rad = side * 0.2
    m = cam.matrix_world
    verts = []
    for cx, cy, start in ((1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)):
        for i in range(17):
            t = math.radians(start + i * 90 / 16)
            verts.append(m @ Vector((cx * (side / 2 - rad) + rad * math.cos(t),
                                     cy * (side / 2 - rad) + rad * math.sin(t), -90)))
    me = bpy.data.meshes.new("tile")
    me.from_pydata(verts, [], [list(range(len(verts)))])
    me.materials.append(material(BLUE))
    plate = bpy.data.objects.new("tile", me)
    scene.collection.objects.link(plate)
    render(scene, path, px)
    bpy.data.objects.remove(plate)


if __name__ == "__main__":
    main()
