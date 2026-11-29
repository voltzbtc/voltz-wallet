#!/usr/bin/env python3
"""Lists the string table of a Hermes bytecode file, one entry per line, as JSON strings.

The release APK carries the JavaScript bundle as Hermes bytecode (assets/index.android.bundle), and
the values react-native-dotenv inlines from .env are entries of its string table. Hermes packs the
string storage so that entries overlap, so `strings` on the file can glue an entry to its
neighbours; this reads the table itself and prints each entry whole.

Usage: hbc-strings.py <index.android.bundle>

Only the bytecode versions listed in SUPPORTED are read, because the header layout changes between
versions; any other version stops with an error instead of printing a misread table.
"""
import json
import struct
import sys

MAGIC = 0x1F1903C103BC1FC6
SUPPORTED = {98}
HEADER_SIZE = 128
SMALL_FUNC_HEADER_SIZE = 12


def align4(n):
    return (n + 3) & ~3


def strings(data):
    magic, version = struct.unpack_from('<QI', data, 0)
    if magic != MAGIC:
        raise SystemExit('not a Hermes bytecode file')
    if version not in SUPPORTED:
        raise SystemExit(f'Hermes bytecode version {version} is not one this script reads')
    # After magic, version and the 20-byte source hash.
    (file_length, _global_code, function_count, string_kind_count, identifier_count,
     string_count, overflow_count, storage_size) = struct.unpack_from('<8I', data, 32)
    if file_length != len(data):
        raise SystemExit('the header length does not match the file')
    off = HEADER_SIZE
    off = align4(off + function_count * SMALL_FUNC_HEADER_SIZE)
    off = align4(off + string_kind_count * 4)
    off = align4(off + identifier_count * 4)
    small_table = off
    off = align4(off + string_count * 4)
    overflow_table = off
    off = align4(off + overflow_count * 8)
    storage = off
    if storage + storage_size > len(data):
        raise SystemExit('the string storage runs past the end of the file')
    out = []
    for i in range(string_count):
        (word,) = struct.unpack_from('<I', data, small_table + 4 * i)
        utf16 = word & 1
        offset = (word >> 1) & 0x7FFFFF
        length = word >> 24
        if length == 255:
            if offset >= overflow_count:
                raise SystemExit('an overflow index runs past the overflow table')
            offset, length = struct.unpack_from('<II', data, overflow_table + 8 * offset)
        size = length * 2 if utf16 else length
        if offset + size > storage_size:
            raise SystemExit('a string runs past the string storage')
        raw = data[storage + offset:storage + offset + size]
        out.append(raw.decode('utf-16-le', 'surrogatepass') if utf16 else raw.decode('latin-1'))
    return out


def main():
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    with open(sys.argv[1], 'rb') as f:
        data = f.read()
    for s in strings(data):
        print(json.dumps(s, ensure_ascii=True))


if __name__ == '__main__':
    main()
