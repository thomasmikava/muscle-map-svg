import hashlib
import json
import re
import struct
from pathlib import Path

import numpy as np

from .training import SHA256 as TRAINING_SHA256, read_training_meshes, training_rows

ASSET_DIR = Path(__file__).with_name("assets")
REVISION = "4120ee68b6604b8f2f69105d6de6166fad4734c4"
SOURCE = "https://github.com/slfresh/fitmitwith-anatomy-atlas"
LICENSE_URL = "https://creativecommons.org/licenses/by-sa/4.0/"
MAPS = {"male": "full-body-map.json", "female": "female-muscle-map.json"}
REGISTERED_ATLASES = {
    "male": "d80bebc4045069b660ca8e7afe599d76d15ccc7d96410b3727c600ef01d24e54",
    "female": "cf5350b62fdb42702b9227a4e8ec4fc1a7bffffef2601cc1c7cc57a72b3bfc99",
}
# The source objects named ascending and descending contain each other's surfaces.
TRAPEZIUS_BINDINGS = {
    f"trapezius_{raw}_{side}": f"trapezius_{anatomical}_{side}"
    for side in ("left", "right")
    for raw, anatomical in (("upper", "lower"), ("lower", "upper"))
}
NAMED_COVERS = {
    "brachialis": ("biceps_brachii_", "brachioradialis_muscle"),
    "pectoralis_minor": ("pectoralis_major_", "deltoid_anterior"),
    "transversus_abdominis": (
        "rectus_abdominis", "external_oblique", "internal_oblique", "serratus_anterior",
    ),
    "supraspinatus": ("trapezius_", "deltoid_"),
    "infraspinatus": ("trapezius_", "deltoid_", "latissimus_dorsi"),
    "subscapularis": (
        "pectoralis_major_", "pectoralis_minor", "deltoid_", "serratus_anterior",
        "coracobrachialis", "biceps_brachii_", "latissimus_dorsi", "teres_major",
    ),
    "teres_minor": ("deltoid_", "infraspinatus", "triceps_long", "latissimus_dorsi"),
    "triceps_medial": ("triceps_long", "triceps_lateral", "anconeus_muscle"),
    "serratus_posterior_superior": ("trapezius_", "rhomboid_", "levator_scapulae"),
    "adductor_minimus": ("adductor_magnus", "adductor_longus", "adductor_brevis", "pectineus", "gracilis"),
    "subclavius": ("pectoralis_major_", "deltoid_anterior", "pectoralis_minor"),
}
COVER_REGIONS = {
    "neck": {"neck", "back", "shoulder"},
    "shoulder": {"shoulder", "back", "chest", "arms"},
    "chest": {"chest", "shoulder", "core"},
    "arms": {"arms", "shoulder", "forearms"},
    "forearms": {"forearms", "arms"},
    "back": {"back", "shoulder", "neck", "hips"},
    "core": {"core", "chest", "back", "hips"},
    "hips": {"hips", "thigh", "core", "back"},
    "thigh": {"thigh", "hips", "calves"},
    "calves": {"calves", "thigh"},
}
MUSCLE_PARENTS = {
    "chest": ("pectoralis_major_clavicular", "pectoralis_major_sternocostal",
              "pectoralis_major_abdominal"),
    "biceps": ("biceps_brachii_long", "biceps_brachii_short"),
    "triceps": ("triceps_long", "triceps_lateral", "triceps_medial"),
    "deltoids": ("deltoid_anterior", "deltoid_lateral", "deltoid_posterior"),
    "rotator_cuff": ("supraspinatus", "infraspinatus", "subscapularis", "teres_minor"),
    "trapezius": ("trapezius_upper", "trapezius_middle", "trapezius_lower"),
    "gastrocnemius": ("gastrocnemius_lateral", "gastrocnemius_medial"),
    "biceps_femoris": ("biceps_femoris_long", "biceps_femoris_short"),
}
UNITED_DEFAULTS = ("chest", "biceps", "triceps", "rectus_abdominis", "rectus_abdominis_upper",
                   "rectus_abdominis_lower")
