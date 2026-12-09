# ACE

An iPhone daily-task app for a chief executive: a thin SwiftUI app over a TypeScript server.

- `docs/CONTRACT.md` the shared contract (shapes, rules, design seed)
- `.router/PLAN.md` the build plan
- `design/` the locked screen designs
- `contract/fixtures/` shared JSON fixtures; `scripts/sync-fixtures.sh` copies them into the Swift package
- `server/` Next.js (App Router) server; `server/lib/contract/` zod schemas
- `ios/` the app, its widget and Share to ACE (`ios/README.md`)
- `docs/SETUP.md` the owner's setup guide: ACE on the iPhone, his account, ChatGPT, permissions, the extras
- `docs/DEPLOY.md` the hosted server and database, its settings and checks; `docs/CHATGPT.md` the pinned OpenAI shapes
- `scripts/` the local server (`dev.sh`), the OpenAI and Google stand-ins, the demo and the screenshots

Shell preamble for every command: `export PATH="$HOME/.local/bin:/opt/homebrew/bin:$PATH"`. Local server port: 4127.

Show the app on the Mac (simulator `ios/SIMULATOR.txt`, or `ACE_SIM`): `sh scripts/demo.sh`. All of Stage 7 (ChatGPT
sign-in against the OpenAI stand-in on 4391, voice mode with a scripted voice, device cards with recorders):
`ACE_DEMO=stage7 sh scripts/demo.sh`; `ACE_OPENAI_PORT` and `ACE_VOICE_SCRIPT` change the stand-in's port and what
ACE "hears". Screenshots: `sh scripts/shots.sh <screen>`, including `voice`, `chatgpt` and `device`.

Stage 7's cross-feature UI test (voice, a device card said aloud, the ChatGPT relay, Share then voice):

```
ACE_PORT=4162 sh scripts/dev.sh &                     # the local server
PORT=4192 node scripts/openai-standin.mjs &           # the OpenAI stand-in
cd ios && xcodegen generate --quiet && TEST_RUNNER_ACE_LIVE_URL=http://localhost:4162 \
  TEST_RUNNER_ACE_OPENAI_STANDIN=http://127.0.0.1:4192 xcodebuild test -project ACE.xcodeproj -scheme ACE \
  -destination "platform=iOS Simulator,name=$ACE_SIM" -derivedDataPath DerivedData -only-testing:ACEUITests/StageSevenTests
```
