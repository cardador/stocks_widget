import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Soup from 'gi://Soup?version=3.0';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

Gio._promisify(Soup.Session.prototype, 'send_and_read_async', 'send_and_read_finish');

const HOSTS = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
const FINNHUB_HOST = 'finnhub.io';
const ALPHA_VANTAGE_HOST = 'www.alphavantage.co';
const YAHOO_RATE_LIMIT_BACKOFF_SECONDS = 300;
const ALPHA_VANTAGE_FAILURE_BACKOFF_SECONDS = 21_600;
const ALPHA_VANTAGE_RATE_LIMIT_BACKOFF_SECONDS = 86_400;
const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const ROLE = 'stocks-widget';

// Continuous smooth marquee parameters (pixels per second & edge fade zone)
const MARQUEE_PX_PER_SEC = 28.0;
const VIEW_WINDOW_WIDTH_PX = 215;
const MARQUEE_TICK_MS = 25;
const EDGE_FADE_PX = 36.0;

const SORT_MODES = [
    {id: 'configured', label: 'Configured Order'},
    {id: 'price-desc', label: 'Price: High to Low'},
    {id: 'price-asc', label: 'Price: Low to High'},
    {id: 'change-desc', label: 'Change %: High to Low'},
    {id: 'change-asc', label: 'Change %: Low to High'},
    {id: 'symbol-asc', label: 'Name / Ticker: A–Z'},
];

/** Error carrying the HTTP status so callers can tell rate-limits from bad symbols. */
class HttpError extends Error {
    constructor(status) {
        super(`HTTP ${status}`);
        this.name = 'HttpError';
        this.status = status;
    }
}

const EXCHANGE_SUFFIXES = {
    AMS: '.AS',
    BIT: '.MI',
    ETR: '.DE',
    LON: '.L',
    NASDAQ: '',
    NYSE: '',
    NYSEARCA: '',
};

const ALPHA_VANTAGE_EXCHANGE_SUFFIXES = {
    AMS: '.AMS',
    BIT: '.MIL',
    ETR: '.DEX',
    LON: '.LON',
    NASDAQ: '',
    NYSE: '',
    NYSEARCA: '',
};

/**
 * Extract clean short ticker from an optional EXCHANGE:TICKER and strip any
 * trailing exchange suffix after a dot (e.g. "AMS:ASML" -> "ASML", "RHM.DE" -> "RHM").
 */
function shortSymbolName(input) {
    const value = String(input ?? '').trim().toUpperCase();
    const colonIdx = value.indexOf(':');
    const withoutExchange = colonIdx >= 0 ? value.slice(colonIdx + 1) : value;
    const dotIdx = withoutExchange.indexOf('.');
    return dotIdx >= 0 ? withoutExchange.slice(0, dotIdx) : withoutExchange;
}

/** Convert an exchange-prefixed symbol to the Yahoo/Finnhub ticker form. */
function normalizeSymbol(input) {
    const value = input.trim().toUpperCase();
    const separator = value.indexOf(':');
    if (separator < 0)
        return value;

    const exchange = value.slice(0, separator);
    const ticker = value.slice(separator + 1);
    if (!exchange || !ticker)
        throw new Error(`Invalid symbol: ${input}`);

    const suffix = EXCHANGE_SUFFIXES[exchange];
    return suffix === undefined || ticker.endsWith(suffix)
        ? ticker
        : `${ticker}${suffix}`;
}

/** Convert an exchange-prefixed symbol to Alpha Vantage's documented suffixes. */
function normalizeAlphaVantageSymbol(input) {
    const value = input.trim().toUpperCase();
    const separator = value.indexOf(':');
    if (separator < 0)
        return value;

    const exchange = value.slice(0, separator);
    const ticker = value.slice(separator + 1);
    if (!exchange || !ticker)
        throw new Error(`Invalid symbol: ${input}`);

    const suffix = ALPHA_VANTAGE_EXCHANGE_SUFFIXES[exchange];
    if (suffix === undefined)
        throw new Error(`Unsupported Alpha Vantage exchange: ${exchange}`);

    return suffix && !ticker.endsWith(suffix) ? `${ticker}${suffix}` : ticker;
}

/**
 * Fetches quotes from configured sources and returns the first successful result.
 */
class QuoteService {
    constructor() {
        this._session = new Soup.Session();
        this._session.set_user_agent(USER_AGENT);
        this._session.timeout = 15;
        this._yahooBlockedUntil = 0;
        this._alphaVantageKey = '';
        this._alphaVantageCache = new Map();
        this._alphaVantageFailures = new Map();
        this._alphaVantageBlockedUntil = 0;
    }

