# Riedel Smart Panel Companion Module

This module allows you to control Riedel Smart Panels from Bitfocus Companion.

This module has been tested with RSP-1216HL and RSP-1232HL but should work with the desktop panels too.

## Requirements

**Minimum Firmware Version**: 2.0.0 or higher

This module requires the panel to be running firmware version 2.0.0 or later. Earlier firmware versions may not support the WebSocket API used by this module.

## Configuration

### Connection Settings

## Configuration

| Setting          | Description                                              | Default |
| ---------------- | -------------------------------------------------------- | ------- |
| Device           | Devices discovered automatically via Bonjour (or Manual) | -       |
| Panel IP Address | IP address of the Smart Panel (e.g., 192.168.0.1)        | -       |
| WebSocket Port   | WebSocket port (usually 80)                              | 80      |

## Supported Actions

### Network Configuration

- **Set IP Address**: Change the IP address of a network interface
  - Interface: whichever interfaces the panel reports (Config1, Media1, Media2 on an RSP-1232HL)
  - IP Address: New IP address
  - Subnet Mask: Network mask
  - Gateway: Default gateway
  - DHCP: Enable/disable DHCP
- **Set Media Port Assignment**: Map a media interface onto a physical ETH port
  - Media Interface: a media interface the panel reported (Media1/Media2 on an RSP-1232HL)
  - External Port: ETH1, ETH2 (RJ45) or ETH3, ETH4 (SFP)
  - Speed: `Auto` unless you have a reason to pin it

### Device Control

- **Reboot Device**: Restart the panel
- **Identify Device**: Identify the panel

### Device Health & Information

- **Fetch Device Info**: Get device information
- **Fetch Network Status**: Get current network status
- **Health & Alarms**: Monitor health status, active alarms, and alarm history

### Application Control

- **PTP (Precision Time Protocol)**: View and configure PTP settings (domain, hybrid mode, receiver-only mode)
- **Control Panel**: Enable/disable/toggle the Control Panel Application (intercom functionality)
- **NMOS**: Enable/disable/toggle NMOS functionality

### Key Control & Mute

- **Toggle Mute on Key**: Simulates a rotary encoder push on a key to toggle mute on the connected panel or expansion panels.
  - **Panel**: Target Master Panel (Panel 0) or attached Expansion Panels 1–4 (ESP-1216HL).
  - **Key Number**: Key number 1–32 (supports Companion variables).
  - **Press Hold Duration**: Duration to hold the push (default 250ms; minimum 200ms required by panel firmware).
- **Toggle Mute on Key (Custom IP)**: Target any panel IP address directly on the fly.
- **Set Key Mute (state-aware)**: Set a key **Muted** or **Unmuted** (or Toggle). Reads the panel's real mute state and only actuates when it differs — so pressing twice won't undo itself, and it's safe to fire repeatedly. Requires _Monitor mute state_.
- **Set Mute on Multiple Keys (state-aware)**: Mute/unmute a whole set in **one** action — `1-8`, `1,3,5-7`, etc. Only the keys whose state differs are actuated. This is the clean way to build a "focus mute" shortcut: firing it twice still leaves everything muted, and the Unmuted variant restores exactly. Requires _Monitor mute state_.

> **Every key action, feedback and variable is scoped to a panel.** Pick **Master Panel (Panel 0)** or an attached **Expansion Panel 1–4**. Mute state and volume are decoded per panel, so an expansion panel's keys read back exactly like the master's.

> **Why state-aware matters:** _Toggle Mute on Key_ fires blind — if a key is already muted, a toggle **unmutes** it. The state-aware actions read the panel first, so "mute these 8" always ends with those 8 muted regardless of where they started.

> **The batch actions act on every key at once.** _Set Mute on Multiple Keys_ and _Restore Mute State_ press all the keys they need to change together, hold once, then release together — so a set of eight lands in one go rather than rippling across the panel. Stacking eight individual _Set Key Mute_ actions on a button behaves the same way, but the batch action does it over a single connection.

### Capture & Restore (undo)

