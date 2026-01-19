# Inspire Hub

Desktop application shell for Inspire Solutions. Built with Electron (TypeScript) and Python backends.

## Features

### Price List Editor
Edit prices in PDF price lists with automatic extraction and redaction.

### Equipment Request
Internal equipment request system connecting 150+ hotel locations with a central warehouse.

- **Request Workflow** - Hotels submit equipment requests with job names, need-by dates, and return dates
- **Approval Queue** - Warehouse reviews and approves/denies requests
- **Inventory Management** - Manage shipping profiles (dimensions, weight, packaging) for UPS integration
- **Multi-location Support** - Branch-based configuration for hotels and warehouse roles

## Bug Reporting (Bug Spray)

Found a bug? Use **Help → Bug Spray** to submit a report.

### What Gets Captured

- **Screenshot** - Current window state
- **Application logs** - Recent activity and errors (current session only)
- **System info** - OS version, app version, memory usage

### How It Works

1. Click **Help → Bug Spray** (or press the keyboard shortcut)
2. Describe what went wrong
3. Review the screenshot preview
4. Click **Submit**

If a similar bug has already been reported, you'll see a match and can click **"Me Too"** to add your vote.

### Where Reports Go

- **Production**: Submitted to GitHub Issues
- **Development**: Stored locally in `.beads/`

## Development

Requires Node.js 20+, Python 3.12+, and PostgreSQL (via Docker).

```bash
# Install dependencies
npm install
uv sync

# Start database
docker compose up -d

# Run in development mode
npm run dev

# Build for distribution
npm run build:mac
```

## Architecture

```
Electron App (TypeScript)
├── Main Process (src/main/)
│   ├── Window management
│   ├── Module registry & discovery
│   ├── Backend manager (spawns Python processes)
│   └── Menu bar & native dialogs
├── Shell (src/shell/)
│   ├── Navigation between modules
│   ├── Centralized logging
│   └── Bug Spray UI
└── Modules (modules/)
    ├── price-list/    → PDF editing (port 8080-8089)
    └── equipment/     → Equipment requests (port 8090-8099)
```

Each module is self-contained with:
- `manifest.json` - Module metadata and configuration
- `ui/` - Frontend (HTML, CSS, TypeScript)
- `backend/` - Python API server (FastAPI)

## Project Structure

```
inspirehub/
├── src/
│   ├── main/                  # Electron main process
│   │   ├── main.ts
│   │   ├── preload.ts
│   │   ├── module-registry.ts # Module discovery
│   │   └── backend-manager.ts # Python process management
│   ├── shell/                 # App shell (navigation, logging)
│   │   ├── shell.ts
│   │   └── bug-report-modal.ts
│   └── shared/                # Shared utilities
│       ├── utils.ts
│       └── logger.ts
├── modules/                   # Independent modules
│   ├── price-list/
│   │   ├── manifest.json
│   │   ├── ui/
│   │   │   ├── index.html
│   │   │   └── editor.ts
│   │   └── backend/
│   │       ├── backend.py
│   │       ├── extract_prices.py
│   │       └── update_pdf.py
│   └── equipment/
│       ├── manifest.json
│       ├── ui/
│       │   ├── index.html
│       │   └── equipment.ts
│       └── backend/
│           ├── api.py          # FastAPI endpoints
│           ├── models.py       # SQLAlchemy models
│           ├── schemas.py      # Pydantic schemas
│           ├── database.py     # DB connection
│           ├── seed.py         # Initial data
│           ├── alembic/        # DB migrations
│           └── shipping/       # UPS integration (WIP)
├── python/
│   └── shared/                # Shared Python utilities
├── scripts/
│   ├── dev.js                 # Development launcher
│   └── copy-assets.js         # Build asset copier
└── dist/                      # Build output
```

## Database

Equipment module uses PostgreSQL with SQLAlchemy ORM and Alembic migrations.

```bash
# Start database
docker compose up -d

# Run migrations (automatic on backend startup)
cd modules/equipment/backend
alembic upgrade head
```

## Roadmap

- [Issue #8: UPS API Integration](https://github.com/audiovideoron/inspirehub/issues/8) - Shipping automation with quotes, labels, and tracking

## License

MIT
