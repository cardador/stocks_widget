# stocks_widget — Progress

> **Updated:** 2026-12-07 · Companion to [SESSION.md](./SESSION.md) (research + locked-in design).
> This file tracks implementation status and exactly how to resume.

---

## Status at a glance

| Area | State |
|------|-------|
| `metadata.json` | ✅ Written (pre-existing, verified) |
| GSettings schema + compile | ✅ Written & compiles |
| `extension.js` | ✅ Written |
| Yahoo exchange-prefix mapping | ✅ Implemented for AMS, ETR, BIT, LON, NASDAQ, NYSE, NYSEARCA |
| Optional Finnhub fallback | ✅ Implemented; needs API key and live verification |
| Finnhub key preferences/schema | ✅ Implemented; validation pending |
| Alpha Vantage global daily fallback | ✅ Implemented; awaits user key entry and live validation |
| Alpha Vantage daily cache | ✅ One request per symbol per UTC day |
| `prefs.js` | ✅ Written |
| `stylesheet.css` | ✅ Written |
| `README.md` | ✅ Written |
| Install as bundle | ✅ Rebuilt and reinstalled with Alpha Vantage support |
| Enable/load in real GNOME 50 | ✅ Reloaded; `State: ACTIVE` |
| Lifecycle (enable/disable/re-enable) | ✅ Verified |
| Prefs UI read/write paths | ✅ Verified against real `prefs.js` |
| Exchange mappings | ✅ Verified for AMS, NASDAQ, NYSEARCA, ETR, BIT, LON |
| Finnhub integration | ✅ Implemented; live fetch awaits user's API key |
| First-quote latency | ✅ Incremental rendering; provider fallback optimized |
| Finnhub key | ✅ Configured and verified with GJS/libsoup against RXRX |
| Yahoo live access | ⚠️ HTTP 429 for all six configured tickers |
| Yahoo rate-limit handling | ✅ Five-minute cooldown added after HTTP 429 |
| Finnhub US tickers | ✅ RXRX and WDEF return valid quotes |
| Finnhub international tickers | ⚠️ HTTP 403 “You don't have access to this resource” for ASML.AS, RHM.DE, ISP.MI, LLOY.L |
| Live panel visual check (logout/login) | ⬜ Not done (needs user session restart) |

**Overall: Alpha Vantage support is installed and active. Syntax, schema, and ticker
mapping checks passed. The Alpha Vantage key setting is empty; user must enter and
save their key in Preferences before live provider validation. Alpha Vantage data
is daily, with the provider's 25 requests/day free limit.**

---

## What is done (with evidence)

1. **Verified the GNOME 50 API surface** by extracting the compiled shell JS
   (`gresource extract /usr/lib/gnome-shell/libshell-18.so ...`) before writing code.
   Confirmed: `PanelMenu.Button` is a `ButtonBox` (so `add_child()` works),
   `PopupBaseMenuItem` signal names, `Main.panel.addToStatusArea(role, indicator, position, box)`,
   and that extensions must `export default class extends Extension`
   (`extensionSystem.js` does `new extensionModule.default(...)`).

2. **Schema compiles**: `glib-compile-schemas schemas/` → clean.

3. **Both JS files pass a syntax check** (`node --input-type=module --check`).

4. **Extension loads in a real GNOME Shell 50.1 headless instance** (isolated
   `dbus-run-session`), reporting `Enabled: Yes / State: ACTIVE`, and the runtime
   log showed the extension's own logger output:
   `GNOME Shell-WARNING **: [Stocks Widget] Could not update: AAPL, GOOGL`.
   That single line proves: module load, `getSettings()`, `getLogger()` prefix,
   the Soup 3 async fetch path, per-symbol error isolation, and the refresh timer.

5. **No `JS ERROR`, no `Gjs-CRITICAL`, and no CSS/St unknown-property warnings** in
   the shell log (only an unrelated `NM.Object::client` warning from another component).

6. **Full lifecycle verified**: enable → ACTIVE, disable → INACTIVE, re-enable → ACTIVE,
   all without errors. Confirms `disable()` teardown and clean re-init.

7. **`prefs.js` verified against the real module** (loaded with the Extensions
   gresource registered + `GI_TYPELIB_PATH=/usr/lib/gnome-shell/girepository-1.0`):
   - widget tree builds (page "Stocks Widget" + 3 groups)
   - symbols entry: `'tsla, nvda; tsla  brk-b'` → `["TSLA","NVDA","BRK-B"]`
     (uppercase, de-duplicated, comma/semicolon/space split)
   - switches, spin rows write correctly
   - out-of-range values are clamped by the schema range (`decimal-places 99 → 4`,
     `refresh-interval 1 → 30`)

8. **Cancellation handling verified**: `session.abort()` rejects with a `GLib.Error`
   where `error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)` is `true`, so a
   teardown never produces a spurious "Could not update" warning.

---

## What is still missing

### 1. Success-path rendering (not yet verified) — the main open item

Yahoo Finance is returning **HTTP 429 (rate limited)** for this machine's IP for all
symbols on both `query1` and `query2` (confirmed with `curl` too, so it is not the
extension). Because of that we have only exercised the *error* path end to end; we have
not yet observed a real quote rendered in the panel/menu.

**Planned fix — local stub server (no external network):**

1. Create a stub HTTP server that serves the Yahoo chart JSON shape, using a symbol
   prefix that `QuoteService`'s host-fallback logic accepts. The cleanest approach
   (do not ship it — test-only) is a temporary local edit or an env-var override for
   the host list, since the code hardcodes `query1`/`query2`.
   - Simplest robust route: run the stub on `127.0.0.1`, and in the *test copy* of
     `extension.js` only, add `https://127.0.0.1:PORT` as the first host. Revert after.
