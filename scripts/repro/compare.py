#!/usr/bin/env python3
"""Compares two APKs (or two app bundles) and reports every difference.

Usage: compare.py [--json REPORT] [--aapt2 PATH] <a.apk> <b.apk>
       compare.py --strip <signed.apk> <unsigned.apk>

Signature data is left out of the comparison, and the report lists each piece it left out with its
size and SHA-256. Signature data is exactly this:

  - JAR signature files: META-INF/<NAME>.SF when its first line is a Signature-Version attribute
    and its main section holds a digest of MANIFEST.MF (<ALGORITHM>-Digest-Manifest, with a base64
    value of the length the algorithm gives), and META-INF/<NAME>.RSA, .DSA or .EC when such an .SF
    of the same <NAME> is on the same side and the file starts as a DER sequence. Neither their
    content nor how the ZIP stores them is compared.
  - In META-INF/MANIFEST.MF, the digest attributes (SHA-256-Digest, SHA-1-Digest, SHA1-Digest,
    SHA-384-Digest, SHA-512-Digest or MD5-Digest) of each per-entry section whose Name is an entry
    of the same file, when the value is base64 of the length the algorithm gives and the section
    holds no other digest of that algorithm, and such a section whole when nothing but its Name is
    left. Every other byte of MANIFEST.MF and how the ZIP stores it are compared. A MANIFEST.MF on
    one side only is left out whole when that side carries a JAR signature, no per-entry section
    is left, and its main section holds only what a JAR signer writes (Manifest-Version,
    Created-By, Built-By); that main section is printed.
  - The APK Signing Block, whole, whatever pairs it holds: the block that ends where the central
    directory starts, with the magic "APK Sig Block 42" and its two size fields equal.

Every other byte of the file is compared: each entry's content, its compressed bytes, every field
of its local header, data descriptor and central directory record (except the local header offset,
which follows from the records and bytes before it), the entries on one side only, the order of the
local records and of the central directory, the bytes before, between and after the records, and
the end of central directory record with the archive comment. The exit status is 0 when nothing
but signature data differs, 1 when anything else differs, and 2 on input it cannot account for
byte by byte (ZIP64, more than one disk, encryption, overlapping or misplaced records).

With aapt2 (--aapt2, $AAPT2, aapt2 on PATH, or the newest build tools under $ANDROID_HOME), two APKs
are also compared as aapt2 reads them: resources.arsc through `aapt2 dump resources` and
AndroidManifest.xml through `aapt2 dump xmltree`, with a note when the manifests differ only in the
two source stamp meta-data Google Play adds. That check explains a byte difference and never
changes the exit status.

Beyond that, the report says whether the two files are byte for byte the same once their APK
Signing Blocks are taken out, which is the check apksigcopier makes for an unsigned rebuild against
a signed release. It can only hold when neither side has JAR signature files.
"""
import argparse
import base64
import difflib
import glob
import hashlib
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import zlib

LOCAL = struct.Struct('<4sHHHHHIIIHH')
CENTRAL = struct.Struct('<4sHHHHHHIIIHHHHHII')
END = struct.Struct('<4sHHHHIIH')
LOCAL_SIG = b'PK\x03\x04'
CENTRAL_SIG = b'PK\x01\x02'
END_SIG = b'PK\x05\x06'
DESCRIPTOR_SIG = b'PK\x07\x08'
ZIP64_LOCATOR_SIG = b'PK\x06\x07'
SIG_BLOCK_MAGIC = b'APK Sig Block 42'

SF_NAME = re.compile(r'^META-INF/([^/]+)\.SF$')
BLOCK_NAME = re.compile(r'^META-INF/([^/]+)\.(RSA|DSA|EC)$')
MANIFEST = 'META-INF/MANIFEST.MF'
DIGEST_KEY = re.compile(rb'^(SHA-512|SHA-384|SHA-256|SHA-1|SHA1|MD5)-Digest$')
SF_MANIFEST_KEY = re.compile(rb'^(SHA-512|SHA-384|SHA-256|SHA-1|SHA1|MD5)-Digest-Manifest$')
# Digest length in bytes by algorithm; a value of any other length is payload, not a digest.
DIGEST_SIZE = {b'SHA-512': 64, b'SHA-384': 48, b'SHA-256': 32, b'SHA-1': 20, b'SHA1': 20, b'MD5': 16}
ALGORITHM = {b'SHA1': b'SHA-1'}
SIGNER_ATTRIBUTES = {b'Manifest-Version', b'Created-By', b'Built-By'}

