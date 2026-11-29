#!/usr/bin/env python3
"""Compares two APKs (or two app bundles) entry by entry and reports every difference.

Usage: compare.py [--json REPORT] <a.apk> <b.apk>

Excluded from the comparison, and listed in the report as excluded:
  - JAR signature files: META-INF/*.SF, *.RSA, *.DSA, *.EC
  - the per-entry digest sections of META-INF/MANIFEST.MF, which JAR signing writes; its main
    section is still compared, and a MANIFEST.MF on one side only is excluded only when its main
    section holds nothing but what a JAR signer writes (Manifest-Version, Created-By, Built-By)
  - the APK Signing Block (v2, v3 and later), which sits outside the ZIP entries

Everything else is compared: each entry's bytes, entries present on one side only, each entry's
compression method, how an entry with the same content is stored (its compressed bytes, extra
fields, timestamp, file mode and flags), and the order of the entries. Nothing is normalised. The exit status is 0 when
nothing but the excluded signature data differs, 1 when something else differs, 2 on bad input.

Beyond the entries, the report says whether the two files are byte for byte the same once their
APK Signing Blocks are taken out, which is the check apksigcopier makes for an unsigned rebuild
against a signed release. It can only hold when neither side has JAR signature files.
"""
import argparse
import hashlib
import json
import re
import struct
import sys
import zipfile

SIG_FILE = re.compile(r'^META-INF/[^/]+\.(SF|RSA|DSA|EC)$')
MANIFEST = 'META-INF/MANIFEST.MF'
SIG_BLOCK_MAGIC = b'APK Sig Block 42'
EOCD_SIG = b'PK\x05\x06'


def sha256(b):
    return hashlib.sha256(b).hexdigest()


def manifest_main(raw):
    """The main section of a JAR manifest, the part before the first per-entry section."""
    text = raw.decode('utf-8', 'replace').replace('\r\n', '\n')
    return text.split('\n\n', 1)[0].strip('\n')


SIGNER_ATTRIBUTES = {'Manifest-Version', 'Created-By', 'Built-By'}


def signer_only(main):
    """True when a manifest's main section holds only what a JAR signer writes."""
    keys = {line.split(':', 1)[0] for line in main.split('\n') if line and not line.startswith(' ')}
    return keys <= SIGNER_ATTRIBUTES


def without_signing_block(data):
    """The file with its APK Signing Block removed and the central directory offset fixed."""
    eocd = data.rfind(EOCD_SIG, max(0, len(data) - 65557))
    if eocd < 0:
        raise ValueError('no end of central directory record')
    (cd_offset,) = struct.unpack_from('<I', data, eocd + 16)
    if cd_offset < 24 or data[cd_offset - 16:cd_offset] != SIG_BLOCK_MAGIC:
        return data, False
    (size,) = struct.unpack_from('<Q', data, cd_offset - 24)
    start = cd_offset - (size + 8)
    if start < 0:
        raise ValueError('APK Signing Block size runs before the start of the file')
    out = bytearray(data[:start] + data[cd_offset:])
    struct.pack_into('<I', out, eocd - (cd_offset - start) + 16, start)
    return bytes(out), True


def read(path):
    with open(path, 'rb') as f:
        data = f.read()
    z = zipfile.ZipFile(path)
    infos = z.infolist()
    names = [i.filename for i in infos]
    if len(set(names)) != len(names):
        raise ValueError(f'{path} has duplicate entry names')
    entries = {i.filename: (i, z.read(i.filename)) for i in infos}
    return data, names, entries


def stored(data, info):
    """An entry as the file stores it: its ZIP metadata and its compressed bytes."""
    off = info.header_offset
    if data[off:off + 4] != b'PK\x03\x04':
        raise ValueError(f'{info.filename} has no local header where the central directory points')
    name_len, extra_len = struct.unpack_from('<HH', data, off + 26)
    start = off + 30 + name_len + extra_len
    return {
        'local extra field': data[off + 30 + name_len:start],
        'central extra field': info.extra,
        'compressed bytes': data[start:start + info.compress_size],
        'timestamp': info.date_time,
        'external attributes': info.external_attr,
        'creating system': info.create_system,
        'flags': info.flag_bits,
    }


