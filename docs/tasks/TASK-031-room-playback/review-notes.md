# Review Notes

Baseline 4ee0f78 on main. Owner authorized stacked PRs and Argos reports only. No merge or release. Record verification per slice.

## 4A

On clean 4ee0f78 before source edits, node --experimental-strip-types --test with tests/player/sync-stability.test.mjs, tests/spacetime/clock-stability.test.mjs and tests/media/slice3b1-gateway-direct-and-renewal.test.mjs exited 1. Pause stayed unpaused before tick, matched midpoint produced 499.8 instead of 50 and concurrent denials made three calls instead of two. All three now pass. Adapted connection fixtures to drain microtasks and the player fixture to model initial loading. SpacetimeDB module compiled locally. Regenerated the two tracked input bindings only. Test mixed client versions before release. No live latencies or hosted changes.

Local QA passed 1002 tests, lint, typecheck, file-length policy (existing large files remain above the 500-line review threshold), Worker dry-run and Next build. Chromium on /dev/watch-design at 1440 and 390 pixels showed the paused poster and successfully played and paused the direct fixture. No real-device Safari, hosted session or cross-client timing proof.

## 4B

The baseline at 07161af failed the prepared-autoplay and correction-gate Node tests for same-gesture resume and 1.3s drift (exit 1). The Watch Playwright scrub test sent nine commands before release instead of zero. The same tests now pass. Both Listen and Watch committed once on pointer release and once after repeated arrow presses. Chromium fixture coverage also passed delayed YouTube preparation and both seek cadence tests. All 1004 Node tests, typecheck, lint, file-length check, Worker dry-run and Next build passed.

The provider-reported video ID selects the reuse path. Unconfirmed IDs fall back to load. The controller preview expires after 1.8 seconds or reconciles on a new command. The authoritative start still waits for provider readiness. Real provider latency was not measured.

## 4C

The first Chromium run on 98d720a failed at all three widths (1440, 390 and 320) on the missing Leave room title. The YouTube fixture also reported controls disabled. A second regression case showed that Catalogue did not leave a detail view at either desktop or mobile width. The shared navigation now owns that selection so a new search or a Catalogue click returns to the results. Play now from a card or details and Play series enter Cinema after admission. Series tests check the remaining episode order.

C toggles Cinema. Watch handles clicks on the direct video and keyboard shortcuts outside editing controls and dialogs. The embedded YouTube player owns its native input. The fullscreen fixture checks the same iframe fills the viewport, native controls are enabled, provider fullscreen is disabled and the bottom strip stays reachable with room controls open. The WebKit fallback uses a stub. Verify actual captions, quality, touch interaction and iPhone Safari before shipping.

An earlier broad browser run also selected non-Watch suites. The extension bridge passed on rerun. Two Listen Discover tests timed out looking for the Discover button and the limited personal catalogue test detected horizontal overflow. All three failed identically on a separate local export of 4ee0f78 using the original app and the same tests. These remain outside this review.

Final checks passed with 1,004 Node tests and 144 Chromium checks across all Watch specs plus room brand, settings categories, Play next and queue duplicate tests. Typecheck, standalone lint, Worker dry-run, file-length policy (22 warnings, zero violations) and Next build passed. Run lint after Playwright finishes to avoid scanning transient trace files. The Watch layout is now under 500 lines. Existing larger files including the player and fixture still require review.
