#!/usr/bin/env python3
"""Writes the two build inputs the repository does not carry, taken from a published APK.

Usage: extract-inputs.py [--aapt2 PATH] [--key-name NAME] [--lnurl-domain DOMAIN] <apk> <out-dir>

A release build compiles both into the APK, so whoever holds the APK holds them:
  - .env, which react-native-dotenv inlines into the JavaScript bundle. The bundle is Hermes
    bytecode, and hbc-strings.py reads its string table. The Breez API key is the one entry that is
    a base64 DER structure; the LNURL domain is the domain of the app's lightning addresses and is
    only checked to be an entry of the table. SPARK_READER_PUBKEY, the reader key of the notice for
    Spark payments, is the one entry that is a compressed public key in lower-case hex, and is
    written only when the bundle holds one, since a release from before the notice was built without
    it and an unset key compiles differently from a set one.
  - android/app/google-services.json, which the google-services Gradle plugin turns into string
    resources. aapt2 reads them back from resources.arsc, and the file is rebuilt with the fields
    the plugin reads, in the layout of android/app/google-services.example.json.

The two files go to <out-dir> with mode 0600 and nothing of either is printed. Which .env keys a
release was built with is in docs/reproducible-build.md; a wrong shape, a wrong value or a field
the plugin reads that this file leaves out shows up as a differing assets/index.android.bundle or
resources.arsc when the rebuild is compared.
"""
import argparse
import base64
import importlib.util
import json
import os
import re
import subprocess
import sys
import zipfile

# Loading hbc-strings.py would otherwise leave a __pycache__ next to the scripts.
sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
BASE64_DER = re.compile(r'^MI[A-Za-z0-9+/]{60,}={0,2}$')
# The shape the release workflow lets into .env, matched whole, since $ also matches before a final
# newline.
READER_KEY = re.compile(r'0[23][0-9a-f]{64}')
FIREBASE = ('gcm_defaultSenderId', 'google_api_key', 'google_app_id', 'google_crash_reporting_api_key',
            'google_storage_bucket', 'project_id', 'default_web_client_id', 'firebase_database_url',
            'ga_trackingId')


def hbc_strings(bundle):
    spec = importlib.util.spec_from_file_location('hbc_strings', os.path.join(HERE, 'hbc-strings.py'))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.strings(bundle)


def env_values(apk, key_name, domain):
    bundle = zipfile.ZipFile(apk).read('assets/index.android.bundle')
    table = hbc_strings(bundle)
    keys = []
    for s in table:
        if BASE64_DER.match(s):
            try:
                if base64.b64decode(s, validate=True)[:1] == b'\x30':
                    keys.append(s)
            except ValueError:
                pass
    if len(keys) != 1:
        raise SystemExit(f'expected one base64 DER string in the bundle, found {len(keys)}')
    if domain not in table:
        raise SystemExit('the LNURL domain is not an entry of the bundle\'s string table')
    env = {key_name: keys[0], 'BREEZ_LNURL_DOMAIN': domain}
    # The release bundles before the notice hold no entry of this shape (0 of 90121 in 1.0.13), so a
    # second one is something other than the reader, and no rule here could tell which is which.
    readers = [s for s in table if READER_KEY.fullmatch(s)]
    if len(readers) > 1:
        raise SystemExit(f'expected at most one compressed public key in the bundle, found {len(readers)}')
    if readers:
        env['SPARK_READER_PUBKEY'] = readers[0]
    return env


def firebase_values(apk, aapt2):
    out = subprocess.run([aapt2, 'dump', 'resources', apk], check=True, capture_output=True,
                         text=True).stdout
    values = {}
    lines = out.split('\n')
    for i, line in enumerate(lines):
        m = re.match(r'^\s+resource 0x[0-9a-f]+ string/(\S+)$', line)
        if m and m.group(1) in FIREBASE:
            v = re.match(r'^\s+\(\) "(.*)"$', lines[i + 1])
            if not v:
                raise SystemExit(f'string/{m.group(1)} has no single default value')
            values[m.group(1)] = v.group(1)
    for need in ('gcm_defaultSenderId', 'google_api_key', 'google_app_id', 'project_id',
                 'google_storage_bucket'):
        if need not in values:
            raise SystemExit(f'string/{need} is not in the APK')
    if values.get('google_crash_reporting_api_key', values['google_api_key']) != values['google_api_key']:
        raise SystemExit('google_crash_reporting_api_key differs from google_api_key')
    return values


def google_services(v, package):
    project = {'project_number': v['gcm_defaultSenderId'], 'project_id': v['project_id']}
    if 'firebase_database_url' in v:
        project['firebase_url'] = v['firebase_database_url']
    project['storage_bucket'] = v['google_storage_bucket']
    oauth = []
    if 'default_web_client_id' in v:
        oauth.append({'client_id': v['default_web_client_id'], 'client_type': 3})
    services = {'appinvite_service': {'other_platform_oauth_client': []}}
    if 'ga_trackingId' in v:
        raise SystemExit('ga_trackingId is in the APK, and this script does not rebuild analytics')
    return {
        'project_info': project,
        'client': [{
            'client_info': {
                'mobilesdk_app_id': v['google_app_id'],
                'android_client_info': {'package_name': package},
            },
            'oauth_client': oauth,
            'api_key': [{'current_key': v['google_api_key']}],
            'services': services,
        }],
        'configuration_version': '1',
    }


def write_private(path, text):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w') as f:
        f.write(text)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('apk')
    ap.add_argument('out_dir')
    ap.add_argument('--aapt2', default='aapt2')
    ap.add_argument('--key-name', default='BREEZ_API_KEY',
                    help='the .env key the release set its Breez API key under')
    ap.add_argument('--lnurl-domain', default='usevoltz.app',
                    help='the domain of the lightning addresses the release gives')
    ap.add_argument('--package', default='app.usevoltz')
    args = ap.parse_args()
    env = env_values(args.apk, args.key_name, args.lnurl_domain)
    fb = firebase_values(args.apk, args.aapt2)
    os.makedirs(args.out_dir, exist_ok=True)
    write_private(os.path.join(args.out_dir, 'env'), ''.join(f'{k}={v}\n' for k, v in env.items()))
    write_private(os.path.join(args.out_dir, 'google-services.json'),
                  json.dumps(google_services(fb, args.package), indent=2) + '\n')
    print(f"wrote env ({', '.join(env)}) and google-services.json ({', '.join(sorted(fb))}) "
          f'to {args.out_dir}')


if __name__ == '__main__':
    main()
