"""The Google Cloud billing shut-off (deploy/gcp/billing-shutoff/main.py) reads budget alerts as Google sends them."""

import base64
import importlib.util
import json
import sys
import types
from pathlib import Path

import pytest

MAIN = Path(__file__).parents[2] / "deploy/gcp/billing-shutoff/main.py"


@pytest.fixture(scope="module")
def shutoff(monkeypatch_module):
    # The function framework is only installed in Cloud Functions; its decorator passes the function through.
    framework = types.ModuleType("functions_framework")
    framework.cloud_event = lambda fn: fn
    monkeypatch_module.setitem(sys.modules, "functions_framework", framework)
    spec = importlib.util.spec_from_file_location("billing_shutoff", MAIN)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture(scope="module")
def monkeypatch_module():
    with pytest.MonkeyPatch.context() as mp:
        yield mp


def budget_alert(cost: float) -> str:
    # The fields of a budget notification (cloud.google.com/billing/docs/how-to/budgets-programmatic-notifications).
    body = {
        "budgetDisplayName": "example-project shut-off",
        "costAmount": cost,
        "costIntervalStart": "2026-12-01T08:00:00Z",
        "budgetAmount": 1.0,
        "budgetAmountType": "SPECIFIED_AMOUNT",
        "currencyCode": "USD",
    }
    return base64.b64encode(json.dumps(body).encode()).decode()


def test_free_usage_keeps_billing_on(shutoff):
    assert shutoff.cost_to_stop_at(budget_alert(0.0), 0.01) is None


def test_a_cent_of_real_cost_stops_billing(shutoff):
    assert shutoff.cost_to_stop_at(budget_alert(0.01), 0.01) == 0.01
    assert shutoff.cost_to_stop_at(budget_alert(3.2), 0.01) == 3.2


def test_alert_without_a_cost_is_an_error(shutoff):
    body = base64.b64encode(json.dumps({"budgetDisplayName": "x"}).encode()).decode()
    with pytest.raises(KeyError):
        shutoff.cost_to_stop_at(body, 0.01)
