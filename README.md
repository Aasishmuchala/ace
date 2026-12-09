# ACE

An iPhone daily-task app for a chief executive: a thin SwiftUI app over a TypeScript server.

- `docs/CONTRACT.md` the shared contract (shapes, rules, design seed)
- `.router/PLAN.md` the build plan
- `design/` the locked screen designs
- `contract/fixtures/` shared JSON fixtures; `scripts/sync-fixtures.sh` copies them into the Swift package
- `server/` Next.js (App Router) server; `server/lib/contract/` zod schemas
- `ios/` the app, its widget and Share to ACE (`ios/README.md`)
- `docs/SETUP.md` the owner's setup guide: ACE on the iPhone, his account, ChatGPT, permissions, the extras, Gmail
  (his Google client, Connect, a first reply), WhatsApp (Share to ACE for a chat)
- `docs/DEPLOY.md` the hosted server and database, its settings and checks; `docs/CHATGPT.md` the pinned OpenAI shapes;
  `docs/GMAIL.md` the pinned Google sign-in and Gmail shapes
- `scripts/` the local server (`dev.sh`), the OpenAI and Google stand-ins, the demo and the screenshots

Shell preamble for every command: `export PATH="$HOME/.local/bin:/opt/homebrew/bin:$PATH"`. Local server port: 4127.

Show the app on the Mac (simulator `ios/SIMULATOR.txt`, or `ACE_SIM`): `sh scripts/demo.sh`. All of Stage 7 (ChatGPT
sign-in against the OpenAI stand-in on 4391, voice mode with a scripted voice, device cards with recorders):
`ACE_DEMO=stage7 sh scripts/demo.sh`; `ACE_OPENAI_PORT` and `ACE_VOICE_SCRIPT` change the stand-in's port and what
ACE "hears". All of Stage 8 (Gmail read and answered against the Google stand-in with a lent token, the ChatGPT
stand-in, voice): `ACE_DEMO=stage8 ACE_PORT=4171 sh scripts/demo.sh`; the stand-ins' ports come from `ACE_GOOGLE_PORT`
and `ACE_OPENAI_PORT`, else from `ACE_PORT` (+226 and +223: 4397 and 4394 here). Screenshots:
`sh scripts/shots.sh <screen>`, including `voice`, `chatgpt`, `device`, `mail`, `mailcard` and `mailreply`.

Stage 7's cross-feature UI test (voice, a device card said aloud, the ChatGPT relay, Share then voice):

```
ACE_PORT=4162 sh scripts/dev.sh &                     # the local server
PORT=4192 node scripts/openai-standin.mjs &           # the OpenAI stand-in
cd ios && xcodegen generate --quiet && TEST_RUNNER_ACE_LIVE_URL=http://localhost:4162 \
  TEST_RUNNER_ACE_OPENAI_STANDIN=http://127.0.0.1:4192 xcodebuild test -project ACE.xcodeproj -scheme ACE \
  -destination "platform=iOS Simulator,name=$ACE_SIM" -derivedDataPath DerivedData -only-testing:ACEUITests/StageSevenTests
```

Stage 8's cross-feature UI test (Gmail on the ChatGPT plan, a reply sent after the relay, the reply card in voice, a
shared chat with Gmail connected, Gmail disconnected):

```
ACE_GMAIL_BASE=http://127.0.0.1:4397 ACE_PORT=4171 sh scripts/dev.sh &   # the local server, Gmail = the stand-in
PORT=4397 node scripts/google-standin.mjs &                              # the Google stand-in
PORT=4394 node scripts/openai-standin.mjs &                              # the OpenAI stand-in
cd ios && xcodegen generate --quiet && TEST_RUNNER_ACE_LIVE_URL=http://localhost:4171 \
  TEST_RUNNER_ACE_GOOGLE_URL=http://127.0.0.1:4397 TEST_RUNNER_ACE_OPENAI_STANDIN=http://127.0.0.1:4394 \
  xcodebuild test -project ACE.xcodeproj -scheme ACE -destination "platform=iOS Simulator,name=$ACE_SIM" \
  -derivedDataPath DerivedData -only-testing:ACEUITests/StageEightTests
```
