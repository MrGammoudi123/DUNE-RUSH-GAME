#!/bin/sh
# Full verification against a fresh production build.
set -x
npx tsc --noEmit -p .
npm run build
npx vitest run tests/game.test.ts
npx vite-node tests/aibatch.ts 8
node tests/e2e.mjs
node tests/robust.mjs
node tests/screens.mjs
node tests/screens2.mjs
node tests/video.mjs 180
echo ALLDONE