# Fields that follow from an entry's content, masked for MANIFEST.MF, whose content is compared
# without its digest attributes instead.
CONTENT_FIELDS = ('crc', 'compressed size', 'size')


def sha256(b):
    return hashlib.sha256(b).hexdigest()


def find_end(data):
    """The end of central directory record: the last one whose comment ends the file."""
    hi = len(data)
    lo = max(0, len(data) - END.size - 0xFFFF)
    while True:
        pos = data.rfind(END_SIG, lo, hi)
        if pos < 0:
            raise ValueError('no end of central directory record')
        if pos + END.size <= len(data):
            (comment_len,) = struct.unpack_from('<H', data, pos + 20)
            if pos + END.size + comment_len == len(data):
                return pos
        hi = pos + 3


def signing_block(data, cd_offset):
    """(start, end) of the APK Signing Block, which ends where the central directory starts, or None."""
    if cd_offset < 32 or data[cd_offset - 16:cd_offset] != SIG_BLOCK_MAGIC:
        return None
    (size,) = struct.unpack_from('<Q', data, cd_offset - 24)
    start = cd_offset - (size + 8)
    if size < 24 or start < 0:
        raise ValueError('APK Signing Block size runs before the start of the file')
    (size_at_start,) = struct.unpack_from('<Q', data, start)
    if size_at_start != size:
        raise ValueError('the two size fields of the APK Signing Block disagree')
    return start, cd_offset


def decode_name(raw, flags):
    return raw.decode('utf-8' if flags & 0x800 else 'cp437')


def parse(data):
    """Every byte of a ZIP, as records, the bytes between them, the signing block and the end record."""
    end = find_end(data)
    _, disk, cd_disk, on_disk, total, cd_size, cd_offset, comment_len = END.unpack_from(data, end)
    if end >= 20 and data[end - 20:end - 16] == ZIP64_LOCATOR_SIG:
        raise ValueError('ZIP64 is not supported')
    if total == 0xFFFF or cd_size == 0xFFFFFFFF or cd_offset == 0xFFFFFFFF:
        raise ValueError('ZIP64 is not supported')
    if disk or cd_disk or on_disk != total:
        raise ValueError('archives on more than one disk are not supported')
    if cd_offset + cd_size > end:
        raise ValueError('the central directory runs past its end record')

    records = []
    pos = cd_offset
    for _ in range(total):
        if data[pos:pos + 4] != CENTRAL_SIG:
            raise ValueError(f'no central directory record at offset {pos}')
        (_, made_by, needed, flags, method, time, date, crc, csize, size,
         n, e, c, disk_start, internal, external, offset) = CENTRAL.unpack_from(data, pos)
        p = pos + CENTRAL.size
        raw_name = data[p:p + n]
        records.append({
            'name': decode_name(raw_name, flags),
            'raw name': raw_name,
            'offset': offset,
            'central': {
                'version made by': made_by, 'version needed': needed, 'flags': flags,
                'method': method, 'time': time, 'date': date, 'crc': crc,
                'compressed size': csize, 'size': size, 'name': raw_name,
                'extra field': data[p + n:p + n + e], 'comment': data[p + n + e:p + n + e + c],
                'disk number': disk_start, 'internal attributes': internal,
                'external attributes': external,
            },
        })
        pos = p + n + e + c
    if pos != cd_offset + cd_size:
        raise ValueError('the central directory size does not match its records')
    names = [r['name'] for r in records]
    if len(set(names)) != len(names):
        raise ValueError('duplicate entry names')

    block = signing_block(data, cd_offset)
    zip_end = block[0] if block else cd_offset

    for r in records:
        off = r['offset']
        if off + LOCAL.size > zip_end or data[off:off + 4] != LOCAL_SIG:
            raise ValueError(f"{r['name']} has no local header where the central directory points")
        (_, needed, flags, method, time, date, crc, csize, size, n, e) = LOCAL.unpack_from(data, off)
        p = off + LOCAL.size
        if data[p:p + n] != r['raw name']:
            raise ValueError(f"{r['name']} has another name in its local header")
        if flags & 0x1 or r['central']['flags'] & 0x1:
            raise ValueError(f"{r['name']} is encrypted")
        r['local'] = {
            'version needed': needed, 'flags': flags, 'method': method, 'time': time,
            'date': date, 'crc': crc, 'compressed size': csize, 'size': size,
            'extra field': data[p + n:p + n + e],
        }
        start = p + n + e
        stop = start + r['central']['compressed size']
        r['compressed bytes'] = data[start:stop]
        descriptor = b''
        if flags & 0x8:
            length = 16 if data[stop:stop + 4] == DESCRIPTOR_SIG else 12
            descriptor = data[stop:stop + length]
        r['descriptor'] = descriptor
        r['end'] = stop + len(descriptor)
        if r['end'] > zip_end:
            raise ValueError(f"{r['name']} runs into the signing block or the central directory")
        r['content'] = inflate(r)

    by_offset = sorted(records, key=lambda r: r['offset'])
    for prev, nxt in zip(by_offset, by_offset[1:]):
        if prev['end'] > nxt['offset']:
            raise ValueError(f"{prev['name']} and {nxt['name']} overlap")
    return {
        'records': records,
        'local order': by_offset,
        'zip end': zip_end,
        'signing block': block,
        'between central directory and end record': data[cd_offset + cd_size:end],
        'archive comment': data[end + END.size:end + END.size + comment_len],
    }


