"""Full-resolution regional replacements for the pinned bundled atlas."""

import hashlib
import io
from pathlib import Path

import numpy as np

from .atlas import REGISTERED_ATLASES

REFERENCE_NAME = "pectoral-reference.npz"
REFERENCE_SHA256 = "9b3847e03742f72d05621ab5814477f9b92df44b766f252ae6e1505badf6c062"
REGIONS = ("pectoralis_major_clavicular", "pectoralis_major_sternocostal",
           "pectoralis_major_abdominal", "deltoid_anterior")
SOURCE = "https://github.com/Z-Anatomy/Models-of-human-anatomy"


def restore_pectoral_meshes(meshes, asset_dir, sex, base_digest):
    """Replace the mobile meshes only when their source coordinates match."""
    reference = Path(asset_dir) / REFERENCE_NAME
    if base_digest != REGISTERED_ATLASES.get(sex) or not reference.is_file():
        return None
    contents = reference.read_bytes()
    if hashlib.sha256(contents).hexdigest() != REFERENCE_SHA256:
        raise ValueError("Pectoral reference asset has an unexpected SHA-256 checksum")
    surface_counts = {}
    with np.load(io.BytesIO(contents), allow_pickle=False) as archive:
        for region in REGIONS:
            for side in ("left", "right"):
                key = f"{region}_{side}"
                triangles = archive[f"{sex}_{key}"]
                if (triangles.ndim != 3 or triangles.shape[1:] != (3, 3)
                        or not len(triangles) or not np.isfinite(triangles).all()):
                    raise ValueError(f"Invalid pectoral reference surface for {key}")
                meshes[key] = (triangles, meshes[key][1])
                surface_counts[key] = len(triangles)
    return {
        "source": SOURCE,
        "sha256": REFERENCE_SHA256,
        "status": "native-source-surfaces" if sex == "male" else "illustrative-female-fit",
        "triangles": surface_counts,
    }
