"""Selectable training regions and the landmarks used by their cutaway views."""

import hashlib
import io
import json

import numpy as np


MAP = "training-regions.json"
MESHES = "training-reference.npz"
SHA256 = "63d747311c770c22bbeb0db71220e78eb0029307cbce3ae2464ed666fea2dec0"
PLATE_REGIONS = {
    "pelvic_floor": "hips",
    "breathing": "chest",
    "deep_neck": "neck",
    "deep_spine": "back",
    "hip_adductors": "thigh",
}
SURFACE_REGIONS = {"subclavius", "adductor_minimus"}
COMPANIONS = {
    "deep_spine": {"multifidus_lumborum", "iliocostalis_lumborum", "iliocostalis_thoracis",
                   "longissimus_thoracis", "spinalis_thoracis"},
    "hip_adductors": {"adductor_magnus", "adductor_longus", "adductor_brevis", "pectineus", "gracilis"},
}


def cutaway_members(name, leaves):
    if name not in PLATE_REGIONS or not any(row.get("plate") == name for row in leaves.values()):
        raise ValueError(f"This atlas has no {name} cutaway")
    companions = COMPANIONS.get(name, set())
    return {key for key, row in leaves.items() if row.get("plate") == name or row["key"] in companions}


def training_rows(asset_dir):
    source = asset_dir / MAP
    reference = asset_dir / MESHES
    if not source.exists() and not reference.exists():
        return []
    if not source.is_file() or not reference.is_file():
        raise ValueError("The training reference requires its mesh archive and region map")
    definitions = json.loads(source.read_text(encoding="utf-8"))
    return [{
        "id": entry["id"] if side == "midline" else f'{entry["id"]}_{side}',
        "key": entry["id"], "label": entry["label"], "side": side,
        "region": PLATE_REGIONS[entry["plate"]], "layer": "deep",
        "plate": entry["plate"], "plate_only": entry["id"] not in SURFACE_REGIONS,
        "sourceName": " + ".join(name) if isinstance(name, list) else name, "group": entry["plate"],
    } for entry in definitions for side, name in entry["source"].items()]


def read_training_meshes(asset_dir, sex, rows):
    reference = (asset_dir / MESHES).read_bytes()
    if hashlib.sha256(reference).hexdigest() != SHA256:
        raise ValueError("Training reference asset has an unexpected SHA-256 checksum")
    meshes = {}
    regions = [row["id"] for row in rows]
    landmarks = ["landmarks_" + name for name in PLATE_REGIONS]
    with np.load(io.BytesIO(reference), allow_pickle=False) as archive:
        for key in regions + landmarks:
            mesh = archive[f"{sex}_{key}"]
            if mesh.ndim != 3 or mesh.shape[1:] != (3, 3) or not len(mesh) or not np.isfinite(mesh).all():
                raise ValueError(f"Invalid training reference surface for {key}")
            meshes[key] = (mesh, "landmark" if key in landmarks else None)
    return meshes
