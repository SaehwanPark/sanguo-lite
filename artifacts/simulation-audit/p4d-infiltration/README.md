# P4-4D vulnerability-based infiltration audit

NaNThis deterministic audit covers three global campaigns. Each has planted, exposed, and failed attempts; planted cases also start a real battle and apply the morale penalty once. Compressed replays are under `replays/`.

| Campaign | Actor | Target | Outcome | Seed | Roll / chance | Battle effect | Replay SHA-256 |
| --- | --- | --- | --- | ---: | --- | --- | --- |
| scen_guandu_realm_200 | fac_cao | city_changan | planted | 15106 | 15 / 33% + 19% | morale -12 | `e60cdf975699a3220f24f743146d67d34863e8a84b7e98938981dd8548853be5` |
| scen_guandu_realm_200 | fac_cao | city_changan | exposed | 15102 | 48 / 33% + 19% | — | `c27fe3a8889dd2ce207661e0181eb034de98e8cdeabb3e76b00e02a45f700717` |
| scen_guandu_realm_200 | fac_cao | city_changan | failed | 15103 | 72 / 33% + 19% | — | `080f2adbfddd0d7fc4e1d7da4eb23c2cca85d76cd826300818e957d65a002eaa` |
| scen_coalition_realm_190 | fac_cao | city_runan | planted | 15200 | 33 / 33% + 22% | morale -12 | `6ade41836ef348db7eb50004eb88cda663ddb5051ae892f1e7a8f2bacfc4cc4d` |
| scen_coalition_realm_190 | fac_cao | city_runan | exposed | 15203 | 54 / 33% + 22% | — | `def7cc3779c0d8f036646f643b4b6fcbe0a09b9153c244e27f4f8d4ddd9f08f7` |
| scen_coalition_realm_190 | fac_cao | city_runan | failed | 15202 | 72 / 33% + 22% | — | `088eb1f324fb10e55092cb4b1552ecfb579a9351507a9dee62ebfae1a22274ef` |
| scen_red_cliffs_realm_208 | fac_cao | city_anding | planted | 15304 | 4 / 33% + 19% | morale -12 | `2393a1cc95ac5cd5a49ca75288b735745e1adae8e1e27d5bf195866082de197e` |
| scen_red_cliffs_realm_208 | fac_cao | city_anding | exposed | 15302 | 34 / 33% + 19% | — | `b56f0809ff3d5b67d982f21358a2a330b66de5c75e0172e512c9798f758a5f6b` |
| scen_red_cliffs_realm_208 | fac_cao | city_anding | failed | 15303 | 59 / 33% + 19% | — | `3d699b922dbe05dbdafe15c09438c1390e479cd843123ec8aebcf64c1f5644b4` |

## Limits

- Each campaign is prepared with a reproducible vulnerable hostile frontier so planted, exposed, and failed RNG branches can be isolated. The setup is stored in the initial replay snapshot.
- Successful cases include the actual march command and verify one-time defender initial morale loss. Rejected-march retention, retreat exhaustion, stabilization, ownership change, expiry, and MCP redaction have focused contract tests.
- This fixed-seed verification confirms rule and replay contracts; it does not estimate long-horizon AI frequency or strategy balance. Cross-system tuning remains in P5.
