# Panel Manager

A web app that connects straight to Riedel Smart Panels, shows their live state and runs actions when a key, lever or dial is used. It replaces the per-connection setup in the Companion module with one page per panel.

Live on vsrv-cmp-01: http://10.46.85.11:8090

## What it does

- **Panels.** Add a panel by IP or as a race control seat (the address follows whichever session is online).
- **Seats.** The Seats page is a table of race control seats by session: rename seats and sessions, and set the address of each seat in each session. "Fill from pattern" fills the whole table from subnet, base and step. Saving refuses an address used twice and removing a seat a panel still uses; a panel on a seat whose addresses changed reconnects. Panels can be imported from the Smart Panel connections already in Companion; imported panels start switched off.
- **Watched keys.** Only watched keys publish variables and fire rules. Toggle a key in its side panel.
- **Copy and move keys.** The copy and cut icons on a key's side panel put the key on a clipboard; open another key, on any panel, and paste. The target becomes watched and its rules are replaced by the copied ones (`POST /api/keys/paste`, one save). Cut clears the source key after the paste. Steps aimed at the key's own attached panel follow it to the new one.
- **Rules.** One rule per key and trigger (press, release, lever up/down/centre, dial turn). A rule has an optional condition and one or more steps, each a list of actions that run in order. With several steps, each fire runs the next step and wraps back to step 1 after the last; the position is kept in memory and starts at step 1 after a restart. Actions can be copied, cut and pasted between rules (the clipboard is kept in the browser and expires 10 minutes after copying, as does the key clipboard), and reordered by dragging the step number or with the arrows.
- **Only if.** A rule's condition is built from rows of variable, comparison (is, is not, more or less than, at least, at most, on, off) and value, matched as all or any. It is stored as an expression such as `$(rc1:session) == "Race" && $(custom:armed)`; expressions the rows cannot show (brackets, a mix of `&&` and `||`) open as text. A key or lever row ("Expansion 1, Key 9, lever down") is written as `$(slug:p1_key_9_lever) == "Down"` (or `key_N_button == "Pressed"` for held), and saving a rule watches any key its condition reads. Lever variables are always Up, Down or Centre. `src/shared/condition.ts` converts between the two.
- **Reboot.** The panel header has a Reboot button (a second click confirms) and rules have a Reboot panel action. Both send `/Reboot/RebootDevice` on the status link and refuse when the panel is not connected.
- **Variables.** `$(namespace:name)`, the same syntax as Companion. Each panel publishes under its variable id. `custom:` holds user variables, `internal:` has time and counts, and `event:` (key, sub_panel, trigger, steps, panel) is available inside a rule. Any other namespace is read from Companion's HTTP API, so `$(RC1-RD:key_5_muted)` or another module's variables work in conditions too.

### Panel variables

| Variable | Value |
| --- | --- |
| `link`, `keys`, `host`, `seat`, `session` | Connection state, key event link, resolved address, race control seat and session |
| `device_name`, `firmware_version`, `panel_type`, `serial_number` | Device info |
| `health`, `alarm_count`, `ptp_status`, `ptp_master`, `identify`, `artist_status`, `artist_name` | Status |
| `panels` | Attached panels, e.g. `0,1` |
| `key_N_muted`, `key_N_volume`, `key_N_lever`, `key_N_button` | Per watched key. Expansion panels add a prefix: `p1_key_N_muted` |
| `muted_keys`, `last_key`, `last_trigger`, `last_steps` | Summaries |
| `key_N_<trigger>_step` | Step the next fire runs, for rules with more than one step, e.g. `key_5_press_step` |

Mute and volume are read from the rendered key displays (the panel API has no field for them), using the same method as the Companion module.

### Actions

The action picker groups them:

| Group | Actions |
| --- | --- |
| Keys | Toggle mute, mute keys, unmute keys (only press keys not already in that state, using the read mute state), press keys, turn key volume, toggle mute on any page via Artist (RRCS) |
| Panel | Identify, reboot |
| Network | Set IP address (static or DHCP, per interface; blank fields keep the panel's value), assign a media interface to ETH1-4 |
| Variables | Set variable |
| Companion | Press a Companion button, set a Companion custom variable |
| Other | HTTP request, wait, write to log |

Network actions read the panel's current settings, change one interface and send the whole block back, as the panel's own page does; the panel's `result` is checked. Changing the address the manager reaches the panel on drops the link, which counts as done; a panel added by IP then needs its address edited. The group of each action is `group` in `src/shared/actions.ts`, and the order of groups is `ACTION_GROUPS`.

## Layout

```
src/server/        Node service
  index.ts         entry: env, wiring
  panel/           one panel: sockets, status replies, display decoding, race control lookup
  manager.ts       connections, rules and actions
  http.ts          JSON API, static files, /live socket
  expressions.ts   $(ns:name) substitution and conditions (no eval)
  store.ts         config in one JSON file, written atomically
src/shared/        types, action definitions and key specs used by both sides
src/web/           React app (Vite)
test/              vitest, including a simulated panel
scripts/           deploy.sh, simulate.ts
```

The RRCS client is a copy of `../src/rrcs.ts`; keep the two in step.

## Run, test, build

```sh
npm install
npm test                       # unit and integration tests
npm run typecheck
npx tsx scripts/simulate.ts 3  # three fake panels on 127.0.0.1:9101-9103
npm run dev:server             # API on :8090
npm run dev:web                # page on :5173, proxied to :8090
npm run build                  # dist/server.js (single bundled file) and dist/web/
```

Environment: `PORT` (8090), `HOST` (0.0.0.0), `DATA_FILE` (`~/.panel-manager/data.json`), `COMPANION_DB` (Companion's `db.sqlite`, for import).

## Deploy

```sh
npm run deploy
```

This builds, runs the tests, copies `dist/` to `~/panel-manager` on vsrv-cmp-01, installs Node 22 in `~/.local/node-v22` if needed and restarts the `panel-manager` user service. The config file is never touched by a deploy.

On the host:

```sh
systemctl --user status panel-manager
journalctl --user -u panel-manager -f
```

The service only survives logout and reboot with linger on (`sudo loginctl enable-linger mbarlow`, once).

## Decisions

- Separate service rather than more Companion module code: Companion's one-connection-per-panel model is what made the setup messy.
- It runs alongside Companion. A panel driven by both will fire actions twice, so move a panel's key actions here and turn off key events on its Companion connection.
- No database: the config is small and one JSON file is easy to back up and read.
- No Save buttons. Rules, seats, settings and panel edits save 0.6 to 0.8 s after the last change (`src/web/autosave.ts`), and anything still waiting is sent when the editor closes. A new rule is created as soon as its trigger is picked; a new panel still needs Add.
- Login is optional (Settings). With a password set, every API call and the live socket need the session cookie, and writes from other origins are refused.
