# stocks_widget — Local Session Handoff

> **Last updated:** 2026-12-07 · **Status:** Alpha Vantage daily fallback installed; key entry and live validation pending
> This file is the single source of truth for the *research and design*.
> **For implementation status and how to resume, see [PROGRESS.md](./PROGRESS.md).**
> When resuming: read PROGRESS.md first, then this file, then start at [Next Steps](#next-steps).

---

## 1. Goal

Build a **GNOME Shell 50** extension named `stocks_widget` that displays live stock
quotes in the GNOME Shell top panel.

- Workspace: `/home/marvin/projects/stocks_widget`
- Target runtime: GNOME Shell **50.1** ("Tokyo") on **Ubuntu 26.04.1 LTS**, **Wayland only**
- Data sources: optional **Finnhub**, **Alpha Vantage** daily fallback, and **Yahoo Finance**
- Fully configurable through **GSettings** + an **Adw/GTK4 preferences UI**

---

## 2. Current Status

| Area | State |
|------|-------|
| Environment discovery | ✅ Done |
| GNOME 50 API verification | ✅ Done |
| Yahoo data-source selection & validation | ✅ Done |
| `metadata.json` | ✅ Written |
| GSettings schema | ✅ Written & compiles |
| `extension.js` (Yahoo, Finnhub, Alpha Vantage daily) | ✅ Implemented and installed |
| `prefs.js` (provider password entries) | ✅ Implemented and installed |
| `stylesheet.css` / `README.md` | ✅ Written |
| Install / enable / load in real shell | ✅ Verified (`State: ACTIVE`) |

See **[PROGRESS.md](./PROGRESS.md)** for the detailed status table, verified evidence,
remaining validation work, and the safe end-to-end test recipe.

**Current implementation notes:** Finnhub is attempted first when configured,
then Alpha Vantage daily global equity data, then Yahoo `query1`/`query2`.
Alpha Vantage quotes are cached per symbol per UTC calendar day to respect the
free-tier daily request limit. Both API keys are stored in GSettings, which does
not encrypt them.

**Two corrections to the notes below, discovered during implementation:**

- `gnome-extensions install` requires a **zip bundle**, not a directory (the directory
  form in §8/§9 fails with `Is a directory`).
- `Soup.Message.get_status()` **throws** for statuses absent from the `Soup.Status`
  enum (e.g. 429). Read the plain integer `message.status_code` instead.

---

## 3. Verified Environment

| Item | Value |
|------|-------|
| OS | Ubuntu 26.04.1 LTS |
| GNOME Shell | 50.1 (`50.1-0ubuntu1.5`) |
| Session | Wayland (X11 removed in GNOME 50) |
| GJS | 1.88.0 (ESM modules) |
| libsoup | 3.0 (3.6.6) — **is a gnome-shell dependency**, so usable in-process |
| GTK4 | 4.22.4 |
| libadwaita | 1.9.1 (`Adw.SpinRow` available) |
| Tools | `gjs`, `glib-compile-schemas`, `gnome-extensions` all present |
| User extension dir | `~/.local/share/gnome-shell/extensions/` (exists, empty) |

### Critical gotcha — where the shell's JS lives

GNOME 50 does **not** ship loose JS under `/usr/share/gnome-shell/js`. The shell JS is
compiled into a GResource library:

```bash
SHELL_LIB=/usr/lib/gnome-shell/libshell-18.so
gresource extract $SHELL_LIB /org/gnome/shell/ui/panelMenu.js
```

Use this to re-check any API before relying on it.

---

## 4. Verified GNOME 50 APIs

| Import | Exports confirmed |
|--------|-------------------|
| `resource:///org/gnome/shell/extensions/extension.js` | `Extension` (has `openPreferences()`), `gettext`, `ngettext`, `pgettext`, `InjectionManager` |
| `resource:///org/gnome/shell/ui/panelMenu.js` | `Button` (`GObject.registerClass`), `ButtonBox` |
| `resource:///org/gnome/shell/ui/popupMenu.js` | `PopupBaseMenuItem`, `PopupMenuItem`, `PopupSeparatorMenuItem`, `PopupSwitchMenuItem` |
| `resource:///org/gnome/shell/ui/main.js` | `Main.panel.addToStatusArea(role, indicator, position, box)` (panel.js:712) |

### Porting notes

- **GNOME 50:** no relevant changes to `metadata.json`, `extension.js`, or `prefs.js`
  versus GNOME 45+. New APIs: `actor.easeAsync()`, `logErrorUnlessCancelled()`,
  `Slider.addMark()/clearMarks()`, `Main.timeLimitsManager`.
  `show-restart-message` / `restart` signals no longer fire on `global.display`;
  `RunDialog._restart()` removed.
- **GNOME 49 breaks still relevant:** `Meta.Rectangle` → `Mtk.Rectangle`;
  `Clutter.ClickAction()` → `ClickGesture()`; `Meta.Window.is_maximized()`;
  `CursorTracker.inhibit/uninhibit_cursor_visibility()`; `AppMenuButton` removed;
  `DoNotDisturbToggle`; `OsdWindowManager.show/showOne/showAll`.

---

## 5. Verified Data Source — Yahoo Finance

**Endpoint (keyless):**

```
https://query1.finance.yahoo.com/v8/finance/chart/{SYMBOL}?interval=1d&range=1d
```

Fallback host: `https://query2.finance.yahoo.com/...` (also confirmed working).

**Response shape:**

```jsonc
{
  "chart": {
    "result": [{
      "meta": {
        "symbol": "MSFT",
        "shortName": "Microsoft Corporation",
        "longName": "...",
        "currency": "USD",
        "regularMarketPrice": 472.31,
        "regularMarketChangePercent": -0.663,
        "chartPreviousClose": 475.46,
        "regularMarketTime": 1796231661,
        "exchangeName": "NMS"
      }
    }],
    "error": null
  }
}
```

**Invalid symbol** → HTTP **200** with `chart.result === null` and
`chart.error = {code: "Not Found", description: "No data found, symbol may be delisted"}`.
Handle this per-symbol as a user-visible error, **not** as a crash.

**Rejected:** Stooq (`stooq.com` / `stooq.pl`) is geo-blocked and returns an HTML error
page. Do not use it.

---

## 6. Verified libsoup 3 Usage in GJS

GJS has **no global `fetch`** — use libsoup 3.

```js
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

const session = new Soup.Session();
session.set_user_agent('Mozilla/5.0 (X11; Linux x86_64) ...');   // UA lives on the SESSION

const msg = Soup.Message.new('GET', url);
// msg.get_request_headers().append('User-Agent', ua);            // also works
session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, null, (s, result) => {
    const bytes = s.send_and_read_finish(result);
    const text = new TextDecoder().decode(bytes.get_data());
});
```

**Gotchas:**

- `Soup.Message.set_user_agent` **does not exist** in Soup 3 (it was Soup 2).
- `Soup.Message.new('GET', uri)` is a static constructor.
- `send_and_read_finish()` returns `GLib.Bytes`; decode with `new TextDecoder().decode(bytes.get_data())`.
- Standalone `gjs -m` scripts **exit before async callbacks fire** unless you run a
  `GLib.MainLoop`. The shell already runs one, so the extension itself needs no loop —
  but any standalone test script does.

---

## 7. Design Decisions (already locked in)

- **Panel button** shows the *primary* (first configured) symbol: price + change.
- **Popup menu** lists every configured symbol: symbol, name, price, absolute change, %.
- **Colors:** green for positive change, red for negative.
- **Refresh:** `GLib.timeout_add_seconds` driven by the `refresh-interval` setting.
- **Host fallback:** try `query1`, then `query2` on failure.
- **Per-symbol error isolation:** one bad ticker must not break the others.
- **Full teardown in `disable()`:** destroy actor, remove timeout, disconnect settings
  handlers, cancel in-flight requests.

### Planned GSettings schema (`org.gnome.shell.extensions.stocks-widget`)

| Key | Type | Default | Range / Notes |
|-----|------|---------|---------------|
| `symbols` | `as` | `['AAPL','MSFT','GOOGL']` | comma-separated in prefs UI |
| `refresh-interval` | `i` | `300` | seconds, 30–86400 |
| `show-symbol` | `b` | `true` | show ticker text in panel |
| `show-change` | `b` | `true` | show absolute change |
| `show-percentage` | `b` | `true` | show % change |
| `decimal-places` | `i` | `2` | 0–4 |
| `finnhub-api-key` | `s` | `''` | optional token; stored unencrypted in GSettings |
| `alpha-vantage-api-key` | `s` | `''` | optional daily global equity token; stored unencrypted in GSettings |

### Planned files

```
/home/marvin/projects/stocks_widget/
├── metadata.json
├── extension.js
├── prefs.js
├── stylesheet.css
├── README.md
├── SESSION.md                      ← this file
├── .github/copilot-instructions.md
└── schemas/
    ├── org.gnome.shell.extensions.stocks-widget.gschema.xml
    └── gschemas.compiled           ← generated
```

`metadata.json` essentials: uuid `stocks-widget@marvin`, `shell-version: ["50"]`,
`settings-schema: "org.gnome.shell.extensions.stocks-widget"`, plus `name`,
`description`, `version`, `url`.

---

## 8. Next Steps

> **Status: steps 1–5 are complete; step 6 is partially verified.** Live success-path
> rendering is still blocked by Yahoo IP rate-limiting — see
> [PROGRESS.md](./PROGRESS.md) for the remaining validation work and the safe
> isolated test recipe. The steps below are kept as the original plan of record.

Original implementation steps (complete). Current continuation:

1. Validate the new schema, JS syntax, and preferences widget.
2. Test the exchange mappings and fallback paths, then rebuild/install the bundle:
   ```bash
   glib-compile-schemas schemas/
   zip -r /tmp/stocks-widget@marvin.zip metadata.json extension.js prefs.js stylesheet.css schemas/
   gnome-extensions install --force /tmp/stocks-widget@marvin.zip
   ```
3. Configure the Finnhub token in Preferences (never commit it), then test quotes for
   the symbols in the user's list. A logout/login may be required for the shell to
   reload an installed extension on Wayland.

---

## 9. Command Reference

```bash
# Inspect shell JS (GNOME 50)
gresource extract /usr/lib/gnome-shell/libshell-18.so /org/gnome/shell/ui/panelMenu.js

# Compile the schema
glib-compile-schemas /home/marvin/projects/stocks_widget/schemas/

# Install / enable / inspect
gnome-extensions install --force --print-uuid /home/marvin/projects/stocks_widget
gnome-extensions enable stocks-widget@marvin
gnome-extensions list --enabled
gnome-extensions prefs stocks-widget@marvin

# Shell log
journalctl -f -o cat /usr/bin/gnome-shell

# Standalone GJS test (needs an explicit MainLoop for async work)
gjs -m /tmp/probe.js
```

> Note: `gnome-extensions install --help` is **not** a valid flag — it prints
> "Unknown option --help". Use `gnome-extensions install` with no args for usage.

---

## 10. Open Questions / Future Ideas

- Should the panel show only the primary symbol, or a compact multi-symbol summary?
- Add sparkline charts in the popup? (Yahoo chart JSON includes `indicators.quote`.)
- Cache last-known quotes to disk so the panel shows something before the first fetch.
- Support per-symbol currency formatting (meta.currency is available).
