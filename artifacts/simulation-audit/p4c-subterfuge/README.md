# P4-4C observation-grounded subterfuge audit

- Version: 1.50.0
- Scenario: scen_red_cliffs_realm_208
- Player: fac_cao
- Observed food-support delivery: debt 1500
- Targeted support: pending, extra gold 200

## RNG outcomes

| Outcome | Seed | Roll | Success | Exposure | Replay |
| --- | ---: | ---: | ---: | ---: | --- |
| alliance-weakened | 14902 | 12 | 43% | 24% | [replays/alliance-weakened.replay.json.gz](replays/alliance-weakened.replay.json.gz) |
| exposed | 14914 | 63 | 43% | 24% | [replays/exposed.replay.json.gz](replays/exposed.replay.json.gz) |
| failed | 14903 | 88 | 43% | 24% | [replays/failed.replay.json.gz](replays/failed.replay.json.gz) |

Same-seed deterministic replay: passed (74f3ce9e68c764befd77ac97ce70e2a0761a017f1026e17e3188fa1d3190a1d0).

## Scope

- The intrigue audit seeds its start snapshot with an accepted support contract so all three RNG outcomes can be isolated. P3A fulfillment and P4A observation are executed in the setup and captured in the initial snapshot.
- This fixed scenario verifies command and replay contracts, not long-horizon AI frequency or strategic balance.
- Targeted support is verified through the request preview and event contract. Its normal acceptance and fulfillment lifecycle remains covered by the P3A support contract tests.
