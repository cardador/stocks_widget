# Stocks Widget — Ready to Use Guide

## ✅ What's Complete

The **stocks_widget** GNOME Shell extension is fully implemented and ready to install on your real session.

### Core Features Implemented

| Feature | Status |
|---------|--------|
| Panel button in top panel | ✅ Shows primary symbol price + change |
| Popup menu | ✅ Lists all configured symbols with name, price, change, % |
| Color coding | ✅ Green (gains) / Red (losses) / Gray (flat/error) |
| Settings schema | ✅ GSettings keys compile and work |
| Preferences UI | ✅ GTK4/Adw window with symbol list, toggles, spin rows |
| Auto-refresh | ✅ `GLib.timeout_add_seconds` driven by settings |
| Error handling | ✅ Per-symbol isolation; rate limits don't crash the shell |
| Cleanup | ✅ `disable()` removes timeout, disconnects signals, cancels requests |

### Verified Environment

- **OS:** Ubuntu 26.04.1 LTS
- **GNOME Shell:** 50.1 ("Tokyo") 
- **Session type:** Wayland (X11 removed)
- **libsoup:** 3.6.6 (GJS dependency, available in-process)
- **libadwaita:** 1.9.1 (GTK4 prefs UI)

### Data Source

- **Primary:** `https://query1.finance.yahoo.com/v8/finance/chart/{SYMBOL}?interval=1d&range=1d`
- **Fallback:** `https://query2.finance.yahoo.com/...` (same path)
- **Keyless** — no API key required

---

## 📦 How to Install

### Quick Start (Already Installed — Enable It!)

The extension is already installed in:
```
~/.local/share/gnome-shell/extensions/stocks-widget@marvin/
```

To enable it in your session:

1. **Log out and log back in** (required on GNOME 50 Wayland for the shell to rescan extensions)
2. After login, run:
   ```bash
   gnome-extensions enable stocks-widget@marvin
   ```
3. The panel button should appear near your top-right (near system tray).
4. Click it to open the menu showing your stock quotes.

### Alternative: Reinstall from Source

```bash
cd /home/marvin/projects/stocks_widget
zip -r /tmp/stocks-widget@marvin.zip \
    metadata.json extension.js prefs.js stylesheet.css \
    schemas/org.gnome.shell.extensions.stocks-widget.gschema.xml schemas/gschemas.compiled

gnome-extensions install --force /tmp/stocks-widget@marvin.zip
gnome-extensions enable stocks-widget@marvin
```

---

## ⚙️ Configuration

### Set Your Stock Symbols

Open Preferences from the panel menu or run:
```bash
gnome-extensions prefs stocks-widget@marvin
```

**Typical usage:**
- Enter symbols in the "Symbols" field, e.g.: `AAPL, MSFT, GOOGL, NVDA`
- The **first symbol** appears in the top panel.
- All symbols list in the popup menu below.

### GSettings Keys (Direct Editing)

```bash
# View all settings for this extension
GSETTINGS_SCHEMA_DIR=/home/marvin/projects/stocks_widget/schemas \
    gsettings list-recursively org.gnome.shell.extensions.stocks-widget

# Example: Set your preferred symbols
gsettings set org.gnome.shell.extensions.stocks-widget symbols "['AAPL', 'MSFT', 'GOOGL']"

# Adjust refresh interval (30s–24h)
gsettings set org.gnome.shell.extensions.stocks-widget refresh-interval 300

# Toggle panel fields
gsettings set org.gnome.shell.extensions.stocks-widget show-symbol true
gsettings set org.gnome.shell.extensions.stocks-widget show-change true
gsettings set org.gnome.shell.extensions.stocks-widget show-percentage true
```

### Panel Display Options

| Key | Default | Description |
|-----|---------|-------------|
| `symbols` | `['AAPL', 'MSFT', 'GOOGL']` | Ticker symbols, comma-separated. First symbol = panel button. |
| `refresh-interval` | `300` | Seconds between updates (30–86400). |
| `show-symbol` | `true` | Show ticker next to price in panel. |
| `show-change` | `true` | Show absolute change in panel. |
| `show-percentage` | `true` | Show % change in panel. |
| `decimal-places` | `2` | Decimal precision for prices (0–4). |

---

## 🎯 What You'll See

### Top Panel Button

Shows:
- Symbol ticker (if `show-symbol=true`)
- Current price (bold)
- Change amount + % (green/red based on up/down/flat)

Example panel display:
```
MSFT   $3,724.18 (+$0.42%)
```

### Popup Menu (click the button)

Lists every configured symbol with:
- Ticker + company name
- Current price
- Change amount and percentage
- Separator → "Refresh Now" / "Preferences"

---

## 🛠️ Troubleshooting

