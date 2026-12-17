---
"@fluxvita/saveslot-server": patch
---

`slot_describe` and `slot_definition` over MCP now say what dropping a table does: its records leave current reads and stay in the history, the table cannot be made current again, and the drop waits for the user to confirm. `slot_describe` gives this line for each table that has records, except linked tables; `slot_definition` gives one fixed sentence when the schema document has at least one table.