def inflate(r):
    method = r['central']['method']
    raw = r['compressed bytes']
    if method == 0:
        out = raw
    elif method == 8:
        d = zlib.decompressobj(-15)
        out = d.decompress(raw) + d.flush()
        if d.unused_data or not d.eof:
            raise ValueError(f"{r['name']} is not one whole deflate stream")
    else:
        raise ValueError(f"{r['name']} uses compression method {method}")
    if len(out) != r['central']['size'] or zlib.crc32(out) != r['central']['crc']:
        raise ValueError(f"{r['name']} does not match its size or CRC")
    return out


def digest_algorithm(name_match, value):
    """The algorithm a Digest attribute names when its value is a digest of that algorithm's length."""
    try:
        raw = base64.b64decode(value, validate=True)
    except ValueError:
        return None
    if len(raw) != DIGEST_SIZE[name_match.group(1)]:
        return None
    return ALGORITHM.get(name_match.group(1), name_match.group(1))


def main_attributes(raw):
    """(name, value) of each attribute of the first section of a manifest-style file."""
    logical = []
    for line in raw.splitlines():
        if not line:
            break
        if line.startswith(b' ') and logical:
            logical[-1] += line[1:]
        else:
            logical.append(line)
    out = []
    for line in logical:
        key, _, value = line.partition(b':')
        out.append((key, value.strip(b' ')))
    return out


def names_manifest_digest(sf):
    """Whether the main section of a signature file carries a digest of MANIFEST.MF."""
    for key, value in main_attributes(sf):
        m = SF_MANIFEST_KEY.match(key)
        if m and digest_algorithm(m, value):
            return True
    return False


def signature_files(contents):
    """The JAR signature files of one side, by the definition in the docstring."""
    sf = {SF_NAME.match(n).group(1) for n, c in contents.items()
          if SF_NAME.match(n) and c.startswith(b'Signature-Version:') and names_manifest_digest(c)}
    out = set()
    for n, c in contents.items():
        m = SF_NAME.match(n)
        if m and m.group(1) in sf:
            out.add(n)
        m = BLOCK_NAME.match(n)
        if m and m.group(1) in sf and c[:1] == b'\x30':
            out.add(n)
    return out


