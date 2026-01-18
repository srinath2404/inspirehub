---
description: "Start app in dev mode with live log monitoring"
allowed-tools: ["Bash", "Read"]
---

# Dev

Start the app and monitor logs. Always run these together.

## Workflow

### 1. Check if already running (GATE - do not proceed if running)

```bash
# Check for running processes (case-insensitive, match actual paths)
pgrep -if "Electron.*inspirehub" && echo "ELECTRON_RUNNING=true"
pgrep -f "backend.py" && echo "BACKEND_RUNNING=true"
pgrep -f "api.py" && echo "API_RUNNING=true"
```

**If ANY process is running:**
- Report: "App is already running. Kill it first with: `pkill -9 -f 'Electron.*inspirehub'; pkill -9 -f 'backend.py'; pkill -9 -f 'api.py'`"
- **STOP HERE. Do not start another instance.**

**Only proceed to step 2 if NO processes are running.**

### 2. Prerequisites

```bash
# Check Docker
docker ps | grep inspirehub-db || docker compose up -d

# Wait for DB
sleep 3
```

### 3. Start app with log capture

```bash
npm run dev 2>&1 | tee /tmp/inspirehub-dev.log &
```

### 4. REQUIRED: Monitor startup (do not skip)

**Wait for dev server to be ready, then check startup:**

```bash
# Wait for app to start (dev server on port 9876)
sleep 12

# Check backend stdout for startup status
cat /tmp/inspirehub-dev.log | grep -E "(READY signal|backend running|Dev server running|ERROR|Exception)"
```

**Check for:**
- `READY signal received` - backends started
- `Dev server running on http://127.0.0.1:9876` - error endpoint ready
- `ERROR` or `Exception` - problems

**Report to user:**
- Which backends are up (price-list port, equipment port)
- Any errors in startup log

### 5. REQUIRED: Check for errors via API

**Use the dev error endpoint (much faster than grepping files):**

```bash
curl -s http://127.0.0.1:9876/api/dev/errors
```

**Response format:**
```json
{
  "errors": [...],
  "count": N,
  "hasErrors": true/false,
  "timestamp": "..."
}
```

- If `hasErrors: true` - report the errors immediately
- If `count > 0` - report warnings
- If `count == 0` - app started cleanly

### 6. REQUIRED: Continue monitoring

**After initial report, check the error endpoint periodically:**

```bash
# Quick error check (use this instead of grepping log files)
curl -s http://127.0.0.1:9876/api/dev/errors
```

**Check after:**
- Any user action in the app
- Every 30 seconds during active development
- Whenever user reports an issue

**Also available:**
```bash
# Errors only (no warnings)
curl -s "http://127.0.0.1:9876/api/dev/errors?level=error"

# Backend stdout (if needed for debugging)
tail -50 /tmp/inspirehub-dev.log
```

Report any new errors immediately. Do not stop monitoring unless user says to stop or closes the app.
