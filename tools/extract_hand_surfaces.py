"""Prepare atlas-aligned hand skin from the DBCLS FJ2810 OBJ and its matching bone OBJs.

Run in a Blender Python environment with this package installed. The positional fit
uses the pinned Z-Anatomy Startup.blend. Download the required DBCLS OBJ IDs from
the BodyParts3D IS-A archive into a local directory first.
"""

import argparse
import hashlib
from pathlib import Path

import bpy
import numpy as np

from anatomy_svg.hands import cut_at_wrist
from atlas_fit import female_fit
from extract_pectoral_atlas import SOURCE_HASH
from hand_pose import pose_relaxed_hand

BONES = {
    "First metacarpal bone.l": "FJ3240",
    "Distal phalanx of second finger of hand.l": "FJ3183",
    "Distal phalanx of third finger of hand.l": "FJ3186",
    "Distal phalanx of fifth finger of hand.l": "FJ3184",
    "Proximal phalanx of second finger of hand.l": "FJ3313",
    "Proximal phalanx of fifth finger of hand.l": "FJ3314",
}
SKIN_SHA256 = "21406d8210a3e1e6127f1bcfb97d6ebdfa16cb831c1e04de1b04e0aa7efa1148"
WRIST = .866
WRIST_BLEND = .832
# X and anterior-depth limits in metres at the bundled male wrist plane.
ATLAS_WRIST = np.array([[.2368, -.002], [.2902, .0343]])


def obj_geometry(path, faces=False):
    vertices = []
    triangles = []
    with path.open(encoding="utf-8") as source:
        for line in source:
            columns = line.split()
            if not columns:
                continue
            if columns[0] == "v":
                vertices.append(tuple(map(float, columns[1:4])))
            elif faces and columns[0] == "f":
                ids = [int(item.split("/")[0]) - 1 for item in columns[1:]]
                triangles.extend([(ids[0], a, b) for a, b in zip(ids[1:], ids[2:])])
    points = np.asarray(vertices)[:, [0, 2, 1]] * [.001, .001, -.001]
    return points, np.asarray(triangles, dtype=int)


def atlas_bone(name):
    obj = bpy.data.objects[name]
    points = np.array([tuple(obj.matrix_world @ vertex.co) for vertex in obj.data.vertices])
    return points[:, [0, 2, 1]] * [1, 1, -1]


def wrist_register(mesh, source, target):
    a, b = source - source.mean(axis=0), target - target.mean(axis=0)
    u, singular, v = np.linalg.svd(a.T @ b)
    rotation = u @ v
    if np.linalg.det(rotation) <= 0:
        raise ValueError("Registration would unexpectedly reflect the hand")
    scale = singular.sum() / np.sum(a * a)
    shift = target.mean(axis=0) - scale * source.mean(axis=0) @ rotation
    error = np.max(np.linalg.norm(scale * source @ rotation + shift - target, axis=1))
    if error > .007:
        raise ValueError("The source hand and atlas landmarks differ by more than 7 mm")
    print(f"Largest surface-registration landmark residual: {error * 1000:.2f} mm")
    return scale * mesh @ rotation + shift


def match_wrist(mesh):
    sections = []
    for a, b in zip(mesh.transpose(1, 0, 2), np.roll(mesh, 1, axis=1).transpose(1, 0, 2)):
        crosses = (a[:, 1] - WRIST) * (b[:, 1] - WRIST) < 0
        start, end = a[crosses], b[crosses]
        sections.extend(start + (end - start) * ((WRIST - start[:, 1]) / (end[:, 1] - start[:, 1]))[:, None])
    section = np.asarray(sections)[:, [0, 2]]
    section_width = np.ptp(section, axis=0)
    source_center = (section.min(axis=0) + section.max(axis=0)) / 2
    target_center = ATLAS_WRIST.mean(axis=0)
    target_width = np.ptp(ATLAS_WRIST, axis=0)
    weight = np.clip((mesh[:, :, 1] - WRIST_BLEND) / (WRIST - WRIST_BLEND), 0, 1)
    weight = (weight ** 2 * (3 - 2 * weight))[:, :, None]
    dimensions = mesh[:, :, [0, 2]]
    fitted = (dimensions - source_center) * (target_width / section_width) + target_center
    mesh[:, :, [0, 2]] = dimensions + (fitted - dimensions) * weight
    return cut_at_wrist(mesh, WRIST, above=False)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source_blend", type=Path)
    parser.add_argument("bodyparts_directory", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if hashlib.sha256(args.source_blend.read_bytes()).hexdigest() != SOURCE_HASH:
        raise ValueError("Expected the pinned Z-Anatomy source")
    skin = args.bodyparts_directory / "FJ2810.obj"
    if hashlib.sha256(skin.read_bytes()).hexdigest() != SKIN_SHA256:
        raise ValueError("Expected the pinned BodyParts3D skin mesh")
    bpy.ops.wm.open_mainfile(filepath=str(args.source_blend.resolve()), use_scripts=False)
    bpy.context.view_layer.update()
    source = []
    target = []
    for name, code in BONES.items():
        source.append(obj_geometry(args.bodyparts_directory / (code + ".obj"))[0].mean(axis=0))
        target.append(atlas_bone(name).mean(axis=0))
    vertices, triangles = obj_geometry(skin, faces=True)
    raw = wrist_register(vertices, np.asarray(source), np.asarray(target))[triangles]
    mask = (raw[:, :, 0].min(axis=1) > .205) & (raw[:, :, 1].min(axis=1) < WRIST) & (raw[:, :, 1].max(axis=1) > .65)
    left = pose_relaxed_hand(match_wrist(raw[mask]), atlas_bone)
    right = left[:, ::-1, :] * [-1, 1, 1]
    np.savez_compressed(args.output, male_left=left.astype("<f4"), male_right=right.astype("<f4"),
        female_left=female_fit(left).astype("<f4"), female_right=female_fit(right).astype("<f4"))


if __name__ == "__main__":
    main()