def manifest_without_digests(raw, entry_names):
    """MANIFEST.MF with its signature data taken out, every other byte kept, line ends included.

    Returns the kept bytes, the attribute names of the main section and the number of per-entry
    sections kept.
    """
    lines = raw.splitlines(keepends=True)
    sections, current = [], []
    for line in lines:
        current.append(line)
        if line.strip(b'\r\n') == b'':
            sections.append(current)
            current = []
    if current:
        sections.append(current)

    def attributes(section):
        attrs = []
        for i, line in enumerate(section):
            if line.startswith(b' ') and attrs:
                attrs[-1][1].append(i)
            elif line.strip(b'\r\n'):
                attrs.append((line, [i]))
        out = []
        for _, idx in attrs:
            logical = b''.join(section[i].rstrip(b'\r\n')[1 if k else 0:] for k, i in enumerate(idx))
            key, _, value = logical.partition(b':')
            out.append((key, value.strip(b' '), idx))
        return out

    def digest(key, value):
        m = DIGEST_KEY.match(key)
        return digest_algorithm(m, value) if m else None

    kept = []
    main_keys = set()
    kept_sections = 0
    for s, section in enumerate(sections):
        attrs = attributes(section)
        if s == 0:
            main_keys = {k for k, _, _ in attrs}
            kept.append(section)
            continue
        if not attrs:
            kept.append(section)
            continue
        names = [v for k, v, _ in attrs if k == b'Name']
        try:
            name = names[0].decode('utf-8') if len(names) == 1 else None
        except UnicodeDecodeError:
            name = None
        if name not in entry_names:
            kept.append(section)
            kept_sections += 1
            continue
        # One digest per algorithm; a second one is not a digest of this entry and stays compared.
        algorithms = [digest(k, v) for k, v, _ in attrs]
        droppable = {a for a in algorithms if a and algorithms.count(a) == 1}
        drop = {i for (k, v, idx), a in zip(attrs, algorithms) if a in droppable for i in idx}
        rest = [k for (k, v, idx), a in zip(attrs, algorithms)
                if k != b'Name' and a not in droppable]
        if not rest:
            continue
        kept.append([line for i, line in enumerate(section) if i not in drop])
        kept_sections += 1
    return b''.join(line for section in kept for line in section), main_keys, kept_sections


def side(path):
    with open(path, 'rb') as f:
        data = f.read()
    z = parse(data)
    contents = {r['name']: r['content'] for r in z['records']}
    excluded = signature_files(contents)
    signed = any(SF_NAME.match(n) for n in excluded)
    manifest = None
    if MANIFEST in contents:
        entries = set(contents) - {MANIFEST}
        manifest = manifest_without_digests(contents[MANIFEST], entries)
    return {'path': path, 'data': data, 'zip': z, 'contents': contents, 'excluded': excluded,
            'signed': signed, 'manifest': manifest}


def local_fields(s, r):
    f = dict(r['local'])
    if r['name'] == MANIFEST:
        for k in CONTENT_FIELDS:
            f[k] = None
    return f


def central_fields(s, r):
    f = dict(r['central'])
    if r['name'] == MANIFEST:
        for k in CONTENT_FIELDS:
            f[k] = None
    return f


def stored_fields(s, r):
    """Every stored field of an entry, named, except the local header offset."""
    out = {'local ' + k: v for k, v in local_fields(s, r).items()}
    out.update({'central ' + k: v for k, v in central_fields(s, r).items()})
    if r['name'] == MANIFEST:
        out['content without signature data'] = s['manifest'][0]
    else:
        out['compressed bytes'] = r['compressed bytes']
        out['data descriptor'] = r['descriptor']
    return out


