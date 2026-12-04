---------------------------- MODULE Guardian ----------------------------
(***************************************************************************)
(* Abstract model of the 0xGeez guardian, mirroring agent/src/guardian/    *)
(* policy.ts. The four modes and their transitions are modelled; the rule   *)
(* inputs (gas level, migration warrant, verification failure, human reset) *)
(* are chosen nondeterministically, so the model over-approximates the      *)
(* deterministic implementation and any safety property proven here holds   *)
(* for every input sequence the implementation can see.                     *)
(*                                                                          *)
(* Checked:                                                                 *)
(*   TypeOK    - variables stay in range.                                   *)
(*   NoThrash  - a migration only happens after the cooldown fully elapsed. *)
(*   Liveness  - ALERT is never a trap: it is always eventually left        *)
(*               (an authorized reset is weakly fair).                      *)
(* TLC also checks absence of deadlock.                                     *)
(***************************************************************************)
EXTENDS Naturals

CONSTANT Cooldown

Modes == {"NORMAL", "AGGREGATING", "MIGRATING", "ALERT"}

VARIABLES mode, sinceMig, lastGap
vars == << mode, sinceMig, lastGap >>

Min(a, b) == IF a < b THEN a ELSE b
tick(sm)  == Min(sm + 1, Cooldown)
CanMigrate == sinceMig >= Cooldown

TypeOK ==
    /\ mode \in Modes
    /\ sinceMig \in 0..Cooldown
    /\ lastGap \in 0..Cooldown

Init ==
    /\ mode = "NORMAL"
    /\ sinceMig = Cooldown
    /\ lastGap = Cooldown

\* mode # ALERT operating transitions advance the cooldown clock.
Advance(next) == /\ mode' = next /\ sinceMig' = tick(sinceMig) /\ lastGap' = lastGap

AlertReset == mode = "ALERT" /\ Advance("NORMAL")           \* R4: authorized human reset
AlertHold  == mode = "ALERT" /\ Advance("ALERT")            \* R4: hold until reset
Fail       == mode # "ALERT" /\ Advance("ALERT")            \* R3: aggregate verification failed
Migrate    == mode # "ALERT" /\ CanMigrate                  \* R2: warranted + cooldown elapsed
              /\ mode' = "MIGRATING" /\ sinceMig' = 0 /\ lastGap' = sinceMig
Route(g)   == mode # "ALERT" /\ Advance(IF g THEN "AGGREGATING" ELSE "NORMAL") \* R1

Next ==
    \/ AlertReset
    \/ AlertHold
    \/ Fail
    \/ Migrate
    \/ \E g \in BOOLEAN : Route(g)

Spec == Init /\ [][Next]_vars /\ WF_vars(AlertReset)

NoThrash == lastGap >= Cooldown
Liveness == (mode = "ALERT") ~> (mode = "NORMAL")
=============================================================================
