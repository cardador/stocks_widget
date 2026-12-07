#!/usr/bin/env python3
"""Simple stub server for testing Yahoo Finance API responses."""

import http.server
import json
import socketserver
import urllib.parse
import random
import sys

class YahooFinanceHandler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        # Parse the URL to extract the symbol
        parsed = urllib.parse.urlparse(self.path)
        path_parts = parsed.path.strip('/').split('/')
        
        # Look for pattern: v8/finance/chart/SYMBOL
        if len(path_parts) >= 4 and path_parts[0] == 'v8' and path_parts[1] == 'finance':
            symbol = path_parts[3].upper()
            
            # Set response headers
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Access-Control-Allow-Origin', '*')
            self.end_headers()
            
            # Generate mock response
            if symbol in ['INVALID', 'BADTICKER', 'BAD', 'ERROR']:
                response = self.get_error_response(symbol)
            else:
                response = self.get_success_response(symbol)
            
            self.wfile.write(json.dumps(response).encode())
        else:
            self.send_response(404)
            self.end_headers()
    
    def get_success_response(self, symbol):
        """Generate a realistic Yahoo Finance success response."""
        base_price = 150.0 + random.uniform(-50, 50)
        change_percent = random.uniform(-3, 3)
        previous_close = base_price * (1 - change_percent / 100)
        
        return {
            "chart": {
                "result": [{
                    "meta": {
                        "symbol": symbol,
                        "shortName": f"{symbol} Inc.",
                        "longName": f"{symbol} Incorporated",
                        "currency": "USD",
                        "regularMarketPrice": round(base_price, 2),
                        "regularMarketChangePercent": round(change_percent, 3),
                        "chartPreviousClose": round(previous_close, 2),
                        "regularMarketTime": int(__import__('time').time()),
                        "exchangeName": "NMS"
                    }
                }],
                "error": None
            }
        }
    
    def get_error_response(self, symbol):
        """Generate a Yahoo Finance error response for invalid symbols."""
        return {
            "chart": {
                "result": None,
                "error": {
                    "code": "Not Found",
                    "description": "No data found, symbol may be delisted"
                }
            }
        }
    
    def log_message(self, format, *args):
        """Override to provide cleaner logging."""
        print(f"[Stub Server] {args[0]}")

def run_server(port=8080):
    """Start the stub server."""
    server_address = ('', port)
    
    try:
        with socketserver.TCPServer(server_address, YahooFinanceHandler) as httpd:
            print(f"Yahoo Finance stub server running on port {port}")
            print(f"Test with: curl http://localhost:{port}/v8/finance/chart/AAPL")
            print("Press Ctrl+C to stop")
            httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nStub server stopped.")
    except Exception as e:
        print(f"Error starting server: {e}")
        return 1
    
    return 0

if __name__ == "__main__":
    port = 8080
    if len(sys.argv) > 1:
        try:
            port = int(sys.argv[1])
        except ValueError:
            print("Usage: python3 simple-stub-server.py [port]")
            sys.exit(1)
    
    sys.exit(run_server(port))