def canonical(s):
    """Everything compared, in file order, with the signature data taken out.

    The bytes around a record that is left out join, so a signature file between two entries
    leaves the same as nothing between them.
    """
    z = s['zip']
    data = s['data']
    parts = []
    gap = b''
    where = 'before the first entry'
    pos = 0
    for r in z['local order']:
        gap += data[pos:r['offset']]
        pos = r['end']
        if r['name'] in s['excluded']:
            continue
        parts.append(('bytes ' + where, gap))
        parts.append(('local record ' + r['name'], stored_fields(s, r)))
        gap = b''
        where = 'after ' + r['name']
    gap += data[pos:z['zip end']]
    parts.append(('bytes ' + where, gap))
    for r in z['records']:
        if r['name'] not in s['excluded']:
            parts.append(('central record ' + r['name'], central_fields(s, r)))
    parts.append(('bytes between the central directory and its end record',
                  z['between central directory and end record']))
    parts.append(('archive comment', z['archive comment']))
    return parts


def exclude_one_sided_manifest(a, b):
    """Leaves out a MANIFEST.MF on one side only when it holds signature data alone."""
    for s, other in ((a, b), (b, a)):
        if MANIFEST in s['contents'] and MANIFEST not in other['contents']:
            _, main_keys, kept_sections = s['manifest']
            if s['signed'] and not kept_sections and main_keys <= SIGNER_ATTRIBUTES:
                s['excluded'].add(MANIFEST)


def described(value):
    if isinstance(value, (bytes, bytearray)):
        return {'size': len(value), 'sha256': sha256(value)}
    return value


def compare(a_path, b_path):
    a, b = side(a_path), side(b_path)
    exclude_one_sided_manifest(a, b)
    report = {
        'a': {'path': a_path, 'size': len(a['data']), 'sha256': sha256(a['data']),
              'entries': len(a['contents'])},
        'b': {'path': b_path, 'size': len(b['data']), 'sha256': sha256(b['data']),
              'entries': len(b['contents'])},
        'excluded': [],
        'only_in_a': [],
        'only_in_b': [],
        'content_differs': [],
        'compression_differs': [],
        'stored_differs': [],
        'order_differs': False,
        'zip_differs': [],
    }

    for key, s in (('a', a), ('b', b)):
        for name in sorted(s['excluded']):
            c = s['contents'][name]
            why = 'JAR signature file'
            if name == MANIFEST:
                main = c.replace(b'\r\n', b'\n').split(b'\n\n', 1)[0].decode('utf-8', 'backslashreplace')
                why = 'written by JAR signing: ' + main
            report['excluded'].append({'name': name, 'why': why, 'in': key,
                                       'size': len(c), 'sha256': sha256(c)})
        block = s['zip']['signing block']
        if block:
            raw = s['data'][block[0]:block[1]]
            report['excluded'].append({'name': 'APK Signing Block', 'why': 'APK signature scheme v2 and later',
                                       'in': key, 'size': len(raw), 'sha256': sha256(raw)})

    kept_a = {r['name']: r for r in a['zip']['records'] if r['name'] not in a['excluded']}
    kept_b = {r['name']: r for r in b['zip']['records'] if r['name'] not in b['excluded']}

    def entry(s, name):
        c = s['contents'][name]
        return {'name': name, 'size': len(c), 'sha256': sha256(c)}

    for name in sorted(set(kept_a) | set(kept_b)):
        if name not in kept_b:
            report['only_in_a'].append(entry(a, name))
            continue
        if name not in kept_a:
            report['only_in_b'].append(entry(b, name))
            continue
        ra, rb = kept_a[name], kept_b[name]
        if name == MANIFEST:
            ca, cb = a['manifest'][0], b['manifest'][0]
        else:
            ca, cb = a['contents'][name], b['contents'][name]
        if ca != cb:
            item = {'name': name, 'a': described(ca), 'b': described(cb)}
            if name == MANIFEST:
                item['name'] = name + ' (without signature data)'
                item['diff'] = text_diff(ca.decode('utf-8', 'backslashreplace'),
                                         cb.decode('utf-8', 'backslashreplace'))
            report['content_differs'].append(item)
        if ra['central']['method'] != rb['central']['method']:
            report['compression_differs'].append(
                {'name': name, 'a': ra['central']['method'], 'b': rb['central']['method']})
        elif ca == cb:
            # Same bytes once inflated can still be stored differently: another deflate level,
            # alignment padding, a timestamp, a file mode or a comment.
            fa, fb = stored_fields(a, ra), stored_fields(b, rb)
            fields = [k for k in fa if fa[k] != fb[k]]
            if fields:
                report['stored_differs'].append({'name': name, 'fields': fields})

    common = set(kept_a) & set(kept_b)
    local_a = [r['name'] for r in a['zip']['local order'] if r['name'] in common]
    local_b = [r['name'] for r in b['zip']['local order'] if r['name'] in common]
    central_a = [n for n in kept_a if n in common]
    central_b = [n for n in kept_b if n in common]
    report['order_differs'] = {'local records': local_a != local_b,
                               'central directory': central_a != central_b}
    if not any(report['order_differs'].values()):
        report['order_differs'] = False

    pa, pb = canonical(a), canonical(b)
    da = {k: v for k, v in pa if not k.startswith(('local record ', 'central record '))}
    db = {k: v for k, v in pb if not k.startswith(('local record ', 'central record '))}
    for k in list(da) + [k for k in db if k not in da]:
        # The gap after an entry on one side only is empty on the other side, not absent.
        if da.get(k, b'') != db.get(k, b''):
            report['zip_differs'].append({'where': k, 'a': described(da.get(k, b'')),
                                          'b': described(db.get(k, b''))})

    a_stripped, a_signed = without_signing_block(a['data'])
    b_stripped, b_signed = without_signing_block(b['data'])
    report['signing_block'] = {'a': a_signed, 'b': b_signed}
    report['bytes_equal_without_signing_block'] = a_stripped == b_stripped
    report['a']['sha256_without_signing_block'] = sha256(a_stripped)
    report['b']['sha256_without_signing_block'] = sha256(b_stripped)

    itemised = (report['only_in_a'] or report['only_in_b'] or report['content_differs']
                or report['compression_differs'] or report['stored_differs']
                or report['order_differs'] or report['zip_differs'])
    differs = pa != pb
    if differs and not itemised:
        report['zip_differs'].append({'where': 'other ZIP structure', 'a': None, 'b': None})
    report['verdict'] = 'differs' if differs or itemised else 'identical apart from signatures'
    report['_names'] = (set(a['contents']), set(b['contents']))
    return report


