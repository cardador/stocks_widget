# Stocks Widget

A GNOME Shell extension that shows live stock quotes in the top panel.

- **Target:** GNOME Shell 50 on Ubuntu 26.04 (Wayland)
- **Data sources:** Finnhub and Alpha Vantage (optional), Yahoo Finance fallback
- **UI:** GJS (ESM) extension + GTK4 / libadwaita preferences

## Features

- Panel button shows primary symbol price + change
- Popup menu lists every configured symbol with name, price, change, and percentage
- Green / red colouring for gains and losses
- Configurable symbols, refresh interval, panel fields, and decimal precision
- **Multi-format symbol support:**
  - US stocks: `MSFT`, `AAPL`
  - Amsterdam: `AMS:ASML` → `ASML.AS`
  - Germany: `ETR:RHM` → `RHM.DE`
  - Italy: `BIT:ISP` → `ISP.MI`
  - London: `LON:LLOY` → `LLOY.L`
  - US exchanges: `NASDAQ:RXRX`, `NYSEARCA:WDEF` → `RXRX`, `WDEF`
- Per-symbol error isolation — one bad ticker never breaks the others
- Per-symbol caching for Alpha Vantage daily data to conserve its free API quota
- Automatic fallback between Finnhub, Alpha Vantage, and Yahoo

## Installation

1. **Log out and back in** to ensure your GNOME shell rescans extensions.
2. **Rebuild the schema** after source changes:

   ```bash
   cd /home/marvin/projects/stocks_widget
   zip -r stocks-widget@marvin.zip \
       metadata.json extension.js prefs.js stylesheet.css \
       schemas/org.gnome.shell.extensions.stocks-widget.gschema.xml schemas/gschemas.compiled
   gnome-extensions install --force stocks-widget@marvin.zip
   ```

3. **Enable it:**

   ```bash
   gnome-extensions enable stocks-widget@marvin
   ```

4. If the panel button doesn't appear, you'll need another logout/login cycle.

## Usage

Click the top-panel button (shows your primary stock) to open the menu:

- Symbol rows list all configured stocks with name, price, change, percentage
- **Refresh Now** — fetches quotes immediately
- **Preferences** — opens settings

### Configure Symbols

Open Preferences or run:

```bash
gnome-extensions prefs stocks-widget@marvin
```

Enter symbols separated by commas/semicolons/spaces. Examples:

| Format | Example | Resulting ticker |
|--------|---------|------------------|
| US stock | `MSFT` | `MSFT` |
| EURONEXT Amsterdam | `AMS:ASML` or `ASML.AS` | `ASML.AS` |
| German exchange | `ETR:SAP` or `SAP.DE` | `SAP.DE` |
| Italian exchange | `BIT:ISP` | `ISP.MI` |
| London | `LON:LLOY` or `LLOY.L` | `LLOY.L` |

The **first symbol** appears in the top panel; all others list in the menu.

### Refresh Interval

Adjust how often quotes are automatically fetched (30s–24h). Default: 5 minutes.

## Finnhub API Key (Optional)

For better support of international stocks, you can optionally provide a Finnhub API key:

1. Sign up at https://finnhub.io/ for a free account
2. Copy your API key from your dashboard
3. In Preferences, enter your key in the **Finnhub API Key** password field and click **Save**

The key is stored in this user's GNOME settings (GSettings does not encrypt it).
Do not share your settings database or include a real key in project files. With a
key configured, the extension tries Finnhub first, then Alpha Vantage if configured,
then Yahoo.

## Configuration Options

| Setting | Default | Description |
|---------|---------|-------------|
| `symbols` | `['MSFT','AAPL','GOOGL']` | Ticker symbols to track. First = panel button. |
| `refresh-interval` | `300` (5 min) | Seconds between auto-refreshes (30–86400). |
| `show-symbol` | `true` | Show ticker next to price in panel. |
| `show-change` | `true` | Show absolute change (e.g., `+$1.23`). |
| `show-percentage` | `true` | Show percentage change (e.g., `(+0.5%)`). |
| `decimal-places` | `2` | Precision for prices and changes (0–4). |
| `finnhub-api-key` | empty | Optional Finnhub API token; enter it in Preferences. |
| `alpha-vantage-api-key` | empty | Optional Alpha Vantage token; enter it in Preferences. |

