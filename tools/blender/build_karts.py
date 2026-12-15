# Builds the kart bodywork in Blender from the shared kart data, for both versions:
#
#   /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup \
#     --python tools/blender/build_karts.py
#
# Writes
#   public/models/kart-bodies.glb               smooth body panels the web game swaps in for
#                                                its hand-coded ones (nose, spine, pods, ...)
#   unreal/KartTrainerUE/Content/Karts/<id>.glb  complete karts for Unreal: body, wheels
#                                                (separate, for spinning), seat, steering wheel,
#                                                bumper cage or racing bumpers, and a driver
#
# Every dimension comes from shared/karts.json (the same specs the physics uses), so the
# models always fit the karts' wheelbase, track and hitbox. Panels are lofted through
# rounded cross-sections and smoothed with a subdivision surface.
#
# Axes: Blender X forward, Y left, Z up. glTF export turns this into the game's frame
# (+X forward, +Y up, +Z right), origin at the kart's centre of gravity on the ground.
import json
import math
import os
import sys

import bpy
import bmesh
from mathutils import Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
DATA = json.load(open(os.path.join(ROOT, 'shared', 'karts.json')))
WEB_OUT = os.path.join(ROOT, 'public', 'models', 'kart-bodies.glb')
UE_DIR = os.path.join(ROOT, 'unreal', 'KartTrainerUE', 'Content', 'Karts')


def hexcol(h):
    return ((h >> 16 & 255) / 255.0, (h >> 8 & 255) / 255.0, (h & 255) / 255.0, 1.0)


def srgb_to_lin(c):
    return tuple(((v / 12.92) if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4) if i < 3 else v for i, v in enumerate(c))


_mats = {}


def mat(name, color, rough=0.4, metal=0.0, coat=0.0):
    key = (name, color)
    if key in _mats:
        return _mats[key]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value = srgb_to_lin(hexcol(color))
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if 'Coat Weight' in b.inputs:
        b.inputs['Coat Weight'].default_value = coat
    _mats[key] = m
    return m


def clear():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _mats.clear()


def rounded_section(x, yc, zc, hy, hz, round_=0.45, n=28, flat_bottom=True, side=6.0):
    """Cross-section at station x: boxy sides (superellipse exponent `side`), a rounded top
    whose shoulders get softer as `round_` grows, and a flat underside like moulded bodywork."""
    pts = []
    top = 2.0 + (1 - round_) * 6.0
    for k in range(n):
        a = 2 * math.pi * k / n
        c, s = math.cos(a), math.sin(a)
        e = top if s >= 0 else side
        y = yc + hy * math.copysign(abs(c) ** (2 / max(e, side) if s < 0 else 2 / e), c)
        zz = hz * math.copysign(abs(s) ** (2 / e), s)
        if flat_bottom and s < 0:
            zz = -hz * min(1.0, abs(s) ** 0.15)
        pts.append((x, y, zc + zz))
    return pts


