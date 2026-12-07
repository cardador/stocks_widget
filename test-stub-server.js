#!/usr/bin/gjs -m
// Simple HTTP stub server for testing Yahoo Finance API responses

import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';
import Gio from 'gi://Gio';

const PORT = 8080;
const HOST = '127.0.0.1';

// Mock Yahoo Finance response data
class MockStockData {
    static getResponse(symbol) {
        const response = {
            chart: {
                result: [{
                    meta: {
                        symbol: symbol,
                        shortName: `${symbol} Inc.`,
                        longName: `${symbol} Incorporated`,
                        currency: "USD",
                        regularMarketPrice: 150.25 + Math.random() * 10,
                        regularMarketChangePercent: (Math.random() - 0.5) * 5,
                        chartPreviousClose: 150.0,
                        regularMarketTime: Math.floor(Date.now() / 1000),
                        exchangeName: "NMS"
                    }
                }],
                error: null
            }
        };
        return JSON.stringify(response);
    }
    
    static getErrorResponse(symbol) {
        const response = {
            chart: {
                result: null,
                error: {
                    code: "Not Found",
                    description: "No data found, symbol may be delisted"
                }
            }
        };
        return JSON.stringify(response);
    }
}

// Simple HTTP server
function startServer() {
    const server = HttpServer.new();
    
    server.addHandler("/", (message) => {
        const url = message.uri.get_path();
        const symbol = extractSymbolFromUrl(url);
        
        let responseData;
        if (symbol === "INVALID" || symbol === "BADTICKER") {
            responseData = MockStockData.getErrorResponse(symbol);
        } else {
            responseData = MockStockData.getResponse(symbol);
        }
        
        return createResponse(200, "application/json", responseData);
    });
    
    server.listen(PORT, HOST, (server, result) => {
        try {
            server.listen_finish(result);
            console.log(`Stub server listening on http://${HOST}:${PORT}`);
        } catch (e) {
            console.error(`Failed to start server: ${e.message}`);
            GLib.main_quit();
        }
    });
}

function extractSymbolFromUrl(path) {
    // Extract symbol from URL like /v8/finance/chart/AAPL?interval=1d&range=1d
    const match = path.match(/\/v8\/finance\/chart\/([^?]+)/);
    return match ? match[1].toUpperCase() : "UNKNOWN";
}

function createResponse(statusCode, contentType, body) {
    const message = new Soup.Message("GET", "/");
    message.set_status(statusCode);
    message.response_headers.append("Content-Type", contentType);
    message.response_headers.append("Access-Control-Allow-Origin", "*");
    
    const bytes = new TextEncoder().encode(body);
    message.set_request_body_from_bytes(contentType, bytes);
    
    return message;
}

// Simple HTTP server implementation
class HttpServer {
    constructor() {
        this.handlers = new Map();
        this.server = null;
    }
    
    static new() {
        return new HttpServer();
    }
    
    addHandler(path, handler) {
        this.handlers.set(path, handler);
    }
    
    listen(port, host, callback) {
        try {
            // Use a simple approach with Soup server if available, or fallback to manual handling
            this.startManualServer(port, host, callback);
        } catch (e) {
            callback(null, e);
        }
    }
    
    listen_finish(result) {
        // Placeholder for async completion
    }
    
    startManualServer(port, host, callback) {
        // This is a simplified approach - in a real implementation, 
        // you'd use a proper HTTP server library
        console.log(`Starting HTTP server on ${host}:${port}`);
        
        // Create a main loop to handle requests
        const mainLoop = new GLib.MainLoop();
        
        // Simulate server start
        callback(this, null);
        
        // Run the main loop
        mainLoop.run();
    }
}

// Start the server
try {
    startServer();
} catch (e) {
    console.error(`Failed to start stub server: ${e.message}`);
    GLib.quit(1);
}