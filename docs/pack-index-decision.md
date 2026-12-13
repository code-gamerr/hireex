# Decision on a public pack index and peer-to-peer transport

**Decision, 12 December 2026.** Defer a shared public pack index and
peer-to-peer transport. Reconsider when all four conditions in [#66][issue]
have evidence.

A shared index needs an operator who can handle corrections and removal
requests. Peer-to-peer exchange can expose participant network addresses.
The available evidence establishes one of the four conditions.

| Condition | Evidence at this review |
| --- | --- |
| At least five independent publishers have each kept a pack current for a month. | Unverified. Record each publisher and its month of updates. |
| [#63][privacy] is closed. | Met. [#69][privacy-change] shipped the [pack threat model](packs-threat-model.md) and validation controls. |
| The index has a named operator and a published contact for removal requests. | Unverified. Record the operator and the removal contact. |
| The pack field allowlist has been reviewed in writing against the terms of every source in the build. | Unverified. Record the source, terms reviewed, fields, reviewer and review date. |

[Signed files and experimental HTTPS subscriptions](packs.md) remain available
for user-selected publishers. [#77][preview] added explicit publisher
confirmation before the first subscription import. Users can continue to
exchange signed files and configure publisher indexes individually.

Bring the four conditions to a new review when evidence is available. If that
review decides to proceed, open a separate design issue comparing transport
options and the information they expose about peers. The design review should
also identify operating and removal responsibilities.

[issue]: https://github.com/sipyourdrink-ltd/hireex/issues/66
[privacy]: https://github.com/sipyourdrink-ltd/hireex/issues/63
[privacy-change]: https://github.com/sipyourdrink-ltd/hireex/pull/69
[preview]: https://github.com/sipyourdrink-ltd/hireex/pull/77
