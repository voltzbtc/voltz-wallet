#!/usr/bin/env python3
"""Tests for compare.py on synthetic APKs. Run with: python3 scripts/repro/test_compare.py

Each case builds a pair of ZIP files by hand, so that one field or byte range differs, and checks
the exit status compare.py gives for it: 0 only when the pair differs in signature data alone.
"""
import base64
import hashlib
import os
import struct
import subprocess
import sys
import tempfile
import unittest
import zlib

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import compare  # noqa: E402

COMPARE = os.path.join(HERE, 'compare.py')
TIME, DATE = 0x0821, 0x0221
MODE = 0o100644 << 16


def deflate(raw):
    c = zlib.compressobj(9, zlib.DEFLATED, -15)
    return c.compress(raw) + c.flush()


def entry(name, data, **kw):
    e = {'name': name, 'data': data, 'method': 8}
    e.update(kw)
    return e


def make_zip(entries, prefix=b'', gaps=None, sig_block=b'', comment=b'', local_order=None):
    """A ZIP with full control of every field and of the bytes between records."""
    gaps = gaps or {}
    byname = {e['name']: e for e in entries}
    out = bytearray(prefix)
    offsets, stored = {}, {}
    for name in local_order or [e['name'] for e in entries]:
        e = byname[name]
        raw = e['data']
        comp = raw if e['method'] == 0 else deflate(raw)
        stored[name] = (comp, zlib.crc32(raw), len(raw))
        nb = name.encode()
        extra = e.get('local_extra', b'')
        offsets[name] = len(out)
        out += struct.pack('<4sHHHHHIIIHH', b'PK\x03\x04', 20, 0, e['method'], TIME, DATE,
                           zlib.crc32(raw), len(comp), len(raw), len(nb), len(extra))
        out += nb + extra + comp + gaps.get(name, b'')
    out += sig_block
    cd_offset = len(out)
    for e in entries:
        comp, crc, size = stored[e['name']]
        nb = e['name'].encode()
        extra, ecomment = e.get('central_extra', b''), e.get('comment', b'')
        out += struct.pack('<4sHHHHHHIIIHHHHHII', b'PK\x01\x02', 0x0314, 20, 0, e['method'], TIME,
                           DATE, crc, len(comp), size, len(nb), len(extra), len(ecomment), 0,
                           e.get('internal', 0), e.get('external', MODE), offsets[e['name']])
        out += nb + extra + ecomment
    out += struct.pack('<4sHHHHIIH', b'PK\x05\x06', 0, 0, len(entries), len(entries),
                       len(out) - cd_offset, cd_offset, len(comment)) + comment
    return bytes(out)


def signing_block(payload=b'signature'):
    pairs = struct.pack('<QI', 4 + len(payload), 0x7109871a) + payload
    size = len(pairs) + 8 + 16
    return struct.pack('<Q', size) + pairs + struct.pack('<Q', size) + b'APK Sig Block 42'


def manifest(entries, extra_section_lines=b'', fake_names=()):
    out = b'Manifest-Version: 1.0\r\nCreated-By: test signer\r\n\r\n'
    for e in entries:
        digest = base64.b64encode(hashlib.sha256(e['data']).digest())
        out += b'Name: ' + e['name'].encode() + b'\r\nSHA-256-Digest: ' + digest + b'\r\n'
        out += extra_section_lines if e is entries[0] else b''
        out += b'\r\n'
    for name in fake_names:
        out += b'Name: ' + name + b'\r\nSHA-256-Digest: ' + base64.b64encode(b'x' * 32) + b'\r\n\r\n'
    return out


def jar_signed(entries, key=b'one', **manifest_kw):
    sf = b'Signature-Version: 1.0\r\nCreated-By: test signer\r\nSHA-256-Digest-Manifest: ' \
        + base64.b64encode(hashlib.sha256(key).digest()) + b'\r\n\r\n'
    rsa = b'\x30\x82' + key * 40
    return [entry('META-INF/MANIFEST.MF', manifest(entries, **manifest_kw)),
            entry('META-INF/CERT.SF', sf), entry('META-INF/CERT.RSA', rsa)] + entries


def base(**over):
    entries = [
        entry('AndroidManifest.xml', b'\x03\x00\x08\x00' + b'manifest' * 50),
        entry('classes.dex', b'dex\n035\x00' + bytes(range(256)) * 8),
        entry('resources.arsc', b'\x02\x00\x0c\x00' + b'table' * 100, method=0),
        entry('res/raw/notice.txt', b'hello\n' * 30),
    ]
    for name, fields in over.items():
        for e in entries:
            if e['name'] == name:
                e.update(fields)
    return entries


