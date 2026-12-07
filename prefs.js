import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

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

export default class StocksWidgetPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        this._loading = true;

        const page = new Adw.PreferencesPage({
            title: 'Stocks Widget',
            icon_name: 'emblem-documents-symbolic',
        });

        page.add(this._buildSymbolsGroup(settings));
        page.add(this._buildDisplayGroup(settings));
        page.add(this._buildRefreshGroup(settings));

        window.add(page);

        this._loading = false;
    }

    _buildSymbolsGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: 'Symbols',
            description: 'Ticker symbols to track, separated by commas. ' +
                'The first symbol is shown in the top panel; all of them are listed ' +
                'in the menu.\n\nExamples: MSFT, AAPL, ASML.AS (EURONEXT), SAP.DE (Germany), LLOY.L (London)',
        });

        const row = new Adw.EntryRow({title: 'Symbols'});
        row.text = settings.get_strv('symbols').join(', ');
        row.connect('changed', () => {
            if (this._loading)
                return;
            settings.set_strv('symbols', parseSymbols(row.text));
        });
        group.add(row);

        return group;
    }

    _buildDisplayGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: 'Panel Display',
            description: 'Choose what the top-panel button shows.',
        });

        group.add(this._buildSwitchRow(settings, 'show-symbol',
            'Show ticker symbol'));
        group.add(this._buildSwitchRow(settings, 'show-change',
            'Show absolute change'));
        group.add(this._buildSwitchRow(settings, 'show-percentage',
            'Show percentage change'));

        const decimals = new Adw.SpinRow({
            title: 'Decimal places',
            subtitle: 'Precision used for prices and changes',
            adjustment: new Gtk.Adjustment({
                lower: 0,
                upper: 4,
                step_increment: 1,
                page_increment: 1,
            }),
        });
        decimals.value = settings.get_int('decimal-places');
        decimals.connect('notify::value', () => {
            if (this._loading)
                return;
            settings.set_int('decimal-places', decimals.get_value());
        });
        group.add(decimals);

        return group;
    }

    _buildRefreshGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: 'Refresh',
            description: 'Finnhub is tried first. Alpha Vantage provides daily data ' +
                'and its free tier allows 25 requests per day; each symbol is cached ' +
                'once per day. Yahoo is the final fallback.',
        });

        const row = Adw.SpinRow.new_with_range(30, 86400, 30);
        row.title = 'Refresh interval';
        row.subtitle = 'Seconds between automatic updates';
        row.value = settings.get_int('refresh-interval');
        row.connect('notify::value', () => {
            if (this._loading)
                return;
            settings.set_int('refresh-interval', Math.round(row.get_value()));
        });
        group.add(row);

        const keyRow = new Adw.PasswordEntryRow({title: 'Finnhub API Key'});
        keyRow.text = settings.get_string('finnhub-api-key') || '';
        const saveKeyButton = new Gtk.Button({
            label: 'Save',
            valign: Gtk.Align.CENTER,
        });
        saveKeyButton.connect('clicked', () => {
            settings.set_string('finnhub-api-key', keyRow.text);
        });
        keyRow.add_suffix(saveKeyButton);
        group.add(keyRow);

        const alphaKeyRow = new Adw.PasswordEntryRow({
            title: 'Alpha Vantage API Key',
        });
        alphaKeyRow.text = settings.get_string('alpha-vantage-api-key') || '';
        const saveAlphaKeyButton = new Gtk.Button({
            label: 'Save',
            valign: Gtk.Align.CENTER,
        });
        saveAlphaKeyButton.connect('clicked', () => {
            settings.set_string('alpha-vantage-api-key', alphaKeyRow.text);
        });
        alphaKeyRow.add_suffix(saveAlphaKeyButton);
        group.add(alphaKeyRow);

        return group;
    }

    _buildSwitchRow(settings, key, title) {
        const row = new Adw.SwitchRow({title});
        row.active = settings.get_boolean(key);
        row.connect('notify::active', () => {
            if (this._loading)
                return;
            settings.set_boolean(key, row.get_active());
        });
        return row;
    }
}
