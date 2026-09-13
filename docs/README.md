# docs

Correspondence with Riedel about SmartPanel capabilities we need and don't have.

| Document | Goes to | Notes |
| --- | --- | --- |
| [panel-api-asks.md](./panel-api-asks.md) | Product development | The API and firmware asks. Each one is backed by the workaround it would remove, and the workarounds are all in this module. |
| [panel-security-note.md](./panel-security-note.md) | Security contact | Authentication on the panel control interfaces. Kept separate so it doesn't stall in a product backlog, and so it doesn't pull the API asks into a security escalation. |

Worth attaching to the first one: `README.md` and `companion/HELP.md`. The caveats
in them ("currently displayed shift page", "decoded from the rendered key
display") state the limitations as shipped behaviour.

Don't attach the `.tgz`. It's a minified bundle, so it shows that something exists
without showing what it needed.