- **Capture Mute State (snapshot)**: Records which keys are currently muted under a snapshot name, for the chosen panel. Leave _Keys_ empty to capture every key whose state is known, or scope it (`1-8`). Capturing a **different** panel into the same snapshot name adds it alongside — so one snapshot can cover the master and its expansion panels, and a single Restore puts them all back.
- **Restore Mute State (undo)**: Puts every key in the snapshot back to the state it had when captured, across every panel the snapshot covers. Each panel's keys are actuated in one batch. Only keys that have since changed are actuated, so pressing it twice is harmless.
- **Clear Mute Snapshot**: Discards a snapshot.

A typical "focus" button pair:

| Button      | Actions                                                                                   |
| ----------- | ----------------------------------------------------------------------------------------- |
| **Focus**   | _Capture Mute State_ (`default`, keys `1-8`) → _Set Mute on Multiple Keys_ (`1-8`, Muted) |
| **Restore** | _Restore Mute State_ (`default`)                                                          |

Because the capture happens first, Restore returns each key to whatever it was **before** you focused — not blanket-unmuted. Add the **Mute Snapshot Differs** feedback to the Restore button so it only lights up when there is actually something to undo.

### Muting a key on a page the panel is NOT showing (via Artist/RRCS)

Everything above works on the **currently displayed shift page** only, because it reads and drives the panel directly. To reach a key on another page you have to go via the Artist system instead:

- **Toggle Key Mute on ANY Page (via Artist/RRCS - blind toggle)**: toggles mute on any page, any expansion panel.

> **This is a blind toggle, and that is not a limitation of the module.** Artist exposes no way to _read_ per-key mute state, so there is nothing to compare against - the action flips whatever the key currently is. It cannot be made idempotent, and pressing it twice returns to the start. Where the key is on the page the panel is showing, use **Set Key Mute (state-aware)** instead and you get the idempotent behaviour.

|                   | Set Key Mute (state-aware)              | Toggle Key Mute on ANY Page       |
| ----------------- | --------------------------------------- | --------------------------------- |
| Route             | the panel, directly                     | Artist (RRCS)                     |
| Reaches           | the displayed page only                 | **any page, any expansion panel** |
| Reads state first | **yes** - only actuates when it differs | no - blind toggle                 |
| Safe to repeat    | **yes**, idempotent                     | no, each press flips it           |
| Needs             | panel IP                                | Artist section in config          |

**Setup.** Fill in the **Artist / RRCS** section of the connection config:

| Field                     | Value                                                                         |
| ------------------------- | ----------------------------------------------------------------------------- |
| RRCS Host                 | the Artist gateway running RRCS (leave blank to disable the feature entirely) |
| RRCS Port                 | usually `8193`                                                                |
| Artist Node / Artist Port | **leave at 0** - see below                                                    |

**You should not need to type Node/Port.** Set the host, leave both at `0`, and on the next connect the module looks this panel up in Artist **by name** and saves the address into the connection. It needs _Monitor key presses_ enabled, since that is how the panel reports its name.

For this to work the panel's name in Artist must match the name the panel reports for itself. If it does not, the log says so and you can either rename it in Director or set Node/Port by hand.

Use the **Discover Artist Address (RRCS)** action to re-run the lookup after renaming or moving a panel. It reads the entire Artist port list, so it takes a few seconds - run it when convenient, not from a hot button.

### Volume (ganged trim)

Each key has its own rotary encoder that sets that conference's listen level.

- **Adjust Key Volume**: Turn one key's encoder by a number of detents. Positive turns up, negative down.
- **Adjust Volume on Multiple Keys (ganged trim)**: Trim a whole group by the same amount in one action — `1-8`, `1,3,5-7`. Every key moves together over a single connection.

> **Volume is relative, not absolute.** The panel has no "set volume to X" command, and `leverKeysRotary.stepsTurned` reports the _last turn_, not a position. So these actions nudge; they do not set. That is usually what you want for a group — a trim moves everything together and **preserves the balance** between the keys, rather than flattening them to one level. Roughly **40 detents** covers the full range (~2.5% per detent).

#### Ganging a physical rotary to a group

Set this up in the connection config, not as a trigger — a spin emits a burst of detents and a Companion round-trip per detent would lag.