| Symptom | Fix |
|---------|-----|
| **Button missing after install** | Log out/in — GNOME 50 Wayland requires restart to load extensions. |
| **"Unavailable" for some symbols** | Yahoo rate-limiting (429). Wait and press "Refresh Now", or try different symbols. |
| **"No symbols configured"** | Open Preferences and add tickers. |
| **Schema not found errors** | Run `glib-compile-schemas schemas/` from project root. |
| **Extension unloads itself** | Check journal for errors: `journalctl -f -o cat /usr/bin/gnome-shell` — rate limits or fetch failures are normal and expected. |

### Rate Limits & Errors (Expected)

Yahoo Finance returns HTTP 429 (rate limited) occasionally. The extension handles this gracefully:
- Affected symbols show as "Unavailable" temporarily.
- Other symbols continue to work normally.
- Press "Refresh Now" in the menu to re-fetch all quotes.

### View Logs

```bash
journalctl -f -o cat /usr/bin/gnome-shell | grep "Stocks Widget"
```

---

## 🧪 Testing Without Live Shell (Optional)

If you want to verify the extension loads correctly without touching your real session:

```bash
cd /home/marvin/projects/stocks_widget
export XDG_DATA_HOME=/tmp/gs-test/data
export XDG_CONFIG_HOME=/tmp/gs-test/config
export XDG_RUNTIME_DIR=/tmp/gs-test/runtime
mkdir -p "$XDG_DATA_HOME/gnome-shell/extensions" "$XDG_CONFIG_HOME" "$XDG_RUNTIME_DIR"
chmod 700 "$XDG_RUNTIME_DIR"

cp -r . "$XDG_DATA_HOME/gnome-shell/extensions/stocks-widget@marvin"
glib-compile-schemas "$XDG_DATA_HOME/gnome-shell/extensions/stocks-widget@marvin/schemas"

dbus-run-session -- bash -c '
  gsettings set org.gnome.shell disable-user-extensions false
  gsettings set org.gnome.shell enabled-extensions "[\"stocks-widget@marvin\"]"
  timeout 30 gnome-shell --headless --wayland --no-x11 \
      --wayland-display=wayland-test > /tmp/gs-test/shell.log 2>&1 &
  sleep 20
  gnome-extensions list --enabled | grep stocks
  kill %1
'

grep -E "JS ERROR|Gjs-CRITICAL" /tmp/gs-test/shell.log || echo "No errors found ✓"
```

---

## 📝 Architecture Notes (For Reference)

### Why This Design?

- **GNOME Shell 50:** No global `fetch` in GJS → use libsoup 3 (`gi://Soup?version=3.0`).
- **Panel button:** Inherits from `PanelMenu.Button`, which is a `ButtonBox` (supports `add_child()`).
- **Preferences UI:** Uses GTK4/Adwaita widgets; registered via `ExtensionPreferences.fillPreferencesWindow`.
- **Async fetch pattern:** Per-symbol parallel fetch with error isolation. Each failure doesn't block others.
- **Cleanup in `disable()`:** Essential to avoid memory leaks and dangling timeouts when the extension is unloaded.

### File Structure

```
stocks_widget/
├── metadata.json              # Extension identity, shell-version: ["50"]
├── extension.js               # Main logic, PanelMenu.Button subclass
├── prefs.js                   # GTK4/Adw preferences window
├── stylesheet.css             # Panel and menu styling
├── schemas/
│   ├── org.gnome.shell.extensions.stocks-widget.gschema.xml
│   └── gschemas.compiled      # Compiled schema (regenerate if XML changes)
├── README.md                  # User documentation
├── SESSION.md                 # Technical design + API verification notes
├── PROGRESS.md                # Implementation status
└── simple-stub-server.py      # Optional: local server for isolated testing
```

---

## 🚀 First Run Checklist

Before trying it for the first time:

- [ ] You've logged out and back in (required on GNOME 50 Wayland)
- [ ] Extension is installed: `gnome-extensions list | grep stocks-widget@marvin`
- [ ] Extension is enabled: `gnome-extensions enable stocks-widget@marvin`
- [ ] Add your preferred symbols via Preferences or GSettings
- [ ] Click the panel button and confirm quotes appear
- [ ] Open menu → "Refresh Now" if any symbols show as unavailable

---

## 📬 Support & Troubleshooting Resources

- **Live shell logs:** `journalctl -f -o cat /usr/bin/gnome-shell`
- **Extension info:** `gnome-extensions info stocks-widget@marvin`
- **Project files:** `/home/marvin/projects/stocks_widget/`
- **Design docs:** [SESSION.md](./SESSION.md), [PROGRESS.md](./PROGRESS.md)

---

**🎉 You're ready to go! Log out, log back in, enable the extension, and enjoy your live stock quotes.**
