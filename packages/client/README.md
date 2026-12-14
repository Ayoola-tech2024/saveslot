# @fluxvita/saveslot-client

**Internal package of saveslot.** It is published only because `@fluxvita/saveslot` depends on it, at the same
version. Its interface is not promised to be stable on its own and may change in any release. To use saveslot,
install `@fluxvita/saveslot`.

HTTP client for the saveslot contract.

## Answers it handles itself

- **A refusal for now** (`rate_limited`, and `unavailable` when it carries `retry_after`) is sent again after the
  seconds the service gave in `retry_after` (the same as the `Retry-After` header), at most three times. A
  `rate_limited` without `retry_after` is sent again after a short backoff (0.25, 0.5, then 1 s). When the service
  asks for a wait longer than 30 s, the refusal is thrown at once: waiting that long is the caller's decision. An
  `unavailable` without `retry_after` will not pass on its own (`linked_not_configured`, for one) and is thrown
  at once, as is every other error. The refusal says nothing was done, so a write is sent again too.
- **A refusal for a name** (`unknown_table`, `unknown_field`) gets the same answer until the schema changes. The
  same request (method, path, query and body) is not sent again by the same client: the error it got is thrown
  without a request. A request changed in any way is sent. The client forgets these refusals once it changes a
  schema itself (`schemaDraft`, `resolve`); a schema another client changed is seen by a new client.