class Compare(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()

    def tearDown(self):
        self.dir.cleanup()

    def run_pair(self, a, b):
        pa, pb = os.path.join(self.dir.name, 'a.apk'), os.path.join(self.dir.name, 'b.apk')
        for path, data in ((pa, a), (pb, b)):
            with open(path, 'wb') as f:
                f.write(data)
        env = dict(os.environ, PATH='/nonexistent', AAPT2='', ANDROID_HOME='')
        p = subprocess.run([sys.executable, '-I', COMPARE, pa, pb], capture_output=True, text=True,
                           env=env)
        return p.returncode, p.stdout + p.stderr

    def assertExit(self, code, a, b):
        got, out = self.run_pair(a, b)
        self.assertEqual(got, code, out)
        return out

    # Pairs that differ in signature data alone: exit 0.

    def test_same_file(self):
        self.assertExit(0, make_zip(base()), make_zip(base()))

    def test_signing_block_on_one_side(self):
        self.assertExit(0, make_zip(base()), make_zip(base(), sig_block=signing_block()))

    def test_signing_blocks_that_differ(self):
        self.assertExit(0, make_zip(base(), sig_block=signing_block(b'key one')),
                        make_zip(base(), sig_block=signing_block(b'another, longer key')))

    def test_unsigned_against_jar_and_block_signed(self):
        out = self.assertExit(0, make_zip(base()),
                              make_zip(jar_signed(base()), sig_block=signing_block()))
        self.assertIn('META-INF/CERT.RSA in b', out)

    def test_jar_signatures_by_two_keys(self):
        self.assertExit(0, make_zip(jar_signed(base(), key=b'one')),
                        make_zip(jar_signed(base(), key=b'a much longer second key')))

    # Pairs that differ outside signature data: exit 1.

    def test_archive_comment(self):
        out = self.assertExit(1, make_zip(base()), make_zip(base(), comment=b'hidden'))
        self.assertIn('archive comment', out)

    def test_entry_comment(self):
        out = self.assertExit(1, make_zip(base()),
                              make_zip(base(**{'classes.dex': {'comment': b'hidden'}})))
        self.assertIn('central comment', out)

    def test_bytes_between_entries(self):
        out = self.assertExit(1, make_zip(base()), make_zip(base(), gaps={'classes.dex': b'x' * 30}))
        self.assertIn('bytes after classes.dex', out)

    def test_bytes_before_the_first_entry(self):
        self.assertExit(1, make_zip(base()), make_zip(base(), prefix=b'MZ' + b'\x00' * 62))

    def test_bytes_between_the_last_entry_and_the_signing_block(self):
        self.assertExit(1, make_zip(base(), sig_block=signing_block()),
                        make_zip(base(), gaps={'res/raw/notice.txt': b'\x00' * 8},
                                 sig_block=signing_block()))

    def test_manifest_attribute_beside_a_digest(self):
        out = self.assertExit(1, make_zip(jar_signed(base())),
                              make_zip(jar_signed(base(), extra_section_lines=b'X-Hidden: 1\r\n')))
        self.assertIn('X-Hidden', out)

    def test_manifest_attribute_on_one_side_only(self):
        self.assertExit(1, make_zip(base()),
                        make_zip(jar_signed(base(), extra_section_lines=b'X-Hidden: 1\r\n')))

    def test_manifest_digest_for_no_entry(self):
        self.assertExit(1, make_zip(jar_signed(base())),
                        make_zip(jar_signed(base(), fake_names=[b'payload'])))

    def test_manifest_main_section(self):
        signed = jar_signed(base())
        signed[0]['data'] = signed[0]['data'].replace(b'Created-By', b'X-Hidden: 1\r\nCreated-By', 1)
        self.assertExit(1, make_zip(base()), make_zip(signed))

    def test_manifest_digest_of_the_wrong_length(self):
        first = base64.b64encode(hashlib.sha256(base()[0]['data']).digest())
        payload = jar_signed(base())
        payload[0]['data'] = payload[0]['data'].replace(first, base64.b64encode(b'y' * 600), 1)
        self.assertExit(1, make_zip(jar_signed(base())), make_zip(payload))

    def test_two_manifest_digests_of_one_algorithm(self):
        twice = jar_signed(base(), extra_section_lines=b'SHA-256-Digest: '
                           + base64.b64encode(b'z' * 32) + b'\r\n')
        self.assertExit(1, make_zip(jar_signed(base())), make_zip(twice))

    def test_manifest_digests_of_two_algorithms_are_both_left_out(self):
        sha1 = b'SHA-1-Digest: ' + base64.b64encode(b'q' * 20) + b'\r\n'
        self.assertExit(0, make_zip(jar_signed(base())),
                        make_zip(jar_signed(base(), extra_section_lines=sha1)))

    def test_signer_pair_whose_sf_names_no_manifest_digest(self):
        pair = base() + [entry('META-INF/EVIL.SF', b'Signature-Version: 1.0\r\n\r\npayload'),
                         entry('META-INF/EVIL.RSA', b'\x30payload')]
        self.assertExit(1, make_zip(base()), make_zip(pair))

    def test_signer_pair_whose_manifest_digest_has_the_wrong_length(self):
        sf = b'Signature-Version: 1.0\r\nSHA-256-Digest-Manifest: ' + base64.b64encode(b'x' * 9) \
            + b'\r\n\r\n'
        pair = base() + [entry('META-INF/EVIL.SF', sf), entry('META-INF/EVIL.RSA', b'\x30payload')]
        self.assertExit(1, make_zip(base()), make_zip(pair))

    def test_entry_on_one_side_only_adds_no_gap_line(self):
        out = self.assertExit(1, make_zip(base()),
                              make_zip(base() + [entry('res/raw/extra.txt', b'extra\n')]))
        self.assertIn('only in b: 1', out)
        self.assertIn('other bytes of the ZIP differ: 0', out)

    def test_rsa_named_file_without_a_signature(self):
        out = self.assertExit(1, make_zip(base()),
                              make_zip(base() + [entry('META-INF/PAYLOAD.RSA', b'\x30payload')]))
        self.assertIn('only in b: 1', out)

    def test_sf_named_file_that_is_not_a_signature(self):
        signed = jar_signed(base())
        signed[1]['data'] = b'payload'
        self.assertExit(1, make_zip(base()), make_zip(signed, sig_block=signing_block()))

    def test_local_extra_field(self):
        self.assertExit(1, make_zip(base()),
                        make_zip(base(**{'resources.arsc': {'local_extra': b'\x00' * 4}})))

    def test_internal_attributes(self):
        self.assertExit(1, make_zip(base()), make_zip(base(**{'classes.dex': {'internal': 1}})))

    def test_local_order_with_the_same_central_directory(self):
        order = ['classes.dex', 'AndroidManifest.xml', 'resources.arsc', 'res/raw/notice.txt']
        out = self.assertExit(1, make_zip(base()), make_zip(base(), local_order=order))
        self.assertIn('entry order differs: local records', out)

    def test_content(self):
        self.assertExit(1, make_zip(base()),
                        make_zip(base(**{'res/raw/notice.txt': {'data': b'changed\n'}})))

    # Input that cannot be accounted for byte by byte: exit 2.

    def test_signing_block_sizes_that_disagree(self):
        block = bytearray(signing_block())
        block[0] ^= 1
        self.assertExit(2, make_zip(base()), make_zip(base(), sig_block=bytes(block)))

    def test_strip_gives_the_unsigned_file(self):
        unsigned = make_zip(base())
        pa = os.path.join(self.dir.name, 'signed.apk')
        pb = os.path.join(self.dir.name, 'stripped.apk')
        with open(pa, 'wb') as f:
            f.write(make_zip(base(), sig_block=signing_block()))
        subprocess.run([sys.executable, '-I', COMPARE, '--strip', pa, pb], check=True)
        with open(pb, 'rb') as f:
            self.assertEqual(f.read(), unsigned)


TREE = """N: android=http://schemas.android.com/apk/res/android (line=2)
  E: manifest (line=2)
    A: http://schemas.android.com/apk/res/android:versionCode(0x0101021b)=24
    E: application (line=51)
      A: http://schemas.android.com/apk/res/android:label(0x01010001)=@0x7f13001d
      E: meta-data (line=368)
        A: http://schemas.android.com/apk/res/android:name(0x01010003)="com.facebook.soloader.enabled" (Raw: "com.facebook.soloader.enabled")
        A: http://schemas.android.com/apk/res/android:value(0x01010024)=false
{stamp}      E: meta-data (line=0)
        A: http://schemas.android.com/apk/res/android:name(0x01010003)="com.android.vending.splits" (Raw: "com.android.vending.splits")
"""


def stamp(value='STAMP_TYPE_STANDALONE_APK', extra=''):
    lines = []
    for block in compare.PLAY_STAMP:
        lines.append('      ' + block[0])
        lines += ['        ' + line for line in block[1:]]
    text = '\n'.join(lines) + '\n'
    return text.replace('STAMP_TYPE_STANDALONE_APK', value) + extra


class PlayStamp(unittest.TestCase):
    def test_play_stamp_alone(self):
        self.assertEqual(compare.manifest_verdict(TREE.format(stamp=''), TREE.format(stamp=stamp())),
                         "differs only in Google Play's source stamp, in b")

    def test_stamp_with_another_value(self):
        self.assertEqual(compare.manifest_verdict(TREE.format(stamp=''),
                                                  TREE.format(stamp=stamp('STAMP_TYPE_OTHER'))),
                         "differs beyond Google Play's source stamp")

    def test_stamp_and_another_element(self):
        extra = '      E: meta-data (line=0)\n        A: http://schemas.android.com/apk/res/android:name(0x01010003)="x" (Raw: "x")\n'
        self.assertEqual(compare.manifest_verdict(TREE.format(stamp=''),
                                                  TREE.format(stamp=stamp(extra=extra))),
                         "differs beyond Google Play's source stamp")

    def test_stamp_with_an_attribute_more(self):
        extra = stamp().replace('(Raw: "com.android.stamp.type")\n',
                                '(Raw: "com.android.stamp.type")\n        A: x="1"\n')
        self.assertEqual(compare.manifest_verdict(TREE.format(stamp=''), TREE.format(stamp=extra)),
                         "differs beyond Google Play's source stamp")

    def test_same_tree(self):
        self.assertEqual(compare.manifest_verdict(TREE.format(stamp=''), TREE.format(stamp='')),
                         'the same on both sides')


if __name__ == '__main__':
    unittest.main()
