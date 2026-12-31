"""AC-app-59/60. Consume a 30 Hz capture from the built page, never the static drawings.

Use the browser's decoded RGB bytes: one 170 × height × width × 3 uint8 .npy
array at CSS scale, including both edges and actual page ground around the hall.
Optional boolean silk coverage must come from a separate, registered stroke-only
pass. Validate that the maximum measured stroke is under 3.4 px before use.
"""

import argparse
from collections import deque
import json
import math
import numpy as np


def gate(area, stroke):
    return 0 <= area <= 10912 and 0 < stroke < 3.4


def windows(mask):
    height, width = mask.shape
    h, w = min(256, height), min(341, width)
    total = np.pad(mask, ((1, 0), (1, 0))).cumsum(0, dtype=np.int32).cumsum(1, dtype=np.int32)
    areas = total[h:, w:] - total[:-h, w:] - total[h:, :-w] + total[:-h, :-w]
    y, x = np.unravel_index(areas.argmax(), areas.shape)
    return int(areas[y, x]), int(x), int(y)


def smooth(light):
    # Only qualified silk pixels can take this local average, never the flare or the beam.
    total = np.pad(light, 3, mode="edge").cumsum(0, dtype=np.float64).cumsum(1)
    total = np.pad(total, ((1, 0), (1, 0)))
    return ((total[7:, 7:] - total[:-7, 7:] - total[7:, :-7] + total[:-7, :-7]) / 49).astype(np.float32)


def colors(frame):
    rgb = frame.astype(np.float32) / 255
    red, green, blue = np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4).transpose(
        2, 0, 1
    )
    x = 0.4124 * red + 0.3576 * green + 0.1805 * blue
    y = 0.2126 * red + 0.7152 * green + 0.0722 * blue
    z = 0.0193 * red + 0.1192 * green + 0.9505 * blue
    divisor = np.maximum(x + 15 * y + 3 * z, 1e-8)
    saturated = (red > 0) & (red >= 0.8 * (red + green + blue))
    return y, saturated, 4 * x / divisor, 9 * y / divisor


class Transitions:
    def __init__(self, first):
        self.high = self.low = first
        self.direction = np.zeros_like(first, dtype=np.int8)

    def change(self, value):
        self.high = np.maximum(self.high, value)
        self.low = np.minimum(self.low, value)
        rising = (self.direction <= 0) & (value - self.low >= 0.1) & (self.low < 0.8)
        falling = (self.direction >= 0) & (self.high - value >= 0.1) & (value < 0.8) & ~rising
        self.direction[rising], self.direction[falling] = 1, -1
        changed = rising | falling
        self.low[changed] = self.high[changed] = value[changed]
        return changed


class Peak:
    def __init__(self, shape):
        self.recent = deque()
        self.count = np.zeros(shape, dtype=np.int16)
        self.record = (-1, 0, 0, 0)

    def add(self, frame, changed):
        self.recent.append(changed)
        self.count += changed
        if len(self.recent) > 30:
            self.count -= self.recent.popleft()
        if len(self.recent) == 30:
            # A boundary may split a pair. Count the seventh transition conservatively.
            area, x, y = windows(self.count > 6)
            if area > self.record[0]:
                self.record = area, x, y, frame


def measure(frames, stroke, silk=None):
    if frames.dtype != np.uint8 or frames.ndim != 4 or frames.shape[0] != 170 or frames.shape[3] != 3:
        raise ValueError("require 170 RGB frames at 30 Hz")
    if not math.isfinite(stroke) or stroke <= 0:
        raise ValueError("missing measured stroke width")
    if silk is not None and (silk.dtype != bool or silk.shape != frames.shape[:-1] or stroke >= 3.4):
        raise ValueError("unqualified fine pattern")
    peaks = {name: Peak(frames.shape[1:3]) for name in ("raw", "qualified", "red")}
    motion = False
    for n, frame in enumerate(frames):
        light, red, u, v = colors(frame)
        fine = light if silk is None else np.where(silk[n], smooth(light), light)
        if not n:
            raw, qualified = Transitions(light), Transitions(fine)
        else:
            motion |= not np.array_equal(frame, frames[n - 1])
            peaks["raw"].add(n, raw.change(light))
            peaks["qualified"].add(n, qualified.change(fine))
            # Use the WCAG u'v' chromaticity distance. Count either direction for safety.
            peaks["red"].add(n, (red | last_red) & ((u - last_u) ** 2 + (v - last_v) ** 2 > 0.2**2))
        last_red, last_u, last_v = red, u, v
    if not motion:
        raise ValueError("active capture has no movement")
    records = {name: peak.record for name, peak in peaks.items()}
    return {
        "area_x_y_last_frame": records,
        "max_stroke": stroke,
        "passes": gate(max(records["qualified"][0], records["red"][0]), stroke),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("rgb")
    parser.add_argument("--stroke", type=float, required=True)
    parser.add_argument("--silk")
    args = parser.parse_args()
    result = measure(
        np.load(args.rgb, mmap_mode="r"),
        args.stroke,
        np.load(args.silk, mmap_mode="r") if args.silk else None,
    )
    print(json.dumps(result))
    raise SystemExit(not result["passes"])
