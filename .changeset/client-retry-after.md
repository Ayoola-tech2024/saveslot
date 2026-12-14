---
"@fluxvita/saveslot-client": minor
---

A request refused for now is sent again by the client itself: `rate_limited`, and `unavailable` when it carries `retry_after`, after the seconds the service gave (the `Retry-After` header), at most three times; a `rate_limited` without `retry_after` after a short backoff (0.25, 0.5, 1 s). A wait longer than 30 s is not taken: the refusal is thrown at once, for the caller to decide. An `unavailable` without `retry_after` (one that will not pass on its own, such as `linked_not_configured`) and every other error are thrown as before. A request refused with `unknown_table` or `unknown_field` is not sent again unchanged by the same client: the same error is thrown without a request, until the client changes a schema (`schemaDraft`, or `resolve`, which may confirm a schema change).
