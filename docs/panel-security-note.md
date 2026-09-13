# SmartPanel control-interface authentication

For a Riedel security contact. Sent separately from our
[API asks](./panel-api-asks.md) so it doesn't sit in a product thread. We're not
publishing any of this, and we're raising it as a deployment question as much as a
product one.

## Summary

On a SmartPanel with no admin password set, which is how a panel arrives, the
control interfaces accept requests without authentication. That includes reboot,
network reconfiguration, log retrieval and firmware upload.

## Environment

- RSP-1232HL and RSP-1216HL, plus ESP expansion panels
- Firmware 2.0.1
- Observed on a bench unit. No production panel was touched. Our probes were
  read-only apart from actions taken deliberately on the bench panel.

## Findings

**1. No authentication when no admin password is set.** There's no admin password
out of the box, and with none set nothing is authenticated:

| Interface | Reaches |
| --- | --- |
| `/websocket` | reboot, network configuration |
| `/logdata` | logs, including core dumps |
| firmware upload | firmware replacement |
| `/Proxy` | the configuration API of every other panel this panel can see |

`/Proxy` is the one we'd most like to understand. One reachable panel is a route
to every other panel on the same network, so an exposed panel isn't limited to
itself.

**2. The port restriction covers the web UI only.** The nftables rule that
restricts the web interface applies to port 80. Ports 5000, 5001, 15000 and 25000
are reachable regardless, so restricting the web UI doesn't restrict the
interfaces above.

## Why it matters to us

These panels are in live production areas. A reboot or a network reconfiguration
during a session takes a position off air. We currently rely on network isolation
alone, so a single routing or VLAN mistake is all that stands between a reachable
host and a fleet-wide outage.

## Questions

1. Does setting an admin password authenticate all of the interfaces listed above,
   or only the web UI? We couldn't establish this from the documentation, and the
   answer changes what we tell our network team.
2. Is there a supported way to disable, restrict or scope `/Proxy`?
3. Is there a recommended hardening configuration beyond putting the panels on
   their own VLAN?
4. Is any of this addressed in a firmware release after 2.0.1?

## What we can share

The port map, the full WebSocket topic list with observed responses, and our
read-only probe scripts. We have a bench panel we can test any proposed mitigation
against.

We have no timeline pressure and no intention to publish. We'd just like to know
what to configure.

Thanks,
