"""Build a self-contained WebGL page from the extracted reference triangles."""

import argparse
import base64
import json
from pathlib import Path

import numpy as np

from anatomy_svg.atlas import ASSET_DIR, catalog, read_meshes


def interleaved(triangles):
    vertices, ids = np.unique(triangles.reshape(-1, 3), axis=0, return_inverse=True)
    face_normals = np.cross(triangles[:, 1] - triangles[:, 0], triangles[:, 2] - triangles[:, 0])
    normals = np.zeros_like(vertices)
    np.add.at(normals, ids, np.repeat(face_normals, 3, axis=0))
    scale = np.linalg.norm(normals, axis=1)
    normals = normals / np.maximum(scale, 1e-12)[:, None]
    packed = np.column_stack((vertices, normals)).astype("<f4")
    return [
        base64.b64encode(packed.tobytes()).decode("ascii"),
        base64.b64encode(ids.astype("<u4").tobytes()).decode("ascii"),
    ]


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("source", type=Path)
parser.add_argument("output", type=Path)
args = parser.parse_args()
with np.load(args.source, allow_pickle=False) as archive:
    data = {key: interleaved(archive[key])
            for key in archive.files}
female_meshes, _ = read_meshes(catalog("female")[1], ASSET_DIR)
for side in ("left", "right"):
    key = "breast_tissue_" + side
    data["female_" + key] = interleaved(female_meshes[key][0])
template = Path(__file__).with_name("pectoral_inspector.html").read_text(encoding="utf-8")
args.output.write_text(template.replace("@@MESH_DATA@@", json.dumps(data, separators=(",", ":"))),
                       encoding="utf-8")
