# Equipment Module - Transfer Requests Feature Implementation

## Overview

The Equipment Module has been enhanced with a **Transfer Requests** feature for hotels to approve or deny equipment transfer requests from other hotels. This document describes the implementation.

## Feature Context

The InspireHub Equipment Module manages equipment inventory across 150 hotels + 1 central warehouse (Dallas). Hotels can:
- Browse the equipment catalog
- Check availability across locations  
- Submit requests for equipment
- **Approve/deny transfer requests from other hotels** ← NEW

## Architecture

### Backend

The backend API (`modules/equipment/backend/api.py`) already supports filtering requests by `source_location_id`:
```python
@app.get("/api/requests")
def list_requests(
    status: str | None = None,
    requesting_location_id: int | None = None,
    source_location_id: int | None = None,
    db: Session = Depends(get_db)
):
    """List requests with optional filters."""
```

**To get transfer requests TO your location:**
```
GET /api/requests?source_location_id={yourLocationId}
```

This returns all requests where your location is the **source** (provider).

### Frontend

**Location:** `modules/equipment/ui/`

**New/Modified Files:**
- `index.html` - Added Transfer Requests tab and view panel
- `equipment.ts` - Added Transfer Requests logic and UI functions
- `equipment.css` - Added styling for transfer request cards

## Implementation Details

### 1. HTML Structure

Added to `index.html`:

```html
<!-- Navigation Tab -->
<button class="nav-tab nav-tab-hotel hidden" data-view="transfer-requests" id="transferRequestsTab">
    Transfer Requests
    <span class="tab-badge hidden" id="transferRequestsBadge">0</span>
</button>

<!-- View Panel -->
<div class="view-panel" id="transferRequestsView">
    <!-- Filters -->
    <div class="filters">
        <input type="text" id="transferSearchInput" placeholder="Search requests..." />
        <select id="transferStatusFilter">
            <option value="">All Statuses</option>
            <option value="Submitted">Pending</option>
            <option value="Approved">Approved</option>
            <option value="Denied">Denied</option>
            <option value="Fulfilled">Fulfilled</option>
        </select>
    </div>
    
    <!-- Transfer Queue -->
    <div class="transfer-queue" id="transferQueue">
        <!-- Populated by JS -->
    </div>
</div>
```

### 2. TypeScript State & Variables

```typescript
// View type
let currentView: 'catalog' | 'my-requests' | 'transfer-requests' | 'inventory' | 'approvals' = 'catalog';

// Transfer Requests state
let transferRequests: RequestDetail[] = [];
let transferFilter = '';
let transferStatusFilter = '';

// DOM references
const transferRequestsView = document.getElementById('transferRequestsView') as HTMLDivElement;
const transferRequestsTab = document.getElementById('transferRequestsTab') as HTMLButtonElement;
const transferQueue = document.getElementById('transferQueue') as HTMLDivElement;
const transferLoadingState = document.getElementById('transferLoadingState') as HTMLDivElement;
const transferEmptyState = document.getElementById('transferEmptyState') as HTMLDivElement;
const transferSearchInput = document.getElementById('transferSearchInput') as HTMLInputElement;
const transferStatusFilterSelect = document.getElementById('transferStatusFilter') as HTMLSelectElement;
const transferRequestsBadge = document.getElementById('transferRequestsBadge') as HTMLSpanElement;
```

### 3. API Functions

**Fetch transfer requests** (requests where your location is the source):
```typescript
async function fetchTransferRequests(): Promise<RequestDetail[]> {
    if (!currentBranch) return [];
    
    const response = await fetch(
        `${getBackendUrl()}/api/requests?source_location_id=${currentBranch.locationId}`
    );
    // ... full details fetching for each request
    return details;
}
```

### 4. UI Functions

**Load transfer requests:**
```typescript
async function loadTransferRequests(): Promise<void> {
    // Show loading state
    transferLoadingState.classList.remove('hidden');
    transferEmptyState.classList.add('hidden');
    
    try {
        transferRequests = await fetchTransferRequests();
        transferLoadingState.classList.add('hidden');
        renderTransferRequests();
    } catch (error) {
        console.error('Failed to load transfer requests:', error);
        transferLoadingState.classList.add('hidden');
        transferEmptyState.classList.remove('hidden');
    }
}
```