1. Tick **Monitor key presses**, then **Gang one rotary to several keys**.
2. Set the **source** panel and key — the encoder you want to turn.
3. Set the **target** panel and keys — the group that should follow.

Turning the source key's encoder then passes the same step to every target key. For example, source _Expansion Panel 2 / key 1_ with targets _Master Panel / `1-8`_ lets one knob ride all eight conferences at once.

The source key is automatically excluded when it appears in its own target set, otherwise the panel's echo of our own step would feed straight back in.

> Snapshots are held **in memory** — they are a within-session undo point and do not survive a Companion restart or a connection reload. Capturing again under the same name overwrites it.

### Key-Press Monitoring

Both monitoring features below are **off by default** — tick them per connection only where you need them, so the rest of a fleet is untouched.

Enable **Monitor key presses** in the connection config to have the module open a second, read-only connection to the panel's `/live-view` WebSocket. It surfaces every physical key actuation as variables and feedbacks, so a real panel key press (not a Companion/Stream Deck button) can drive Companion logic — flashes, triggers, batch mutes, etc.

- Two controls per key are reported independently:
  - **Lever** (the talk/listen paddle): state is `Up`, `Down`, or `Released` (centre rest). A physical flick emits `Up` (or `Down`) then `Released` on return.
  - **Button** (the rotary-encoder push): state is `Pressed` or `Released`.
- Key numbers are **1-based (1–32)**, matching the mute actions. Panel `0` is the master; `1`–`4` are expansion panels.
- Use the **Key Lever State** / **Key Button State** feedbacks — or the `last_lever_*` / `last_button_*` variables in a trigger's condition — to react to a press.

> **Muting note:** _Toggle Mute on Key_ uses the rotary-encoder push (`SimulateButton`). Flicking a key's lever up is a **separate** control that can also toggle mute depending on panel configuration; the monitoring feedbacks let you build logic around either. See _LiveView protocol_ below.

### Mute-State Monitoring

The panel exposes **no mute field** anywhere in its API — but it _renders_ a red crossed-speaker glyph on every muted key. With **Monitor mute state** enabled, the module reads the panel's key displays and decodes that glyph, giving true per-key mute state.

- Populates `key_1_muted` … `key_32_muted`, plus `muted_keys` and `muted_count`.
- Drives the **Key Muted** feedback, so a button can show a key's real mute state.
- Powers the **state-aware** mute actions above.
- It's **event-driven**: the panel pushes an updated display automatically whenever a key's rendering changes, so there's no polling and no traffic while idle.

**Limitations** — worth knowing before you rely on it:

1. It reads what is **currently rendered**, so it covers the **displayed shift page** only. Keys on another shift page report unknown (empty variable; state-aware actions skip them and log a warning).
2. **Master panel only.** The display frames carry a display index but no panel id, so pushed frames can't be attributed to expansion panels.
3. It's a visual heuristic — a firmware or theme change could restyle/move the glyph, which would need the detection region or threshold retuned.

## Feedbacks

- **Connection Status**: Visual indicator for WebSocket connection state (to Companion)
- **Link Status**: Shows if a particular network link is up
- **Artist Connection Status**: Shows if the panel is connected to an Artist system
- **Health Status**: Color-coded health indicator (OK/Warnings/Errors)
- **Alarm Count**: Threshold-based alarm monitoring with customizable colors
- **PTP Status**: PTP synchronization status (Locked/Unlocked)
- **Control Panel Enabled**: Shows if Control Panel app is active
- **NMOS Enabled**: Shows if NMOS is active
- **Key Lever State**: True while a monitored key's lever is in the selected position (Up/Down/Released) — requires _Monitor key presses_
- **Key Button State**: True while a monitored key's encoder button is Pressed/Released — requires _Monitor key presses_
- **Key Muted**: True when a key is actually muted (decoded from the key display) — requires _Monitor mute state_
- **Mute Snapshot Differs (restore available)**: True when a snapshot exists and the panel has changed since — light a Restore/Undo button only when there's something to undo

## Presets

38+ pre-configured button presets across 9+ categories:

