"""Local synthetic encryption/decryption and rejection tests. No real Lab build."""
import hashlib
import importlib.util
import json
import subprocess
import tarfile
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location('seal', Path(__file__).with_name('connected-retained-lab-seal.py'))
seal = importlib.util.module_from_spec(spec)
spec.loader.exec_module(seal)


class SealTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory(prefix='swolecat-seal-test-')
        cls.root = Path(cls.temp.name)
        cls.home = cls.root / 'recipient'
        cls.home.mkdir(mode=0o700)
        subprocess.run(['/usr/bin/gpg', '--no-options', '--homedir', str(cls.home), '--batch', '--pinentry-mode', 'loopback',
                        '--passphrase', '', '--quick-generate-key', 'Synthetic Lab Fixture', 'rsa2048', 'encr', '1d'],
                       check=True, capture_output=True, timeout=60)
        rows = seal.gpg(cls.home, '--with-colons', '--fingerprint', '--list-keys').decode('ascii').splitlines()
        cls.fingerprint = next(row.split(':')[9] for row in rows if row.startswith('fpr:'))
        cls.public = seal.gpg(cls.home, '--armor', '--export', cls.fingerprint)
        cls.pin = hashlib.sha256(cls.public).hexdigest()

    @classmethod
    def tearDownClass(cls):
        subprocess.run(['gpgconf', '--homedir', str(cls.home), '--kill', 'gpg-agent'], capture_output=True)
        cls.temp.cleanup()

    def setUp(self):
        self.case = tempfile.TemporaryDirectory(dir=self.root)
        self.folder = Path(self.case.name) / 'retained'
        self.folder.mkdir()
        self.apk = b'synthetic APK fixture'
        (self.folder / seal.APK).write_bytes(self.apk)
        data = {'applicationId': 'com.jlingenfelter.swolecat.connectedlab', 'signedApkBytes': len(self.apk),
                'signedApkSha256': hashlib.sha256(self.apk).hexdigest()}
        data.update(dict.fromkeys(('stageCleanupVerified', 'artifactRetained', 'strictMavenVerified', 'v2Verified',
                                   'v3Verified', 'alignmentVerified', 'contentVerified', 'ephemeralKey'), True))
        data.update(dict.fromkeys(('keyExported', 'deviceApproved', 'releaseApproved'), False))
        self.report = json.dumps(data).encode()
        (self.folder / seal.REPORT).write_bytes(self.report)
        self.destination = Path(self.case.name) / 'SwoleCat-Connected-Lab.tar.gpg'

    def tearDown(self):
        self.case.cleanup()

    def run_seal(self, **changes):
        args = dict(folder=self.folder, public_key=self.public, fingerprint=self.fingerprint,
                    key_sha256=self.pin, destination=self.destination)
        args.update(changes)
        return seal.seal_retained_artifact(**args)

    def test_encrypt_decrypt_exact_files(self):
        info = self.run_seal()
        self.assertEqual(info['ciphertextSha256'], hashlib.sha256(self.destination.read_bytes()).hexdigest())
        self.assertFalse(info['deviceApproved'])
        plain = Path(self.case.name) / 'decrypted.tar'
        seal.gpg(self.home, '--output', str(plain), '--decrypt', str(self.destination))
        with tarfile.open(plain) as tar:
            self.assertEqual(tar.getnames(), [seal.APK, seal.REPORT])
            self.assertEqual(tar.extractfile(seal.APK).read(), self.apk)
            self.assertEqual(tar.extractfile(seal.REPORT).read(), self.report)

    def test_wrong_fingerprint(self):
        with self.assertRaisesRegex(ValueError, 'fingerprint differs'):
            self.run_seal(fingerprint='0'*40)
        self.assertFalse(self.destination.exists())

    def test_wrong_key_digest(self):
        with self.assertRaisesRegex(ValueError, 'Recipient pin differs'):
            self.run_seal(key_sha256='0'*64)
        self.assertFalse(self.destination.exists())

    def test_private_key_header_rejected(self):
        fake = b'-----BEGIN PGP PRIVATE KEY BLOCK-----\nfixture\n-----END PGP PRIVATE KEY BLOCK-----\n'
        with self.assertRaisesRegex(ValueError, 'armored public key'):
            self.run_seal(public_key=fake, key_sha256=hashlib.sha256(fake).hexdigest())
        self.assertFalse(self.destination.exists())

    def test_modified_apk(self):
        (self.folder / seal.APK).write_bytes(b'changed')
        with self.assertRaisesRegex(ValueError, 'digest or identity differs'):
            self.run_seal()
        self.assertFalse(self.destination.exists())

    def test_extra_file_rejected(self):
        (self.folder / 'synthetic.p12').write_bytes(b'fixture')
        with self.assertRaisesRegex(ValueError, 'file set'):
            self.run_seal()
        self.assertFalse(self.destination.exists())

    def test_existing_destination_preserved(self):
        self.destination.write_bytes(b'existing')
        with self.assertRaisesRegex(ValueError, 'destination exists'):
            self.run_seal()
        self.assertEqual(self.destination.read_bytes(), b'existing')

    def test_unapproved_report_rejected(self):
        data = json.loads(self.report)
        data['stageCleanupVerified'] = False
        (self.folder / seal.REPORT).write_text(json.dumps(data))
        with self.assertRaisesRegex(ValueError, 'evidence differs'):
            self.run_seal()
        self.assertFalse(self.destination.exists())


if __name__ == '__main__':
    unittest.main()
