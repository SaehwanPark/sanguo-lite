# v1.51.0 visual audit

The isolated Guandu realm campaign started as Cao Cao, switched to direct command, and opened the diplomacy tab. The standard starting state has no eligible infiltration city, so this view verifies the public requirements and empty-candidate explanation without exposing fabricated candidates.

| Viewport | Evidence |
| --- | --- |
| 1280×800 | [Screenshot](infiltration-panel-1280x800.png) |
| 1920×1080 | [Screenshot](infiltration-panel-1920x1080.png) |

Both captures show the morale and garrison loyalty limits, gold cost, three-month duration, one-time siege morale effect, defender stabilization response, and the no-candidate message without clipping or overlap. In the same isolated session, the city delegation selector changed from direct control to economy delegation and back, and Tab moved focus from the diplomacy tab to city search. Core and MCP tests plus the deterministic three-campaign audit cover the successful operation path because no eligible target exists in the unmodified opening state.