- **Status Display**: Connection, health, alarms, PTP status
- **Network Status**: Interface IP addresses
- **Device Info**: Name, firmware, MAC address
- **Actions**: Refresh buttons for all status types
- **Control Panel**: Enable/disable/toggle buttons
- **NMOS**: Enable/disable/toggle buttons
- **PTP**: Refresh and domain selection (0-7)
- **Device Control**: Reboot button
- **Alert Indicators**: Health errors, active alarms, PTP unlocked, disconnected alerts

## Variables

| Variable                       | Description                                                         |
| ------------------------------ | ------------------------------------------------------------------- |
| `connection_status`            | Current connection state (to Companion)                             |
| `media1_ip`                    | Media1 interface IP address                                         |
| `config1_ip`                   | Config1 interface IP address                                        |
| `media2_ip`                    | Media2 interface IP address                                         |
| `media1_mac_address`           | Media1 interface MAC address                                        |
| `config1_mac_address`          | Config1 interface MAC address                                       |
| `media2_mac_address`           | Media2 interface MAC address                                        |
| `expansion1_mac_address`       | expansion1 interface MAC address                                    |
| `media1_link_status`           | Media1 interface link status                                        |
| `config1_link_status`          | Config1 interface link status                                       |
| `media2_link_status`           | Media2 interface link status                                        |
| `expansion1_link_status`       | expansion1 interface link status                                    |
| `media1_speed`                 | Media1 port speed setting                                           |
| `media2_speed`                 | Media2 port speed setting                                           |
| `media1_external_port`         | Physical ETH port assigned to Media1                                |
| `media2_external_port`         | Physical ETH port assigned to Media2                                |
| `device_name`                  | Device name                                                         |
| `firmware_version`             | Firmware version                                                    |
| `headset_a_connector_type`     | Headset A connector type                                            |
| `headset_b_connector_type`     | Headset B connector type                                            |
| `panel_type`                   | Panel type                                                          |
| `serial_number`                | Serial number                                                       |
| `mac_address`                  | Panel MAC address (the Media1 interface)                            |
| `health_status`                | Current health status                                               |
| `alarm_count`                  | Number of active alarms                                             |
| `ptp_status`                   | PTP synchronization status                                          |
| `ptp_master`                   | PTP time transmitter (master clock)                                 |
| `ptp_domain`                   | PTP domain                                                          |
| `ptp_hybrid_mode`              | PTP hybrid mode state                                               |
| `ptp_receiver_only`            | PTP receiver-only mode state                                        |
| `control_panel_enabled`        | Control Panel app state                                             |
| `nmos_enabled`                 | NMOS state                                                          |
| `nmos_status`                  | NMOS status                                                         |
| `last_lever_key`               | Most recent lever event: key number (1-based)                       |
| `last_lever_state`             | Most recent lever event: `Up`/`Down`/`Released`                     |
| `last_lever_panel`             | Most recent lever event: panel (0 = master, 1-4 = expansion)        |
| `last_button_key`              | Most recent encoder-push event: key number (1-based)                |
| `last_button_state`            | Most recent encoder-push event: `Pressed`/`Released`                |
| `last_button_panel`            | Most recent encoder-push event: panel (0 = master, 1-4 = expansion) |
| `key_1_muted` … `key_32_muted` | Per-key mute state: `true` / `false` (empty if not known)           |
| `muted_keys`                   | Comma-separated list of currently muted key numbers                 |
| `muted_count`                  | How many keys are currently muted                                   |
| `mute_snapshot_slots`          | Names of the stored mute snapshots                                  |
| `mute_snapshot_last`           | Name of the most recently captured snapshot                         |
| `mute_snapshot_last_muted`     | Keys that were muted in that snapshot                               |
| `mute_snapshot_last_size`      | How many keys that snapshot covers                                  |

### Per-panel key variables

Key state exists once per panel. The **master panel has no prefix**, so existing buttons keep working unchanged; **expansion panels use `p<N>_`**:

