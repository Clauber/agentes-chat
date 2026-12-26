---
name: verify-agentes-chat
description: Verify selected-message quoting in the local agentes.chat web composer before a desktop or web release.
---

# Verify selected quotes

## Launch

Record `git rev-parse HEAD` and `git status --short`. Use a clean checkout, a fresh browser profile and an empty local PostgreSQL database with pgvector. Follow CONTRIBUTING.md to set DATABASE_URL and AGENTES_SECRET. Set PUBLIC_URL to http://localhost:5173. Run `bun install --frozen-lockfile` and `bun run dev`. Reserve ports 3000 and 5173 first. If busy, isolate both processes and point the Vite API and WebSocket proxy at the new server port.

## Doctor

Check port owners, the server's listening address and `curl -f http://localhost:5173/api/health`. Open the base URL. Confirm the signup page appears and accepts a synthetic email. Stop if the browser points at a shared workspace.

## Drive

Use browser automation with accessible names. Follow the [journeys](features/README.md) on the base and candidate. Start a recording before signup. Keep all accounts and messages synthetic. Skip external integrations.

## Evidence

Save screenshots, recording, SHA, commands and sanitized POST bodies outside Git in the task evidence directory. Record each result separately. A prototype cannot pass a journey. Keep failures and untested cases explicit.

## Cleanup

Stop only the processes and disposable database you started. Close the isolated profile and verify the evidence files still open.