**Render transfer requests with filtering:**
```typescript
function renderTransferRequests(): void {
    // Apply search and status filters
    let filtered = transferRequests;
    
    if (transferFilter) {
        const search = transferFilter.toLowerCase();
        filtered = filtered.filter(req => {
            const requesterName = req.requesting_location?.name?.toLowerCase() ?? '';
            const items = req.lines.map(l => l.equipment_type?.name?.toLowerCase() ?? '').join(' ');
            return requesterName.includes(search) || items.includes(search);
        });
    }
    
    if (transferStatusFilter) {
        filtered = filtered.filter(req => req.status === transferStatusFilter);
    }
    
    // Render cards
    transferQueue.innerHTML = '';
    for (const req of filtered) {
        transferQueue.appendChild(renderTransferCard(req));
    }
}
```

**Render individual transfer request card:**
```typescript
function renderTransferCard(req: RequestDetail): HTMLDivElement {
    const card = document.createElement('div');
    card.className = 'transfer-card';
    
    card.innerHTML = `
        <div class="transfer-card-header">
            <div class="transfer-card-left">
                <span class="transfer-requester">${escapeHtml(req.requesting_location?.name ?? 'Unknown')}</span>
                <span class="transfer-date">${new Date(req.submitted_at).toLocaleDateString()}</span>
            </div>
            <span class="status-badge ${req.status.toLowerCase()}">${escapeHtml(req.status)}</span>
        </div>
        <div class="transfer-card-body">
            <!-- Item details -->
            <div class="transfer-items-section">
                <!-- Items list -->
            </div>
            
            ${(req.status === 'Submitted') ? `
            <div class="transfer-actions">
                <button class="btn btn-success transfer-approve-btn">Approve</button>
                <button class="btn btn-danger transfer-deny-btn">Deny</button>
            </div>
            ` : ''}
        </div>
    `;
    
    // Add event listeners
    const approveBtn = card.querySelector('.transfer-approve-btn');
    const denyBtn = card.querySelector('.transfer-deny-btn');
    
    if (approveBtn) {
        approveBtn.addEventListener('click', async () => {
            await handleTransferApprove(req.id);
        });
    }
    
    if (denyBtn) {
        denyBtn.addEventListener('click', () => {
            openTransferDenialModal(req.id);
        });
    }
    
    return card;
}
```

**Handle approve action:**
```typescript
async function handleTransferApprove(requestId: number): Promise<void> {
    try {
        await approveRequest(requestId);  // Uses existing API
        logEvent(`Transfer request approved: ${requestId}`);
        await loadTransferRequests();     // Refresh list
        await updateBadgeCounts();         // Update badge
    } catch (error) {
        alert(`Failed to approve: ${error.message}`);
    }
}
```

### 5. Navigation & Tab Management

**Update UI based on user role:**
```typescript
function updateUIForBranch(): void {
    // ...
    if (currentBranch.isWarehouse) {
        // Warehouse: show Inventory Management and Approval Queue
        myRequestsTab.classList.add('hidden');
        transferRequestsTab.classList.add('hidden');  // Hide transfer requests
        inventoryTab.classList.remove('hidden');
        approvalsTab.classList.remove('hidden');
    } else {
        // Hotel: show My Requests and Transfer Requests
        myRequestsTab.classList.remove('hidden');
        transferRequestsTab.classList.remove('hidden');  // Show transfer requests
        inventoryTab.classList.add('hidden');
        approvalsTab.classList.add('hidden');
    }
}
```

**Switch view function:**
```typescript
function switchView(view: 'catalog' | 'my-requests' | 'transfer-requests' | 'inventory' | 'approvals'): void {
    currentView = view;
    
    // Update tab states
    navTabs.forEach(tab => {
        tab.classList.toggle('active', tab.dataset.view === view);
    });
    
    // Update panel visibility
    transferRequestsView.classList.toggle('active', view === 'transfer-requests');
    
    // Load data
    if (view === 'transfer-requests') {
        loadTransferRequests();
    }
}
```

**Update badge counts:**
```typescript
async function updateBadgeCounts(): Promise<void> {
    if (!currentBranch) return;
    
    if (!currentBranch.isWarehouse) {
        // Count pending transfer requests for hotels
        try {
            const transfers = await fetchTransferRequests();
            const pendingCount = transfers.filter(r => r.status === 'Submitted').length;
            if (transferRequestsBadge) {
                transferRequestsBadge.textContent = String(pendingCount);
                transferRequestsBadge.classList.toggle('hidden', pendingCount === 0);
            }
        } catch (error) {
            console.error('Failed to update transfer requests badge:', error);
        }
    }
}
```

### 6. CSS Styling

Added comprehensive styling for transfer request components:

