"""Composite MapLibre glyph stacks, range file by range file, and check the result.

    python3 -I composite.py OUT_DIR NAME STACK_DIR [STACK_DIR ...]

Writes OUT_DIR/<start>-<end>.pbf for all 256 ranges, each holding, for every codepoint, the glyph
of the first STACK_DIR that has one: the first stack is the face, the rest its fallbacks in order.
MapLibre fetches one file per range for a `text-font` and skips any letter that file lacks, so a
fallback has to live inside the file. Glyphs are copied byte for byte, never re-rendered. Then it
re-reads what it wrote and checks it against the sources. Standard library only.
"""

import os
import sys


def _varint(buf, i):
    shift = out = 0
    while True:
        b = buf[i]
        i += 1
        out |= (b & 0x7F) << shift
        if not b & 0x80:
            return out, i
        shift += 7


def _fields(buf):
    i = 0
    while i < len(buf):
        key, i = _varint(buf, i)
        num, wire = key >> 3, key & 7
        if wire == 0:
            value, i = _varint(buf, i)
            yield num, value
        elif wire == 2:
            n, i = _varint(buf, i)
            yield num, bytes(buf[i : i + n])
            i += n
        else:
            raise ValueError(f"unexpected wire type {wire}")


def read_range(path):
    """-> (stack name, range, [(codepoint, raw glyph message)]) for a one-stack range file."""
    with open(path, "rb") as f:
        stacks = [v for num, v in _fields(f.read()) if num == 1]
    if len(stacks) != 1:
        raise ValueError(f"{path}: {len(stacks)} stacks, expected one")
    name = rng = None
    glyphs = []
    for num, v in _fields(stacks[0]):
        if num == 1:
            name = v.decode()
        elif num == 2:
            rng = v.decode()
        elif num == 3:
            codepoint = next(value for n, value in _fields(v) if n == 1)
            glyphs.append((codepoint, v))
    return name, rng, glyphs


def _enc_varint(n):
    out = bytearray()
    while True:
        b = n & 0x7F
        n >>= 7
        if n:
            out.append(b | 0x80)
        else:
            out.append(b)
            return bytes(out)


def _message(num, payload):
    return _enc_varint((num << 3) | 2) + _enc_varint(len(payload)) + payload


def write_range(path, name, rng, raw_glyphs):
    body = _message(1, name.encode()) + _message(2, rng.encode())
    for raw in raw_glyphs:
        body += _message(3, raw)
    with open(path, "wb") as f:
        f.write(_message(1, body))


def merged(dirs, rng):
    """The first source's glyph for each codepoint, and the count each source gave."""
    glyphs, given = {}, [0] * len(dirs)
    start, end = (int(x) for x in rng.split("-"))
    for k, d in enumerate(dirs):
        _, file_range, source = read_range(os.path.join(d, f"{rng}.pbf"))
        if file_range != rng:
            raise ValueError(f"{d}/{rng}.pbf says it is range {file_range}")
        for codepoint, raw in source:
            if not start <= codepoint <= end:
                raise ValueError(f"{d}/{rng}.pbf holds U+{codepoint:04X}")
            if codepoint not in glyphs:
                glyphs[codepoint] = raw
                given[k] += 1
    return glyphs, given


def main():
    if len(sys.argv) < 4:
        sys.exit(__doc__)
    out_dir, name, *dirs = sys.argv[1:]
    os.makedirs(out_dir)
    ranges = [f"{s}-{s + 255}" for s in range(0, 65536, 256)]
    totals = [0] * len(dirs)
    for rng in ranges:
        glyphs, given = merged(dirs, rng)
        totals = [a + b for a, b in zip(totals, given)]
        write_range(os.path.join(out_dir, f"{rng}.pbf"), name, rng, [glyphs[c] for c in sorted(glyphs)])
    # Read back what was written: one stack under the right name and range, codepoints in order,
    # every glyph the one its first source has.
    count = 0
    for rng in ranges:
        glyphs, _ = merged(dirs, rng)
        file_name, file_range, written = read_range(os.path.join(out_dir, f"{rng}.pbf"))
        codepoints = [c for c, _ in written]
        if file_name != name or file_range != rng or codepoints != sorted(glyphs):
            sys.exit(f"{out_dir}/{rng}.pbf does not read back as written")
        if dict(written) != glyphs:
            sys.exit(f"{out_dir}/{rng}.pbf holds a glyph its sources don't")
        count += len(written)
    sources = ", ".join(f"{os.path.basename(d)} {n}" for d, n in zip(dirs, totals))
    print(f"{name}: {len(ranges)} files, {count} glyphs ({sources})")


if __name__ == "__main__":
    main()
