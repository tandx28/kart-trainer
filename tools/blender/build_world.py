# Builds the game's sky, atmosphere, track textures, per-track wear maps and trees in Blender:
#
#   /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup \
#     --python tools/blender/build_world.py -- [sky] [textures] [tracks] [trees]
#
# (no stage names = all stages). Output goes to public/env, public/textures, public/tracks and
# public/models; the web game loads them and falls back to its built-in versions if a file is
# missing. Everything is procedural (no third-party images), so it can be rebuilt any time.
#
# Axes: Blender X east, Y north (= -z in the game), Z up. Game direction (x, y, z) is Blender
# (x, -z, y).
import json
import math
import os
import sys

import bpy

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
PUB = os.path.join(ROOT, 'public')
SUN_ELEV, SUN_AZ_GAME = 48.0, 215.0  # matches renderer.js sunDir (elevation, azimuth from +z toward +x)


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    try:
        prefs = bpy.context.preferences.addons['cycles'].preferences
        prefs.compute_device_type = 'METAL'
        prefs.get_devices()
        for d in prefs.devices:
            d.use = True
        sc.cycles.device = 'GPU'
    except Exception:
        pass
    sc.cycles.use_denoising = False
    return sc


def node(nt, kind, **kw):
    n = nt.nodes.new(kind)
    for k, v in kw.items():
        if k.startswith('in_'):
            key = k[3:]
            # Match the socket identifier first (Value_001 = the second "Value"), then its name.
            sock = next((i for i in n.inputs if i.identifier == key), None) or next(i for i in n.inputs if i.name == key.replace('_', ' '))
            sock.default_value = v
        else:
            setattr(n, k, v)
    return n


def link(nt, a, b):
    nt.links.new(a, b)


def save_render(sc, path, fmt, depth='8', quality=88, exr_codec=None):
    st = sc.render.image_settings
    st.file_format = fmt
    if fmt in ('JPEG', 'WEBP'):
        st.quality = quality
        st.color_mode = 'RGB'
    if fmt == 'HDR':
        st.color_mode = 'RGB'
    if fmt == 'OPEN_EXR':
        st.color_mode = 'RGB'
        st.color_depth = '16'
        st.exr_codec = exr_codec or 'DWAA'
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)
    return path


# ---------------- sky and atmosphere ----------------
def sun_vector_blender():
    """renderer.js: setFromSphericalCoords(1, 90-elev, az): game (x,y,z) = (sin p sin t, cos p, sin p cos t)."""
    p, t = math.radians(90 - SUN_ELEV), math.radians(SUN_AZ_GAME)
    gx, gy, gz = math.sin(p) * math.sin(t), math.cos(p), math.sin(p) * math.cos(t)
    return (gx, -gz, gy)


def cloud_layer(nt, coord, height=1.0, scale=1.6, cover=0.5, sharp=0.18):
    """Cloud density on a flat layer above the camera: project the view ray onto z = height."""
    sep = node(nt, 'ShaderNodeSeparateXYZ')
    link(nt, coord, sep.inputs[0])
    zc = node(nt, 'ShaderNodeMath', operation='MAXIMUM', in_Value_001=0.02)
    link(nt, sep.outputs['Z'], zc.inputs[0])
    k = node(nt, 'ShaderNodeMath', operation='DIVIDE', in_Value=height)
    link(nt, zc.outputs[0], k.inputs[1])
    proj = node(nt, 'ShaderNodeVectorMath', operation='SCALE')
    link(nt, coord, proj.inputs[0]); link(nt, k.outputs[0], proj.inputs['Scale'])
    noise = node(nt, 'ShaderNodeTexNoise', in_Scale=scale, in_Detail=9.0, in_Roughness=0.58, in_Distortion=0.25)
    link(nt, proj.outputs[0], noise.inputs['Vector'])
    ramp = node(nt, 'ShaderNodeMapRange', in_From_Min=cover, in_From_Max=cover + sharp)
    link(nt, noise.outputs['Fac'], ramp.inputs['Value'])
    # Fade clouds into haze near the horizon.
    fade = node(nt, 'ShaderNodeMapRange', in_From_Min=0.03, in_From_Max=0.25)
    link(nt, sep.outputs['Z'], fade.inputs['Value'])
    dens = node(nt, 'ShaderNodeMath', operation='MULTIPLY')
    link(nt, ramp.outputs[0], dens.inputs[0]); link(nt, fade.outputs[0], dens.inputs[1])
    return dens.outputs[0], noise.outputs['Fac']


def with_ground(nt, tc, col_socket, ground_rgb, out):
    """Below the horizon: a dark ground colour (the game draws its own ground; this keeps
    the image-based lighting from lighting the track from underneath)."""
    sep = node(nt, 'ShaderNodeSeparateXYZ')
    link(nt, tc.outputs['Generated'], sep.inputs[0])
    f = node(nt, 'ShaderNodeMapRange', in_From_Min=0.0, in_From_Max=-0.04)
    link(nt, sep.outputs['Z'], f.inputs['Value'])
    m = node(nt, 'ShaderNodeMix', data_type='RGBA', blend_type='MIX')
    link(nt, f.outputs[0], m.inputs['Factor'])
    link(nt, col_socket, m.inputs['A'])
    m.inputs['B'].default_value = ground_rgb + (1,)
    bg = node(nt, 'ShaderNodeBackground', in_Strength=1.0)
    link(nt, m.outputs['Result'], bg.inputs['Color'])
    link(nt, bg.outputs[0], out.inputs['Surface'])