```css
.transfer-queue {
    display: flex;
    flex-direction: column;
    gap: 12px;
}

.transfer-card {
    background: #fff;
    border: 1px solid #e0e0e0;
    border-radius: 8px;
    transition: box-shadow 0.2s;
}

.transfer-card-header {
    padding: 16px;
    background: #fafafa;
    display: flex;
    justify-content: space-between;
    align-items: center;
}

.transfer-card-body {
    padding: 16px;
}

.transfer-items-section {
    margin: 16px 0;
    padding: 12px;
    background: #f8f9fa;
    border-radius: 6px;
}

.transfer-actions {
    display: flex;
    gap: 8px;
    margin-top: 12px;
    padding-top: 12px;
    border-top: 1px solid #e0e0e0;
}

.transfer-actions .btn {
    flex: 1;
}

.btn-success {
    background: #4CAF50;
    color: white;
}

.btn-danger {
    background: #f44336;
    color: white;
}
```

### 7. Event Listeners

Added to initialization:

```typescript
// Transfer Requests filters
transferSearchInput.addEventListener('input', () => {
    transferFilter = transferSearchInput.value.trim();
    renderTransferRequests();
});

transferStatusFilterSelect.addEventListener('change', () => {
    transferStatusFilter = transferStatusFilterSelect.value;
    renderTransferRequests();
});

// Updated nav tabs handler to include transfer-requests
navTabs.forEach(tab => {
    tab.addEventListener('click', () => {
        const view = tab.dataset.view as 'catalog' | 'my-requests' | 'transfer-requests' | 'inventory' | 'approvals';
        if (view) switchView(view);
    });
});
```

## User Flow

1. **Hotel User logs in** → Branch ID 0001-0999
2. **Views Equipment Module** → Sees 4 tabs: Catalog, My Requests, Transfer Requests (with badge), plus regular options
3. **Clicks Transfer Requests tab** → Loads list of incoming requests from other hotels
4. **Sees transfer request from Hotel A** requesting "Projector" for an event
5. **Clicks "Approve"** → Request status changes to "Approved", warehouse can now fulfill
6. **Or clicks "Deny"** → Modal prompts for denial reason, stored in database

## Warehouse User Flow

- Warehouse user (Branch 0000) sees:
  - Catalog (read-only)
  - Inventory Management
  - Approval Queue (ALL incoming requests from ANY hotel)
- Transfer Requests tab is **hidden** for warehouse
- Warehouse approves/denies requests from **Approval Queue**, not Transfer Requests

## Files Modified

### 1. modules/equipment/ui/index.html
- Added Transfer Requests tab with badge
- Added transferRequestsView panel with filters and queue

### 2. modules/equipment/ui/equipment.ts
- Added `transfer-requests` to `currentView` type union
- Added transfer requests state variables
- Added `fetchTransferRequests()`, `loadTransferRequests()`, `renderTransferRequests()`, `renderTransferCard()` functions
- Added `handleTransferApprove()`, `openTransferDenialModal()` functions
- Updated `switchView()` to handle transfer-requests
- Updated `updateUIForBranch()` to show/hide transfer requests tab
- Updated `updateBadgeCounts()` to count pending transfers
- Added event listeners for transfer request filters and buttons

### 3. modules/equipment/ui/equipment.css
- Added `.transfer-queue`, `.transfer-card`, `.transfer-card-header`, `.transfer-card-body` styles
- Added `.transfer-items-section`, `.transfer-item`, `.transfer-actions` styles
- Added `.btn-success`, `.btn-danger`, `.btn-sm` button styles

## Testing

### Manual Test Cases

- [ ] **Hotel user sees Transfer Requests tab** with correct badge count
- [ ] **Warehouse user does NOT see Transfer Requests tab**
- [ ] **Search by hotel name** filters transfer requests correctly
- [ ] **Filter by status** (Pending, Approved, Denied, Fulfilled) works
- [ ] **Approve button** updates request status to "Approved"
- [ ] **Deny button** opens modal and stores denial reason
- [ ] **Badge updates** when new transfer requests arrive
- [ ] **Empty state** shows when no transfer requests
- [ ] **Navigation persists** state between tabs

### Automated Tests

```bash
# TypeScript compilation
npm run compile

# Lint check
npm run lint
```

## Compilation Status

✅ **No TypeScript errors**  
✅ **All types properly defined**  
✅ **CSS compiles without issues**

## Future Enhancements

- Bulk approve/deny actions
- Email notifications for pending transfers
- Transfer history/audit log
- Automatic fulfillment tracking
- Export transfer requests report

---

**Implementation Date:** 2026-01-19  
**Status:** Complete and Ready for Testing
