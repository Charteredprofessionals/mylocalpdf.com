#!/bin/bash

set -euo pipefail

# NOTE (Task 23 re-fix, re-applied 2026-10-28):
# The platform reset restored the original version of this script at reboot,
# which broke boot because of `bun run db:push` under `set -e` (this project is
# a pure client-side PDF editor with NO database). That step has been removed.
# The dev server is now started through a self-healing supervisor loop that
# restarts it automatically if it ever crashes.
# A persistent backup of this fixed script lives at scripts/dev.sh.fixed —
# if a platform reset restores the old version again, restore it with:
#   cp scripts/dev.sh.fixed .zscripts/dev.sh && chmod +x .zscripts/dev.sh

# Get script directory (.zscripts)
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

log_step_start() {
        local step_name="$1"
        echo "=========================================="
        echo "[$(date '+%Y-%m-%d %H:%M:%S')] Starting: $step_name"
        echo "=========================================="
        export STEP_START_TIME
        STEP_START_TIME=$(date +%s)
}

log_step_end() {
        local step_name="${1:-Unknown step}"
        local end_time
        end_time=$(date +%s)
        local duration=$((end_time - STEP_START_TIME))
        echo "=========================================="
        echo "[$(date '+%Y-%m-%d %H:%M:%S')] Completed: $step_name"
        echo "[LOG] Step: $step_name | Duration: ${duration}s"
        echo "=========================================="
        echo ""
}

start_mini_services() {
        local mini_services_dir="$PROJECT_DIR/mini-services"
        local started_count=0

        log_step_start "Starting mini-services"
        if [ ! -d "$mini_services_dir" ]; then
                echo "Mini-services directory not found, skipping..."
                log_step_end "Starting mini-services"
                return 0
        fi

        echo "Found mini-services directory, scanning for sub-services..."

        for service_dir in "$mini_services_dir"/*; do
                if [ ! -d "$service_dir" ]; then
                        continue
                fi

                local service_name
                service_name=$(basename "$service_dir")
                echo "Checking service: $service_name"

                if [ ! -f "$service_dir/package.json" ]; then
                        echo "[$service_name] No package.json found, skipping..."
                        continue
                fi

                if ! grep -q '"dev"' "$service_dir/package.json"; then
                        echo "[$service_name] No dev script found, skipping..."
                        continue
                fi

                echo "Starting $service_name in background..."
                (
                        cd "$service_dir"
                        echo "[$service_name] Installing dependencies..."
                        bun install
                        echo "[$service_name] Running bun run dev..."
                        exec bun run dev
                ) >"$PROJECT_DIR/.zscripts/mini-service-${service_name}.log" 2>&1 &

                local service_pid=$!
                echo "[$service_name] Started in background (PID: $service_pid)"
                echo "[$service_name] Log: $PROJECT_DIR/.zscripts/mini-service-${service_name}.log"
                disown "$service_pid" 2>/dev/null || true
                started_count=$((started_count + 1))
        done

        echo "Mini-services startup completed. Started $started_count service(s)."
        log_step_end "Starting mini-services"
}

wait_for_service() {
        local host="$1"
        local port="$2"
        local service_name="$3"
        local max_attempts="${4:-60}"
        local attempt=1

        echo "Waiting for $service_name to be ready on $host:$port..."

        while [ "$attempt" -le "$max_attempts" ]; do
                if curl -s --connect-timeout 2 --max-time 5 "http://$host:$port" >/dev/null 2>&1; then
                        echo "$service_name is ready!"
                        return 0
                fi

                echo "Attempt $attempt/$max_attempts: $service_name not ready yet, waiting..."
                sleep 1
                attempt=$((attempt + 1))
        done

        echo "ERROR: $service_name failed to start within $max_attempts seconds"
        return 1
}

cleanup() {
        # DEV_PID is unset right after the supervisor is started, so a normal
        # script exit never kills the supervisor or the dev server.
        if [ -n "${DEV_PID:-}" ] && kill -0 "$DEV_PID" >/dev/null 2>&1; then
                echo "Stopping Next.js dev server (PID: $DEV_PID)..."
                kill "$DEV_PID" >/dev/null 2>&1 || true
        fi
}

trap cleanup EXIT INT TERM

cd "$PROJECT_DIR"

if ! command -v bun >/dev/null 2>&1; then
        echo "ERROR: bun is not installed or not in PATH"
        exit 1
fi

# ------------------------------------------------------------------
# Dependency install: skip when already present, fall back to install
# only if the next binary is missing. Never fatal.
# ------------------------------------------------------------------
log_step_start "Dependency check"
if [ -x "$PROJECT_DIR/node_modules/.bin/next" ]; then
        echo "[BUN] node_modules already present, skipping bun install"
else
        echo "[BUN] Installing dependencies..."
        bun install || echo "[BUN] WARN: bun install failed, continuing (dev may still work)"
fi
log_step_end "Dependency check"

# ------------------------------------------------------------------
# Self-healing dev server supervisor (Task 23):
#   - probes http://localhost:3000/ every 15s while healthy
#   - restarts `bun run dev` automatically whenever it is down
#   - restart events are logged to .zscripts/dev-supervise.log
# The supervisor subshell is disowned so it survives this script exiting.
# ------------------------------------------------------------------
log_step_start "Starting Next.js dev server (supervised)"
(
        cd "$PROJECT_DIR" || exit 1
        while true; do
                if curl -s --connect-timeout 2 --max-time 3 -o /dev/null "http://localhost:3000/"; then
                        sleep 15
                        continue
                fi
                bun run dev
                echo "[dev-supervise] dev server exited rc=$? at $(date '+%F %T'); restarting in 5s" >> "$PROJECT_DIR/.zscripts/dev-supervise.log"
                sleep 5
        done
) >"$PROJECT_DIR/.zscripts/dev-supervise.log" 2>&1 &
DEV_PID=$!
disown "$DEV_PID" 2>/dev/null || true
echo "$DEV_PID" > "$SCRIPT_DIR/dev.pid"
log_step_end "Starting Next.js dev server (supervised)"

# Non-fatal readiness wait + health check: the supervisor keeps retrying
# regardless of the outcome here, so a slow cold start must not abort boot.
log_step_start "Waiting for Next.js dev server"
wait_for_service "localhost" "3000" "Next.js dev server" 90 || \
        echo "[WARN] dev server not ready within 90s; supervisor will keep retrying"
log_step_end "Waiting for Next.js dev server"

log_step_start "Health check"
if curl -fsS localhost:3000 >/dev/null 2>&1; then
        echo "[BUN] Health check passed"
else
        echo "[WARN] Health check failed; supervisor will keep retrying"
fi
log_step_end "Health check"

start_mini_services

echo "Next.js dev server is supervised in background (supervisor PID: $(cat "$SCRIPT_DIR/dev.pid" 2>/dev/null || echo '?'))."
unset DEV_PID