SIDE_ALIASES = {
    "pectoralis_major": "chest",
    "biceps_brachii": "biceps",
    "triceps_brachii": "triceps",
    "chest.clavicular": "pectoralis_major_clavicular",
    "chest.sternocostal": "pectoralis_major_sternocostal",
    "chest.abdominal": "pectoralis_major_abdominal",
    "biceps.long_head": "biceps_brachii_long",
    "biceps.short_head": "biceps_brachii_short",
    "triceps.long_head": "triceps_long",
    "triceps.lateral_head": "triceps_lateral",
    "triceps.medial_head": "triceps_medial",
    "abs": "rectus_abdominis",
    "abs.upper": "rectus_abdominis_upper",
    "abs.lower": "rectus_abdominis_lower",
    "transverse_abdominis": "transversus_abdominis",
}


def catalog(sex, asset_dir=ASSET_DIR):
    if sex not in MAPS:
        raise ValueError("sex must be male or female")
    asset_dir = Path(asset_dir)
    manifest = json.loads((asset_dir / MAPS[sex]).read_text())
    if manifest["sex"] != sex:
        raise ValueError(f"Atlas map does not match {sex}")
    rows = manifest["muscles"]
    source_ids = {row["id"] for row in rows}
    if len(rows) != 218 or len(source_ids) != 218:
        raise ValueError("Atlas must describe all 218 distinct source regions")
    for row in rows:
        side = row["side"]
        if side not in ("left", "right") or row["id"] != f'{row["key"]}_{side}':
            raise ValueError(f'Invalid side or source ID for {row["id"]}')

    registered = manifest["assets"][0]["sha256"] in REGISTERED_ATLASES.values()
    bindings = TRAPEZIUS_BINDINGS if registered else {}
    upstream = {row["id"]: row.get("sourceName", row["id"]) for row in rows if row["id"] in bindings}
    rows = [{**row, "sourceName": upstream[bindings[row["id"]]], "sourceMeshId": bindings[row["id"]]}
            if row["id"] in bindings else row for row in rows]
    supplemental = training_rows(asset_dir) if registered else []
    if len({row["id"] for row in supplemental} | source_ids) != len(rows) + len(supplemental):
        raise ValueError("Training reference has duplicate region IDs")
    rows += supplemental
    source_ids.update(row["id"] for row in supplemental)

    authoring_path = asset_dir / f"{sex}-review.json"
    authoring = json.loads(authoring_path.read_text()) if authoring_path.is_file() else {}
    reviews = authoring.get("regions", {})
    for region, entry in reviews.items():
        if region not in source_ids or not isinstance(entry, dict):
            raise ValueError(f"Invalid anatomy review record {region}")
        if entry.get("reviewed") is True:
            if not isinstance(entry.get("source"), str) or not entry["source"].strip():
                raise ValueError(f"Missing reference source for {region}")
            for landmark in ("origin", "insertion"):
                points = np.asarray(entry.get(landmark), dtype=float)
                if (points.ndim != 2 or points.shape[1] != 3 or len(points) == 0
                        or not np.isfinite(points).all()):
                    raise ValueError(f"Reviewed region {region} needs finite {landmark} landmarks")
    reviewed_count = sum(item.get("reviewed") is True for item in reviews.values())

    leaves = {}
    groups = {}
    selectors = {}
    sides = {}

    def add(key, side, target):
        selectors.setdefault(key, []).append(target)
        selectors[target] = [target]
        sides[target] = side

    for row in rows:
        key, side, target = row["key"], row["side"], row["id"]
        add(key, side, target)
        if key != "rectus_abdominis":
            leaves[target] = {**row, "review": reviews.get(target, {})}
            continue
        landmarks = authoring.get("rectus_abdominis", {}).get(side, [])
        count = len(landmarks) + 1 if landmarks else 4
        if landmarks and (count < 2 or any(not isinstance(x, (int, float)) or not np.isfinite(x)
                                            for x in landmarks)
                          or any(a <= b for a, b in zip(landmarks, landmarks[1:]))):
            raise ValueError(f"Expected superior-to-inferior rectus landmarks for {side}")
        segments = []
        for number in range(1, count + 1):
            segment = f"rectus_abdominis_segment_{number:02}"
            segment_id = f"{segment}_{side}"
            add(segment, side, segment_id)
            leaves[segment_id] = {
                **row, "id": segment_id, "key": segment, "sourceId": target,
                "label": f"Rectus abdominis segment {number}",
                "review": {"landmarks": "user-supplied" if landmarks else "illustrative"},
            }
            segments.append(segment_id)
        border = (count + 1) // 2
        upper = f"rectus_abdominis_upper_{side}"
        lower = f"rectus_abdominis_lower_{side}"
        add("rectus_abdominis_upper", side, upper)
        add("rectus_abdominis_lower", side, lower)
        groups[target] = [upper, lower]
        groups[upper], groups[lower] = segments[:border], segments[border:]

    for side in ("left", "right"):
        for parent, keys in MUSCLE_PARENTS.items():
            target = f"{parent}_{side}"
            children = [f"{key}_{side}" for key in keys]
            if any(child not in leaves for child in children):
                raise ValueError(f"Atlas is missing children of {target}")
            add(parent, side, target)
            groups[target] = children

    for key in sorted({leaf["key"] for leaf in leaves.values()}):
        match = re.fullmatch(r"rectus_abdominis_segment_(\d+)", key)
        if match:
            segment_alias = f"abs.segment_{match[1]}"
            selectors[segment_alias] = selectors[key]
            for side in ("left", "right"):
                if f"{key}_{side}" in selectors:
                    selectors[f"{segment_alias}_{side}"] = selectors[f"{key}_{side}"]
    for alias, key in SIDE_ALIASES.items():
        selectors[alias] = selectors[key]
        for side in ("left", "right"):
            selectors[f"{alias}_{side}"] = selectors[f"{key}_{side}"]

    covers = {}
    for target, row in leaves.items():
        key, side, region = row["key"], row["side"], row["region"]
        if key not in NAMED_COVERS and row["layer"] != "deep":
            continue
        patterns = NAMED_COVERS.get(key)
        eligible = []
        for candidate, cover in leaves.items():
            if candidate == target or cover["side"] != side:
                continue
            if patterns is not None:
                allowed = any(cover["key"].startswith(name) if name.endswith("_")
                              else cover["key"] == name for name in patterns)
                allowed |= key == "transversus_abdominis" and cover.get("sourceId") == (
                    f"rectus_abdominis_{side}"
                )
            else:
                allowed = (cover["region"] in COVER_REGIONS[region]
                           and cover["layer"] == "superficial")
            if allowed:
                eligible.append(candidate)
        covers[target] = sorted(eligible)

    for target, entry in authoring.get("covers", {}).items():
        if target not in leaves or not isinstance(entry, list) or any(
            cover == target or cover not in leaves for cover in entry
        ):
            raise ValueError(f"Invalid reviewed cover list for {target}")
        covers[target] = entry

    defaults = [f"{key}_{side}" for key in UNITED_DEFAULTS for side in ("left", "right")]
    attribution = (
        "Fit Mit With anatomy atlas (CC BY-SA 4.0), adapted from Z-Anatomy - "
        "The libre 3D atlas of anatomy (CC BY-SA 4.0) and BodyParts3D, "
        "Database Center for Life Science (CC Attribution 4.0 International, "
        "formerly CC BY-SA 2.1 Japan)."
    )
    has_abdominal_landmarks = all(
        authoring.get("rectus_abdominis", {}).get(side) for side in ("left", "right")
    )
    status = "illustrative-female-template" if sex == "female" else "upstream-male-unreviewed"
    if reviewed_count:
        status = ("review-records-complete" if reviewed_count == len(source_ids)
                  and has_abdominal_landmarks else "partially-reviewed")
    about = {
        "sex": sex,
        "source": SOURCE,
        "revision": REVISION,
        "license": LICENSE_URL,
        "credit": attribution,
        "changes": "Projected, segmented, and simplified into reusable vector contours.",
        "atlas_status": status,
        "reviewed_source_regions": reviewed_count,
        "source_region_count": len(source_ids),
        "abdominal_status": ("user-supplied-landmarks" if has_abdominal_landmarks
                             else "illustrative-segments"),
    }
    if authoring.get("credit"):
        about["credit"] += " " + authoring["credit"]
    if bindings:
        about["mesh_bindings"] = bindings.copy()
    if supplemental:
        about["training_reference"] = {
            "sha256": TRAINING_SHA256,
            "source": "Z-Anatomy and BodyParts3D 4.0",
            "status": "source-surfaces" if sex == "male" else "illustrative-female-fit",
            "puborectalis_obj": ["FJ1458M", "FJ2551"],
            "regional_cutaways": sorted({row["plate"] for row in supplemental}),
        }
    return {
        "source_regions": rows, "leaves": leaves, "groups": groups, "covers": covers,
        "selectors": selectors, "default_united": defaults, "about": about, "reviews": reviews,
    }, manifest, authoring


