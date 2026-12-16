"""Pose the registered skin using the atlas's metacarpals and phalanges."""

import numpy as np

DIGITS = ("first", "second", "third", "fourth", "fifth")
# Additional flexion at each joint, from thumb through little finger.
FLEXION_DEGREES = ((4, 2), (2, 2, 0), (4, 4, 1), (6, 5, 2), (9, 6, 4))


def unit(vector):
    return vector / np.linalg.norm(vector)


def bone_end(points, direction, tip):
    # Average the articular end instead of choosing a single surface vertex.
    height = points @ direction
    cutoff = np.quantile(height, .85 if tip else .15)
    return points[height >= cutoff if tip else height <= cutoff].mean(axis=0)


def finger_chain(read_bone, digit):
    sections = ("Proximal", "Distal") if digit == "first" else ("Proximal", "Middle", "Distal")
    bones = [read_bone(f"{digit.capitalize()} metacarpal bone.l")]
    bones += [read_bone(f"{section} phalanx of {digit} finger of hand.l") for section in sections]
    direction = unit(bones[-1].mean(axis=0) - bones[0].mean(axis=0))
    joints = [(bone_end(a, direction, tip=True) + bone_end(b, direction, tip=False)) / 2
              for a, b in zip(bones, bones[1:])]
    return np.array([bone_end(bones[0], direction, tip=False), *joints,
                     bone_end(bones[-1], direction, tip=True)])


def rotation(axis, degrees):
    x, y, z = axis
    cross = np.array([[0., -z, y], [z, 0., -x], [-y, x, 0.]])
    theta = np.deg2rad(degrees)
    return np.eye(3) - np.sin(theta) * cross + (1 - np.cos(theta)) * (cross @ cross)


def distance_to_finger(points, chain):
    starts, steps = chain[:-1], np.diff(chain, axis=0)
    difference = points[:, None, :] - starts
    along = np.clip(np.sum(difference * steps, axis=-1) / np.sum(steps ** 2, axis=-1), 0, 1)
    return np.min(np.sum((difference - along[..., None] * steps) ** 2, axis=-1), axis=1)


def articulation(points, chain, turns):
    displacement = np.zeros_like(points)
    matrix = np.eye(3)
    for joint, (pivot, turn) in enumerate(zip(chain[1:-1], turns), start=1):
        centerline = unit(chain[joint + 1] - chain[joint - 1])
        # Blend the change over the joint, tapering to zero on the proximal side.
        t = np.clip(((points - pivot) @ centerline + .006) / .012, 0, 1)
        weight = t ** 2 * (3 - 2 * t)
        shift = pivot - pivot @ turn
        change = ((points @ turn + shift) - points) @ matrix
        displacement += weight[:, None] * change
        matrix = turn @ matrix
    return displacement


def pose_relaxed_hand(mesh, read_bone):
    chains = [finger_chain(read_bone, digit) for digit in DIGITS]
    mid = chains[2]
    distal = unit(mid[1] - mid[0])
    radial = chains[1][1] - chains[4][1]
    radial = unit(radial - (radial @ distal) * distal)
    palm_normal = np.cross(radial, distal)
    palmar = palm_normal if palm_normal[2] > 0 else -palm_normal

    points = mesh.reshape(-1, 3)
    distances = np.column_stack([distance_to_finger(points, chain) for chain in chains])
    weights = np.exp(-(distances - distances.min(axis=1, keepdims=True)) / .004 ** 2)
    weights /= weights.sum(axis=1, keepdims=True)
    result = points.copy()
    # A resting cascade puts progressively more flexion in the ulnar fingers.
    for digit, chain, share, flexion in zip(DIGITS, chains, weights.T, FLEXION_DEGREES):
        direction = unit(chain[2] - chain[1])
        splay = np.rad2deg(np.arctan2(direction @ radial, direction @ distal))
        # Rotate in the palm plane toward its long axis, pivoting at the knuckle.
        inward = rotation(palm_normal, splay * (.20 if digit == "first" else .40))
        turns = []
        for pivot, degrees in enumerate(flexion, start=1):
            direction = unit(chain[pivot + 1] - chain[pivot])
            turn = rotation(unit(np.cross(direction, palmar)), degrees)
            turns.append(turn @ inward if pivot == 1 else turn)
        result += share[:, None] * articulation(points, chain, turns)
    # Turn the hand gently toward the thigh, blending up from the fitted wrist.
    pivot = mid[0]
    t = np.clip((.858 - points[:, 1]) / .084, 0, 1)
    twist = t ** 2 * (3 - 2 * t) * np.deg2rad(6)
    offsets = result - pivot
    result = (
        pivot + offsets * np.cos(twist)[:, None]
        + np.cross(distal, offsets) * np.sin(twist)[:, None]
        + (offsets @ distal)[:, None] * distal * (1 - np.cos(twist))[:, None]
    )
    return result.reshape(mesh.shape)
