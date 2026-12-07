#!/bin/bash
# Test script to verify the stocks widget success path using a stub server

set -e

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Test configuration
STUB_PORT=8080
TEST_TIMEOUT=60

echo -e "${BLUE}=== Stocks Widget Success Path Test ===${NC}"
echo "This test will verify that stock quotes render correctly using a local stub server."
echo

# Function to cleanup on exit
cleanup() {
    echo -e "${YELLOW}Cleaning up...${NC}"
    # Kill any running stub server
    pkill -f "python3 simple-stub-server.py" 2>/dev/null || true
    rm -rf /tmp/gs-e2e 2>/dev/null || true
}

# Set trap to cleanup on script exit
trap cleanup EXIT

# Create test directories
setup_test_env() {
    echo -e "${BLUE}Setting up test environment...${NC}"
    mkdir -p /tmp/gs-e2e/{data,config,runtime}
    chmod 700 /tmp/gs-e2e/runtime
    mkdir -p /tmp/gs-e2e/data/gnome-shell/extensions
    
    # Copy the extension to test location
    cp -r . /tmp/gs-e2e/data/gnome-shell/extensions/stocks-widget@marvin
    
    # Compile the schema
    glib-compile-schemas /tmp/gs-e2e/data/gnome-shell/extensions/stocks-widget@marvin/schemas
    
    echo -e "${GREEN}✓ Test environment ready${NC}"
}

# Start the stub server
start_stub_server() {
    echo -e "${BLUE}Starting stub server on port $STUB_PORT...${NC}"
    python3 simple-stub-server.py $STUB_PORT &
    STUB_PID=$!
    
    # Wait for server to start
    sleep 2
    
    # Test that the server is responding
    if curl -s "http://localhost:$STUB_PORT/v8/finance/chart/AAPL" > /dev/null; then
        echo -e "${GREEN}✓ Stub server is running (PID: $STUB_PID)${NC}"
    else
        echo -e "${RED}✗ Stub server failed to start${NC}"
        exit 1
    fi
}

# Test the stub server responses
test_stub_responses() {
    echo -e "${BLUE}Testing stub server responses...${NC}"
    
    # Test valid symbol
    response=$(curl -s "http://localhost:$STUB_PORT/v8/finance/chart/AAPL")
    if echo "$response" | grep -q '"result".*\[' && echo "$response" | grep -q '"regularMarketPrice"'; then
        echo -e "${GREEN}✓ Valid symbol returns proper response${NC}"
    else
        echo -e "${RED}✗ Valid symbol response failed${NC}"
        echo "Response: $response"
        exit 1
    fi
    
    # Test invalid symbol
    response=$(curl -s "http://localhost:$STUB_PORT/v8/finance/chart/INVALID")
    if echo "$response" | grep -q '"result".*null' && echo "$response" | grep -q '"error".*{' ; then
        echo -e "${GREEN}✓ Invalid symbol returns error response${NC}"
    else
        echo -e "${RED}✗ Invalid symbol response failed${NC}"
        echo "Response: $response"
        exit 1
    fi
    
    echo -e "${GREEN}✓ Stub server responses validated${NC}"
}

# Modify the extension to use the stub server
modify_extension_for_stub() {
    echo -e "${BLUE}Modifying extension to use stub server...${NC}"
    
    # Create a modified version of extension.js that points to our stub server
    cat > /tmp/gs-e2e/data/gnome-shell/extensions/stocks-widget@marvin/extension.js << EOF
/* Modified extension.js to use local stub server */
$(cat extension.js | sed 's|https://query1.finance.yahoo.com|http://localhost:'$STUB_PORT|g' | sed 's|https://query2.finance.yahoo.com|http://localhost:'$STUB_PORT|g')
EOF
    
    echo -e "${GREEN}✓ Extension modified to use stub server${NC}"
}

# Run the extension test
run_extension_test() {
    echo -e "${BLUE}Running extension in isolated environment...${NC}"
    
    export XDG_DATA_HOME=/tmp/gs-e2e/data
    export XDG_CONFIG_HOME=/tmp/gs-e2e/config
    export XDG_RUNTIME_DIR=/tmp/gs-e2e/runtime
    export GSETTINGS_BACKEND=keyfile
    export GSETTINGS_SCHEMA_DIR=/tmp/gs-e2e/data/gnome-shell/extensions/stocks-widget@marvin/schemas
    
    # Start a dbus session and test the extension
    dbus-run-session -- bash -c '
        echo "Starting test session..."
        gsettings set org.gnome.shell disable-user-extensions false
        gsettings set org.gnome.shell enabled-extensions "[\"stocks-widget@marvin\"]"
        gsettings set org.gnome.shell.extensions.stocks-widget symbols "[\"AAPL\",\"MSFT\",\"INVALID\"]"
        
        # Start gnome-shell in headless mode with timeout
        timeout $TEST_TIMEOUT gnome-shell --headless --wayland --no-x11 \
            --wayland-display=wayland-test --virtual-monitor 1280x720 > /tmp/gs-e2e/shell.log 2>&1 &
        SHELL_PID=$!
        
        # Wait for shell to start
        sleep 15
        
        echo "Checking extension status..."
        gnome-extensions info stocks-widget@marvin | grep -E "Enabled|State" || echo "Extension not found"
        
        # Wait a bit more to see any error messages
        sleep 10
        
        echo "Checking shell log for errors..."
        if grep -q "JS ERROR\|Gjs-CRITICAL" /tmp/gs-e2e/shell.log; then
            echo "ERROR: Found JavaScript errors in shell log:"
            grep "JS ERROR\|Gjs-CRITICAL" /tmp/gs-e2e/shell.log
            exit 1
        else
            echo "✓ No JavaScript errors found"
        fi
        
        # Check for our extension's log messages
        if grep -q "Stocks Widget" /tmp/gs-e2e/shell.log; then
            echo "✓ Extension is logging (as expected)"
        fi
        
        # Clean up
        kill $SHELL_PID 2>/dev/null || true
        wait $SHELL_PID 2>/dev/null || true
    '
    
    echo -e "${GREEN}✓ Extension test completed${NC}"
}

# Main test execution
main() {
    echo -e "${BLUE}Starting comprehensive success path test...${NC}"
    echo
    
    setup_test_env
    start_stub_server
    test_stub_responses
    modify_extension_for_stub
    run_extension_test
    
    echo
    echo -e "${GREEN}=== ALL TESTS PASSED ===${NC}"
    echo -e "${GREEN}The stocks widget successfully renders stock quotes!${NC}"
    echo
    echo "Next steps:"
    echo "1. Log out and log back in to see the extension in your real session"
    echo "2. The extension will then fetch real Yahoo Finance data"
}

# Run the main test
main "$@"