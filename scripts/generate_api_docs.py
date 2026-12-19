"""Generate docs/API.md directly from the FastAPI OpenAPI schema."""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from backend.app.main import app


def generate_markdown() -> str:
    spec = app.openapi()
    lines: list[str] = [
        f"# {spec.get('info', {}).get('title', 'OrderFlow API')} — OpenAPI Reference",
        "",
        f"> **OpenAPI Version:** `{spec.get('openapi', '3.1.0')}` | **API Version:** `{spec.get('info', {}).get('version', '3.0.0')}`  ",
        "> Auto-generated directly from `backend.app.main:app.openapi()` via `python scripts/generate_api_docs.py`.",
        "",
        "## Authentication",
        "",
        "Protected routes require a Bearer JWT access token obtained from `POST /api/auth/login` or `POST /api/auth/register`.",
        "Mutating order submission routes (`POST /api/orders`, `POST /api/orders/process`) additionally require a non-empty `Idempotency-Key` header.",
        "",
        "## Endpoints Summary",
        "",
        "| Method | Path | Summary | Auth / Security |",
        "|---|---|---|---|",
    ]

    paths: dict = spec.get("paths", {})
    detail_sections: list[str] = []

    for path, methods in sorted(paths.items()):
        for method, meta in sorted(methods.items()):
            upper = method.upper()
            summary = meta.get("summary") or meta.get("operationId") or ""
            secured = "Bearer JWT" if meta.get("security") else "Public"
            lines.append(f"| `{upper}` | `{path}` | {summary} | {secured} |")

            params = meta.get("parameters", [])
            responses = meta.get("responses", {})
            detail_sections.append(f"### `{upper} {path}`")
            detail_sections.append("")
            if meta.get("description"):
                detail_sections.append(meta["description"].strip())
                detail_sections.append("")
            if params:
                detail_sections.append("**Parameters:**")
                detail_sections.append("")
                for p in params:
                    loc = p.get("in", "")
                    req = "required" if p.get("required") else "optional"
                    detail_sections.append(f"- `{p.get('name')}` ({loc}, {req})")
                detail_sections.append("")
            if meta.get("requestBody"):
                detail_sections.append("**Request Body:** `application/json`")
                detail_sections.append("")
            detail_sections.append(
                "**Responses:** "
                + ", ".join(f"`{code}` ({info.get('description', '')})" for code, info in sorted(responses.items()))
            )
            detail_sections.append("")

    lines.append("")
    lines.append("## Detailed Operations")
    lines.append("")
    lines.extend(detail_sections)
    return "\n".join(lines) + "\n"


def main() -> None:
    out_path = Path("docs/API.md")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(generate_markdown(), encoding="utf-8")
    print(f"Generated {out_path} ({len(app.openapi().get('paths', {}))} paths)")


if __name__ == "__main__":
    main()
