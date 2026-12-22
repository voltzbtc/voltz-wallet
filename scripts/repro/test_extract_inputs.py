#!/usr/bin/env python3
"""Tests for the .env half of extract-inputs.py. Run with: python3 scripts/repro/test_extract_inputs.py

Each case writes a Hermes bytecode file by hand, with the string table the case needs, into a ZIP
laid out as an APK, and checks which .env values extract-inputs.py takes back from it.
"""
import importlib.util
import os
import struct
import sys
import tempfile
import unittest
import zipfile

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, os.path.join(HERE, file))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


hbc = load('hbc_strings', 'hbc-strings.py')
extract = load('extract_inputs', 'extract-inputs.py')

# A base64 DER shape only; it decodes to a SEQUENCE header and nothing else.
BREEZ = 'MI' + 'A' * 62
DOMAIN = 'usevoltz.app'
READER = '02' + 'ab' * 32
OTHER = '03' + '0123456789abcdef' * 4


def hermes(strings):
    """A version 98 bytecode file with no functions whose string table holds these entries."""
    storage = b''.join(s.encode('latin-1') for s in strings)
    table, offset = b'', 0
    for s in strings:
        table += struct.pack('<I', (len(s) << 24) | (offset << 1))
        offset += len(s)
    size = 128 + len(table) + len(storage)
    header = struct.pack('<QI', hbc.MAGIC, 98) + bytes(20)
    header += struct.pack('<8I', size, 0, 0, 0, 0, len(strings), 0, len(storage))
    return header.ljust(128, b'\0') + table + storage


class EnvValues(unittest.TestCase):
    def extract(self, strings):
        with tempfile.TemporaryDirectory() as d:
            apk = os.path.join(d, 'app.apk')
            with zipfile.ZipFile(apk, 'w') as z:
                z.writestr('assets/index.android.bundle', hermes(strings))
            return extract.env_values(apk, 'BREEZ_API_KEY', DOMAIN)

    def test_the_table_reads_back(self):
        self.assertEqual(hbc.strings(hermes(['a', BREEZ, DOMAIN])), ['a', BREEZ, DOMAIN])

    def test_no_reader_writes_what_a_release_before_the_notice_was_built_with(self):
        self.assertEqual(self.extract(['a', BREEZ, DOMAIN]),
                         {'BREEZ_API_KEY': BREEZ, 'BREEZ_LNURL_DOMAIN': DOMAIN})

    def test_one_reader_is_written_back(self):
        self.assertEqual(self.extract([BREEZ, READER, DOMAIN]),
                         {'BREEZ_API_KEY': BREEZ, 'BREEZ_LNURL_DOMAIN': DOMAIN,
                          'SPARK_READER_PUBKEY': READER})

    def test_two_readers_are_refused(self):
        with self.assertRaises(SystemExit) as e:
            self.extract([BREEZ, READER, OTHER, DOMAIN])
        self.assertIn('found 2', str(e.exception))

    def test_entries_of_another_shape_are_not_a_reader(self):
        near = [READER.upper(), '04' + READER[2:], READER[:-1], READER + 'a', READER + '\n',
                ' ' + READER, 'x' + READER]
        self.assertNotIn('SPARK_READER_PUBKEY', self.extract([BREEZ, DOMAIN] + near))

    def test_a_reader_beside_entries_of_another_shape_is_still_the_one(self):
        env = self.extract([BREEZ, READER.upper(), READER + '\n', READER, DOMAIN])
        self.assertEqual(env['SPARK_READER_PUBKEY'], READER)


if __name__ == '__main__':
    unittest.main()
