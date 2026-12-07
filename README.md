# ACE

An iPhone daily-task app for a chief executive: a thin SwiftUI app over a TypeScript server.

- `docs/CONTRACT.md` the shared contract (shapes, rules, design seed)
- `.router/PLAN.md` the build plan
- `design/` the locked screen designs
- `contract/fixtures/` shared JSON fixtures; `scripts/sync-fixtures.sh` copies them into the Swift package
- `server/` Next.js (App Router) server; `server/lib/contract/` zod schemas
- `ios/` the app (fonts only so far)

Shell preamble for every command: `export PATH="$HOME/.local/bin:/opt/homebrew/bin:$PATH"`. Local server port: 4127.
