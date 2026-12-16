"""Registered skin patches for the hands of the bundled atlases."""

import hashlib
import io
from pathlib import Path

import numpy as np

from .atlas import REGISTERED_ATLASES
from .project import clip_at_y

REFERENCE_NAME = "hand-skin-reference.npz"
REFERENCE_SHA256 = "7642c6ad230c7638dacda4ccf420f9ed25d5c990bc72c61a711a69989e450bd5"
SUPPORT = {"skeleton", "head_hands_feet", "connective_tissue"}


def cut_at_wrist(triangles, height, above):
    heights = triangles[:, :, 1]
    keep = np.all(heights >= height if above else heights <= height, axis=1)
    crossing = (heights.min(axis=1) < height) & (heights.max(axis=1) > height)
    fragments = []
    for triangle in triangles[crossing]:
        contour = clip_at_y(list(triangle), height, above)
        fragments.extend([contour[0], left, right] for left, right in zip(contour[1:], contour[2:]))
    if not fragments:
        return triangles[keep]
    return np.concatenate((triangles[keep], np.asarray(fragments, dtype=triangles.dtype)))


def replace_hand_surfaces(meshes, leaves, asset_dir, sex, base_digest):
    """Keep the old forearm and use dermal surfaces at and beyond the wrists."""
    reference = Path(asset_dir) / REFERENCE_NAME
    if base_digest != REGISTERED_ATLASES.get(sex) or not reference.is_file():
        return None
    contents = reference.read_bytes()
    if hashlib.sha256(contents).hexdigest() != REFERENCE_SHA256:
        raise ValueError("Hand skin reference has an unexpected SHA-256 checksum")

    with np.load(io.BytesIO(contents), allow_pickle=False) as archive:
        shell = {side: archive[f"{sex}_{side}"] for side in ("left", "right")}
    if any(mesh.ndim != 3 or mesh.shape[1:] != (3, 3) or not len(mesh)
           or not np.isfinite(mesh).all() for mesh in shell.values()):
        raise ValueError("The hand skin reference must contain two finite triangle surfaces")

    # Distal geometry is lateral to the hips and above the low finger boundary.
    # Leave a small overlap at the fitted wrist so the silhouette joins at oblique views.
    wrist = min(float(surface[:, :, 1].max()) for surface in shell.values()) - .0025
    cutoff = min(float(surface[:, :, 1].min()) for surface in shell.values()) - .04
    for key, (triangles, context) in meshes.items():
        if key not in SUPPORT and leaves.get(key, {}).get("region") != "forearms":
            continue
        lateral = np.abs(triangles[:, :, 0]).mean(axis=1) > .195
        height = triangles[:, :, 1]
        overlaps_hand = lateral & (height.min(axis=1) < wrist) & (height.max(axis=1) > cutoff)
        if np.any(overlaps_hand):
            keep = cut_at_wrist(triangles[overlaps_hand], wrist, above=True)
            meshes[key] = (np.concatenate((triangles[~overlaps_hand], keep)), context)

    for side, mesh in shell.items():
        meshes[f"hand_skin_{side}"] = (mesh, "skin")
    return {
        "source": "https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html",
        "source_mesh": "FJ2810",
        "pose": "relaxed-finger-cascade",
        "status": "registered-skin-surface" if sex == "male" else "illustrative-female-fit",
        "sha256": REFERENCE_SHA256,
    }
