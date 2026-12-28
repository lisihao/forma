"""Export the composed SimReady render scene without editing the source layers."""
import sys

from pxr import Gf, Usd, UsdGeom, UsdPhysics, UsdShade
from usd2gltf.converter import Converter

source, output = sys.argv[1:]
stage = Usd.Stage.Open(source)
stage.SetEditTarget(stage.GetSessionLayer())

# usd2gltf traverses ordinary children, not instance proxies. Expand each level.
while True:
    instances = [p for p in stage.Traverse() if p.IsInstance()]
    if not instances:
        break
    for prim in instances:
        if not prim.SetInstanceable(False):
            raise RuntimeError(f"Cannot expand {prim.GetPath()}")

# Physics-only materials have no render surface. Keep all visual materials.
for prim in list(stage.Traverse()):
    if (prim.IsA(UsdShade.Material) and prim.HasAPI(UsdPhysics.MaterialAPI)
            and not UsdShade.Material(prim).ComputeSurfaceSource()[0]):
        prim.SetActive(False)

# usd2gltf writes local transforms unchanged. glTF uses metres and Y up.
scale = UsdGeom.GetStageMetersPerUnit(stage)
basis = Gf.Matrix4d(1).SetScale(scale)
if UsdGeom.GetStageUpAxis(stage) == UsdGeom.Tokens.z:
    basis *= Gf.Matrix4d(1).SetRotate(Gf.Rotation(Gf.Vec3d(1, 0, 0), -90))
for prim in stage.GetPseudoRoot().GetChildren():
    xform = UsdGeom.Xformable(prim)
    if xform:
        original = xform.GetOrderedXformOps()
        op = xform.AddTransformOp(opSuffix="formaToGltf")
        op.Set(basis)
        xform.SetXformOpOrder([op, *original], xform.GetResetXformStack())

Converter().process(stage, output)