def compare(a_path, b_path):
    a_data, a_order, a = read(a_path)
    b_data, b_order, b = read(b_path)
    report = {
        'a': {'path': a_path, 'size': len(a_data), 'sha256': sha256(a_data), 'entries': len(a)},
        'b': {'path': b_path, 'size': len(b_data), 'sha256': sha256(b_data), 'entries': len(b)},
        'excluded': [],
        'only_in_a': [],
        'only_in_b': [],
        'content_differs': [],
        'compression_differs': [],
        'stored_differs': [],
        'order_differs': False,
    }

    def entry(side, name):
        info, raw = side[name]
        return {'name': name, 'size': len(raw), 'sha256': sha256(raw)}

    for name in sorted(set(a) | set(b)):
        if SIG_FILE.match(name):
            report['excluded'].append({'name': name, 'why': 'JAR signature file',
                                       'in': ''.join(s for s, d in (('a', a), ('b', b)) if name in d)})
            continue
        if name == MANIFEST:
            ma = manifest_main(a[name][1]) if name in a else None
            mb = manifest_main(b[name][1]) if name in b else None
            one_side = (ma is None) != (mb is None)
            present = ma if mb is None else mb
            if one_side and signer_only(present):
                # A JAR signer writes the whole file, its main section included, so an unsigned
                # side has none; the section is still printed in the report.
                report['excluded'].append({'name': name, 'why': 'written by JAR signing: ' + present,
                                           'in': 'a' if mb is None else 'b'})
                continue
            report['excluded'].append({'name': name, 'why': 'per-entry digest sections (JAR signing)'})
            if ma != mb:
                report['content_differs'].append({
                    'name': name + ' (main section)',
                    'a': ma, 'b': mb,
                })
            continue
        if name not in b:
            report['only_in_a'].append(entry(a, name))
        elif name not in a:
            report['only_in_b'].append(entry(b, name))
        else:
            ia, ra = a[name]
            ib, rb = b[name]
            if ra != rb:
                report['content_differs'].append({
                    'name': name,
                    'a': {'size': len(ra), 'sha256': sha256(ra)},
                    'b': {'size': len(rb), 'sha256': sha256(rb)},
                })
            if ia.compress_type != ib.compress_type:
                report['compression_differs'].append(
                    {'name': name, 'a': ia.compress_type, 'b': ib.compress_type})
            elif ra == rb:
                # Same bytes once inflated can still be stored differently: another deflate
                # level, alignment padding, a timestamp or file mode.
                sa, sb = stored(a_data, ia), stored(b_data, ib)
                fields = [k for k in sa if sa[k] != sb[k]]
                if fields:
                    report['stored_differs'].append({'name': name, 'fields': fields})

    common = set(a) & set(b)
    report['order_differs'] = [n for n in a_order if n in common] != [n for n in b_order if n in common]

    a_stripped, a_signed = without_signing_block(a_data)
    b_stripped, b_signed = without_signing_block(b_data)
    report['signing_block'] = {'a': a_signed, 'b': b_signed}
    report['bytes_equal_without_signing_block'] = a_stripped == b_stripped
    report['a']['sha256_without_signing_block'] = sha256(a_stripped)
    report['b']['sha256_without_signing_block'] = sha256(b_stripped)

    differs = (report['only_in_a'] or report['only_in_b'] or report['content_differs']
               or report['compression_differs'] or report['stored_differs']
               or report['order_differs'])
    report['verdict'] = 'differs' if differs else 'identical apart from signatures'
    return report


def print_report(r):
    p = print
    for side in ('a', 'b'):
        s = r[side]
        p(f"{side}: {s['path']}")
        p(f"   {s['size']} bytes, {s['entries']} entries, sha256 {s['sha256']}")
        p(f"   sha256 without the APK Signing Block {s['sha256_without_signing_block']}"
          f"{'' if r['signing_block'][side] else ' (it has none)'}")
    p('')
    p('excluded as signature data:')
    for e in r['excluded']:
        p(f"   {e['name']}  ({e['why']}{', in ' + e['in'] if e.get('in') else ''})")
    p('   the APK Signing Block, if any')
    p('')
    for key, title in (('only_in_a', 'only in a'), ('only_in_b', 'only in b')):
        p(f"{title}: {len(r[key])}")
        for e in r[key]:
            p(f"   {e['name']}  {e['size']} bytes  sha256 {e['sha256']}")
    p(f"content differs: {len(r['content_differs'])}")
    for e in r['content_differs']:
        if isinstance(e['a'], dict) or isinstance(e['b'], dict):
            p(f"   {e['name']}")
            p(f"      a {e['a']['size']} bytes  sha256 {e['a']['sha256']}")
            p(f"      b {e['b']['size']} bytes  sha256 {e['b']['sha256']}")
        else:
            p(f"   {e['name']}")
            p(f"      a {json.dumps(e['a'])}")
            p(f"      b {json.dumps(e['b'])}")
    p(f"compression method differs: {len(r['compression_differs'])}")
    for e in r['compression_differs']:
        p(f"   {e['name']}  a {e['a']}  b {e['b']}")
    p(f"stored differently with the same content: {len(r['stored_differs'])}")
    for e in r['stored_differs']:
        p(f"   {e['name']}  ({', '.join(e['fields'])})")
    p(f"entry order differs: {'yes' if r['order_differs'] else 'no'}")
    p(f"byte for byte equal once the APK Signing Blocks are taken out: "
      f"{'yes' if r['bytes_equal_without_signing_block'] else 'no'}")
    p('')
    p(f"verdict: {r['verdict']}")


def strip(src, dst):
    with open(src, 'rb') as f:
        data = f.read()
    if jar_signature_entries(src):
        raise ValueError(f'{src} has JAR signature files, so taking the block out leaves it signed')
    out, had = without_signing_block(data)
    if not had:
        raise ValueError(f'{src} has no APK Signing Block')
    with open(dst, 'wb') as f:
        f.write(out)


def jar_signature_entries(path):
    return [n for n in zipfile.ZipFile(path).namelist() if SIG_FILE.match(n) or n == MANIFEST]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('a')
    ap.add_argument('b')
    ap.add_argument('--json', help='also write the report as JSON to this file')
    ap.add_argument('--strip', action='store_true',
                    help='instead of comparing, write a without its APK Signing Block to b')
    args = ap.parse_args()
    if args.strip:
        try:
            strip(args.a, args.b)
        except (OSError, ValueError, zipfile.BadZipFile) as e:
            print(f'error: {e}', file=sys.stderr)
            return 2
        return 0
    try:
        r = compare(args.a, args.b)
    except (OSError, ValueError, zipfile.BadZipFile) as e:
        print(f'error: {e}', file=sys.stderr)
        return 2
    print_report(r)
    if args.json:
        with open(args.json, 'w') as f:
            json.dump(r, f, indent=1)
    return 0 if r['verdict'] != 'differs' else 1


if __name__ == '__main__':
    sys.exit(main())