| Variable                     | Description                                             |
| ---------------------------- | ------------------------------------------------------- |
| `key_5_muted`                | Master panel, key 5 muted (`true`/`false`)              |
| `key_5_volume`               | Master panel, key 5 volume (0–100, empty if unassigned) |
| `muted_keys` / `muted_count` | Master panel summary                                    |
| `volume_levels`              | Master panel `key:percent,...`                          |
| `p2_key_5_muted`             | **Expansion Panel 2**, key 5 muted                      |
| `p2_muted_keys`              | Expansion Panel 2 summary                               |
| `panels` / `panel_count`     | Which panels were detected                              |

Variables for an expansion panel appear once that panel is detected — the module asks the device which panels are attached when it connects.

## Race Control Sessions

For installations where one seat has a different IP per championship. Enable it in
the connection config and set the scheme; addresses are built as:

```
<subnet>.(base + (position - 1) x stride + session)
```

With the built-in defaults (`10.0.0`, base 200, stride 10) that gives:

| Position | Session 1 | Session 2 | Session 3 | Session 4 | Session 5 |
| -------- | --------- | --------- | --------- | --------- | --------- |
| 1        | .201      | .202      | .203      | .204      | .205      |
| 2        | .211      | .212      | .213      | .214      | .215      |
| 3        | .221      | .222      | .223      | .224      | .225      |
| 4        | .231      | .232      | .233      | .234      | .235      |
| 5        | .241      | .242      | .243      | .244      | .245      |