2. Run the shell in a **fully isolated** environment so the user's real session is never
   touched (see "Isolation recipe" below).
3. Assert: a valid symbol renders a price; an invalid symbol shows "Unavailable";
   percentage/change formatting and up/down/flat colour classes are applied.

### 2. Live visual confirmation

The running user session does **not** rescan the extensions directory, so
`gnome-extensions enable stocks-widget@marvin` fails in the *current* login until the
shell restarts. A **logout/login** is required for the panel button to appear (this is
expected on Wayland GNOME 50, not a bug).

### 3. Optional polish (from SESSION.md §10 — not required)

- Multi-symbol summary in the panel; sparklines; on-disk quote cache; per-symbol
  currency formatting.

---

## Critical gotchas discovered (do not re-derive)

- **`Soup.Message.get_status()` throws** for statuses missing from the `Soup.Status`
  enum (e.g. 429): `429 is not a valid value for enumeration Status`. Always read the
  plain integer **`message.status_code`** instead. (`extension.js` does this.)
- **`gnome-extensions install` needs a zip bundle**, not a directory. SESSION.md §8/§9
  shows the directory form, which fails with `Is a directory`. Build a zip first.
- **Yahoo rate-limits bursts**; requests must be spaced. Per-symbol isolation means a
  429 only marks that symbol unavailable for the cycle.
- **Standalone `gjs -m` scripts need an explicit `GLib.MainLoop`** or async callbacks
  never fire (SESSION.md already noted this; re-confirmed).
- **`prefs.js` cannot be imported outside the Extensions app** unless you register
  `/usr/share/gnome-shell/org.gnome.Shell.Extensions.src.gresource` and set
  `GI_TYPELIB_PATH=/usr/lib/gnome-shell/girepository-1.0` (the `Shew` typelib lives only
  there).
- **`Adw.EntryRow.text = …` fires `changed`**, and `Adw.SpinRow.value = …` /
  `Adw.SwitchRow.active = …` fire their notify signals — hence the `_loading` guard in
  `prefs.js` that prevents write-back loops while initialising.
- **St CSS supports a limited property set.** Only use properties from
  `/org/gnome/shell/theme/gnome-shell-light.css` (in
  `gnome-shell-theme.gresource`). There are no built-in success/error colour classes, so
  explicit hex colours are used for up/down.
- **`dconf` isolation via `DCONF_PROFILE`/`XDG_CONFIG_HOME` did NOT isolate writes** —
  `gsettings set` still wrote the real `~/.config/dconf/user`. Use
  **`GSETTINGS_BACKEND=keyfile` + `XDG_CONFIG_HOME=<tmp>`** for true isolation
  (verified: writes land in `<tmp>/glib-2.0/settings/keyfile` and the real DB is untouched).
  Also isolate `XDG_DATA_HOME=<tmp>` so the shell only sees a copy of the extension.

---

## Isolation recipe (safe end-to-end testing)

Never point a test shell at the user's real config. Use:

```bash
export XDG_DATA_HOME=/tmp/gs-e2e/data          # shell finds ONLY the test copy of the extension
export XDG_CONFIG_HOME=/tmp/gs-e2e/config      # keyfile-backed settings
export XDG_RUNTIME_DIR=/tmp/gs-e2e/runtime
export GSETTINGS_BACKEND=keyfile
export GSETTINGS_SCHEMA_DIR=/tmp/gs-e2e/data/gnome-shell/extensions/stocks-widget@marvin/schemas
chmod 700 "$XDG_RUNTIME_DIR"
mkdir -p "$XDG_DATA_HOME/gnome-shell/extensions" "$XDG_CONFIG_HOME" "$XDG_RUNTIME_DIR"
cp -r <project> "$XDG_DATA_HOME/gnome-shell/extensions/stocks-widget@marvin"
glib-compile-schemas "$XDG_DATA_HOME/gnome-shell/extensions/stocks-widget@marvin/schemas"

dbus-run-session -- bash -c '
  gsettings set org.gnome.shell disable-user-extensions false
  gsettings set org.gnome.shell enabled-extensions "[\"stocks-widget@marvin\"]"
  gsettings set org.gnome.shell.extensions.stocks-widget symbols "[\"MSFT\",\"BADTICKER\"]"
  timeout 60 gnome-shell --headless --wayland --no-x11 \
      --wayland-display=wayland-test --virtual-monitor 1280x720 > /tmp/gs-e2e/shell.log 2>&1 &
  sleep 25
  gnome-extensions info stocks-widget@marvin | grep -E "Enabled|State"
  sleep 15
  kill %1
'
grep -nE "JS ERROR|Gjs-CRITICAL|Stocks Widget" /tmp/gs-e2e/shell.log
```

Then clean up `/tmp/gs-e2e` and confirm
`dconf dump /org/gnome/shell/extensions/stocks-widget/` is still empty.

---

## Current machine state (already cleaned up)

- Source files present in `/home/marvin/projects/stocks_widget` and installed to
  `~/.local/share/gnome-shell/extensions/stocks-widget@marvin`.
- Real user dconf for this schema has **no explicit keys** (defaults only).
- The live session's `enabled-extensions` is unchanged (`['stocks@infinicode.de']`).
- All `/tmp` test scaffolding has been removed.

## How to resume

1. Read this file, then SESSION.md.
2. Do the **stub-server success-path test** using the isolation recipe above.
3. Ask the user to log out/in, then run `gnome-extensions enable stocks-widget@marvin`
   and visually confirm the panel button.
4. Update this file's status table.
