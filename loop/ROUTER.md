# Router

A table, not a judgement. The board gives each task a `type` and a `difficulty`; this says who does it.

| type | difficulty | agent | model |
|---|---|---|---|
| chore, docs, test | any | builder | haiku |
| feature (studio, interface, a recipe on an existing generator) | normal | builder | sonnet |
| feature | hard | plant-engineer | opus |
| generator, wind, shading, lod, export | any | plant-engineer | opus |
| judge (compare a screenshot with an expectation) | any | verifier | haiku |

**Escalation.** After two gate failures on the routed model, one attempt one tier up (haiku → sonnet → opus). An opus task that fails twice is parked for the owner.

**Checking is the gate's job.** Use the verifier only for a `judge` task.