def text_diff(a, b, limit=2000):
    lines = list(difflib.unified_diff(a.split('\n'), b.split('\n'), 'a', 'b', lineterm='', n=1))
    return lines[:limit] + ([f'... {len(lines) - limit} more lines'] if len(lines) > limit else [])


def without_signing_block(data):
    """The file with its APK Signing Block removed and the central directory offset fixed."""
    end = find_end(data)
    (cd_offset,) = struct.unpack_from('<I', data, end + 16)
    block = signing_block(data, cd_offset)
    if not block:
        return data, False
    start = block[0]
    out = bytearray(data[:start] + data[cd_offset:])
    struct.pack_into('<I', out, end - (cd_offset - start) + 16, start)
    return bytes(out), True


# Google Play's source stamp, as `aapt2 dump xmltree` prints the two meta-data elements Play adds
# under <application> of the universal APK it generates (measured on release 1.0.3).
PLAY_STAMP = [
    ['E: meta-data (line=0)',
     'A: http://schemas.android.com/apk/res/android:name(0x01010003)="com.android.stamp.source"'
     ' (Raw: "com.android.stamp.source")',
     'A: http://schemas.android.com/apk/res/android:value(0x01010024)="https://play.google.com/store"'
     ' (Raw: "https://play.google.com/store")'],
    ['E: meta-data (line=0)',
     'A: http://schemas.android.com/apk/res/android:name(0x01010003)="com.android.stamp.type"'
     ' (Raw: "com.android.stamp.type")',
     'A: http://schemas.android.com/apk/res/android:value(0x01010024)="STAMP_TYPE_STANDALONE_APK"'
     ' (Raw: "STAMP_TYPE_STANDALONE_APK")'],
]


