---
"@fluxvita/saveslot-connector-core": minor
---

Listing a person's source accounts (`sources()`) and the linked tables' figures (`catalog`) no longer count the records on every call: each source table's counts are kept as records are written, by triggers on the records table, and read from there. On 3.4 million records on a local PostgreSQL 18, the listing's counts take under a millisecond instead of about 0.4 s, and a table's figures about 1 ms instead of 0.3 to 1.6 s; on a deployment whose records do not fit in memory the old counts read the whole table and took seconds. A connection's figures with parts of a table held back by the read policy count the rows held back and take them from the table's count, and find the earliest and latest time with a seek in each stretch between those parts, rather than reading the rows left in.

`migrate()` moves the database to layout version 8, which adds the counts and their triggers and counts the records there once, holding writes to records until it is done (1.3 s for 3.4 million records locally). It rewrites no record. The triggers keep the counts for any process that writes records, one of an earlier build included; after it, the `migrate()` of an earlier build refuses the newer version, so going back means putting back a backup taken before it.
