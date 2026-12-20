"""Regression coverage for the asynchronous signed postboot readback."""
import base64
import unittest
from concurrent.futures import Future
from types import SimpleNamespace
from unittest.mock import Mock

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from command_gate import Blocked
from fresh_signed_pipeline import WITNESS, signed
from independent_witness import PostbootReadback


class Deferred:
    def __init__(self):
        self.queue = []

    def submit(self, fn):
        future = Future()
        self.queue.append((future, fn))
        return future

    def finish(self):
        future, fn = self.queue.pop(0)
        future.set_result(fn())


class PostbootReadbackTest(unittest.TestCase):
    def setUp(self):
        self.key = Ed25519PrivateKey.generate()
        self.now = 100
        self.request = dict(op="phase_status", scope="test", phase="reboot")
        self.bound = SimpleNamespace(
            digest="test", keys={"witness": self.key.public_key()}, expires=200,
            scope=SimpleNamespace(admission=SimpleNamespace(expires=200)))
        self.executor = Deferred()
        self.source = Mock()
        witness = SimpleNamespace(b=self.bound, clock=lambda: self.now, dispatch=self.source)
        self.reader = PostbootReadback(witness, self.executor)

    def receipt(self, key=None, **changes):
        body = dict(step="reboot", status="postboot_verified", at=self.now)
        body.update(changes)
        raw = signed(key or self.key, WITNESS, body)
        return dict(status="witness", b64=base64.b64encode(raw).decode("ascii"))

    def poll(self):
        return self.reader.dispatch(self.request)

    def test_slow_read_is_shared_and_never_retimestamped(self):
        original = self.source.return_value = self.receipt()
        for _ in range(10):
            self.assertEqual(self.poll(), {"status": "pending"})
        self.assertEqual(len(self.executor.queue), 1)
        self.source.assert_not_called()
        self.executor.finish()
        self.source.assert_called_once_with(self.request)
        for age in (0, 3, 4, 8, 20):
            self.now = 100 + age
            self.assertEqual(self.poll(), original)
            self.assertEqual(len(self.executor.queue), int(age >= 4))
        self.now = 121
        self.assertEqual(self.poll(), {"status": "pending"})
        self.assertEqual(len(self.executor.queue), 1)
        self.executor.finish()
        self.assertEqual(self.poll(), {"status": "pending"})

    def test_failed_refresh_drops_old_receipt_and_retries(self):
        self.source.return_value = self.receipt()
        self.poll()
        self.executor.finish()
        self.now += 4
        self.assertEqual(self.poll()["status"], "witness")
        self.source.side_effect = TimeoutError()
        self.executor.finish()
        self.assertEqual(self.poll(), {"status": "pending"})
        self.source.side_effect = None
        self.source.return_value = self.receipt()
        self.executor.finish()
        self.assertEqual(self.poll(), self.source.return_value)

    def test_invalid_or_unconfirmed_receipts_stay_pending(self):
        self.poll()
        for reply in (
            self.receipt(Ed25519PrivateKey.generate()), self.receipt(at=True),
            self.receipt(step="preboot"), self.receipt(status="pending"),
            self.receipt(at=101), self.receipt(at=79), {"status": "pending"},
            {"status": "witness", "b64": "!"}, {"status": "witness"},
        ):
            with self.subTest(reply_type=reply["status"]):
                self.source.return_value = reply
                self.executor.finish()
                self.assertEqual(self.poll(), {"status": "pending"})

    def test_expired_authority_blocks_even_cached_results(self):
        self.source.return_value = self.receipt()
        self.poll()
        self.executor.finish()
        self.assertEqual(self.poll(), self.source.return_value)
        for owner in (self.bound, self.bound.scope.admission):
            owner.expires = self.now
            with self.assertRaises(Blocked):
                self.poll()
            owner.expires = 200

    def test_other_scope_phase_or_operation_cannot_reuse_cache(self):
        self.source.return_value = self.receipt()
        self.poll()
        self.executor.finish()
        self.assertEqual(self.poll(), self.source.return_value)
        self.source.side_effect = Blocked("wrong_request")
        for change in (dict(scope="other"), dict(phase="plan"), dict(op="other"), dict(extra=True)):
            request = dict(self.request, **change)
            with self.assertRaises(Blocked):
                self.reader.dispatch(request)
            self.source.assert_called_with(request)
        self.assertFalse(self.executor.queue)
