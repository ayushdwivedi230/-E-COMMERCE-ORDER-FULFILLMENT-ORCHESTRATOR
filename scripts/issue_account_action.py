"""Issue a short-lived link after a trusted operator verifies the recipient."""

import argparse
from urllib.parse import urlencode, urlsplit


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("customer_invite", "password_reset"))
    parser.add_argument("--subject-id", required=True, help="Existing customer ID or user ID, respectively")
    parser.add_argument("--verified-email", required=True, help="The intended recipient's independently verified email")
    parser.add_argument("--frontend-origin", required=True, help="HTTPS origin on the deployment CORS allowlist")
    args = parser.parse_args()

    from backend.app.config import settings
    from backend.app.database import SessionLocal
    from backend.app.security.account_actions import issue_account_action

    settings.validate_production_secrets()
    origin = args.frontend_origin.rstrip("/")
    if origin not in settings.cors_origin_list or urlsplit(origin).scheme != "https":
        parser.exit(1, "Choose an HTTPS frontend origin configured for this deployment.\n")
    with SessionLocal() as db:
        try:
            token = issue_account_action(db, args.action, args.subject_id, args.verified_email)
        except ValueError as exc:
            parser.exit(1, f"{exc}\n")
    fragment = urlencode({"action": args.action, "token": token})
    print(f"{origin}/#account-action?{fragment}")


if __name__ == "__main__":
    main()
