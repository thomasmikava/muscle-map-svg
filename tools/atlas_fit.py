"""Illustrative female Fit Mit With registration in atlas coordinates."""

import numpy as np

HEIGHTS = np.array([0, .12, .45, .72, .86, 1, 1.10, 1.22, 1.40, 1.48, 1.80])
WIDTHS = np.array([.94, .94, .97, 1.08, 1.14, 1.04, .91, .89, .88, .94, .93])
DEPTHS = np.array([.94, .94, .95, 1.02, 1.08, 1, .92, .87, .89, .94, .93])


def smooth(low, high, values):
    position = np.clip((values - low) / (high - low), 0, 1)
    return position ** 2 * (3 - 2 * position)


def profile(height, values):
    index = np.clip(np.searchsorted(HEIGHTS, height) - 1, 0, len(HEIGHTS) - 2)
    weight = smooth(HEIGHTS[index], HEIGHTS[index + 1], height)
    return values[index] + (values[index + 1] - values[index]) * weight


def female_fit(triangles):
    # Fit Mit With's 2026-09-13 transform, expressed in the exported glTF axes.
    x, height, depth = np.moveaxis(triangles, -1, 0)
    lateral = np.abs(x)
    arm = (smooth(.145, .37, lateral) * smooth(.72, .92, height)
           * (1 - smooth(1.40, 1.48, height)))
    width = lateral * profile(height, WIDTHS) * (1 - arm) + (.138 + (lateral - .16) * .90) * arm
    return np.stack((np.sign(x) * width, height * .963,
                     depth * (profile(height, DEPTHS) * (1 - arm) + .90 * arm)), axis=-1)