Those are placeholders. Your own subnet, seat names and session names come from a
[site profile](#site-profile).

This applies to race control seats only. Panels belonging to engineers outside
race control have fixed addresses with no session dimension, and want a normal
connection each.

Only one address per position is live at a time. **Sessions are resolved per
position, not globally** - positions genuinely do sit on different sessions.

### Site profile

The subnet, base and stride are connection config fields. The names in the
dropdowns are not: they come from an optional site profile, so no site's
addressing or seat names are in the published module and you set them once per
machine rather than once per connection.

Copy `site-profile.example.json` to either

- the path given in `$SMARTPANEL_SITE_PROFILE`, or
- `~/.riedel-smartpanel/site-profile.json`

and restart Companion. On init the connection log reports which file it loaded,
or `built-in defaults` if it found none.

Anything missing or malformed falls back to the built-in value and logs a warning
rather than refusing to start. One constraint to watch: the highest session id
must be below the stride, or two adjacent seats resolve to the same address. The
log says so if they do.

The file is gitignored. Keeping it out of the repo is what lets the module be
handed to Bitfocus or Riedel as it stands.

### Why not just stack one action per session

Because a dead address does not refuse the connection - there is no host, so it
hangs until the timeout. Five stacked actions for one seat cost **~20 seconds**,
with the real command landing about 10s in. Resolving instead races all five
candidates and takes the first to answer: **~150ms for all five positions**.

The probe is a WebSocket handshake, not a plain TCP connect, because these subnets
carry devices that are not panels - a web server in the same range would accept a
TCP connection and be mistaken for the live session.

### One connection per seat (follow a position)

Normally a connection is pinned to one IP, so a seat needs one connection per
session and all but one sit in Connection Failure. Instead, tick **This connection
follows a race control position** and pick the position. The connection then:

- resolves which session address is live and connects there, ignoring Panel IP
- re-resolves before every reconnect, so a session change is picked up by the
  normal reconnect path
- publishes the session it latched onto as `followed_session`

That gives **one connection per seat instead of one per seat and session**, while
keeping everything a real connection provides - variables, feedbacks, key-press
monitoring and a meaningful status light.

How long a changeover takes to follow: when a panel changes its own IP it sends no
FIN or RST, so the old socket is left half-open and looks connected. The 30s
keepalive is what notices; measured end to end, a followed connection re-resolves
and reconnects about **55 seconds** after the panel moves. Between sessions, when
no address for a seat answers, the connection reports `No session online for
position N` and keeps retrying on the usual cadence.

Panels outside race control have fixed addresses and want a normal connection
each - leave this off for them.

### Seeing whether key monitoring is alive

`connection_status` only describes the main link. Key events ride a second
`/live-view` connection, and if that dies the connection still shows green while
key presses silently stop being recognised - a trigger's Test button keeps working,
because Test bypasses the event and condition.

Two things make that visible:

|                                 |                                                             |
| ------------------------------- | ----------------------------------------------------------- |
| `key_monitor_status`            | `Connected`, `Disconnected`, or `Off` (monitoring disabled) |
| **Key Monitor Active** feedback | colour a button when monitoring is NOT running              |

Put the feedback on a button next to the session controls; if key chords stop
working, that button tells you immediately whether the cause is the key link
rather than the trigger.

The live-view link is also kept alive with a WebSocket protocol ping, so a
half-open socket is detected and reconnected instead of staying dead. A panel that
never answers pings is left alone rather than being disconnected repeatedly.

### Rebooting after a session change

Both Set Session actions have a **Reboot each moved panel once it returns** option,
off by default. It exists for a firmware bug: the always-on volume bars can vanish
after an IP change and only come back after a reboot.

- Only panels that **actually moved** are rebooted. A position already on the
  requested session never changed address, so it does not have the bug and is
  left alone.
- Panels are all moved first, then all rebooted, so the fleet goes down and comes
  back in one window instead of a rolling outage of one boot cycle per seat.
- The module waits for each moved panel to answer at its new address before
  rebooting it, bounded at 45s. A panel that never returns is logged and skipped
  rather than stalling the rest.

To have both a with-reboot and a without-reboot chord, use two sets of triggers
with different modifier keys and tick the box on only one set. Add an inverted
condition for the other modifier to each so holding both fires neither.

### Changing session

The panel has no session concept of its own - there is no session topic in its API.
A session **is** an address, so moving a position between championships means
rewriting that panel's static IP.

- **Race Control: Set Session** - move one position onto a session
- **Race Control: Set Session (All Positions)** - the changeover; moves all five

Both find where each panel actually is first, so they work no matter which session
it started on. That is what replaces firing the change at all five candidate
addresses.

What they do and do not touch:

- Only `ipAddress` changes. Prefix, gateway, mask and the DHCP flag are written
  back exactly as the panel reported them - every session address for a position
  is inside the same /24, so nothing else has to move.
- The interface is identified by **matching the address you reached the panel on**,
  not by assuming Media1, so a panel patched through a different port still works.
- A position already on the requested session is left alone.
- A DHCP interface is refused rather than pinned to a static address.
- The panel drops off the network as the change applies and returns on the new
  address. A disconnect after the update is sent is treated as success.
- Both actions have a confirm checkbox, like Reboot.

All Positions moves panels one at a time on purpose - five panels renumbering
simultaneously on one /24 is harder to unpick than five that moved in order.

### Other actions

- **Race Control: Resolve Session** - find the live address for one position and
  publish it to `rc_panel<n>_ip` / `rc_panel<n>_session`
- **Race Control: Resolve All Sessions** - refresh all five at once
- **Race Control: Flash Identify** - resolve and flash in one step

### Using it with any other action

`Resolve Session` publishes the address as a variable, so it composes with every
`(Custom IP)` action. Put two actions on a button:

1. **Race Control: Resolve Session** - Position: Panel 1
2. any `(Custom IP)` action, with Panel IP set to `$(riedel-smartpanel:rc_panel1_ip)`

A resolved session is reused for 20s by default, so the second press costs nothing.
Concurrent buttons aimed at one seat share a single probe.

### Variables

| Variable                 | Description                                   |
| ------------------------ | --------------------------------------------- |
| `rc_panel1_ip`           | Resolved IP of position 1, empty when offline |
| `rc_panel1_session`      | Online session for position 1, or `Offline`   |
| ...through `rc_panel5_*` |                                               |

## Network Interfaces

The module **discovers** a panel's interfaces when it connects rather than assuming
a fixed set, so interface dropdowns, variables and presets only ever list ports the
device actually has. Discovery comes from two responses:

- `/NetworkSettings/FetchNetworkSettings` names every configurable interface
- `/MediaPortAssignment/FetchMediaPortAssignment` names the media interfaces and
  the physical port each is mapped onto

An RSP-1232HL reports:

- **Config1**: Configuration network interface
- **Media1**: Main network interface (typically for control/media)
- **Media2**: Secondary media network interface
- **Expansion1**: Link to attached expansion panels. Never appears in network
  settings, so it is always probed; reports MAC and link state only, no IP.

### Logical interfaces vs physical ports

`Media1` and `Media2` are _logical_ interfaces. Each is assigned to one of the four
_physical_ ports - **ETH1** and **ETH2** are RJ45, **ETH3** and **ETH4** are SFP.
A panel shipped with Media2 on ETH4 is normal. Read the current mapping from
`media<n>_external_port`, and change it with **Set Media Port Assignment**.

> The panel replaces the whole assignment block on every update, so the action
> re-sends the other media interfaces unchanged. Reassigning the port that
> carries your control connection will drop it.

## Troubleshooting

### Cannot Connect

1. Verify the IP address is correct
2. Ensure the panel is powered on and accessible on the network
3. Check that no firewall is blocking WebSocket connections
4. Try pinging the device first

### Changes Don't Take Effect

- Some settings may require a device reboot
- Wait a few seconds after sending commands
- Check the connection status in Companion

## LiveView protocol (reference)

The panel's `/live-view` WebSocket (same host/port as the main `/websocket`) is **bidirectional** and is used by this module for both key monitoring and muting. Messages are JSON `{ "topic": string, "body": object }`, one message per frame. `keyId` on the wire is **0-based** (`keyId = keyNumber − 1`); `panelId` is `0` for the master and `1`–`4` for expansions.

**Notifications the panel emits** (consumed by _Monitor key presses_):

- `/LiveView/LeverStateChanged` — `{ panelId, keyId, leverState }`, `leverState` ∈ `Up` | `Down` | `Released`.
- `/LiveView/ButtonStateChanged` — `{ panelId, keyId, buttonState }`, `buttonState` ∈ `Pressed` | `Released`.
- `/LiveView/LeverKeyLedRingStateChanged` — `{ panelId, keyId, upperColor: { red, green, blue }, ... }`, high-frequency ring-colour updates. Not used for key or mute monitoring, but _Flash Identify_ reads it as a clock: the panel's identify blink is broadcast on this topic, so the flash counts real blink edges on key 0 of the master panel rather than synthesizing its own timing.

The panel only emits a notification on an **actual state change**, and it broadcasts to _all_ connected live-view clients (including the ones this module opens).

**Commands the panel accepts** (used by the mute actions):

- `/LiveView/SimulateButton` — `{ panelId, keyId, buttonState: "Pressed" | "Released" }`. _Toggle Mute on Key_ sends `Pressed`, holds ≥200ms (firmware minimum), then `Released` — a momentary rotary-encoder push.
- `/LiveView/SimulateLever` — `{ panelId, keyId, leverState: "Up" | "Down" | "Released" }`. A momentary lever flick (`Up`/`Down` then `Released`) is a separate way to toggle a key's mute latch on some configurations. Send the target keys one gesture each — a sustained state without the return-to-`Released` will not re-toggle on the next flick.

### Display content (how mute state is recovered)

`/LiveView/RequestDisplayContent` `{ panelId }` replies with **binary** frames (not JSON), and after `SubscribePanelEvents` the panel pushes an updated frame automatically whenever a display changes. Frame layout:

```
uint16 displayIndex | uint16 mimeLength | <mime, e.g. "image/jpg"> | <image bytes>
```

On an RSP-1232HL there are three displays:

| Index | Size     | Contents                           |
| ----- | -------- | ---------------------------------- |
| `0`   | 1284×248 | Left keybank — **keys 1–16**       |
| `1`   | 1284×248 | Right keybank — **keys 17–32**     |
| `2`   | 240×400  | Centre info display (no key cells) |

Each keybank image is an **8 × 2 grid** of key cells (top row first). A muted key draws a red crossed-speaker glyph in the **top-right** of its cell, so the module crops roughly `x: 72–99%`, `y: 2–30%` of each cell and measures the fraction of strongly-red pixels (`r>140`, `r−g>60`, `r−b>40`). The result is sharply bimodal — ~0.00 unmuted vs ~0.12–0.21 muted — so a 0.02 threshold separates them reliably on both dark and light (active) key backgrounds.

## Support

For issues or feature requests, please visit:
https://github.com/bitfocus/companion-module-riedel-smartpanel/issues