def build_day_world():
    w = bpy.data.worlds.new('day')
    w.use_nodes = True
    nt = w.node_tree
    nt.nodes.clear()
    out = node(nt, 'ShaderNodeOutputWorld')
    tc = node(nt, 'ShaderNodeTexCoord')
    sky = node(nt, 'ShaderNodeTexSky', sky_type='MULTIPLE_SCATTERING')
    sv = sun_vector_blender()
    sky.sun_elevation = math.radians(SUN_ELEV)
    sky.sun_rotation = math.atan2(sv[1], sv[0]) - math.pi / 2  # rotation is measured from -Y? fixed below by measurement
    for prop, val in (('air_density', 1.0), ('aerosol_density', 2.2), ('ozone_density', 1.0), ('sun_intensity', 0.7), ('sun_size', math.radians(0.9))):
        if hasattr(sky, prop):
            setattr(sky, prop, val)
    dens, detail = cloud_layer(nt, tc.outputs['Generated'], height=1.0, scale=1.3, cover=0.46, sharp=0.14)
    # Cloud colour: sunlit white tops and grey-blue undersides, varying with the cloud detail.
    shade = node(nt, 'ShaderNodeMapRange', in_From_Min=0.45, in_From_Max=0.8, in_To_Min=0.55, in_To_Max=1.0)
    link(nt, detail, shade.inputs['Value'])
    ccol = node(nt, 'ShaderNodeMix', data_type='RGBA', blend_type='MIX')
    ccol.inputs['A'].default_value = (0.42, 0.46, 0.55, 1)
    ccol.inputs['B'].default_value = (1.0, 0.98, 0.95, 1)
    link(nt, shade.outputs[0], ccol.inputs['Factor'])
    bright = node(nt, 'ShaderNodeMix', data_type='RGBA', blend_type='MULTIPLY', in_Factor=1.0)
    link(nt, ccol.outputs['Result'], bright.inputs['A'])
    bright.inputs['B'].default_value = (15.0, 15.0, 15.0, 1)  # cloud radiance: about the bright horizon's (sky model units)
    alpha = node(nt, 'ShaderNodeMath', operation='MULTIPLY', in_Value_001=0.92)
    link(nt, dens, alpha.inputs[0])
    mix = node(nt, 'ShaderNodeMix', data_type='RGBA', blend_type='MIX')
    link(nt, alpha.outputs[0], mix.inputs['Factor'])
    link(nt, sky.outputs['Color'], mix.inputs['A'])
    link(nt, bright.outputs['Result'], mix.inputs['B'])
    with_ground(nt, tc, mix.outputs['Result'], (0.9, 1.0, 0.75), out)
    return w, sky


