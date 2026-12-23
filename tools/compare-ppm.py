#!/usr/bin/env python3
# Compares a frame.ppm sent back from a real PC against this project's own
# Linux --test reference, the same way for every platform. Not a byte-equal
# cmp: a real GPU (D3D11, WARP, or a different vendor's GLES driver) rounds
# differently than the Linux reference's own GPU, so this reports dimensions,
# the largest single-channel difference, and the share of pixels over a
# "probably a real bug, not rounding" threshold instead of a pass/fail.
import sys


def read_ppm(path):
    with open(path, "rb") as f:
        data = f.read()
    if not data.startswith(b"P6"):
        raise ValueError(f"{path} is not a binary (P6) PPM")
    # Three whitespace-separated tokens (width, height, maxval) after the
    # P6 magic number, each possibly preceded by '#' comment lines.
    fields = []
    pos = 2
    while len(fields) < 3:
        while data[pos:pos + 1].isspace():
            pos += 1
        if data[pos:pos + 1] == b"#":
            while data[pos:pos + 1] not in (b"\n", b""):
                pos += 1
            continue
        start = pos
        while not data[pos:pos + 1].isspace():
            pos += 1
        fields.append(int(data[start:pos]))
    pos += 1  # the one whitespace byte after maxval
    width, height, maxval = fields
    pixels = data[pos:pos + width * height * 3]
    return width, height, pixels


def main():
    if len(sys.argv) != 3:
        print("usage: compare-ppm.py <a.ppm> <b.ppm>", file=sys.stderr)
        return 2
    aw, ah, a = read_ppm(sys.argv[1])
    bw, bh, b = read_ppm(sys.argv[2])
    print(f"{sys.argv[1]}: {aw}x{ah}")
    print(f"{sys.argv[2]}: {bw}x{bh}")
    if (aw, ah) != (bw, bh):
        print("dimensions differ -- not comparable pixel by pixel")
        return 1
    if len(a) != len(b):
        print(f"pixel data length differs ({len(a)} vs {len(b)} bytes)")
        return 1
    max_diff = 0
    over_threshold = 0
    threshold = 24  # out of 255; above this is "probably a real bug"
    for x, y in zip(a, b):
        diff = abs(x - y)
        if diff > max_diff:
            max_diff = diff
        if diff > threshold:
            over_threshold += 1
    share = 100 * over_threshold / len(a)
    print(f"max single-channel difference: {max_diff} of 255")
    print(f"channels differing by more than {threshold}: {share:.2f}%")
    return 0


if __name__ == "__main__":
    sys.exit(main())
