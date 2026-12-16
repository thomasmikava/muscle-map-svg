"""Extract pectoral reference meshes from the pinned Z-Anatomy Startup.blend.

Run with Blender's Python module available. The female variant uses the same
published fit as the rest of the bundled Fit Mit With preview atlas.
"""

import argparse
import hashlib
from pathlib import Path

import bpy
import numpy as np

from atlas_fit import female_fit

SOURCE_HASH = "9f08a17ea0115fed80b2a73ecdf0a1bc2ab2f6956f37c593ce23d513ea35afcd"
SURFACES = {
    "pectoralis_major_clavicular": "Clavicular head of pectoralis major muscle",
    "pectoralis_major_sternocostal": "Sternocostal head of pectoralis major muscle",
    "pectoralis_major_abdominal": "(Abdominal part of pectoralis major muscle)",
    "deltoid_anterior": "Clavicular part of deltoid muscle",
}
CONTEXT = {
    "humerus": "Humerus",
    "clavicle": "Clavicle",
    "external_oblique": "External abdominal oblique muscle",
    "pectoralis_minor": "Pectoralis minor muscle",
}
ATTACHMENTS = {
    "clavicular_origin": ("Pectoralis major muscle.o",),
    "sternocostal_origin": ("Sternocostal head of pectoralis major muscle.e",
                           "Sternocostal head of pectoralis major muscle.e1",
                           "Sternocostal head of pectoralis major muscle.e2"),
    "abdominal_origin": ("(Abdominal part of pectoralis major muscle).o",),
    "humeral_insertion": ("Pectoralis major muscle.e",),
}
def triangles(name):
    obj = bpy.data.objects[name]
    mesh = obj.data
    mesh.calc_loop_triangles()
    vertices = np.asarray([tuple(obj.matrix_world @ vertex.co) for vertex in mesh.vertices])
    faces = np.asarray([tuple(face.vertices) for face in mesh.loop_triangles], dtype=int)
    if obj.matrix_world.determinant() < 0:
        faces = faces[:, ::-1]
    # Blender is Z-up. Convert to the atlas coordinates (+X left, +Y up, +Z anterior).
    return (vertices[:, [0, 2, 1]] * [1, 1, -1])[faces]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--inspection", type=Path)
    args = parser.parse_args()
    if hashlib.sha256(args.source.read_bytes()).hexdigest() != SOURCE_HASH:
        raise ValueError("Expected the pinned Z-Anatomy Startup.blend")
    bpy.ops.wm.open_mainfile(filepath=str(args.source.resolve()), use_scripts=False)
    bpy.context.view_layer.update()
    curves = {}
    context = {}
    for side, letter in (("left", "l"), ("right", "r")):
        for key, name in SURFACES.items():
            curves[key + "_" + side] = triangles(name + "." + letter)
        if args.inspection:
            for key, name in CONTEXT.items():
                context[key + "_" + side] = triangles(name + "." + letter)
            for key, names in ATTACHMENTS.items():
                context[key + "_" + side] = np.concatenate([triangles(name + letter) for name in names])
    assets = {}
    for sex in ("male", "female"):
        for name, mesh in curves.items():
            assets[sex + "_" + name] = (mesh if sex == "male" else female_fit(mesh)).astype("<f4")
    np.savez_compressed(args.output, **assets)
    if args.inspection:
        for name, mesh in context.items():
            assets["male_" + name] = mesh.astype("<f4")
            assets["female_" + name] = female_fit(mesh).astype("<f4")
        np.savez_compressed(args.inspection, **assets)


if __name__ == "__main__":
    main()