def build_night_world():
    w = bpy.data.worlds.new('night')
    w.use_nodes = True
    nt = w.node_tree
    nt.nodes.clear()
    out = node(nt, 'ShaderNodeOutputWorld')
    tc = node(nt, 'ShaderNodeTexCoord')
    sep = node(nt, 'ShaderNodeSeparateXYZ')
    link(nt, tc.outputs['Generated'], sep.inputs[0])
    # Gradient: deep blue overhead to a warm orange city glow at the horizon (Johor/Iskandar).
    grad = node(nt, 'ShaderNodeMapRange', in_From_Min=-0.05, in_From_Max=0.45)
    link(nt, sep.outputs['Z'], grad.inputs['Value'])
    pw = node(nt, 'ShaderNodeMath', operation='POWER', in_Value_001=0.55)
    link(nt, grad.outputs[0], pw.inputs[0])
    sky = node(nt, 'ShaderNodeMix', data_type='RGBA', blend_type='MIX')
    sky.inputs['A'].default_value = (0.07, 0.045, 0.035, 1)
    sky.inputs['B'].default_value = (0.004, 0.007, 0.018, 1)
    link(nt, pw.outputs[0], sky.inputs['Factor'])
    # City glow stronger in some directions.
    gn = node(nt, 'ShaderNodeTexNoise', in_Scale=1.2, in_Detail=2.0)
    link(nt, tc.outputs['Generated'], gn.inputs['Vector'])
    hor = node(nt, 'ShaderNodeMapRange', in_From_Min=0.25, in_From_Max=0.0)
    link(nt, sep.outputs['Z'], hor.inputs['Value'])
    gl = node(nt, 'ShaderNodeMath', operation='MULTIPLY')
    link(nt, hor.outputs[0], gl.inputs[0]); link(nt, gn.outputs['Fac'], gl.inputs[1])
    glow = node(nt, 'ShaderNodeMix', data_type='RGBA', blend_type='ADD')
    link(nt, gl.outputs[0], glow.inputs['Factor'])
    link(nt, sky.outputs['Result'], glow.inputs['A'])
    glow.inputs['B'].default_value = (0.09, 0.05, 0.025, 1)
    # Stars: tiny Voronoi cells over the upper sky, twinkle-free.
    vor = node(nt, 'ShaderNodeTexVoronoi', feature='F1', in_Scale=110.0, in_Randomness=1.0)
    link(nt, tc.outputs['Generated'], vor.inputs['Vector'])
    st = node(nt, 'ShaderNodeMapRange', in_From_Min=0.045, in_From_Max=0.0, in_To_Max=1.0)
    link(nt, vor.outputs['Distance'], st.inputs['Value'])
    pick = node(nt, 'ShaderNodeMapRange', in_From_Min=0.82, in_From_Max=1.0)
    link(nt, vor.outputs['Color'], pick.inputs['Value'])  # only some cells hold a star
    stars = node(nt, 'ShaderNodeMath', operation='MULTIPLY')
    link(nt, st.outputs[0], stars.inputs[0]); link(nt, pick.outputs[0], stars.inputs[1])
    high = node(nt, 'ShaderNodeMapRange', in_From_Min=0.08, in_From_Max=0.3)
    link(nt, sep.outputs['Z'], high.inputs['Value'])
    s2 = node(nt, 'ShaderNodeMath', operation='MULTIPLY', in_Value_001=1.0)
    link(nt, stars.outputs[0], s2.inputs[0]); link(nt, high.outputs[0], s2.inputs[1])
    s3 = node(nt, 'ShaderNodeMath', operation='MULTIPLY', in_Value_001=1.6)
    link(nt, s2.outputs[0], s3.inputs[0])
    add = node(nt, 'ShaderNodeMix', data_type='RGBA', blend_type='ADD')
    link(nt, s3.outputs[0], add.inputs['Factor'])
    link(nt, glow.outputs['Result'], add.inputs['A'])
    add.inputs['B'].default_value = (1, 1, 1, 1)
    # Thin clouds lit from below by the city.
    dens, _ = cloud_layer(nt, tc.outputs['Generated'], height=1.0, scale=1.1, cover=0.56, sharp=0.2)
    ca = node(nt, 'ShaderNodeMath', operation='MULTIPLY', in_Value_001=0.75)
    link(nt, dens, ca.inputs[0])
    cl = node(nt, 'ShaderNodeMix', data_type='RGBA', blend_type='MIX')
    link(nt, ca.outputs[0], cl.inputs['Factor'])
    link(nt, add.outputs['Result'], cl.inputs['A'])
    cl.inputs['B'].default_value = (0.05, 0.04, 0.045, 1)
    # Moon.
    moon_dir = (0.45, 0.55, 0.7)
    dot = node(nt, 'ShaderNodeVectorMath', operation='DOT_PRODUCT')
    link(nt, tc.outputs['Generated'], dot.inputs[0])
    l = math.sqrt(sum(c * c for c in moon_dir))
    dot.inputs[1].default_value = tuple(c / l for c in moon_dir)
    mdisc = node(nt, 'ShaderNodeMapRange', in_From_Min=0.99993, in_From_Max=0.99996, in_To_Max=6.0)
    link(nt, dot.outputs['Value'], mdisc.inputs['Value'])
    mhalo = node(nt, 'ShaderNodeMapRange', in_From_Min=0.9993, in_From_Max=1.0, in_To_Max=0.05)
    link(nt, dot.outputs['Value'], mhalo.inputs['Value'])
    mm = node(nt, 'ShaderNodeMath', operation='ADD')
    link(nt, mdisc.outputs[0], mm.inputs[0]); link(nt, mhalo.outputs[0], mm.inputs[1])
    moon = node(nt, 'ShaderNodeMix', data_type='RGBA', blend_type='ADD')
    link(nt, mm.outputs[0], moon.inputs['Factor'])
    link(nt, cl.outputs['Result'], moon.inputs['A'])
    moon.inputs['B'].default_value = (0.9, 0.92, 1.0, 1)
    with_ground(nt, tc, moon.outputs['Result'], (0.006, 0.006, 0.007), out)
    return w


def pano_camera(sc):
    cam = bpy.data.objects.new('pano', bpy.data.cameras.new('pano'))
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.data.type = 'PANO'
    if hasattr(cam.data, 'panorama_type'):
        cam.data.panorama_type = 'EQUIRECTANGULAR'
    else:
        cam.data.cycles.panorama_type = 'EQUIRECTANGULAR'
    # Looking along +X, up +Z: the equirect centre column is +X.
    cam.rotation_euler = (math.pi / 2, 0, -math.pi / 2)
    return cam


