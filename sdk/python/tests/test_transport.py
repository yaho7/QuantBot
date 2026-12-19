import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import Mock

from quantbot_agent import Agent, ProtocolError, now_ms


class TransportTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "journal.sqlite"
        self.config = {
            "endpoint": "http://localhost:1",
            "token": "test",
        }
        self.client = self.open()

    def open(self):
        agent = Agent(self.config, [], self.path, capacity=2)
        agent.strategy_id = "s"
        agent.instance_id = "instance"
        agent.revision = 1
        self.addCleanup(agent.close)
        return agent

    def test_outage(self):
        agent = self.client
        agent._http = Mock(side_effect=ProtocolError("transport", True))
        agent.start()
        for i in range(1000):
            self.assertTrue(agent.metric("a", str(i)))
        self.assertTrue(agent.state("gate", False))
        self.assertFalse(agent.metric("b", "0"))
        self.assertEqual(agent._pending["reports", "a"]["value"], "999")
        agent.event("fills", "a", {})
        agent.event("fills", "b", {})
        with self.assertRaises(BufferError):
            agent.event("fills", "c", {})
        agent.close()
        restarted = self.open()
        self.assertEqual(
            restarted.db.execute("SELECT count(*) FROM events").fetchone()[0], 2
        )
        self.assertEqual(self.path.stat().st_mode & 0o777, 0o600)

    def test_lost_claim(self):
        agent = self.client
        handler = Mock()
        agent.handlers["close"] = handler
        agent._http = Mock(
            side_effect=[
                [self.poll()],
                ProtocolError("transport", True),
                ProtocolError("claim_reconciliation_required"),
            ]
        )
        with self.assertRaises(ProtocolError):
            agent._commands()
        agent._commands()
        self.assertEqual(
            agent._http.call_args_list[1].kwargs["key"],
            agent._http.call_args_list[2].kwargs["key"],
        )
        handler.assert_not_called()
        self.assertEqual(agent.unresolved(), ["one"])

    def poll(self):
        command = self.grant()
        del command["permit"]
        command["status"] = "pending"
        return command

    def grant(self):
        return {
            "id": "one",
            "strategyId": "s",
            "instanceId": "instance",
            "input": {"quantity": "1"},
            "bootId": self.client.boot,
            "revision": 1,
            "controlId": "close",
            "command": "close",
            "deadline": now_ms() + 5000,
            "status": "executing",
            "permit": "a" * 32,
        }

    def test_lost_receipt(self):
        agent = self.client
        handler = Mock(return_value={"status": "failed", "message": "local risk lock"})
        agent.handlers["close"] = handler
        agent._http = Mock(
            side_effect=[
                [self.poll()],
                self.grant(),
                ProtocolError("transport", True),
                {},
            ]
        )
        agent._commands()
        with self.assertRaises(ProtocolError):
            agent._commands()
        agent._commands()
        self.assertEqual(agent._http.call_args_list[-1], agent._http.call_args_list[-2])
        handler.assert_called_once()
        self.assertNotIn("permit", handler.call_args.args[0])

    def test_changed_grant_after_retry(self):
        agent = self.client
        handler = Mock()
        agent.handlers.update(close=handler, other=handler)
        for i, change in enumerate(
            [
                {"input": {"quantity": "100"}},
                {"controlId": "other"},
                {"command": "other"},
                {"instanceId": "peer"},
                {"bootId": "old"},
                {"revision": 2},
            ]
        ):
            key = str(i)
            agent._http = Mock(
                side_effect=[
                    [{**self.poll(), "id": key}],
                    ProtocolError("transport", True),
                    {**self.grant(), "id": key, **change},
                ]
            )
            with self.assertRaises(ProtocolError):
                agent._commands()
            agent._commands()
            self.assertIn(key, agent.unresolved())
            self.assertEqual(agent.last_error, "invalid_grant")
        handler.assert_not_called()

    def test_rejected_receipt_keeps_evidence_and_releases_poller(self):
        agent = self.client
        handler = Mock(return_value={"status": "succeeded"})
        agent.handlers["close"] = handler
        agent._http = Mock(
            side_effect=[
                [self.poll()],
                self.grant(),
                ProtocolError("receipt_conflict"),
                [self.poll()],
            ]
        )
        for _ in range(3):
            agent._commands()
        self.assertEqual(agent.unresolved(), ["one"])
        body = agent.db.execute("SELECT receipt FROM commands").fetchone()[0]
        self.assertNotIn("permit", body)
        self.assertIn("succeeded", body)
        self.assertEqual(agent._http.call_args.args[0], "GET")
        handler.assert_called_once()

    def test_expiry_and_restart(self):
        agent = self.client
        handler = Mock()
        agent.handlers["close"] = handler
        agent._http = Mock(
            side_effect=[
                [self.poll()],
                {**self.grant(), "deadline": 1},
            ]
        )
        agent._commands()
        handler.assert_not_called()
        agent.close()
        restarted = self.open()
        self.assertEqual(restarted.unresolved(), ["one"])
        evidence = restarted.db.execute("SELECT receipt FROM commands").fetchone()[0]
        self.assertIn("failed", evidence)
        self.assertNotIn("permit", evidence)

    def test_mode_and_refresh(self):
        agent = self.client
        s = {
            "session": "123",
            "instanceId": "instance",
            "mode": "live",
            "strategyId": "s",
            "revision": 1,
            "expiresAt": time.time() + 300,
        }
        agent._http = Mock(return_value=s)
        with self.assertRaises(ProtocolError):
            agent._connect()
        agent._http = Mock(
            side_effect=[
                {**s, "mode": "paper"},
                {"revision": 1, "resourceRevisions": {"positions": 7}},
                {**s, "mode": "paper", "session": "456"},
            ]
        )
        agent._connect()
        agent._connect()
        self.assertEqual(agent.session, "456")
        self.assertEqual(agent.resources["positions"], 7)

    def test_connect_does_not_bind_strategy_id(self):
        with tempfile.TemporaryDirectory() as tmp:
            journal = Path(tmp) / "shared.sqlite"
            first = Agent(
                {"endpoint": "http://localhost:1", "token": "t1", "strategy_id": "stale"},
                [],
                journal,
            )
            self.addCleanup(first.close)
            first._http = Mock(
                side_effect=[
                    {
                        "session": "s1",
                        "instanceId": "i1",
                        "mode": "paper",
                        "strategyId": "strat-a",
                        "revision": 1,
                        "expiresAt": time.time() + 300,
                    },
                    {"revision": 1, "resourceRevisions": {}},
                ]
            )
            first._connect()
            self.assertEqual(first.strategy_id, "strat-a")
            first.close()

            second = Agent(
                {"endpoint": "http://localhost:1", "token": "t2"},
                [],
                journal,
            )
            self.addCleanup(second.close)
            second._http = Mock(
                side_effect=[
                    {
                        "session": "s2",
                        "instanceId": "i2",
                        "mode": "paper",
                        "strategyId": "strat-b",
                        "revision": 1,
                        "expiresAt": time.time() + 300,
                    },
                    {"revision": 1, "resourceRevisions": {}},
                ]
            )
            second._connect()
            self.assertEqual(second.strategy_id, "strat-b")

    def test_patch_order(self):
        agent = self.client
        self.assertTrue(agent.snapshot("positions", []))
        self.assertFalse(agent.patch("positions", delete=["old"]))
        agent._http = Mock(
            side_effect=[
                {"resourceRevision": 4},
                ProtocolError("transport", True),
                {"resourceRevision": 5},
            ]
        )
        agent._flush()
        self.assertTrue(agent.patch("positions", delete=["old"]))
        with self.assertRaises(ProtocolError):
            agent._flush()
        agent._flush()
        self.assertEqual(agent._http.call_args_list[-1], agent._http.call_args_list[-2])
        self.assertEqual(agent.resources["positions"], 5)
