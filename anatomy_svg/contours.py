from collections import defaultdict

import numpy as np


def turns(points):
    """Keep each turn in a grid contour and compress only collinear runs."""
    result = [points[0]]
    for before, point, after in zip(points, points[1:], points[2:]):
        if (point[0] - before[0], point[1] - before[1]) != (
            after[0] - point[0], after[1] - point[1]
        ):
            result.append(point)
    result.append(points[-1])
    return result


def trace(grid, stacks, samples):
    """Find maximal boundaries and share a single curve across their two faces."""
    height, width = grid.shape
    stride = width + 1
    segments = []
    adjacency = defaultdict(list)

    def add(start, end, left, right):
        index = len(segments)
        segments.append((start, end, int(left), int(right)))
        adjacency[start].append(index)
        adjacency[end].append(index)

    for y, x in zip(*np.nonzero(grid[:-1, :] != grid[1:, :])):
        start = int((y + 1) * stride + x)
        add(start, start + 1, grid[y, x], grid[y + 1, x])
    for y, x in zip(*np.nonzero(grid[:, :-1] != grid[:, 1:])):
        start = int(y * stride + x + 1)
        add(start, start + stride, grid[y, x + 1], grid[y, x])

    def point(vertex):
        return (vertex % stride, vertex // stride)

    def direction(start, end):
        return {1: 0, stride: 1, -1: 2, -stride: 3}[end - start]

    visited = bytearray(len(segments))
    edges = []
    boxes = [[float("inf"), float("inf"), -1, -1] for _ in range(len(stacks))]

    def follow(index, start):
        left = right = None
        interior = [start]
        while True:
            a, b, l_face, r_face = segments[index]
            if interior[-1] == b:
                a, b, l_face, r_face = b, a, r_face, l_face
            if left is None:
                left, right = l_face, r_face
            elif (left, right) != (l_face, r_face):
                raise ValueError("Inconsistent winding in projected view")
            visited[index] = 1
            interior.append(b)
            neighbors = adjacency[b]
            if len(neighbors) != 2:
                break
            next_index = neighbors[0] if neighbors[1] == index else neighbors[1]
            if visited[next_index]:
                break
            index = next_index

        polyline = [point(vertex) for vertex in interior]
        curve = turns(polyline)
        if len(curve) < 2:
            raise ValueError("Projected edge collapsed during curve fitting")
        for face in (left, right):
            if face:
                box = boxes[face]
                x, y = zip(*polyline)
                box[0] = min(box[0], min(x))
                box[1] = min(box[1], min(y))
                box[2] = max(box[2], max(x))
                box[3] = max(box[3], max(y))
        edges.append([
            interior[0], interior[-1], left, right,
            direction(interior[0], interior[1]), direction(interior[-1], interior[-2]),
            1, curve,
        ])

    for vertex, indices in adjacency.items():
        if len(indices) != 2:
            for index in indices:
                if not visited[index]:
                    follow(index, vertex)
    for index, (vertex, _, _, _) in enumerate(segments):
        if not visited[index]:
            follow(index, vertex)

    return edges, [None] + [[value / samples for value in box] for box in boxes[1:]]
