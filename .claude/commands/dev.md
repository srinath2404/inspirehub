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

**Immediately after starting, tail the log file in background:**

```bash
tail -f /tmp/inspirehub-dev.log &
```

**Wait 10 seconds, then read logs and report:**

```bash
sleep 10 && cat /tmp/inspirehub-dev.log
```

**Check for:**
- `READY signal received` - backends started
- `ERROR` or `Exception` - problems
- `Application startup complete` - equipment backend ready

**Report to user:**
- Which backends are up (price-list port, equipment port)
- Any errors encountered
- 429 rate limit errors (frontend issue, not blocking)

### 5. REQUIRED: Read renderer console log

**The Electron console log is separate from stdout. ALWAYS read it:**

```bash
# Console log location (JSON format)
grep -E '"level":"(ERROR|WARN)"' "$HOME/Library/Application Support/inspirehub/logs/app-$(date +%Y-%m-%d).log" | tail -30
```

Report any ERROR or WARN level messages.

### 6. REQUIRED: Continue monitoring

**After initial report, keep reading BOTH logs every 30 seconds:**

```bash
# Backend stdout
tail -50 /tmp/inspirehub-dev.log

# Renderer console (errors/warnings only)
grep -E '"level":"(ERROR|WARN)"' "$HOME/Library/Application Support/inspirehub/logs/app-$(date +%Y-%m-%d).log" | tail -20
```

Report any new errors. Do not stop monitoring unless user says to stop or closes the app.
