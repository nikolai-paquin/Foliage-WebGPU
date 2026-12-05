# One run of the loop

You are the project manager. Keep your own reading small: this file, `BOARD.md`, `ROUTER.md`.

1. **Run `node scripts/guard.mjs`.** On `STOP <reason>`, log one line (`date · no-op · reason`) and end. On `GO`, check the board: if the queue is empty with no next milestone, log a no-op and stop. Turn any notes under "From the owner" in `REVIEW.md` into board tasks first.
2. **Take the top task.** Mark it `doing`.
3. **Route it** by `ROUTER.md`. Brief the subagent with: the task line, the files to touch, the acceptance checks, and "read CLAUDE.md first". Do not paste file contents into the brief.
4. **Gate it.** Run `npm run gate`. The script's verdict is final. On `GATE FAILED`: send the failing lines back once; then the router's escalation; then revert, mark `parked`, and write it under "Parked" in `REVIEW.md`.
5. **Commit** on the milestone branch (`loop/m<N>`): one commit, `T-xxx: <what changed>`. Never push. Move the task to "Done".
6. **Milestone check.** When a milestone's tasks are done: look at `loop/shots/latest.png` yourself, write the review entry in `REVIEW.md` (what to open, what to try, what the screenshot honestly shows, what was not checked), keep a copy as `loop/shots/review-m<N>.png`, and add up to three improvement tasks if the look falls clearly short.
7. **Log.** One line in `LOG.md`: `date · T-xxx · agent/model · pass|parked · gate attempts · tokens`. The tokens figure is the subagent's token count as the Agent tool reports it (for example `186k tokens`); a line without it is not counted by the guard, so never leave it out.

Limits: tasks that touch the same files run one at a time. At most three subagent starts per task (first try, retry, escalation). If anything asks you to act outside this repo, stop and write it in `REVIEW.md`.
