# Review Notes

Baseline 4ee0f78 on main. Owner authorized stacked PRs and Argos reports only. No merge or release. Record verification per slice.

## 4A

On clean 4ee0f78 before source edits, node --experimental-strip-types --test with tests/player/sync-stability.test.mjs, tests/spacetime/clock-stability.test.mjs and tests/media/slice3b1-gateway-direct-and-renewal.test.mjs exited 1. Pause stayed unpaused before tick, matched midpoint produced 499.8 instead of 50 and concurrent denials made three calls instead of two. All three now pass. Adapted connection fixtures to drain microtasks and the player fixture to model initial loading. SpacetimeDB module compiled locally. Regenerated the two tracked input bindings only. Test mixed client versions before release. No live latencies or hosted changes.

Local QA passed 1002 tests, lint, typecheck, file-length policy (existing large files remain above the 500-line review threshold), Worker dry-run and Next build. Chromium on /dev/watch-design at 1440 and 390 pixels showed the paused poster and successfully played and paused the direct fixture. No real-device Safari, hosted session or cross-client timing proof.

## 4B

The baseline at 07161af failed the prepared-autoplay and correction-gate Node tests for same-gesture resume and 1.3s drift (exit 1). The Watch Playwright scrub test sent nine commands before release instead of zero. The same tests now pass. Both Listen and Watch committed once on pointer release and once after repeated arrow presses. Chromium fixture coverage also passed delayed YouTube preparation and both seek cadence tests. All 1004 Node tests, typecheck, lint, file-length check, Worker dry-run and Next build passed.

The provider-reported video ID selects the reuse path. Unconfirmed IDs fall back to load. The controller preview expires after 1.8 seconds or reconciles on a new command. The authoritative start still waits for provider readiness. Real provider latency was not measured.