def brightest_and_horizon(path):
    img = bpy.data.images.load(path)
    w, h = img.size
    px = list(img.pixels)
    best, bu, bv = -1, 0, 0
    hor = [0.0, 0.0, 0.0]
    for y in range(h):
        for x in range(w):
            i = (y * w + x) * 4
            lum = px[i] + px[i + 1] + px[i + 2]
            if lum > best:
                best, bu, bv = lum, (x + 0.5) / w, (y + 0.5) / h
            if abs(y - h // 2 - 2) < 2:
                for c in range(3):
                    hor[c] += px[i + c]
    n = 3 * w
    return (bu, bv), [c / n for c in hor]


def stage_sky():
    """Day and night skies as half-float EXR panoramas (2048 x 1024, DWAA-compressed). The game
    uses each one both as the visible sky and, through PMREM, as image-based lighting, and
    tone-maps it like the rest of the scene."""
    out = os.path.join(PUB, 'env')
    os.makedirs(out, exist_ok=True)
    meta = {}
    for name in ('day', 'night'):
        sc = reset()
        sc.world = build_day_world()[0] if name == 'day' else build_night_world()
        pano_camera(sc)
        sc.view_settings.view_transform = 'Standard'
        sc.cycles.samples = 8
        sc.render.resolution_x, sc.render.resolution_y = 512, 256
        probe = save_render(sc, os.path.join(bpy.app.tempdir, f'probe-{name}.hdr'), 'HDR')
        sun_uv, horizon = brightest_and_horizon(probe)
        sc.cycles.samples = 32
        sc.render.resolution_x, sc.render.resolution_y = 2048, 1024
        save_render(sc, os.path.join(out, f'sky-{name}.exr'), 'OPEN_EXR')
        meta[name] = {'sunUV': sun_uv, 'horizon': horizon}
        print('sky', name, sun_uv, horizon)
    json.dump(meta, open(os.path.join(out, 'sky.json'), 'w'), indent=1)


# ---------------- tileable PBR textures ----------------
def torus4d(nt, period=1.0):
    """UV -> a 4D point on a torus, so 4D noise sampled there tiles seamlessly in U and V.
    Returns (vector socket, w socket); the circle radius sets how many features fit a tile."""
    tc = node(nt, 'ShaderNodeTexCoord')
    sep = node(nt, 'ShaderNodeSeparateXYZ')
    link(nt, tc.outputs['UV'], sep.inputs[0])
    r = period / (2 * math.pi)
    parts = []
    for comp, fn in (('X', 'COSINE'), ('X', 'SINE'), ('Y', 'COSINE'), ('Y', 'SINE')):
        a = node(nt, 'ShaderNodeMath', operation='MULTIPLY', in_Value_001=2 * math.pi)
        link(nt, sep.outputs[comp], a.inputs[0])
        f = node(nt, 'ShaderNodeMath', operation=fn)
        link(nt, a.outputs[0], f.inputs[0])
        m = node(nt, 'ShaderNodeMath', operation='MULTIPLY', in_Value_001=r)
        link(nt, f.outputs[0], m.inputs[0])
        parts.append(m.outputs[0])
    comb = node(nt, 'ShaderNodeCombineXYZ')
    for k in range(3):
        link(nt, parts[k], comb.inputs[k])
    return comb.outputs[0], parts[3]


def noise4(nt, vec, w, scale, detail=6.0, rough=0.55, kind='ShaderNodeTexNoise'):
    n = node(nt, kind, noise_dimensions='4D') if kind == 'ShaderNodeTexNoise' else node(nt, kind, voronoi_dimensions='4D')
    n.inputs['Scale'].default_value = scale
    if kind == 'ShaderNodeTexNoise':
        n.inputs['Detail'].default_value = detail
        n.inputs['Roughness'].default_value = rough
    link(nt, vec, n.inputs['Vector'])
    link(nt, w, n.inputs['W'])
    return n


def ramp(nt, fac, stops):
    cr = node(nt, 'ShaderNodeValToRGB')
    els = cr.color_ramp.elements
    while len(els) > 1:
        els.remove(els[-1])
    els[0].position, els[0].color = stops[0][0], stops[0][1] + (1,)
    for pos, col in stops[1:]:
        e = els.new(pos)
        e.color = col + (1,)
    link(nt, fac, cr.inputs['Fac'])
    return cr.outputs['Color']


def surface_material(name, build):
    """build(nt, vec, w) -> (albedo color socket, roughness value socket, height value socket)."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    vec, w = torus4d(nt)
    albedo, rough, height = build(nt, vec, w)
    out = node(nt, 'ShaderNodeOutputMaterial')
    return m, nt, out, albedo, rough, height


def bake_set(name, build, size=1024, bump=1.0, rough_out=True):
    sc = reset()
    sc.cycles.samples = 1
    sc.render.bake.margin = 0
    bpy.ops.mesh.primitive_plane_add(size=2)
    ob = bpy.context.active_object
    m, nt, out, albedo, rough, height = surface_material(name, build)
    ob.data.materials.append(m)
    tex = node(nt, 'ShaderNodeTexImage')
    nt.nodes.active = tex
    res = {}
    passes = [('albedo', 'EMIT', albedo, 'sRGB'), ('normal', 'NORMAL', None, 'Non-Color')]
    if rough_out:
        passes.append(('rough', 'EMIT', rough, 'Non-Color'))
    for kind, btype, sock, cs in passes:
        img = bpy.data.images.new(f'{name}-{kind}', size, size, float_buffer=False)
        img.colorspace_settings.name = cs
        tex.image = img
        for l in list(out.inputs['Surface'].links):
            nt.links.remove(l)
        if btype == 'EMIT':
            em = node(nt, 'ShaderNodeEmission')
            link(nt, sock, em.inputs['Color'])
            link(nt, em.outputs[0], out.inputs['Surface'])
        else:
            bsdf = node(nt, 'ShaderNodeBsdfPrincipled')
            bn = node(nt, 'ShaderNodeBump', in_Strength=1.0, in_Distance=0.02 * bump)
            link(nt, height, bn.inputs['Height'])
            link(nt, bn.outputs['Normal'], bsdf.inputs['Normal'])
            link(nt, bsdf.outputs[0], out.inputs['Surface'])
        bpy.ops.object.bake(type=btype, normal_space='TANGENT') if btype == 'NORMAL' else bpy.ops.object.bake(type='EMIT')
        path = os.path.join(PUB, 'textures', f'{name}-{kind}.webp')
        os.makedirs(os.path.dirname(path), exist_ok=True)
        sc.render.image_settings.file_format = 'WEBP'
        sc.render.image_settings.quality = 88
        sc.render.image_settings.color_mode = 'RGB'
        img.save_render(path, scene=sc)
        res[kind] = path
        print('baked', path, os.path.getsize(path))
    return res


def asphalt_build(nt, vec, w):
    # Fine-graded hot-mix asphalt: dark binder, packed aggregate, a few light stones, pits.
    grain = noise4(nt, vec, w, 140.0, detail=4.0, rough=0.7)
    agg = noise4(nt, vec, w, 55.0, kind='ShaderNodeTexVoronoi')
    big = noise4(nt, vec, w, 3.0, detail=5.0)
    stones = node(nt, 'ShaderNodeMapRange', in_From_Min=0.88, in_From_Max=0.97)
    link(nt, agg.outputs['Color'], stones.inputs['Value'])  # some cells are light stones
    edge = node(nt, 'ShaderNodeMapRange', in_From_Min=0.05, in_From_Max=0.32)
    link(nt, agg.outputs['Distance'], edge.inputs['Value'])
    st = node(nt, 'ShaderNodeMath', operation='MULTIPLY')
    link(nt, stones.outputs[0], st.inputs[0]); link(nt, edge.outputs[0], st.inputs[1])
    base = ramp(nt, grain.outputs['Fac'], [(0.3, (0.045, 0.045, 0.048)), (0.7, (0.11, 0.11, 0.115))])
    patch = node(nt, 'ShaderNodeMapRange', in_From_Min=0.35, in_From_Max=0.65, in_To_Min=0.85, in_To_Max=1.15)
    link(nt, big.outputs['Fac'], patch.inputs['Value'])
    b2 = node(nt, 'ShaderNodeMix', data_type='RGBA', blend_type='MULTIPLY', in_Factor=1.0)
    link(nt, base, b2.inputs['A']); link(nt, patch.outputs[0], b2.inputs['B'])
    alb = node(nt, 'ShaderNodeMix', data_type='RGBA', blend_type='MIX')
    link(nt, st.outputs[0], alb.inputs['Factor']); link(nt, b2.outputs['Result'], alb.inputs['A'])
    alb.inputs['B'].default_value = (0.2, 0.195, 0.185, 1)
    rough = node(nt, 'ShaderNodeMapRange', in_To_Min=0.92, in_To_Max=0.72)
    link(nt, st.outputs[0], rough.inputs['Value'])
    h = node(nt, 'ShaderNodeMath', operation='ADD')
    hg = node(nt, 'ShaderNodeMath', operation='MULTIPLY', in_Value_001=0.35)
    link(nt, grain.outputs['Fac'], hg.inputs[0])
    he = node(nt, 'ShaderNodeMath', operation='MULTIPLY', in_Value_001=0.9)
    link(nt, edge.outputs[0], he.inputs[0])
    link(nt, hg.outputs[0], h.inputs[0]); link(nt, he.outputs[0], h.inputs[1])
    return alb.outputs['Result'], rough.outputs[0], h.outputs[0]


def grass_build(nt, vec, w):
    # Tropical carpet grass: fine blades, clumps, and drier yellow patches.
    blades = noise4(nt, vec, w, 260.0, detail=2.0, rough=0.8)
    clump = noise4(nt, vec, w, 18.0, detail=4.0)
    dry = noise4(nt, vec, w, 4.0, detail=5.0)
    col = ramp(nt, clump.outputs['Fac'], [(0.3, (0.05, 0.11, 0.025)), (0.7, (0.12, 0.2, 0.05))])
    dm = node(nt, 'ShaderNodeMapRange', in_From_Min=0.55, in_From_Max=0.75, in_To_Max=0.55)
    link(nt, dry.outputs['Fac'], dm.inputs['Value'])
    c2 = node(nt, 'ShaderNodeMix', data_type='RGBA', blend_type='MIX')
    link(nt, dm.outputs[0], c2.inputs['Factor']); link(nt, col, c2.inputs['A'])
    c2.inputs['B'].default_value = (0.24, 0.22, 0.09, 1)
    bl = node(nt, 'ShaderNodeMapRange', in_To_Min=0.7, in_To_Max=1.25)
    link(nt, blades.outputs['Fac'], bl.inputs['Value'])
    c3 = node(nt, 'ShaderNodeMix', data_type='RGBA', blend_type='MULTIPLY', in_Factor=1.0)
    link(nt, c2.outputs['Result'], c3.inputs['A']); link(nt, bl.outputs[0], c3.inputs['B'])
    rough = node(nt, 'ShaderNodeValue'); rough.outputs[0].default_value = 0.95
    return c3.outputs['Result'], rough.outputs[0], blades.outputs['Fac']


def dirt_build(nt, vec, w):
    # Compacted tropical laterite sand with pebbles and a few grass tufts.
    fine = noise4(nt, vec, w, 160.0, detail=3.0, rough=0.7)
    mid = noise4(nt, vec, w, 12.0, detail=6.0)
    peb = noise4(nt, vec, w, 40.0, kind='ShaderNodeTexVoronoi')
    col = ramp(nt, mid.outputs['Fac'], [(0.3, (0.36, 0.27, 0.17)), (0.75, (0.55, 0.43, 0.29))])
    f2 = node(nt, 'ShaderNodeMapRange', in_To_Min=0.82, in_To_Max=1.15)
    link(nt, fine.outputs['Fac'], f2.inputs['Value'])
    c2 = node(nt, 'ShaderNodeMix', data_type='RGBA', blend_type='MULTIPLY', in_Factor=1.0)
    link(nt, col, c2.inputs['A']); link(nt, f2.outputs[0], c2.inputs['B'])
    pb = node(nt, 'ShaderNodeMapRange', in_From_Min=0.12, in_From_Max=0.0)
    link(nt, peb.outputs['Distance'], pb.inputs['Value'])
    c3 = node(nt, 'ShaderNodeMix', data_type='RGBA', blend_type='MIX')
    link(nt, pb.outputs[0], c3.inputs['Factor']); link(nt, c2.outputs['Result'], c3.inputs['A'])
    c3.inputs['B'].default_value = (0.3, 0.27, 0.24, 1)
    rough = node(nt, 'ShaderNodeValue'); rough.outputs[0].default_value = 0.97
    h = node(nt, 'ShaderNodeMath', operation='ADD')
    link(nt, fine.outputs['Fac'], h.inputs[0]); link(nt, pb.outputs[0], h.inputs[1])
    return c3.outputs['Result'], rough.outputs[0], h.outputs[0]


def stage_textures():
    bake_set('asphalt', asphalt_build, bump=0.6)
    bake_set('grass', grass_build, bump=0.8, rough_out=False)
    bake_set('dirt', dirt_build, bump=0.8, rough_out=False)


# ---------------- per-track shading and wear maps ----------------
def bl(x, z, y=0.0):
    """Game ground point (x, z, height y) -> Blender coordinates."""
    return (x, -z, y)


def strip_mesh(name, t, d0, d1, y, idx=None, closed=True):
    """A ribbon along the track between lateral offsets d0(i) and d1(i)."""
    import bmesh
    bm = bmesh.new()
    ids = idx if idx is not None else list(range(t['n']))
    prev = None
    first = None
    for i in ids:
        a = bm.verts.new(bl(t['x'][i] + t['nx'][i] * d0(i), t['z'][i] + t['nz'][i] * d0(i), y))
        b = bm.verts.new(bl(t['x'][i] + t['nx'][i] * d1(i), t['z'][i] + t['nz'][i] * d1(i), y))
        if prev:
            try:
                bm.faces.new((prev[0], prev[1], b, a))
            except ValueError:
                pass
        else:
            first = (a, b)
        prev = (a, b)
    if closed and first and len(ids) == t['n']:
        try:
            bm.faces.new((prev[0], prev[1], first[1], first[0]))
        except ValueError:
            pass
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def emit_mat(name, strength):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = node(nt, 'ShaderNodeOutputMaterial')
    em = node(nt, 'ShaderNodeEmission', in_Strength=strength)
    em.inputs['Color'].default_value = (1, 1, 1, 1)
    link(nt, em.outputs[0], out.inputs['Surface'])
    return m


def white_mat():
    m = bpy.data.materials.new('white')
    m.use_nodes = True
    b = m.node_tree.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value = (1, 1, 1, 1)
    b.inputs['Roughness'].default_value = 1.0
    return m


def ortho_top(sc, cx, cz, size):
    cam = bpy.data.objects.new('top', bpy.data.cameras.new('top'))
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = size
    cam.data.clip_end = 500
    cam.location = (cx, -cz, 200)
    cam.rotation_euler = (0, 0, 0)


def render_float(sc, res):
    import numpy as np
    sc.render.resolution_x = sc.render.resolution_y = res
    sc.view_settings.view_transform = 'Standard'
    path = os.path.join(bpy.app.tempdir, 'pass.exr')
    save_render(sc, path, 'OPEN_EXR', exr_codec='ZIP')
    im = bpy.data.images.load(path)
    a = np.array(im.pixels[:], dtype=np.float32).reshape(res, res, 4)[:, :, 0]
    bpy.data.images.remove(im)
    return a[::-1]  # rows top (north, game -z) first


def blur(a, r):
    import numpy as np
    for axis in (0, 1):
        for _ in range(2):
            c = np.cumsum(np.pad(a, [(r + 1, r) if k == axis else (0, 0) for k in range(2)], mode='edge'), axis=axis)
            a = (np.take(c, range(2 * r + 1, c.shape[axis]), axis=axis) - np.take(c, range(0, c.shape[axis] - 2 * r - 1), axis=axis)) / (2 * r + 1)
    return a


def track_maps(tid, res=2048):
    import numpy as np
    t = json.load(open(os.path.join(ROOT, 'shared', f'track-{tid}.json')))
    n, hw = t['n'], t['halfWidth']
    xs, zs = t['x'], t['z']
    pad = 14.0
    minX, maxX = min(xs) - pad - max(t['clearL'] + t['clearR']), max(xs) + pad + max(t['clearL'] + t['clearR'])
    minZ, maxZ = min(zs) - pad - max(t['clearL'] + t['clearR']), max(zs) + pad + max(t['clearL'] + t['clearR'])
    size = max(maxX - minX, maxZ - minZ)
    cx, cz = (minX + maxX) / 2, (minZ + maxZ) / 2
    rect = {'minX': cx - size / 2, 'minZ': cz - size / 2, 'size': size, 'res': res}
    line = t['lines'][t['mainLine']]['offset']

    # --- shading: sky occlusion from the tyre walls, kerbs, paddock and pit wall ---
    sc = reset()
    sc.cycles.samples = 64
    w = bpy.data.worlds.new('w'); w.use_nodes = True
    w.node_tree.nodes['Background'].inputs[0].default_value = (1, 1, 1, 1)
    sc.world = w
    wm = white_mat()
    bpy.ops.mesh.primitive_plane_add(size=size * 1.6, location=(cx, -cz, 0))
    bpy.context.active_object.data.materials.append(wm)
    road = strip_mesh('road', t, lambda i: -hw, lambda i: hw, 0.02)
    road.data.materials.append(wm)
    # Kerbs (raised strips where the track model puts them).
    for side in (-1, 1):
        ids = [i for i in range(n) if abs(t['curv'][i]) >= 0.025 and ((t['curv'][i] > 0) == (side > 0) or abs(t['curv'][i]) > 0.045)]
        if ids:
            k = strip_mesh(f'kerb{side}', t, (lambda i, s=side: s * hw), (lambda i, s=side: s * (hw + 0.9)), 0.06, ids, closed=False)
            k.data.materials.append(wm)
    # Tyre stacks: one mesh of cylinders.
    import bmesh
    bm = bmesh.new()
    for st in t['stacks']:
        bmesh.ops.create_cone(bm, cap_ends=True, segments=10, radius1=0.29, radius2=0.29, depth=0.66,
                              matrix=__import__('mathutils').Matrix.Translation(bl(st['x'], st['z'], 0.33)))
    for ob in t['obstacles']:
        bmesh.ops.create_cone(bm, cap_ends=True, segments=12, radius1=ob['r'], radius2=ob['r'], depth=1.0,
                              matrix=__import__('mathutils').Matrix.Translation(bl(ob['x'], ob['z'], 0.5)))
    me = bpy.data.meshes.new('stacks'); bm.to_mesh(me); bm.free()
    so = bpy.data.objects.new('stacks', me); sc.collection.objects.link(so); so.data.materials.append(wm)
    ortho_top(sc, cx, cz, size)
    ao = render_float(sc, res)
    ao = np.clip(ao, 0, 1)

    # --- wear: rubbered racing line, brake marks, track-edge dust ---
    def emissive_pass(build):
        sc2 = reset()
        sc2.cycles.samples = 4
        w2 = bpy.data.worlds.new('b'); w2.use_nodes = True
        w2.node_tree.nodes['Background'].inputs[0].default_value = (0, 0, 0, 1)
        sc2.world = w2
        build()
        ortho_top(sc2, cx, cz, size)
        return render_float(sc2, res)

    def rubber():
        core = strip_mesh('core', t, lambda i: line[i] - 0.55, lambda i: line[i] + 0.55, 0.05)
        core.data.materials.append(emit_mat('c', 0.55))
        wide = strip_mesh('wide', t, lambda i: line[i] - 1.4, lambda i: line[i] + 1.4, 0.04)
        wide.data.materials.append(emit_mat('w', 0.25))
        for a, b in t['brakeZones']:
            ids = [(a + k) % n for k in range(((b - a) % n) + 1)]
            for side in (-1, 1):  # rear-wheel streaks either side of the line
                m = strip_mesh(f'bz{a}{side}', t, (lambda i, s=side: line[i] + s * 0.5 - 0.1), (lambda i, s=side: line[i] + s * 0.5 + 0.1), 0.06, ids, closed=False)
                m.data.materials.append(emit_mat('b', 0.9))

    def dust():
        for side in (-1, 1):
            e = strip_mesh(f'edge{side}', t, (lambda i, s=side: s * (hw - 0.35)), (lambda i, s=side: s * (hw + 1.6)), 0.05)
            e.data.materials.append(emit_mat('e', 0.7))
            ids = [i for i in range(n) if abs(t['curv'][i]) > 0.04 and (t['curv'][i] > 0) != (side > 0)]
            if ids:  # corner exits: karts run wide and drag dirt on
                o = strip_mesh(f'out{side}', t, (lambda i, s=side: s * (hw - 1.2)), (lambda i, s=side: s * (hw + 2.4)), 0.06, ids, closed=False)
                o.data.materials.append(emit_mat('o', 0.6))

    rub = np.clip(blur(emissive_pass(rubber), 3), 0, 1)
    dst = np.clip(blur(emissive_pass(dust), 5), 0, 1)
    # Break the wear up with noise so it doesn't look painted on.
    rng = np.random.default_rng(len(tid))
    nz = blur(rng.random((res, res)).astype(np.float32), 6)
    nz = (nz - nz.min()) / (nz.max() - nz.min() + 1e-6)
    rub = rub * (0.6 + 0.6 * nz)
    dst = dst * (0.4 + 0.9 * nz)
    img = np.dstack([ao, np.clip(rub, 0, 1), np.clip(dst, 0, 1), np.ones_like(ao)])
    out = bpy.data.images.new(f'{tid}-detail', res, res)
    out.colorspace_settings.name = 'Non-Color'
    out.pixels[:] = img[::-1].ravel()
    path = os.path.join(PUB, 'tracks', f'{tid}-detail.webp')
    os.makedirs(os.path.dirname(path), exist_ok=True)
    sc = bpy.context.scene
    sc.render.image_settings.file_format = 'WEBP'; sc.render.image_settings.quality = 90; sc.render.image_settings.color_mode = 'RGB'
    out.save_render(path, scene=sc)
    json.dump(rect, open(os.path.join(PUB, 'tracks', f'{tid}-detail.json'), 'w'))
    print('track map', tid, rect, os.path.getsize(path))


def stage_tracks():
    for f in sorted(os.listdir(os.path.join(ROOT, 'shared'))):
        if f.startswith('track-') and f.endswith('.json'):
            track_maps(f[6:-5])


# ---------------- trees ----------------
def simple_mat(name, rgb, rough=0.8):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value = tuple(((v / 12.92) if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4) for v in rgb) + (1,)
    b.inputs['Roughness'].default_value = rough
    return m


def palm(name, height, lean, seed, mats):
    """Coconut palm: tapered trunk with growth rings along a gentle curve, a crown of drooping
    pinnate fronds (individual leaflets), and a coconut cluster. Origin at the trunk base."""
    import bmesh
    import random
    from mathutils import Vector, Matrix
    rnd = random.Random(seed)
    bm = bmesh.new()
    leaf_bm = bmesh.new()
    segs, sides = 22, 9
    pts = []
    for k in range(segs + 1):
        t = k / segs
        pts.append(Vector((lean * height * (t ** 1.8), 0.0, height * t)))
    rings = []
    for k, p in enumerate(pts):
        t = k / segs
        r = 0.2 * (1 - 0.35 * t) * (1.0 + (0.06 if k % 2 else 0.0))
        rings.append([bm.verts.new(p + Vector((math.cos(a) * r, math.sin(a) * r, 0))) for a in (2 * math.pi * j / sides for j in range(sides))])
    for a, b in zip(rings, rings[1:]):
        for j in range(sides):
            bm.faces.new((a[j], a[(j + 1) % sides], b[(j + 1) % sides], b[j]))
    top = pts[-1]
    # Fronds: rachis droops from the crown; leaflets hang either side, shorter at the tip.
    nf = 14
    for f in range(nf):
        yaw = 2 * math.pi * f / nf + rnd.uniform(-0.2, 0.2)
        rise = rnd.uniform(0.15, 0.75)
        L = rnd.uniform(3.6, 4.6)
        d = Vector((math.cos(yaw), math.sin(yaw), 0))
        side = Vector((-d.y, d.x, 0))
        prev = None
        steps = 22
        for k in range(steps + 1):
            t = k / steps
            p = top + d * (L * t) + Vector((0, 0, L * (rise * t - 0.9 * t * t)))
            if prev is not None and k > 1:
                # Long, narrow leaflets angled forward and drooping, shorter towards the tip.
                ll = 1.05 * math.sin(math.pi * min(1.0, t * 1.1)) + 0.15
                for s in (-1, 1):
                    root = (prev + p) / 2
                    tip = root + side * s * ll * 0.9 + d * (0.35 * ll) + Vector((0, 0, -0.55 * ll))
                    mid = (root + tip) / 2 + Vector((0, 0, 0.06))
                    w = d * 0.045
                    v = [leaf_bm.verts.new(x) for x in (root - w, root + w, mid + w * 0.8, mid - w * 0.8, tip)]
                    leaf_bm.faces.new((v[0], v[1], v[2], v[3]))
                    leaf_bm.faces.new((v[3], v[2], v[4]))
            prev = p
    # Coconuts.
    for c in range(5):
        a = 2 * math.pi * c / 5
        bmesh.ops.create_icosphere(bm, subdivisions=1, radius=0.13, matrix=Matrix.Translation(top + Vector((math.cos(a) * 0.2, math.sin(a) * 0.2, -0.25))))
    me = bpy.data.meshes.new(name + '_trunk'); bm.to_mesh(me); bm.free()
    trunk = bpy.data.objects.new(name + '__trunk', me); bpy.context.scene.collection.objects.link(trunk)
    trunk.data.materials.append(mats['trunk']); trunk.data.shade_smooth()
    me2 = bpy.data.meshes.new(name + '_leaf'); leaf_bm.to_mesh(me2); leaf_bm.free()
    leaves = bpy.data.objects.new(name + '__leaf', me2); bpy.context.scene.collection.objects.link(leaves)
    leaves.data.materials.append(mats['leaf'])
    return trunk, leaves


def shrub(name, seed, mats):
    """A rounded tropical shrub: displaced clumps of leaf blobs."""
    import bmesh
    import random
    from mathutils import Vector, Matrix
    rnd = random.Random(seed)
    bm = bmesh.new()
    for c in range(7):
        p = Vector((rnd.uniform(-0.7, 0.7), rnd.uniform(-0.7, 0.7), rnd.uniform(0.45, 0.9)))
        r = rnd.uniform(0.45, 0.7)
        geom = bmesh.ops.create_icosphere(bm, subdivisions=2, radius=r, matrix=Matrix.Translation(p))
        for v in geom['verts']:
            v.co += (v.co - p).normalized() * rnd.uniform(-0.12, 0.12)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    ob = bpy.data.objects.new(name + '__leaf', me); bpy.context.scene.collection.objects.link(ob)
    ob.data.materials.append(mats['bush']); ob.data.shade_flat()
    return ob


def stage_trees():
    reset()
    mats = {'trunk': simple_mat('trunk', (0.42, 0.35, 0.27), 0.95), 'leaf': simple_mat('leaf', (0.2, 0.36, 0.12), 0.7),
            'bush': simple_mat('bush', (0.16, 0.3, 0.1), 0.8)}
    for o in palm('palmA', 9.0, 0.08, 3, mats) + palm('palmB', 7.0, 0.32, 11, mats):
        pass
    shrub('bush', 5, mats)
    path = os.path.join(PUB, 'models', 'trees.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_yup=True, export_apply=True, export_materials='EXPORT', export_texcoords=False)
    print('trees', path, os.path.getsize(path))


STAGES = {'sky': stage_sky, 'textures': stage_textures, 'tracks': stage_tracks, 'trees': stage_trees}

if __name__ == '__main__':
    args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    for st in (args or list(STAGES)):
        STAGES[st]()