    /**
     * @param {string} symbol - ticker, optionally prefixed with an exchange (e.g. AMS:ASML)
     * @param {string} apiKey - optional Finnhub API key
     * @param {string} alphaVantageKey - optional Alpha Vantage API key
     * @returns {Promise<object>} parsed quote metadata
     */
    async fetch(symbol, apiKey = '', alphaVantageKey = '') {
        const ticker = normalizeSymbol(symbol);
        if (!ticker)
            throw new Error('Invalid symbol format');

        const providerErrors = [];

        if (apiKey.trim()) {
            try {
                return await this._fetchFinnhub(ticker, apiKey.trim());
            } catch (e) {
                if (e instanceof GLib.Error &&
                    e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    throw e;
                providerErrors.push(`Finnhub: ${e.message}`);
            }
        }

        if (alphaVantageKey.trim()) {
            try {
                return await this._fetchAlphaVantage(symbol, alphaVantageKey.trim());
            } catch (e) {
                if (e instanceof GLib.Error &&
                    e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    throw e;
                providerErrors.push(`Alpha Vantage: ${e.message}`);
            }
        }

        const now = GLib.get_monotonic_time();
        if (now < this._yahooBlockedUntil) {
            const remainingSeconds = Math.ceil((this._yahooBlockedUntil - now) / 1_000_000);
            providerErrors.push(`Yahoo: rate-limited; retry in ${remainingSeconds}s`);
            throw new Error(providerErrors.join('; '));
        }

        for (const host of HOSTS) {
            try {
                return await this._fetchFrom(ticker, host);
            } catch (e) {
                if (e instanceof GLib.Error &&
                    e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    throw e;

                if (e instanceof HttpError && e.status === 429) {
                    this._yahooBlockedUntil = GLib.get_monotonic_time() +
                        YAHOO_RATE_LIMIT_BACKOFF_SECONDS * 1_000_000;
                    providerErrors.push(`Yahoo: HTTP 429; paused for ` +
                        `${YAHOO_RATE_LIMIT_BACKOFF_SECONDS}s`);
                    break;
                }

                providerErrors.push(`Yahoo ${host}: ${e.message}`);
            }
        }

        throw new Error(providerErrors.join('; ') || 'Request failed');
    }

    async _fetchAlphaVantage(inputSymbol, apiKey) {
        if (apiKey !== this._alphaVantageKey) {
            this._alphaVantageKey = apiKey;
            this._alphaVantageCache.clear();
            this._alphaVantageFailures.clear();
            this._alphaVantageBlockedUntil = 0;
        }

        const symbol = normalizeAlphaVantageSymbol(inputSymbol);
        const cacheDate = GLib.DateTime.new_now_utc().format('%Y-%m-%d');
        const cachedQuote = this._alphaVantageCache.get(symbol);
        if (cachedQuote?.date === cacheDate)
            return cachedQuote.quote;
        this._alphaVantageCache.delete(symbol);

        const now = GLib.get_monotonic_time();
        const cachedFailure = this._alphaVantageFailures.get(symbol);
        if (cachedFailure && cachedFailure.expiresAt > now)
            throw cachedFailure.error;

        if (now < this._alphaVantageBlockedUntil)
            throw new Error('daily API limit reached; retry after cooldown');

        const url = `https://${ALPHA_VANTAGE_HOST}/query?` +
            `function=TIME_SERIES_DAILY&symbol=${encodeURIComponent(symbol)}` +
            `&outputsize=compact&apikey=${encodeURIComponent(apiKey)}`;
        const message = Soup.Message.new('GET', url);
        const bytes = await this._session.send_and_read_async(
            message, GLib.PRIORITY_DEFAULT, null);

        if (message.status_code !== 200) {
            const error = new HttpError(message.status_code);
            if (message.status_code === 429) {
                this._alphaVantageBlockedUntil = GLib.get_monotonic_time() +
                    ALPHA_VANTAGE_RATE_LIMIT_BACKOFF_SECONDS * 1_000_000;
            } else {
                this._alphaVantageFailures.set(symbol, {
                    error,
                    expiresAt: GLib.get_monotonic_time() +
                        ALPHA_VANTAGE_FAILURE_BACKOFF_SECONDS * 1_000_000,
                });
            }
            throw error;
        }

        let payload;
        try {
            payload = JSON.parse(new TextDecoder().decode(bytes.get_data()));
        } catch {
            throw new Error('Malformed Alpha Vantage response');
        }

        const apiMessage = payload?.Note ?? payload?.Information ?? payload?.['Error Message'];
        if (apiMessage) {
            const error = new Error(String(apiMessage));
            const isRateLimit = /25 requests|rate limit|call frequency/i.test(apiMessage);
            if (isRateLimit) {
                this._alphaVantageBlockedUntil = GLib.get_monotonic_time() +
                    ALPHA_VANTAGE_RATE_LIMIT_BACKOFF_SECONDS * 1_000_000;
            } else {
                this._alphaVantageFailures.set(symbol, {
                    error,
                    expiresAt: GLib.get_monotonic_time() +
                        ALPHA_VANTAGE_FAILURE_BACKOFF_SECONDS * 1_000_000,
                });
            }
            throw error;
        }

        const series = payload?.['Time Series (Daily)'];
        const dates = series ? Object.keys(series).sort().reverse() : [];
        if (dates.length === 0) {
            const error = new Error('No daily data for symbol');
            this._alphaVantageFailures.set(symbol, {
                error,
                expiresAt: GLib.get_monotonic_time() +
                    ALPHA_VANTAGE_FAILURE_BACKOFF_SECONDS * 1_000_000,
            });
            throw error;
        }

        const latestClose = Number(series[dates[0]]?.['4. close']);
        const previousClose = dates.length > 1
            ? Number(series[dates[1]]?.['4. close']) : NaN;
        if (!Number.isFinite(latestClose) || latestClose <= 0)
            throw new Error('Invalid daily close in Alpha Vantage response');

        const change = Number.isFinite(previousClose)
            ? latestClose - previousClose : null;
        const quote = {
            symbol: inputSymbol,
            name: payload?.['Meta Data']?.['2. Symbol'] ?? symbol,
            price: latestClose,
            change,
            changePercent: Number.isFinite(change) && previousClose !== 0
                ? (change / previousClose) * 100 : null,
            currency: '',
        };
        this._alphaVantageCache.set(symbol, {date: cacheDate, quote});
        this._alphaVantageFailures.delete(symbol);
        return quote;
    }

    async _fetchFrom(symbol, host) {
        const url = `https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}` +
            '?interval=1d&range=1d';
        const message = Soup.Message.new('GET', url);
        message.request_headers.append('User-Agent', USER_AGENT);
        message.request_headers.append('Accept', 'application/json, text/plain, */*');
        message.request_headers.append('Accept-Language', 'en-US,en;q=0.9');
        message.request_headers.append('Origin', 'https://finance.yahoo.com');
        message.request_headers.append('Referer', 'https://finance.yahoo.com/');

        // send_and_read_async throws Gio.IOErrorEnum.CANCELLED when the session is aborted.
        const bytes = await this._session.send_and_read_async(
            message, GLib.PRIORITY_DEFAULT, null);

        // NB: message.get_status() throws for statuses missing from the Soup.Status
        // enum (e.g. 429). status_code is a plain integer and always safe.
        const status = message.status_code;
        if (status !== 200)
            throw new HttpError(status);

        let payload;
        try {
            payload = JSON.parse(new TextDecoder().decode(bytes.get_data()));
        } catch {
            throw new Error('Malformed response');
        }

        const chart = payload?.chart;
        if (chart?.result === null || chart?.result === undefined) {
            throw new Error(chart?.error?.description ?? 'No data for symbol');
        }

        return QuoteService._parseMeta(chart.result[0]?.meta, symbol);
    }

    async _fetchFinnhub(symbol, apiKey) {
        const url = `https://${FINNHUB_HOST}/api/v1/quote` +
            `?symbol=${encodeURIComponent(symbol)}&token=${encodeURIComponent(apiKey)}`;
        const message = Soup.Message.new('GET', url);
        const bytes = await this._session.send_and_read_async(
            message, GLib.PRIORITY_DEFAULT, null);

        if (message.status_code !== 200)
            throw new HttpError(message.status_code);

        let payload;
        try {
            payload = JSON.parse(new TextDecoder().decode(bytes.get_data()));
        } catch {
            throw new Error('Malformed Finnhub response');
        }

        const price = Number(payload?.c);
        if (!Number.isFinite(price) || price <= 0)
            throw new Error('Finnhub returned no current price');

        const change = payload.d === null || payload.d === undefined
            ? null : Number(payload.d);
        const percent = payload.dp === null || payload.dp === undefined
            ? null : Number(payload.dp);

        return {
            symbol,
            name: '',
            price,
            change: Number.isFinite(change) ? change : null,
            changePercent: Number.isFinite(percent) ? percent : null,
            currency: '',
        };
    }

    static _parseMeta(meta, fallbackSymbol) {
        if (!meta)
            throw new Error('No data for symbol');

        const price = Number(meta.regularMarketPrice);
        if (!Number.isFinite(price))
            throw new Error('No price available');

        const previousClose = Number(meta.chartPreviousClose);
        const percent = Number(meta.regularMarketChangePercent);

        let change = null;
        if (Number.isFinite(previousClose))
            change = price - previousClose;
        else if (Number.isFinite(percent))
            change = price - price / (1 + percent / 100);

        return {
            symbol: meta.symbol ?? fallbackSymbol,
            name: meta.shortName ?? meta.longName ?? '',
            price,
            change,
            changePercent: Number.isFinite(percent) ? percent : null,
            currency: meta.currency ?? '',
        };
    }

    /** Cancel every in-flight request; pending promises reject with CANCELLED. */
    destroy() {
        this._session.abort();
        this._session = null;
    }
}

/** Split user input into an ordered, de-duplicated list of ticker symbols. */
function parseSymbols(text) {
    const seen = new Set();
    const symbols = [];

    for (const raw of text.split(/[\s,;]+/)) {
        const symbol = raw.trim().toUpperCase();
        if (!symbol || seen.has(symbol))
            continue;
        seen.add(symbol);
        symbols.push(symbol);
    }

    return symbols;
}

const StocksIndicator = GObject.registerClass(
class StocksIndicator extends PanelMenu.Button {
    /**
     * @param {Extension} extension - owning extension, used for settings and logging
     */
    _init(extension) {
        super._init(0.0, 'Stocks Widget');

        this._extension = extension;
        this._settings = extension.getSettings();
        this._logger = extension.getLogger();
        this._service = new QuoteService();

        this._quotes = new Map();
        this._rows = new Map();
        this._sortItems = new Map();
        this._marqueeItems = [];
        this._marqueeScrollX = 0;
        this._lastTickUs = 0;
        this._marqueeTimerId = 0;
        this._timeoutId = 0;
        this._settingsIds = [];
        this._destroyed = false;
        this._fetching = false;
        this._pendingRefresh = false;
        this._generation = 0;
        this._lastUpdate = null;
        this._sortOrder = this._readSortOrder();

        this._buildPanel();
        this._buildMenu();
        this._connectSettings();
        this._startContinuousMarquee();
        this._scheduleRefresh(0);
    }

    _readSortOrder() {
        try {
            const val = this._settings.get_string('sort-order');
            if (SORT_MODES.some(m => m.id === val))
                return val;
        } catch {
            // Optional GSettings key if schema hasn't been rebuilt yet
        }
        return 'configured';
    }

    _writeSortOrder(mode) {
        this._sortOrder = mode;
        this._marqueeScrollX = 0;
        try {
            if (this._settings.get_string('sort-order') !== mode)
                this._settings.set_string('sort-order', mode);
        } catch {
            // Keep in-memory sort order if schema key is absent
        }
        this._syncSortChecks();
        this._rebuildMarqueeTrack();
        this._render();
    }

    _syncSortChecks() {
        for (const [id, item] of this._sortItems.entries()) {
            item.setOrnament(id === this._sortOrder
                ? PopupMenu.Ornament.DOT
                : PopupMenu.Ornament.NONE);
        }
    }

    _displayLabelForSymbol(symbol, quote) {
        const ticker = shortSymbolName(quote?.symbol || symbol);
        const company = (quote?.name ?? '').trim();
        return ticker || company || shortSymbolName(symbol);
    }

    _sortedSymbols(symbols) {
        const mode = this._sortOrder;
        if (mode === 'configured')
            return [...symbols];

        const indexed = symbols.map((symbol, idx) => ({
            symbol,
            idx,
            quote: this._quotes.get(symbol) ?? null,
        }));

        indexed.sort((a, b) => {
            if (mode === 'symbol-asc') {
                const labelA = this._displayLabelForSymbol(a.symbol, a.quote);
                const labelB = this._displayLabelForSymbol(b.symbol, b.quote);
                const cmp = labelA.localeCompare(labelB);
                return cmp !== 0 ? cmp : a.idx - b.idx;
            }

            if (mode === 'price-desc' || mode === 'price-asc') {
                const pa = Number.isFinite(a.quote?.price) ? a.quote.price : null;
                const pb = Number.isFinite(b.quote?.price) ? b.quote.price : null;
                if (pa === null && pb === null)
                    return a.idx - b.idx;
                if (pa === null)
                    return 1;
                if (pb === null)
                    return -1;
                if (pa !== pb)
                    return mode === 'price-desc' ? pb - pa : pa - pb;
                return a.idx - b.idx;
            }

            if (mode === 'change-desc' || mode === 'change-asc') {
                const ca = Number.isFinite(a.quote?.changePercent)
                    ? a.quote.changePercent
                    : (Number.isFinite(a.quote?.change) ? a.quote.change : null);
                const cb = Number.isFinite(b.quote?.changePercent)
                    ? b.quote.changePercent
                    : (Number.isFinite(b.quote?.change) ? b.quote.change : null);
                if (ca === null && cb === null)
                    return a.idx - b.idx;
                if (ca === null)
                    return 1;
                if (cb === null)
                    return -1;
                if (ca !== cb)
                    return mode === 'change-desc' ? cb - ca : ca - cb;
                return a.idx - b.idx;
            }

            return a.idx - b.idx;
        });

        return indexed.map(entry => entry.symbol);
    }

    _buildPanel() {
        // Fixed-width view window that clips items cleanly at left & right edges
        this._viewWindow = new St.Widget({
            layout_manager: new Clutter.FixedLayout(),
            clip_to_allocation: true,
            width: VIEW_WINDOW_WIDTH_PX,
            height: 26,
            x_expand: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._viewWindow.set_size(VIEW_WINDOW_WIDTH_PX, 26);
        this._viewWindow.connect('notify::mapped', () => {
            if (!this._destroyed && this._viewWindow.mapped)
                this._updateMarqueeContentAndLayout();
        });
        this.add_child(this._viewWindow);

        this._marqueeItems = [];
    }

    _createTickerChip(symbol) {
        const box = new St.BoxLayout({
            style_class: 'stocks-widget-slot',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const symbolLabel = new St.Label({
            style_class: 'stocks-widget-symbol',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const spacerLabel = new St.Label({
            text: ' ',
            style_class: 'stocks-widget-spacer',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const priceLabel = new St.Label({
            style_class: 'stocks-widget-price',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const priceChangeSpacerLabel = new St.Label({
            text: ' ',
            style_class: 'stocks-widget-spacer',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const changeLabel = new St.Label({
            style_class: 'stocks-widget-change',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const sepLabel = new St.Label({
            text: '   •   ',
            style_class: 'stocks-widget-separator',
            y_align: Clutter.ActorAlign.CENTER,
        });

        box.add_child(symbolLabel);
        box.add_child(spacerLabel);
        box.add_child(priceLabel);
        box.add_child(priceChangeSpacerLabel);
        box.add_child(changeLabel);
        box.add_child(sepLabel);

        this._viewWindow.add_child(box);
        return {
            symbol,
            box,
            symbolLabel,
            spacerLabel,
            priceLabel,
            priceChangeSpacerLabel,
            changeLabel,
            sepLabel,
        };
    }

    _rebuildMarqueeTrack() {
        for (const item of this._marqueeItems)
            item.box.destroy();
        this._marqueeItems = [];

        const configuredSymbols = this._settings.get_strv('symbols');
        const orderedSymbols = this._sortedSymbols(configuredSymbols);

        if (orderedSymbols.length === 0) {
            const emptyChip = this._createTickerChip('');
            emptyChip.symbolLabel.text = 'Stocks';
            emptyChip.priceLabel.text = 'No symbols';
            emptyChip.changeLabel.text = '';
            emptyChip.sepLabel.visible = false;
            this._marqueeItems.push(emptyChip);
            this._updateMarqueeContentAndLayout();
            return;
        }

        // Duplicate sequence twice so items wrap seamlessly around the view window
        const loopSymbols = orderedSymbols.length > 1
            ? [...orderedSymbols, ...orderedSymbols]
            : [...orderedSymbols];

        for (const sym of loopSymbols)
            this._marqueeItems.push(this._createTickerChip(sym));

        this._updateMarqueeContentAndLayout();
    }

    _updateMarqueeContentAndLayout() {
        const showSymbol = this._settings.get_boolean('show-symbol');
        let cursorX = 0;
        const windowHeight = this._viewWindow.height || 26;

        for (const item of this._marqueeItems) {
            if (!item.symbol) {
                item.box.set_position(12, Math.round((windowHeight - 20) / 2));
                item.box.opacity = 255;
                continue;
            }

            const quote = this._quotes.get(item.symbol) ?? null;
            item.symbolLabel.visible = showSymbol;
            item.spacerLabel.visible = showSymbol;
            item.symbolLabel.text = this._displayLabelForSymbol(item.symbol, quote);

            if (!quote) {
                item.priceLabel.text = '-';
                item.changeLabel.text = '';
                if (item.priceChangeSpacerLabel)
                    item.priceChangeSpacerLabel.visible = false;
                this._setChangeStyle(item.changeLabel, null);
            } else {
                const changeText = this._formatChange(quote);
                item.priceLabel.text = this._formatNumber(quote.price);
                item.changeLabel.text = changeText;
                if (item.priceChangeSpacerLabel)
                    item.priceChangeSpacerLabel.visible = Boolean(changeText);
                this._setChangeStyle(item.changeLabel, quote);
            }

            if (item.box.get_stage() && this._viewWindow.mapped) {
                item.box.queue_relayout();
                const [minW, natW] = item.box.get_preferred_width(-1);
                const [, natH] = item.box.get_preferred_height(-1);
                const chipW = Math.max(60, minW, natW);
                item.width = chipW;
                item.height = Math.max(16, natH);
            } else {
                item.width = item.width || 96;
                item.height = item.height || 18;
            }
            item.baseX = cursorX;
            const yPos = Math.round((windowHeight - item.height) / 2);
            item.box.set_position(Math.round(cursorX), yPos);
            cursorX += item.width;
        }

        const symbolCount = this._settings.get_strv('symbols').length;
        const copies = symbolCount > 1 && this._marqueeItems.length >= symbolCount * 2 ? 2 : 1;
        this._totalTrackWidth = Math.max(1, cursorX);
        this._loopSpan = Math.max(1, this._totalTrackWidth / copies);
        this._stepMarqueePositions(0);
    }

    /**
     * Compute opacity for an item spanning [xStart, xEnd] inside [0, winW]:
     * rises smoothly from 0 as it enters the right window wall, stays at 255 inside,
     * and fades smoothly to 0 as it hits the left window wall.
     */
    _computeEdgeFadeOpacity(xStart, xEnd, winW) {
        const fade = EDGE_FADE_PX;

        // Entering from right edge (xStart approaches winW from above)
        let rightFactor = 1.0;
        if (xStart > winW - fade) {
            rightFactor = (winW - xStart) / fade;
        }

        // Exiting past left edge (xEnd approaches 0 from above)
        let leftFactor = 1.0;
        if (xEnd < fade) {
            leftFactor = xEnd / fade;
        }

        const factor = Math.max(0.0, Math.min(1.0, Math.min(leftFactor, rightFactor)));
        // Smoothstep curve for gentle rising / fading at the window walls
        const smooth = factor * factor * (3 - 2 * factor);
        return Math.round(smooth * 255);
    }

    _stepMarqueePositions(dtSeconds) {
        if (this._destroyed || this._marqueeItems.length === 0)
            return;

        const symbols = this._settings.get_strv('symbols');
        const winW = this._viewWindow.width || VIEW_WINDOW_WIDTH_PX;
        const windowHeight = this._viewWindow.height || 26;

        if (symbols.length <= 1) {
            for (const item of this._marqueeItems) {
                item.box.set_position(12, Math.round((windowHeight - (item.height || 18)) / 2));
                item.box.opacity = 255;
            }
            return;
        }

        const span = this._loopSpan || 1;
        const totalTrackW = this._totalTrackWidth || span;
        this._marqueeScrollX = (this._marqueeScrollX + MARQUEE_PX_PER_SEC * dtSeconds) % span;

        for (const item of this._marqueeItems) {
            // Wrap relative to the true full track width so every chip keeps its exact pixel spacing
            let rel = (item.baseX - this._marqueeScrollX) % totalTrackW;
            if (rel < 0)
                rel += totalTrackW;

            let xPos = winW + rel;
            if (xPos > winW + item.width)
                xPos -= totalTrackW;

            const yPos = Math.round((windowHeight - (item.height || 18)) / 2);
            item.box.set_position(Math.round(xPos), yPos);
            item.box.opacity = this._computeEdgeFadeOpacity(xPos, xPos + item.width, winW);
        }
    }

    _startContinuousMarquee() {
        if (this._marqueeTimerId) {
            GLib.source_remove(this._marqueeTimerId);
            this._marqueeTimerId = 0;
        }

        this._lastTickUs = GLib.get_monotonic_time();
        this._marqueeTimerId = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT,
            MARQUEE_TICK_MS,
            () => {
                if (this._destroyed)
                    return GLib.SOURCE_REMOVE;

                const nowUs = GLib.get_monotonic_time();
                const dt = Math.min(0.1, Math.max(0.001, (nowUs - this._lastTickUs) / 1_000_000));
                this._lastTickUs = nowUs;

                this._stepMarqueePositions(dt);
                return GLib.SOURCE_CONTINUE;
            }
        );
    }

    _buildMenu() {
        this.menu.removeAll();
        this._rows.clear();
        this._sortItems.clear();

        this._statusItem = new PopupMenu.PopupMenuItem('Loading quotes…', {
            reactive: false,
        });
        this._statusItem.label.add_style_class_name('stocks-widget-status');
        this.menu.addMenuItem(this._statusItem);

        for (const symbol of this._settings.get_strv('symbols')) {
            const row = new PopupMenu.PopupBaseMenuItem({
                reactive: false,
                can_focus: false,
            });
            // Info rows are not activatable, but should not look disabled.
            row.remove_style_class_name('popup-inactive-menu-item');

            const box = new St.BoxLayout({
                style_class: 'stocks-widget-menu-row',
                x_expand: true,
            });
            const left = new St.BoxLayout({
                orientation: Clutter.Orientation.VERTICAL,
                x_expand: true,
            });
            const symbolLabel = new St.Label({
                style_class: 'stocks-widget-menu-symbol',
                x_align: Clutter.ActorAlign.START,
            });
            const nameLabel = new St.Label({
                style_class: 'stocks-widget-menu-name',
                x_align: Clutter.ActorAlign.START,
            });
            left.add_child(symbolLabel);
            left.add_child(nameLabel);

            const right = new St.BoxLayout({
                orientation: Clutter.Orientation.VERTICAL,
            });
            const priceLabel = new St.Label({
                style_class: 'stocks-widget-menu-price',
                x_align: Clutter.ActorAlign.END,
            });
            const changeLabel = new St.Label({
                style_class: 'stocks-widget-menu-change',
                x_align: Clutter.ActorAlign.END,
            });
            right.add_child(priceLabel);
            right.add_child(changeLabel);

            box.add_child(left);
            box.add_child(right);
            row.add_child(box);
            this.menu.addMenuItem(row);

            this._rows.set(symbol, {row, symbolLabel, nameLabel, priceLabel, changeLabel});
        }

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const sortSubmenu = new PopupMenu.PopupSubMenuMenuItem('Order By');
        for (const mode of SORT_MODES) {
            const item = new PopupMenu.PopupMenuItem(mode.label);
            item.connect('activate', () => this._writeSortOrder(mode.id));
            sortSubmenu.menu.addMenuItem(item);
            this._sortItems.set(mode.id, item);
        }
        this._syncSortChecks();
        this.menu.addMenuItem(sortSubmenu);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const refreshItem = new PopupMenu.PopupMenuItem('Refresh Now');
        refreshItem.connect('activate', () => this._scheduleRefresh(0));
        this.menu.addMenuItem(refreshItem);

        const prefsItem = new PopupMenu.PopupMenuItem('Preferences');
        prefsItem.connect('activate', () => this._extension.openPreferences());
        this.menu.addMenuItem(prefsItem);

        this._rebuildMarqueeTrack();
        this._render();
    }

    _connectSettings() {
        const watch = (key, handler) => {
            this._settingsIds.push(this._settings.connect(`changed::${key}`, handler));
        };

        watch('symbols', () => {
            this._generation++;
            this._marqueeScrollX = 0;
            this._quotes.clear();
            this._buildMenu();
            this._scheduleRefresh(0);
        });
        watch('refresh-interval', () => this._scheduleRefresh());
        watch('finnhub-api-key', () => {
            this._generation++;
            this._quotes.clear();
            this._render();
            this._scheduleRefresh(0);
        });
        watch('alpha-vantage-api-key', () => {
            this._generation++;
            this._quotes.clear();
            this._render();
            this._scheduleRefresh(0);
        });
        try {
            watch('sort-order', () => {
                this._sortOrder = this._readSortOrder();
                this._marqueeScrollX = 0;
                this._syncSortChecks();
                this._rebuildMarqueeTrack();
                this._render();
            });
        } catch {
            // Optional GSettings key
        }
        for (const key of ['show-symbol', 'show-change', 'show-percentage', 'decimal-places'])
            watch(key, () => this._render());
    }

    _scheduleRefresh(delay = null) {
        if (this._destroyed)
            return;

        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = 0;
        }

        const interval = this._settings.get_int('refresh-interval');
        const seconds = delay ?? interval;

        if (seconds <= 0) {
            this._refresh();
            return;
        }

        this._timeoutId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT, seconds, () => {
                this._timeoutId = 0;
                this._refresh();
                return GLib.SOURCE_REMOVE;
            });
    }

    async _refresh() {
        if (this._destroyed)
            return;

        if (this._fetching) {
            this._pendingRefresh = true;
            return;
        }

        const symbols = this._settings.get_strv('symbols');
        if (symbols.length === 0) {
            this._render();
            this._scheduleRefresh();
            return;
        }

        this._fetching = true;
        this._pendingRefresh = false;
        const generation = ++this._generation;
        let anySucceeded = false;

        try {
            const results = await Promise.all(symbols.map(async symbol => {
                try {
                    const quote = await this._service.fetch(
                        symbol,
                        this._settings.get_string('finnhub-api-key'),
                        this._settings.get_string('alpha-vantage-api-key'));
                    if (!this._destroyed && generation === this._generation) {
                        this._quotes.set(symbol, quote);
                        this._render();
                    }
                    return {symbol, quote};
                } catch (e) {
                    if (!this._destroyed && generation === this._generation) {
                        this._quotes.delete(symbol);
                        this._render();
                    }
                    return {symbol, error: e};
                }
            }));

            if (this._destroyed || generation !== this._generation)
                return;

            const failed = [];
            for (const {symbol, quote, error} of results) {
                if (quote) {
                    this._quotes.set(symbol, quote);
                    anySucceeded = true;
                } else {
                    this._quotes.delete(symbol);
                    // A cancelled request just means the extension is going away.
                    if (!(error instanceof GLib.Error) ||
                        !error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        failed.push(symbol);
                    this._logger.debug(`Failed to fetch ${symbol}: ${error.message}`);
                }
            }

            if (failed.length > 0)
                this._logger.warn(`Could not update: ${results
                    .filter(result => !result.quote)
                    .map(({symbol, error}) => `${symbol} (${error?.message ?? 'unknown error'})`)
                    .join(', ')}`);
        } catch (e) {
            // Never let a network failure escape into the shell's main loop.
            this._logger.error(`Unexpected refresh error: ${e.message}`);
        } finally {
            if (!this._destroyed) {
                this._fetching = false;
                if (anySucceeded)
                    this._lastUpdate = GLib.DateTime.new_now_local();
                this._render();
                if (this._pendingRefresh) {
                    this._pendingRefresh = false;
                    this._scheduleRefresh(0);
                } else {
                    this._scheduleRefresh();
                }
            }
        }
    }

    _decimals() {
        return this._settings.get_int('decimal-places');
    }

    _formatNumber(value) {
        const decimals = this._decimals();
        try {
            return value.toLocaleString(undefined, {
                minimumFractionDigits: decimals,
                maximumFractionDigits: decimals,
            });
        } catch {
            return value.toFixed(decimals);
        }
    }

    _formatChange(quote) {
        const parts = [];

        if (this._settings.get_boolean('show-change') && quote.change !== null) {
            const sign = quote.change > 0 ? '+' : '';
            parts.push(`${sign}${this._formatNumber(quote.change)}`);
        }

        if (this._settings.get_boolean('show-percentage') && quote.changePercent !== null) {
            const sign = quote.changePercent > 0 ? '+' : '';
            parts.push(`(${sign}${this._formatNumber(quote.changePercent)}%)`);
        }

        return parts.join(' ');
    }

    _changeClass(quote) {
        const basis = quote.changePercent ?? quote.change ?? 0;
        if (basis > 0)
            return 'stocks-widget-up';
        if (basis < 0)
            return 'stocks-widget-down';
        return 'stocks-widget-flat';
    }

    _setChangeStyle(label, quote) {
        label.remove_style_class_name('stocks-widget-up');
        label.remove_style_class_name('stocks-widget-down');
        label.remove_style_class_name('stocks-widget-flat');
        label.remove_style_class_name('stocks-widget-error');
        label.add_style_class_name(quote ? this._changeClass(quote) : 'stocks-widget-error');
    }

    _render() {
        if (this._destroyed)
            return;

        const configuredSymbols = this._settings.get_strv('symbols');
        const orderedSymbols = this._sortedSymbols(configuredSymbols);

        this._updateMarqueeContentAndLayout();
        this._renderMenu(configuredSymbols, orderedSymbols);
    }

    _renderMenu(configuredSymbols, orderedSymbols) {
        // Reorder existing menu rows in place to match orderedSymbols
        let insertIndex = 1; // right after _statusItem
        for (const symbol of orderedSymbols) {
            const entry = this._rows.get(symbol);
            if (!entry)
                continue;

            this.menu.moveMenuItem(entry.row, insertIndex++);

            const quote = this._quotes.get(symbol);
            entry.symbolLabel.text = this._displayLabelForSymbol(symbol, quote);

            if (quote) {
                entry.nameLabel.text = quote.name || quote.currency || '';
                entry.priceLabel.text = this._formatNumber(quote.price);
                entry.changeLabel.text = this._formatChange(quote);
            } else {
                entry.nameLabel.text = 'Unavailable';
                entry.priceLabel.text = '-';
                entry.changeLabel.text = '';
            }

            this._setChangeStyle(entry.changeLabel, quote);
        }

        const updated = this._lastUpdate
            ? `Updated ${this._lastUpdate.format('%H:%M:%S')}`
            : 'Loading quotes…';
        this._statusItem.label.text = configuredSymbols.length === 0
            ? 'No symbols configured - open Preferences'
            : updated;
    }

    destroy() {
        this._destroyed = true;

        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = 0;
        }

        if (this._marqueeTimerId) {
            GLib.source_remove(this._marqueeTimerId);
            this._marqueeTimerId = 0;
        }

        for (const id of this._settingsIds)
            this._settings.disconnect(id);
        this._settingsIds = [];

        if (this._service) {
            this._service.destroy();
            this._service = null;
        }

        for (const item of this._marqueeItems)
            item.box?.destroy();
        this._marqueeItems = [];

        this._quotes.clear();
        this._rows.clear();
        this._sortItems.clear();

        super.destroy();
    }
});

export default class StocksWidgetExtension extends Extension {
    enable() {
        this._indicator = new StocksIndicator(this);
        Main.panel.addToStatusArea(ROLE, this._indicator);
    }

    disable() {
        this._indicator?.destroy();
        this._indicator = null;
    }
}
