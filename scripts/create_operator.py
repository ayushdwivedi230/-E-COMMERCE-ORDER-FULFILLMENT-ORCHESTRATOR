"""Provision an operator from a trusted deployment terminal."""

import argparse
import getpass
import uuid

from pydantic import ValidationError
from sqlalchemy.exc import IntegrityError


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--email", required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--role", required=True, choices=("admin", "fraud_auditor"))
    args = parser.parse_args()

    from backend.app.api.auth import RegisterRequest
    from backend.app.config import settings
    from backend.app.database import SessionLocal
    from backend.app.models.user import User
    from backend.app.security.auth import hash_password

    settings.validate_production_secrets()

    password = getpass.getpass("Operator password: ")
    if password != getpass.getpass("Confirm password: "):
        parser.exit(1, "Passwords did not match.\n")
    try:
        account = RegisterRequest(email=args.email, full_name=args.name, password=password)
    except ValidationError as exc:
        fields = ", ".join(str(error["loc"][0]) for error in exc.errors())
        parser.exit(1, f"Invalid account fields ({fields}). Passwords must contain 15–128 characters.\n")
    with SessionLocal() as db:
        user = User(
            id=f"USER-{uuid.uuid4().hex.upper()}",
            email=account.email,
            full_name=account.full_name,
            role=args.role,
            hashed_password=hash_password(account.password),
        )
        db.add(user)
        try:
            db.commit()
        except IntegrityError:
            parser.exit(1, "Operator account could not be created. Check for an existing account.\n")
        print(f"Created {user.role} account {user.id}.")


if __name__ == "__main__":
    main()
