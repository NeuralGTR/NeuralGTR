"""Turns off billing on a Google Cloud project once its budget reports any real cost.

Google Cloud budgets only send alerts; nothing stops spending at a limit. This function is Google's documented
workaround (docs/operations/hosting.md#google-cloud-billing-shut-off): the budget publishes its status to a Pub/Sub
topic several times a day, and when the month's cost after credits (the free tier and trial credits count as
credits) reaches `MAX_COST`, the function unlinks the project's billing account. Everything in the project stops,
so nothing more can be charged; linking the billing account again turns it back on.
"""

import base64
import json
import os

import functions_framework


def cost_to_stop_at(message_data: str, max_cost: float) -> float | None:
    """The budget's cost if it has reached `max_cost`, else None. `message_data` is the Pub/Sub data (base64 JSON)."""
    notification = json.loads(base64.b64decode(message_data))
    cost = float(notification["costAmount"])
    return cost if cost >= max_cost else None


@functions_framework.cloud_event
def stop_billing(cloud_event) -> None:
    project = os.environ["TARGET_PROJECT"]
    max_cost = float(os.environ.get("MAX_COST", "0.01"))
    cost = cost_to_stop_at(cloud_event.data["message"]["data"], max_cost)
    if cost is None:
        print(f"Cost is below {max_cost}; billing stays on for {project}.")
        return

    from google.cloud import billing_v1

    client = billing_v1.CloudBillingClient()
    name = f"projects/{project}"
    if not client.get_project_billing_info(name=name).billing_enabled:
        print(f"Billing is already off for {project}.")
        return
    client.update_project_billing_info(
        name=name, project_billing_info=billing_v1.ProjectBillingInfo(billing_account_name="")
    )
    print(f"Cost {cost} reached {max_cost}: billing turned off for {project}.")