def loft(name, sections, material, subdiv=1, cut=None):
    """Bridge cross-sections into a closed solid, cap the ends, smooth it."""
    bm = bmesh.new()
    rings = [[bm.verts.new(p) for p in sec] for sec in sections]
    n = len(sections[0])
    for a, b in zip(rings, rings[1:]):
        for k in range(n):
            bm.faces.new((a[k], a[(k + 1) % n], b[(k + 1) % n], b[k]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    if subdiv:
        sd = ob.modifiers.new('subd', 'SUBSURF')
        sd.levels = sd.render_levels = subdiv
    if cut is not None:
        bo = ob.modifiers.new('cut', 'BOOLEAN')
        bo.operation = 'DIFFERENCE'
        bo.object = cut
        bo.solver = 'EXACT'
    apply_all(ob)
    ob.data.materials.append(material)
    ob.data.shade_smooth()
    return ob


def apply_all(ob):
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    old = ob.data
    ob.modifiers.clear()
    ob.data = me
    bpy.data.meshes.remove(old)


def cylinder(name, x, y, z, r, depth, axis='Y', material=None, verts=32):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=depth, location=(x, y, z))
    ob = bpy.context.active_object
    ob.name = name
    if axis == 'Y':
        ob.rotation_euler = (math.pi / 2, 0, 0)
    elif axis == 'X':
        ob.rotation_euler = (0, math.pi / 2, 0)
    if material:
        ob.data.materials.append(material)
    return ob


def tube(name, pts, radius, material, closed=False):
    cu = bpy.data.curves.new(name, 'CURVE')
    cu.dimensions = '3D'
    cu.bevel_depth = radius
    cu.bevel_resolution = 3
    sp = cu.splines.new('POLY')
    sp.points.add(len(pts) - 1)
    for p, q in zip(sp.points, pts):
        p.co = (q[0], q[1], q[2], 1)
    sp.use_cyclic_u = closed
    ob = bpy.data.objects.new(name, cu)
    bpy.context.scene.collection.objects.link(ob)
    ob.data.materials.append(material)
    return ob


def wheel(name, x, y, r, w, mats):
    """Tyre with rounded shoulders (a lathe) plus a dished rim."""
    sh = 0.16 * r
    prof = []
    for k in range(19):
        a = -math.pi / 2 + k / 18 * math.pi
        yy = (w / 2) * math.sin(a)
        edge = max(0.0, abs(yy) - (w / 2 - sh)) / sh
        rr = r - sh * (1 - math.sqrt(max(0.0, 1 - edge * edge)))
        prof.append((max(r * 0.6, rr), yy))
    bm = bmesh.new()
    seg = 40
    rings = []
    for k in range(seg):
        a = 2 * math.pi * k / seg
        rings.append([bm.verts.new((rr * math.cos(a), yy, rr * math.sin(a))) for rr, yy in prof])
    for k in range(seg):
        a, b = rings[k], rings[(k + 1) % seg]
        for j in range(len(prof) - 1):
            bm.faces.new((a[j], a[j + 1], b[j + 1], b[j]))
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    tyre = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(tyre)
    tyre.data.materials.append(mats['tyre'])
    tyre.data.shade_smooth()
    rim = cylinder(name + '_rim', 0, 0, 0, r * 0.6, w * 0.9, 'Y', mats['rim'])
    rim.parent = tyre
    tyre.location = (x, y, r)
    return tyre


# ---------------- body panels ----------------
def dims(spec):
    L, W = spec['wheelbase'], spec['track']
    fx, rx = L * spec['cgFront'], -L * (1 - spec['cgFront'])
    return L, W, fx, rx, W / 2 + 0.06


def rental_panels(spec, m_body, m_main):
    L, W, fx, rx, hw = dims(spec)
    twin = spec.get('seats', 1) > 1
    nw = (1.0 if twin else 0.86) / 2
    out = []
    # Nose: a low wedge between the front wheels, rising to a crown at the back.
    out.append(loft('nose', [
        rounded_section(fx - 0.04, 0, 0.145, nw * 0.9, 0.08, 0.35),
        rounded_section(fx + 0.1, 0, 0.14, nw, 0.075, 0.3),
        rounded_section(fx + 0.3, 0, 0.115, nw * 0.98, 0.05, 0.3),
        rounded_section(fx + 0.46, 0, 0.095, nw * 0.9, 0.032, 0.35),
        rounded_section(fx + 0.55, 0, 0.088, nw * 0.72, 0.022, 0.45),
    ], m_body))
    # Spine: the "shark fin" from the nose up to the steering column (number plate on top).
    out.append(loft('spine', [
        rounded_section(fx - 0.33, 0, 0.36, 0.055, 0.2, 0.5),
        rounded_section(fx - 0.22, 0, 0.36, 0.075, 0.21, 0.5),
        rounded_section(fx - 0.02, 0, 0.27, 0.08, 0.13, 0.5),
        rounded_section(fx + 0.12, 0, 0.2, 0.07, 0.06, 0.5),
    ], m_body))
    # Side pods with rear-wheel arches.
    arch = cylinder('arch', rx, 0, 0.142, 0.2, 4, 'Y')
    pl = fx - rx + 0.15
    for s, side in ((1, 'L'), (-1, 'R')):
        yc = s * (hw - 0.02)
        secs = []
        for t, top, bot, half in ((0.0, 0.38, 0.17, 0.1), (0.06, 0.44, 0.12, 0.125), (0.3, 0.45, 0.11, 0.13),
                                  (0.55, 0.39, 0.1, 0.13), (0.8, 0.29, 0.1, 0.12), (1.0, 0.19, 0.11, 0.07)):
            x = rx - 0.34 + t * pl
            secs.append(rounded_section(x, yc, (top + bot) / 2, half, (top - bot) / 2, 0.4))
        out.append(loft('pod' + side, secs, m_body, cut=arch))
    bpy.data.objects.remove(arch)
    # Rear panel across the back, in the livery's main colour.
    out.append(loft('rear', [rounded_section(rx - 0.42 + k * 0.012, 0, 0.24, hw - 0.18, 0.075, 0.7) for k in range(3)], m_main, subdiv=1))
    return out


def sprint_panels(spec, m_body, m_main):
    L, W, fx, rx, hw = dims(spec)
    out = []
    # Nose cone with integrated front bumper, the main racing-kart silhouette.
    out.append(loft('nose', [
        rounded_section(fx - 0.06, 0, 0.125, 0.3, 0.055, 0.3),
        rounded_section(fx + 0.14, 0, 0.12, 0.5, 0.05, 0.3),
        rounded_section(fx + 0.4, 0, 0.11, 0.5, 0.045, 0.35),
        rounded_section(fx + 0.55, 0, 0.1, 0.44, 0.035, 0.4),
        rounded_section(fx + 0.61, 0, 0.1, 0.32, 0.025, 0.5),
    ], m_body))
    # Front fairing (nassau panel) in front of the driver's legs, carrying the number.
    out.append(loft('spine', [
        rounded_section(fx - 0.3, 0, 0.32, 0.17, 0.16, 0.55),
        rounded_section(fx - 0.24, 0, 0.33, 0.2, 0.17, 0.55),
        rounded_section(fx - 0.18, 0, 0.3, 0.18, 0.13, 0.55),
    ], m_body))
    for s, side in ((1, 'L'), (-1, 'R')):
        yc = s * (hw - 0.1)
        secs = [rounded_section(cx, yc, (top + 0.07) / 2, half, (top - 0.07) / 2, 0.6) for cx, top, half in (
            ((rx + fx) / 2 - 0.42, 0.2, 0.06), ((rx + fx) / 2 - 0.36, 0.24, 0.1), ((rx + fx) / 2, 0.26, 0.11),
            ((rx + fx) / 2 + 0.34, 0.22, 0.1), ((rx + fx) / 2 + 0.42, 0.16, 0.05))]
        out.append(loft('pod' + side, secs, m_body))
    # Rear bumper: a moulded bar across the back wheels.
    out.append(loft('rear', [
        rounded_section(rx - 0.38, 0, 0.17, W / 2 - 0.12, 0.07, 0.6),
        rounded_section(rx - 0.3, 0, 0.17, W / 2 - 0.05, 0.085, 0.6),
        rounded_section(rx - 0.22, 0, 0.17, W / 2 - 0.12, 0.07, 0.6),
    ], m_main))
    return out


def panels(spec, m_body, m_main):
    return sprint_panels(spec, m_body, m_main) if spec.get('style') == 'sprint' else rental_panels(spec, m_body, m_main)


# ---------------- web: bodies only ----------------
def build_web():
    clear()
    m_body = mat('livery', 0xf1f3f6, 0.3, 0, 1)
    m_main = mat('main', 0x1d2b4f, 0.32, 0, 1)
    for spec in DATA['karts']:
        root = bpy.data.objects.new(spec['id'], None)
        bpy.context.scene.collection.objects.link(root)
        for ob in panels(spec, m_body, m_main):
            ob.name = f"{spec['id']}__{ob.name}"
            ob.parent = root
    os.makedirs(os.path.dirname(WEB_OUT), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=WEB_OUT, export_format='GLB', export_yup=True, export_apply=True,
                              export_texcoords=False, export_normals=True, export_materials='NONE')
    print('wrote', WEB_OUT, os.path.getsize(WEB_OUT))


# ---------------- Unreal: complete karts ----------------
def build_full(spec):
    clear()
    lv = DATA['liveries'].get(spec['id'], {'base': 0xf1f3f6, 'main': spec.get('color', 0x1d2b4f), 'stripe': 0x222222, 'accent': 0xffffff})
    m = {
        'body': mat('Body', lv['base'], 0.3, 0, 1), 'main': mat('Main', lv['main'], 0.32, 0, 1),
        'accent': mat('Accent', lv['accent'], 0.3), 'tyre': mat('Tyre', 0x151515, 0.85), 'rim': mat('Rim', 0xd6d9dd, 0.25, 0.85),
        'cage': mat('Cage', 0x2a2c30, 0.38, 0.75), 'seat': mat('Seat', 0x1c1d20, 0.6), 'suit': mat('Suit', 0x1e2430, 0.8),
        'helmet': mat('Helmet', 0xf5f5f5, 0.2, 0, 1), 'visor': mat('Visor', 0x1a1d22, 0.05, 0.3),
        'engine': mat('Engine', 0xc8202a, 0.45, 0.2), 'floor': mat('Floor', 0xd8dce0, 0.35, 0.9),
    }
    L, W, fx, rx, hw = dims(spec)
    sprint, twin = spec.get('style') == 'sprint', spec.get('seats', 1) > 1
    root = bpy.data.objects.new(spec['id'], None)
    bpy.context.scene.collection.objects.link(root)
    body = bpy.data.objects.new('Body', None)
    bpy.context.scene.collection.objects.link(body)
    body.parent = root
    for ob in panels(spec, m['body'], m['main']):
        ob.parent = body
    # Floor tray and chassis rails.
    bpy.ops.mesh.primitive_cube_add(size=1, location=((fx + rx) / 2 + 0.05, 0, 0.09))
    fl = bpy.context.active_object; fl.name = 'Floor'; fl.scale = (fx - rx + 0.25, 0.56 if not twin else 0.9, 0.01)
    fl.data.materials.append(m['floor']); fl.parent = body
    for s in (1, -1):
        tube('Rail' + ('L' if s > 0 else 'R'), [(rx - 0.12, s * 0.3, 0.075), (fx - 0.25, s * 0.26, 0.075), (fx + 0.22, s * 0.1, 0.12)], 0.016, m['cage']).parent = body
    if not sprint:
        # Two-level bumper cage around the kart (the hitbox outline in kart.js).
        xf, xr, zc = fx + 0.62, rx - 0.42, W / 2 + 0.24
        for y, inset in ((0.1, 0.0), (0.2, 0.02)):
            loop = [(xf - 0.08, -(zc - 0.32 - inset), y), (xf, -(zc - 0.45) * 0.3, y), (xf, (zc - 0.45) * 0.3, y), (xf - 0.08, zc - 0.32 - inset, y),
                    (xf - 0.3, zc - inset, y), (rx - 0.05, zc - inset, y), (xr + 0.12, zc - 0.06 - inset, y), (xr, zc - 0.3 - inset, y),
                    (xr, -(zc - 0.3 - inset), y), (xr + 0.12, -(zc - 0.06 - inset), y), (rx - 0.05, -(zc - inset), y), (xf - 0.3, -(zc - inset), y)]
            tube('Bumper', loop, 0.019, m['cage'], closed=True).parent = body
        # Roll bar.
        rbz = 0.5 if twin else 0.17
        tube('RollBar', [(rx + 0.02, -rbz, 0.3), (rx + 0.01, -rbz, 0.96), (rx + 0.005, -rbz * 0.6, 1.08), (rx + 0.005, rbz * 0.6, 1.08), (rx + 0.01, rbz, 0.96), (rx + 0.02, rbz, 0.3)], 0.02, m['cage']).parent = body
    if spec.get('style') != 'electric':
        bpy.ops.mesh.primitive_cube_add(size=1, location=(rx + 0.18, -(W / 2 - 0.28), 0.22))
        en = bpy.context.active_object; en.name = 'Engine'; en.scale = (0.24, 0.22, 0.2); en.data.materials.append(m['engine']); en.parent = body
    # Seats, steering wheel, drivers.
    seats = [(-0.06, 0.26), (-0.06, -0.26)] if twin else [(-0.1, 0.0)]
    for k, (sx, sy) in enumerate(seats):
        seat = loft(f'Seat{k}', [rounded_section(sx - 0.18 + j * 0.05, sy, 0.3 + j * 0.02, 0.2, 0.16 - j * 0.02, 0.6) for j in range(4)], m['seat'], subdiv=1)
        seat.parent = body
        sw = cylinder(f'SteeringWheel{k}', fx - 0.12, sy, 0.52, 0.14, 0.03, 'X', m['cage'])
        sw.rotation_euler = (0, math.pi / 2 - 0.45, 0); sw.parent = root
        # Seated driver: torso, helmet with visor, arms to the wheel.
        torso = loft(f'Driver{k}', [rounded_section(sx - 0.05 + j * 0.06, sy, 0.62 + j * 0.03, 0.2, 0.22, 0.7) for j in range(3)], m['suit'], subdiv=1)
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.15, location=(sx + 0.02, sy, 0.98))
        hm = bpy.context.active_object; hm.name = f'Helmet{k}'; hm.scale = (1.12, 0.96, 1.0); hm.data.materials.append(m['helmet']); hm.data.shade_smooth(); hm.parent = torso
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.12, location=(sx + 0.1, sy, 0.98))
        vs = bpy.context.active_object; vs.name = f'Visor{k}'; vs.scale = (0.6, 0.85, 0.45); vs.data.materials.append(m['visor']); vs.data.shade_smooth(); vs.parent = torso
        for s in (1, -1):
            tube(f'Arm{k}{s}', [(sx, sy + s * 0.2, 0.78), (fx - 0.3, sy + s * 0.2, 0.62), (fx - 0.12, sy + s * 0.12, 0.55)], 0.045, m['suit']).parent = torso
        torso.parent = root
    # Wheels: separate objects so the engine can spin and steer them.
    rF, rR, wF, wR = 0.135, 0.142, 0.13, 0.2
    for nm, x, y, r, w in (('Wheel_FL', fx, W / 2, rF, wF), ('Wheel_FR', fx, -W / 2, rF, wF), ('Wheel_RL', rx, W / 2 + 0.03, rR, wR), ('Wheel_RR', rx, -W / 2 - 0.03, rR, wR)):
        wheel(nm, x, y, r, w, m).parent = root
    os.makedirs(UE_DIR, exist_ok=True)
    path = os.path.join(UE_DIR, spec['id'] + '.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_yup=True, export_apply=True, export_materials='EXPORT')
    print('wrote', path, os.path.getsize(path))


if __name__ == '__main__':
    only = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    if not only or 'web' in only:
        build_web()
    if not only or 'unreal' in only:
        for spec in DATA['karts']:
            build_full(spec)
