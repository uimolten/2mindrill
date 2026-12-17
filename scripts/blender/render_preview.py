"""
Renders preview PNGs of the exported player, to check the silhouette and the skinning.

    blender --background --factory-startup --python scripts/blender/render_preview.py -- public/models/player.glb <out_dir> [prefix]

The GLB is imported once per pose (idle, throw at release, run mid-stride, three-point
stance), the copies stand side by side, and each is posed from its clip at the given time.
Writes <prefix>_behind.png (high behind, like the game camera: ~13 yd back, ~7 yd up, framed
tight), <prefix>_front34.png (3/4 front, eye level), <prefix>_game.png (the same high-behind
angle at roughly gameplay size) and <prefix>_closeup.png (helmet and shoulders from behind).
"""

import math
import os
import sys

import bpy
from mathutils import Vector

args = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
GLB = args[0] if args else "public/models/player.glb"
OUT = args[1] if len(args) > 1 else "."
PREFIX = args[2] if len(args) > 2 else "player"
FPS = 30

# (clip, seconds into the clip)
POSES = [("idle", 0.0), ("throw", 0.45), ("run", 0.25), ("stance_3pt", 0.0)]
GAP = 1.5  # meters between the copies

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = FPS


def import_copy():
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=GLB)
    new = [o for o in bpy.data.objects if o not in before]
    rig = next(o for o in new if o.type == "ARMATURE")
    return rig, new


def find_action(name):
    # Re-imports suffix the actions (.001); any copy holds the same keys
    for a in bpy.data.actions:
        if a.name == name or a.name.startswith(name + "."):
            return a
    for a in bpy.data.actions:
        if a.name.startswith(name):
            return a
    raise KeyError(name)


rigs = []
for i, (clip, t) in enumerate(POSES):
    rig, objs = import_copy()
    rig.location.x += (i - (len(POSES) - 1) / 2) * GAP
    act = find_action(clip)
    ad = rig.animation_data or rig.animation_data_create()
    ad.action = act
    if hasattr(ad, "action_slot") and ad.action_slot is None and len(getattr(act, "slots", [])):
        ad.action_slot = act.slots[0]
    f0 = act.frame_range[0]
    frame = f0 + t * FPS
    scene.frame_set(int(math.floor(frame)), subframe=frame - math.floor(frame))
    bpy.context.view_layer.update()
    # Freeze the evaluated pose, then drop the action so the other copies can be posed
    frozen = {pb.name: (pb.location.copy(), pb.rotation_quaternion.copy(), pb.scale.copy()) for pb in rig.pose.bones}
    ad.action = None
    for pb in rig.pose.bones:
        pb.location, pb.rotation_quaternion, pb.scale = frozen[pb.name]
    rigs.append(rig)
bpy.context.view_layer.update()

# --- Ground, lights, world ---------------------------------------------------
bpy.ops.mesh.primitive_plane_add(size=40, location=(0, 0, 0))
ground = bpy.context.active_object
gm = bpy.data.materials.new("turf")
gm.use_nodes = True
gm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.05, 0.16, 0.04, 1)
gm.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.95
ground.data.materials.append(gm)

world = bpy.data.worlds.new("w")
scene.world = world
world.use_nodes = True
world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.42, 0.48, 0.58, 1)
world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.9

sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
sun.data.energy = 3.2
sun.data.angle = math.radians(3)
sun.rotation_euler = (math.radians(40), math.radians(-25), math.radians(35))
scene.collection.objects.link(sun)
fill = bpy.data.objects.new("fill", bpy.data.lights.new("fill", "SUN"))
fill.data.energy = 0.8
fill.rotation_euler = (math.radians(60), 0, math.radians(200))
scene.collection.objects.link(fill)

for eng in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"):
    try:
        scene.render.engine = eng
        break
    except TypeError:
        pass
scene.view_settings.view_transform = "AgX" if "AgX" in [i.identifier for i in scene.view_settings.bl_rna.properties["view_transform"].enum_items] else "Filmic"
scene.render.film_transparent = False
try:
    scene.eevee.taa_render_samples = 32
except AttributeError:
    pass

cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
scene.collection.objects.link(cam)
scene.camera = cam


def shoot(name, eye, target, lens, res=(1600, 700)):
    cam.location = Vector(eye)
    d = Vector(target) - cam.location
    cam.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = lens
    scene.render.resolution_x, scene.render.resolution_y = res
    scene.render.filepath = os.path.join(OUT, f"{PREFIX}_{name}.png")
    bpy.ops.render.render(write_still=True)
    print("WROTE", scene.render.filepath)


# Players face -Y in Blender (+Z in three.js), so "behind" is +Y
YD = 0.9144
shoot("behind", (0, 13 * YD, 7 * YD), (0, 0, 0.95), 95)
shoot("front34", (5.5, -7.5, 1.5), (0, 0, 0.9), 70)
shoot("game", (0, 13 * YD, 7 * YD), (0, 0, 0.9), 35, res=(960, 540))
# Close look at the helmet, pads and arms of the idle and throw copies, from behind-high
x_idle = (0 - (len(POSES) - 1) / 2) * GAP
shoot("closeup", (x_idle + 0.75, 4.0, 2.9), (x_idle + 0.75, 0, 1.35), 60, res=(1200, 800))
# One close look per pose, from behind-high and from the side, the other copies hidden
copies = [[o for o in rig.children_recursive] + [rig] for rig in rigs]
for i, (clip, _) in enumerate(POSES):
    x = (i - (len(POSES) - 1) / 2) * GAP
    for j, objs in enumerate(copies):
        for o in objs:
            o.hide_render = j != i
    shoot(f"{clip}_back", (x, 3.6, 2.6), (x, 0, 0.95), 50, res=(700, 800))
    shoot(f"{clip}_side", (x + 3.4, -0.6, 1.3), (x, 0, 0.85), 50, res=(700, 800))