def read_meshes(manifest, asset_dir):
    asset = manifest["assets"][0]
    path = Path(asset_dir) / Path(asset["url"]).name
    blob = path.read_bytes()
    digest = hashlib.sha256(blob).hexdigest()
    if digest != asset["sha256"]:
        raise ValueError(f"{path.name} has an unexpected SHA-256 checksum")
    registered = digest in REGISTERED_ATLASES.values()
    bindings = TRAPEZIUS_BINDINGS if registered else {}
    if len(blob) < 28 or struct.unpack_from("<4sII", blob) != (b"glTF", 2, len(blob)):
        raise ValueError(f"{path.name} is not a valid GLB 2.0 file")
    json_size, json_type = struct.unpack_from("<I4s", blob, 12)
    bin_pos = 20 + json_size
    bin_size, bin_type = struct.unpack_from("<I4s", blob, bin_pos)
    if json_type != b"JSON" or bin_type != b"BIN\0" or bin_pos + 8 + bin_size != len(blob):
        raise ValueError("Expected a GLB with one JSON and one binary chunk")
    data = json.loads(blob[20:bin_pos])
    offset = bin_pos + 8
    dtypes = {5121: "<u1", 5123: "<u2", 5125: "<u4", 5126: "<f4"}

    def accessor(index):
        item = data["accessors"][index]
        view = data["bufferViews"][item["bufferView"]]
        dtype = np.dtype(dtypes[item["componentType"]])
        size = {"SCALAR": 1, "VEC3": 3}[item["type"]]
        start = offset + view.get("byteOffset", 0) + item.get("byteOffset", 0)
        stride = view.get("byteStride", size * dtype.itemsize)
        return np.ndarray((item["count"], size), dtype, blob, start, (stride, dtype.itemsize))

    meshes = {}
    for node in data["nodes"]:
        extras = node.get("extras", {})
        key = extras.get("muscleId") or extras.get("supportId") or extras.get("boneId")
        if key is None or "mesh" not in node:
            continue
        key = bindings.get(key, key)
        if any(field in node for field in ("matrix", "translation", "rotation", "scale", "children")):
            raise ValueError("Atlas GLB must have baked world transforms and flat mesh nodes")
        if key in meshes:
            raise ValueError(f"Duplicate mesh ID {key}")
        parts = []
        for primitive in data["meshes"][node["mesh"]]["primitives"]:
            if primitive.get("mode", 4) != 4:
                raise ValueError("Atlas GLB supports triangle primitives only")
            points = accessor(primitive["attributes"]["POSITION"])
            indices = accessor(primitive["indices"]).reshape(-1, 3)
            if len(indices) == 0 or not np.isfinite(points).all():
                raise ValueError(f"Invalid triangle mesh for {key}")
            parts.append(points[indices])
        meshes[key] = (np.concatenate(parts), extras.get("contextType"))
    training = training_rows(Path(asset_dir)) if registered else []
    if training:
        meshes.update(read_training_meshes(Path(asset_dir), manifest["sex"], training))
    return meshes, digest
