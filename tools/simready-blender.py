import bpy
import sys

args = sys.argv[sys.argv.index('--') + 1:]
if len(args) != 2:
    raise ValueError('expected input USD and output GLB')
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.wm.usd_import(filepath=args[0])
if not any(obj.type == 'MESH' for obj in bpy.context.scene.objects):
    raise RuntimeError('USD import produced no meshes')
bpy.ops.export_scene.gltf(filepath=args[1], export_format='GLB')
