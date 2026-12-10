import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from mt5_bridge.errors import BridgeError
from mt5_bridge.guarded_gateway import GuardedMt5Gateway
from mt5_bridge.ledger import IdempotencyLedger
from mt5_bridge.models import CloseRequest, ModifyRequest, OrderRequest
from mt5_bridge.mt5_gateway import Mt5Gateway
from test_gateway import FakeMt5, settings


class CommandIdempotencyFailureBoundaryTests(unittest.TestCase):
    """close/modify must not be resent after order_send was attempted."""

    gateway_class = Mt5Gateway

    def setUp(self):
        # Windows can briefly keep a just-closed SQLite file pending delete
        # (WinError 145 on rmdir); cleanup must not turn a passing test red.
        self.directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.path = Path(self.directory.name) / "ledger.sqlite3"
        self.ledger = IdempotencyLedger(self.path)
        self.fake = FakeMt5()
        self.gateway = self.gateway_class(settings(self.path), self.ledger, self.fake)
        self.assertTrue(self.gateway.start())
        opened = self.gateway.place_order(OrderRequest(
            symbol="XAUUSD", side="BUY", orderType="MARKET", timeInForce="IOC",
            volume=0.03, requestedPrice=2400, stopLoss=2395, takeProfit=0,
            deviationPoints=50, magicNumber=260806, comment="cmd-idem",
            clientOrderId="cmd-idem-open", idempotencyKey="cmd-idem-open",
        ))
        self.assertTrue(opened["accepted"])
        self.ticket = str(self.fake.position.ticket)
        self.sends_after_open = self.fake.send_calls

    def tearDown(self):
        self.ledger.close()
        self.directory.cleanup()

    def _lose_response_once(self):
        original = self.fake.order_send

        def lost_response(payload):
            original(payload)
            raise OSError("simulated IPC response loss")

        return patch.object(self.fake, "order_send", side_effect=lost_response)

    def _assert_retry_blocked(self, call):
        with self.assertRaises(BridgeError) as error:
            call()
        self.assertEqual(error.exception.code, "IDEMPOTENCY_IN_PROGRESS")
        self.assertEqual(self.fake.send_calls, self.sends_after_open + 1)

    def test_close_is_not_resent_after_lost_response(self):
        request = CloseRequest(volume=0.01, commandId="close-1")
        with self._lose_response_once():
            with self.assertRaises(OSError):
                self.gateway.close_position(self.ticket, request)
        self._assert_retry_blocked(lambda: self.gateway.close_position(self.ticket, request))

    def test_modify_is_not_resent_after_lost_response(self):
        request = ModifyRequest(stopLoss=2398, commandId="modify-1")
        with self._lose_response_once():
            with self.assertRaises(OSError):
                self.gateway.modify_position(self.ticket, request)
        self._assert_retry_blocked(lambda: self.gateway.modify_position(self.ticket, request))

    def test_failure_before_send_still_allows_retry(self):
        request = CloseRequest(volume=0.01, commandId="close-2")
        with patch.object(self.fake, "symbol_info_tick", return_value=None):
            with self.assertRaises(BridgeError):
                self.gateway.close_position(self.ticket, request)
        response = self.gateway.close_position(self.ticket, request)
        self.assertTrue(response["success"])
        self.assertEqual(self.fake.send_calls, self.sends_after_open + 1)


class GuardedCommandIdempotencyFailureBoundaryTests(CommandIdempotencyFailureBoundaryTests):
    gateway_class = GuardedMt5Gateway


if __name__ == "__main__":
    unittest.main()