def indent(line):
    return len(line) - len(line.lstrip(' '))


def without_play_stamp(dump):
    """An xmltree dump with each of Play's two stamp elements under <application> taken out once."""
    lines = dump.split('\n')
    out, removed, parents = [], [], []
    i = 0
    while i < len(lines):
        line = lines[i]
        if line.strip().startswith('E: '):
            while parents and parents[-1][0] >= indent(line):
                parents.pop()
            j = i + 1
            while j < len(lines) and lines[j].strip() and indent(lines[j]) > indent(line):
                j += 1
            block = [x.strip() for x in lines[i:j]]
            parent = parents[-1][1] if parents else ''
            if parent.startswith('E: application ') and block in PLAY_STAMP and block not in removed:
                removed.append(block)
                i = j
                continue
            parents.append((indent(line), line.strip()))
        out.append(line)
        i += 1
    return '\n'.join(out), len(removed)


def manifest_verdict(dump_a, dump_b):
    if dump_a == dump_b:
        return 'the same on both sides'
    sa, na = without_play_stamp(dump_a)
    sb, nb = without_play_stamp(dump_b)
    if na == len(PLAY_STAMP) and nb == 0 and sa == dump_b:
        return "differs only in Google Play's source stamp, in a"
    if nb == len(PLAY_STAMP) and na == 0 and sb == dump_a:
        return "differs only in Google Play's source stamp, in b"
    return "differs beyond Google Play's source stamp"


def find_aapt2(given):
    if given:
        return given
    if os.environ.get('AAPT2'):
        return os.environ['AAPT2']
    found = shutil.which('aapt2')
    if found:
        return found
    home = os.environ.get('ANDROID_HOME') or os.environ.get('ANDROID_SDK_ROOT')
    if home:
        def version(path):
            return [int(x) if x.isdigit() else -1
                    for x in re.split(r'[.-]', os.path.basename(os.path.dirname(path)))]
        tools = sorted(glob.glob(os.path.join(home, 'build-tools', '*', 'aapt2')), key=version)
        if tools:
            return tools[-1]
    return None


def semantic(report, aapt2):
    """aapt2's reading of resources.arsc and AndroidManifest.xml on both sides."""
    names_a, names_b = report['_names']
    if not all(n in names_a and n in names_b for n in ('resources.arsc', 'AndroidManifest.xml')):
        return {'skipped': 'not two APKs with resources.arsc and AndroidManifest.xml at the root'}
    if not aapt2:
        return {'skipped': 'no aapt2 found; pass --aapt2'}
    out = {'aapt2': aapt2}
    checks = (('resources.arsc', ['dump', 'resources']),
              ('AndroidManifest.xml', ['dump', 'xmltree', '--file', 'AndroidManifest.xml']))
    for entry, args in checks:
        try:
            dumps = [subprocess.run([aapt2] + args + [report[k]['path']], check=True,
                                    capture_output=True, text=True).stdout for k in ('a', 'b')]
        except (OSError, subprocess.CalledProcessError) as e:
            out[entry] = {'result': f'aapt2 failed: {e}'}
            continue
        if entry == 'AndroidManifest.xml':
            result = manifest_verdict(*dumps)
        else:
            result = 'the same on both sides' if dumps[0] == dumps[1] else 'differs'
        item = {'result': result}
        if dumps[0] != dumps[1]:
            item['diff'] = text_diff(*dumps)
        out[entry] = item
    return out


