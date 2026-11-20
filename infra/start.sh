#!/bin/sh
# Runs the Go router, the API and, when Temporal is configured, the onboarding worker.
# If any of them stops, the container stops and Docker restarts it.
set -e
magellan-router &
ROUTER=$!
uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-8000}" --proxy-headers &
API=$!
WORKER=""
if [ -n "$TEMPORAL_ADDRESS" ]; then
  python -m app.workflows.temporal_worker &
  WORKER=$!
fi
trap 'kill $ROUTER $API $WORKER 2>/dev/null' TERM INT
while kill -0 $ROUTER 2>/dev/null && kill -0 $API 2>/dev/null && { [ -z "$WORKER" ] || kill -0 $WORKER 2>/dev/null; }; do
  sleep 2
done
kill $ROUTER $API $WORKER 2>/dev/null || true
exit 1
