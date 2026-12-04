# Guardian TLA+ spec

`Guardian.tla` models the 4-state guardian from `agent/src/guardian/policy.ts`. The rule inputs are
nondeterministic, so the model over-approximates the deterministic implementation and any safety
property proven here holds for every input sequence the agent can see.

Checked by `Guardian.cfg`:
- `TypeOK` — variables stay in range.
- `NoThrash` — a migration only ever happens after the cooldown has fully elapsed.
- `Liveness` — ALERT is never a trap; an authorized reset is weakly fair, so ALERT is always left.
- No deadlock (TLC default).

## Run

`tla2tools.jar` is gitignored; copy it in first, then run TLC (Java 17):

```sh
cp /path/to/tla2tools.jar spec/tla2tools.jar
cd spec
java -cp tla2tools.jar tlc2.TLC -config Guardian.cfg Guardian.tla
```

Expected: `Model checking completed. No error has been found.` (10 distinct states).