## How It Works

### Data Sources

The extension tries quotes in this order:

1. **Finnhub** first when an API key is configured
2. **Alpha Vantage** daily time series if an API key is configured and Finnhub has no quote
3. Yahoo Finance `query1`, then `query2` if needed
4. If Yahoo returns HTTP 429, Yahoo requests pause for five minutes

Exchange-prefixed inputs are mapped to provider tickers (for example
`AMS:ASML` → `ASML.AS`, `ETR:RHM` → `RHM.DE`, and `LON:LLOY` → `LLOY.L`).
Already-suffixed symbols such as `ASML.AS` are passed through unchanged.
Quotes appear in the panel/menu as each symbol finishes, rather than waiting
for every configured symbol to load.

### Request Flow

For each symbol:

```
Try Finnhub (if key configured)
    ↓ no quote
Try Alpha Vantage daily data (if key configured)
    ↓ no quote
Try Yahoo query1, then query2
    ↓ no quote
Mark as "Unavailable" for this refresh cycle
```

### Rate Limits

Yahoo returns HTTP 429 during bursts. The extension handles this gracefully:
- Affected symbols show temporarily as unavailable
- Other symbols continue normally
- Press "Refresh Now" to retry failed quotes
- After a Yahoo 429, Yahoo requests are paused for five minutes instead of being
  retried every refresh cycle

To check Yahoo directly from a terminal (replace `MSFT` with your ticker):

```bash
curl -i --max-time 20 \
  -A 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' \
  'https://query1.finance.yahoo.com/v8/finance/chart/MSFT?interval=1d&range=1d'
```

The extension sends the same User-Agent. An `HTTP/2 200` response with JSON means
Yahoo is reachable; `HTTP/2 429` / `Too Many Requests` means Yahoo is rate-limiting
the request, which a browser-style User-Agent alone may not resolve. To check the
fallback host, replace `query1.finance.yahoo.com` with `query2.finance.yahoo.com`.

### Alpha Vantage Free Tier

Alpha Vantage's free key supports global daily time series, not live quotes, and
has a published limit of 25 requests per day. Each successful symbol is cached
once per calendar day, so short refresh intervals do not repeatedly consume
calls. Daily values update only when the provider publishes a new daily bar.
The extension maps the configured exchange prefixes to provider suffixes
(`AMS` → `.AMS`, `ETR` → `.DEX`, `BIT` → `.MIL`, `LON` → `.LON`); use the
provider's symbol search if a listing is not found.

## Development

### Inspect Shell JS (GNOME 50)

```bash
gresource extract /usr/lib/gnome-shell/libshell-18.so \
    /org/gnome/shell/ui/panelMenu.js
```

### Watch Extension Logs

```bash
journalctl -f -o cat /usr/bin/gnome-shell | grep "Stocks Widget"
```

### Schema Compilation

After modifying `schemas/*.xml`, always run:

```bash
cd /home/marvin/projects/stocks_widget
glib-compile-schemas schemas/
zip -r stocks-widget@marvin.zip ... # rebuild bundle
```

## Troubleshooting

| Symptom | Fix |
|---------|-----|
| **Extension missing** | Log out/login — GNOME 50 Wayland requires shell restart. |
| **"Unavailable" for symbol** | Wait and press "Refresh Now"; Yahoo rate-limits bursts (expected). |
| **Panel shows no symbols** | Add tickers in Preferences first. |
| **Schema errors** | Rebuild bundle: `glib-compile-schemas schemas/` + reinstall. |

## Support

For issues or questions, check the logs with:

```bash
journalctl -f -o cat /usr/bin/gnome-shell
```

Then review source files in `/home/marvin/projects/stocks_widget`.

## Uninstall

```bash
gnome-extensions disable stocks-widget@marvin
gnome-extensions uninstall stocks-widget@marvin
rm -r ~/.local/share/gnome-shell/extensions/stocks-widget@marvin
```
