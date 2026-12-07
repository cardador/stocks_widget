# Project Guidelines — stocks_widget

A **GNOME Shell 50** extension (Ubuntu 26.04.1, Wayland) that shows stock quotes in the
top panel, written in GJS (ESM) with a GTK4/libadwaita preferences UI.

## Session handoff (read this first)

**Always read [`SESSION.md`](../SESSION.md) at the start of a session in this repo.**
It contains the verified environment facts, the confirmed GNOME 50 API surface, the
validated data-source contract, the locked-in design decisions, the planned file list,
and the ordered **Next Steps**. Do not re-derive that research — it was verified
empirically on this machine.

Keep `SESSION.md` up to date as work progresses (status table, new findings, next steps).

## Hard constraints (already verified — do not re-litigate)

- **Target GNOME Shell 50** (`shell-version: ["50"]`). Shell JS is compiled into
  `/usr/lib/gnome-shell/libshell-18.so`; inspect it with
  `gresource extract /usr/lib/gnome-shell/libshell-18.so /org/gnome/shell/ui/<file>.js`.
- **No global `fetch` in GJS.** Use libsoup 3 (`gi://Soup?version=3.0`).
  `Soup.Message.set_user_agent` does **not** exist — set the UA on the `Soup.Session`
  or via `msg.get_request_headers()`.
- **Data source is Yahoo Finance** (`query1` → `query2` fallback). Stooq is geo-blocked.
  An invalid symbol returns HTTP 200 with `chart.result === null` — handle it per-symbol.
- **Standalone `gjs -m` scripts need a `GLib.MainLoop`** or async callbacks never fire.
- **Wayland only** — GNOME 50 removed the X11 session.

## Code style

- ESM modules (`import`/`export`), 4-space indent, semicolons, single quotes.
- GNOME Shell code: `GObject.registerClass` for widgets; `this.getLogger()` for logging
  (never `console.log` in the shell process).
- Always clean up in `disable()`: destroy actors, remove `GLib` timeouts, disconnect
  `Gio.Settings` handlers, cancel in-flight requests.
- Never assume a network request succeeds — every fetch path needs error handling and
  must not throw into the shell's main loop.

## Build and test

```bash
glib-compile-schemas schemas/
gnome-extensions install --force --print-uuid .
gnome-extensions enable stocks-widget@marvin
journalctl -f -o cat /usr/bin/gnome-shell
```

There is no automated test suite yet. Validate by loading the extension in the shell and
watching the journal for errors.
