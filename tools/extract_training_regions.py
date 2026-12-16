"""Build the training mesh pack from the pinned Blender and BodyParts3D sources."""

import argparse
import hashlib
import json
import re
from pathlib import Path

import bpy
import numpy as np
from mathutils.bvhtree import BVHTree

from anatomy_svg.hands import cut_at_wrist as clip_at_height
from atlas_fit import female_fit
from extract_hand_surfaces import obj_geometry
from extract_pectoral_atlas import SOURCE_HASH, triangles


OBJ_SHA256 = {
    "FJ1458M": "8a4df5b5e22b020277fb62f427e878285c7b2b91e4bb057367cf54562c4726c6",
    "FJ2551": "9ea748b9ff76df200c8dcfb380098bc0de3708bc14fee0de9e7543891f4695a3",
    "FJ3152": "00d8a475c88eb095eae690abaf09afada3b40c2350e20596b7b9ed438df12fcb",
    "FJ3288": "27a4c06745034cacda0118bbec67506d41849282c6bee7d103a69c723ddcecc8",
    "FJ3393": "5390914955b434b01c0328929479926c45ef65b7cf251ba71b200d7c3322a47d",
}
PELVIC_BONES = {"Hip bone.l": "FJ3288", "Hip bone.r": "FJ3152", "Sacrum": "FJ3393"}


def pelvis_fit(objects):
    samples = []
    surfaces = []
    offsets = []
    for name, asset in PELVIC_BONES.items():
        vertices = triangles(name).reshape(-1, 3)
        faces = np.arange(len(vertices)).reshape(-1, 3)
        surfaces.append(BVHTree.FromPolygons(vertices.tolist(), faces.tolist(), all_triangles=True))
        cloud, _ = objects[asset]
        offsets.append((vertices.min(axis=0) + vertices.max(axis=0)
                        - cloud.min(axis=0) - cloud.max(axis=0)) / 2)
        samples.append(cloud[::max(1, len(cloud) // 1200)])
    original = np.concatenate(samples)
    scale, rotation, shift = 1., np.eye(3), np.mean(offsets, axis=0)
    for _ in range(32):
        hits = [surface.find_nearest(point) for surface, cloud in zip(surfaces, samples)
                for point in (scale * cloud @ rotation + shift)]
        distance = np.array([hit[3] for hit in hits])
        nearby = distance <= np.quantile(distance, .90)
        a = original[nearby]
        b = np.array([tuple(hit[0]) for hit in hits])[nearby]
        source_centre, target_centre = a.mean(axis=0), b.mean(axis=0)
        a, b = a - source_centre, b - target_centre
        u, singular, v = np.linalg.svd(a.T @ b)
        rotation = u @ v
        scale = singular.sum() / np.square(a).sum()
        shift = target_centre - scale * source_centre @ rotation
    if np.linalg.det(rotation) <= 0 or np.median(distance) > .005:
        raise ValueError("BodyParts3D pelvis does not register to the pinned atlas")
    print(f"Puborectalis bony registration median residual: {np.median(distance) * 1000:.2f} mm")
    return scale, rotation, shift


def landmarks():
    pelvic = [*PELVIC_BONES, "Coccyx"]
    ribcage = [name for name in bpy.data.objects.keys()
               if re.search(r" rib\.[lr]$", name)] + [
        "Manubrium of sternum", "Body of sternum", "Xiphoid process",
        "Clavicle.l", "Clavicle.r",
    ]
    spine = [f"Vertebra T{i}" for i in range(1, 13)] + [f"Vertebra L{i}" for i in range(1, 6)]
    neck = ["Occipital bone", "Atlas (C1)", "Axis (C2)"] + [f"Vertebra C{i}" for i in range(3, 8)]
    collections = {
        "pelvic_floor": pelvic,
        "breathing": ribcage,
        "deep_neck": neck + spine[:2],
        "deep_spine": spine + ["Sacrum"],
        "hip_adductors": pelvic,
    }
    output = {"landmarks_" + key: np.concatenate([triangles(name) for name in names])
              for key, names in collections.items()}
    proximal_femurs = [clip_at_height(triangles("Femur." + side), .45, above=True) for side in ("l", "r")]
    output["landmarks_hip_adductors"] = np.concatenate([output["landmarks_hip_adductors"], *proximal_femurs])
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source_blend", type=Path)
    parser.add_argument("bodyparts_directory", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if hashlib.sha256(args.source_blend.read_bytes()).hexdigest() != SOURCE_HASH:
        raise ValueError("Expected the pinned Z-Anatomy source")
    obj = {}
    for asset, digest in OBJ_SHA256.items():
        path = args.bodyparts_directory / (asset + ".obj")
        if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise ValueError(f"Expected the pinned BodyParts3D mesh {asset}")
        obj[asset] = obj_geometry(path, faces=True)
    bpy.ops.wm.open_mainfile(filepath=str(args.source_blend.resolve()), use_scripts=False)
    bpy.context.view_layer.update()
    scale, rotation, shift = pelvis_fit(obj)
    source = Path(__file__).resolve().parents[1] / "anatomy_svg/assets/training-regions.json"
    meshes = landmarks()
    for entry in json.loads(source.read_text(encoding="utf-8")):
        for side, names in entry["source"].items():
            key = entry["id"] if side == "midline" else f'{entry["id"]}_{side}'
            if names in ("FJ1458M", "FJ2551"):
                points, faces = obj[names]
                sign = 1 if side == "left" else -1
                faces = faces[np.all(sign * points[faces, 0] > 0, axis=1)]
                meshes[key] = (scale * points @ rotation + shift)[faces]
            else:
                meshes[key] = np.concatenate([triangles(name) for name in
                                              ([names] if isinstance(names, str) else names)])

    assets = {f"{sex}_{key}": (mesh if sex == "male" else female_fit(mesh)).astype("<f4")
              for sex in ("male", "female") for key, mesh in meshes.items()}
    np.savez_compressed(args.output, **assets)


if __name__ == "__main__":
    main()
