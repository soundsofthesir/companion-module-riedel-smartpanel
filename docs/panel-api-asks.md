# SmartPanel API asks

For Riedel product development. The authentication findings are in
[panel-security-note.md](./panel-security-note.md) and go to a security contact
separately.

---

Hi,

We run a fleet of SmartPanels (RSP-1232HL / 1216HL plus ESP expansions, FW 2.0.1)
driven from Bitfocus Companion, so an operator gets one button for things that
otherwise take several steps on the panel: focus-mute a group of keys and undo it
cleanly, gang one rotary across several conferences, have a key press on the panel
trigger something else, flash a key or a panel to find it.

Most of it works. We're on `/websocket` and `/live-view` and the transport has
been fine. We've hit six things we can't get past, and we'd rather ask than keep
guessing which are possible, which are coming, and which are us going about it
the wrong way.

**1. Mute and volume state aren't in the API.** We can't read whether a key is
muted, or what its level is. We haven't found a field for either. At the moment
we take the pushed display JPEGs, crop each key cell and detect the red
crossed-speaker glyph by pixel count; volume comes from the width of the rendered
volume bar. A theme change in a point release would break that without any error.
Mute and level in `FetchPanelState`, with change notifications, would cover this
and most of what follows.

**2. Key operations only reach the displayed shift page.** No topic reports which
page is up, and no key operation takes a page argument. A button meaning "mute the
director" only does the right thing if the operator is already on that page.

**3. RRCS reaches other pages but can't read state.** `PressKeyEx` gets to any
page. There's no RRCS call to read mute state, so it can only toggle, and pressing
twice puts you back where you started. That rules it out for a hot button. Either
a read call or a set-mute would fix it.

**4. No supported way to drive a key's LED ring.** We wrote a daemon onto a
modified image talking to `/dev/riedel/leds_lever`, with a patch to
carbon-renderer so our writes don't fight Artist. We'd rather not maintain that.
Is there a supported route to borrow a ring and hand it back?

**5. The live-view display stream isn't filtered.** It's about 55 KB per visible
change and goes to every connected client whether it subscribed or not. We only
take it because it's the only place mute and volume exist.

**6. The WebSocket has no error response.** A wrong socket, an unknown topic and a
bad argument all come back as silence, so working out which one you've done is
trial and error.

We've sent a separate note to your security team about authentication on the
control interfaces. Nothing in it blocks the above, but we'd rather it reached the
right people than sat in a product thread.

We're happy to share what we've written up: the port map, the full topic list with
observed responses, the LED wire format, and our read-only probe scripts. We have
a bench panel we can test anything against. Nothing above was done on a production
unit.

Thanks,