def print_report(r):
    p = print
    for key in ('a', 'b'):
        s = r[key]
        p(f"{key}: {s['path']}")
        p(f"   {s['size']} bytes, {s['entries']} entries, sha256 {s['sha256']}")
        p(f"   sha256 without the APK Signing Block {s['sha256_without_signing_block']}"
          f"{'' if r['signing_block'][key] else ' (it has none)'}")
    p('')
    p('excluded as signature data:')
    for e in r['excluded']:
        p(f"   {e['name']} in {e['in']}, {e['size']} bytes, sha256 {e['sha256']}  ({e['why']})")
    p('')
    for key, title in (('only_in_a', 'only in a'), ('only_in_b', 'only in b')):
        p(f"{title}: {len(r[key])}")
        for e in r[key]:
            p(f"   {e['name']}  {e['size']} bytes  sha256 {e['sha256']}")
    p(f"content differs: {len(r['content_differs'])}")
    for e in r['content_differs']:
        p(f"   {e['name']}")
        p(f"      a {e['a']['size']} bytes  sha256 {e['a']['sha256']}")
        p(f"      b {e['b']['size']} bytes  sha256 {e['b']['sha256']}")
        for line in e.get('diff', [])[:200]:
            p(f"      | {line}")
    p(f"compression method differs: {len(r['compression_differs'])}")
    for e in r['compression_differs']:
        p(f"   {e['name']}  a {e['a']}  b {e['b']}")
    p(f"stored differently with the same content: {len(r['stored_differs'])}")
    for e in r['stored_differs']:
        p(f"   {e['name']}  ({', '.join(e['fields'])})")
    order = r['order_differs']
    p(f"entry order differs: {'no' if not order else ', '.join(k for k, v in order.items() if v)}")
    p(f"other bytes of the ZIP differ: {len(r['zip_differs'])}")
    for e in r['zip_differs']:
        sides = '  '.join(f"{k} {e[k]['size']} bytes sha256 {e[k]['sha256']}" if e[k] else f'{k} none'
                          for k in ('a', 'b'))
        p(f"   {e['where']}  {sides}")
    p(f"byte for byte equal once the APK Signing Blocks are taken out: "
      f"{'yes' if r['bytes_equal_without_signing_block'] else 'no'}")
    sem = r.get('semantic')
    if sem:
        p('')
        if 'skipped' in sem:
            p(f"aapt2 check skipped: {sem['skipped']}")
        else:
            p(f"aapt2 check ({sem['aapt2']}), which never changes the verdict:")
            for entry in ('resources.arsc', 'AndroidManifest.xml'):
                item = sem[entry]
                p(f"   {entry}: {item['result']}")
                diff = item.get('diff', [])
                for line in diff[:200]:
                    p(f"      | {line}")
                if len(diff) > 200:
                    p(f"      | ... {len(diff) - 200} more lines in the JSON report")
    p('')
    p(f"verdict: {r['verdict']}")


def strip(src, dst):
    with open(src, 'rb') as f:
        data = f.read()
    if jar_signature_entries(data):
        raise ValueError(f'{src} has JAR signature files, so taking the block out leaves it signed')
    out, had = without_signing_block(data)
    if not had:
        raise ValueError(f'{src} has no APK Signing Block')
    with open(dst, 'wb') as f:
        f.write(out)


def jar_signature_entries(data):
    names = [r['name'] for r in parse(data)['records']]
    return [n for n in names if SF_NAME.match(n) or BLOCK_NAME.match(n) or n == MANIFEST]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('a')
    ap.add_argument('b')
    ap.add_argument('--json', help='also write the report as JSON to this file')
    ap.add_argument('--aapt2', help='the aapt2 binary for the check of resources.arsc and the manifest')
    ap.add_argument('--strip', action='store_true',
                    help='instead of comparing, write a without its APK Signing Block to b')
    args = ap.parse_args()
    if args.strip:
        try:
            strip(args.a, args.b)
        except (OSError, ValueError, struct.error, zlib.error, UnicodeDecodeError) as e:
            print(f'error: {e}', file=sys.stderr)
            return 2
        return 0
    try:
        r = compare(args.a, args.b)
    except (OSError, ValueError, struct.error, zlib.error, UnicodeDecodeError) as e:
        print(f'error: {e}', file=sys.stderr)
        return 2
    r['semantic'] = semantic(r, find_aapt2(args.aapt2))
    del r['_names']
    print_report(r)
    if args.json:
        with open(args.json, 'w') as f:
            json.dump(r, f, indent=1, default=str)
    return 0 if r['verdict'] != 'differs' else 1


if __name__ == '__main__':
    sys.exit(main())
