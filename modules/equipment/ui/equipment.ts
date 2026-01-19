/**
 * Equipment Catalog - Frontend TypeScript
 * Displays equipment types with availability and handles requests
 */

declare const api: {
    getEquipmentPort: () => Promise<number | null>;
    shellLog?: {
        add: (params: { source: string; level: 'debug' | 'info' | 'warn' | 'error'; message: string; data?: any }) => Promise<void>;
    };
};

// IIFE to create module scope and avoid TypeScript duplicate function errors
(function() {

// ============================================================
// Backend Port and URL
// ============================================================

let equipmentPort: number | null = null;

function getBackendUrl(): string {
    return `http://localhost:${equipmentPort}`;
}

// ============================================================
// Logging Helper
// ============================================================

/**
 * Log UI events to shell logging service (for bug reports)
 */
function logEvent(message: string, level: 'info' | 'warn' | 'error' = 'info'): void {
    if (api?.shellLog?.add) {
        api.shellLog.add({
            source: 'equipment',
            level,
            message
        }).catch(() => {
            // Silently ignore logging failures
        });
    }
}

// ============================================================
// Types
// ============================================================

interface EquipmentType {
    id: number;
    name: string;
    category: string | null;
    description: string | null;
    image_url: string | null;
    created_at: string;
    updated_at: string;
}

interface EquipmentTypeWithParts extends EquipmentType {
    parts: PartInfo[];
}

interface PartInfo {
    id: number;
    name: string;
    category: string | null;
    required: boolean;
    quantity: number;
}

interface Location {
    id: number;
    branch_id: string;
    name: string;
    address: string | null;
    region: string | null;
    is_warehouse: boolean;
}

interface AvailabilityResponse {
    equipment_type_id: number;
    equipment_type_name: string;
    location_id: number | null;
    location_name: string | null;
    total_items: number;
    available_items: number;
    reserved_items: number;
}

interface PaginatedResponse<T> {
    items: T[];
    total: number;
    page: number;
    page_size: number;
    pages: number;
}

interface RequestLineCreate {
    equipment_type_id: number;
    quantity: number;
    include_parts: boolean;
}

interface RequestCreate {
    requesting_location_id: number;
    source_location_id: number;
    needed_from_date: string;
    needed_until_date: string | null;
    notes: string | null;
    job_name: string | null;
    lines: RequestLineCreate[];
}

interface WizardItem {
    typeId: number;
    type: EquipmentTypeWithParts;
    quantity: number;
    includeParts: boolean;
    selectedPartIds: Set<number>;
}

interface RequestLineResponse {
    id: number;
    equipment_type_id: number;
    quantity: number;
    assigned_item_id: number | null;
    include_parts: boolean;
    equipment_type: EquipmentType | null;
}

interface RequestResponse {
    id: number;
    requesting_location_id: number;
    source_location_id: number;
    requester_user_id: string | null;
    status: string;
    needed_from_date: string;
    needed_until_date: string | null;
    submitted_at: string;
    reviewed_at: string | null;
    reviewed_by_user_id: string | null;
    denial_reason: string | null;
    notes: string | null;
    job_name: string | null;
    // Shipping fields
    ship_by_date: string | null;
    tracking_number: string | null;
    shipping_service_code: string | null;
    shipping_cost: number | null;
    shipped_at: string | null;
}

interface RequestDetail extends RequestResponse {
    requesting_location: Location | null;
    source_location: Location | null;
    lines: RequestLineResponse[];
}

// Shipping interfaces
interface ShippingQuote {
    carrier: string;
    service_code: string;
    service_name: string;
    transit_days: number;
    ship_by_date: string;
    estimated_delivery: string;
    guaranteed: boolean;
    base_rate: string;
    fuel_surcharge: string;
    other_charges: string;
    total_cost: string;
    recommended: boolean;
    recommendation_reason: string | null;
}

interface ShippingQuotesResponse {
    request_id: number;
    needed_by_date: string;
    quotes: ShippingQuote[];
}

interface TrackingEvent {
    timestamp: string;
    status: string;
    description: string;
    location: string | null;
}

interface TrackingResponse {
    request_id: number;
    tracking_number: string;
    carrier: string;
    status: string;
    estimated_delivery: string | null;
    delivered_at: string | null;
    events: TrackingEvent[];
}

interface ShippingProfile {
    id: number;
    equipment_type_id: number;
    length: string | null;
    width: string | null;
    height: string | null;
    weight: string | null;
    packaging_type: string | null;
    requires_special_handling: boolean;
    handling_instructions: string | null;
    declared_value: string | null;
    created_at: string;
    updated_at: string;
}

interface EquipmentTypeWithShippingProfile extends EquipmentType {
    shipping_profile: ShippingProfile | null;
}

interface BranchConfig {
    branchId: string;
    locationId: number;
    locationName: string;
    isWarehouse: boolean;
    region: string | null;
}

const STORAGE_KEY = 'equipment_branch_config';

// ============================================================
// State
// ============================================================

let equipmentTypes: EquipmentType[] = [];
let categories: string[] = [];
const availabilityByType: Map<number, AvailabilityResponse[]> = new Map();
let currentFilter = '';
let currentCategory = '';
let sortColumn: 'name' | 'category' = 'name';
let sortDirection: 'asc' | 'desc' = 'asc';

// Wizard State
let locations: Location[] = [];
let wizardStep = 1;
let wizardItems: WizardItem[] = [];
let primaryTypeId: number | null = null;

// My Requests State
let currentView: 'catalog' | 'my-requests' | 'transfer-requests' | 'inventory' | 'approvals' = 'catalog';
let myRequests: RequestDetail[] = [];
let requestFilter = '';
let requestStatusFilter = '';

// Transfer Requests State (Hotels Only)
let transferRequests: RequestDetail[] = [];
let transferFilter = '';
let transferStatusFilter = '';

// Branch Config State
let currentBranch: BranchConfig | null = null;
let validatedLocation: Location | null = null;

// Approvals State (Warehouse Only)
let approvalRequests: RequestDetail[] = [];
let approvalFilter = '';
let approvalStatusFilterValue = 'Submitted';
let pendingDenialRequestId: number | null = null;

// Inventory Management State (Warehouse Only)
let shippingProfiles: EquipmentTypeWithShippingProfile[] = [];
let inventoryFilter = '';
let inventoryCategoryFilter = '';
let showMissingProfilesOnly = false;
let editingProfileTypeId: number | null = null;


// ============================================================
// DOM Elements
// ============================================================

const catalogBody = document.getElementById('catalogBody') as HTMLTableSectionElement;
const loadingState = document.getElementById('loadingState') as HTMLDivElement;
const emptyState = document.getElementById('emptyState') as HTMLDivElement;
const searchInput = document.getElementById('searchInput') as HTMLInputElement;
const categoryFilter = document.getElementById('categoryFilter') as HTMLSelectElement;
const showUnavailableCheckbox = document.getElementById('showUnavailable') as HTMLInputElement;
const backendStatus = document.getElementById('backendStatus') as HTMLDivElement;
const detailModal = document.getElementById('detailModal') as HTMLDivElement;
const modalTitle = document.getElementById('modalTitle') as HTMLHeadingElement;
const modalBody = document.getElementById('modalBody') as HTMLDivElement;
const modalClose = document.getElementById('modalClose') as HTMLButtonElement;
const modalCancelBtn = document.getElementById('modalCancelBtn') as HTMLButtonElement;
const modalRequestBtn = document.getElementById('modalRequestBtn') as HTMLButtonElement;

// Wizard DOM Elements
const requestWizard = document.getElementById('requestWizard') as HTMLDivElement;
const wizardClose = document.getElementById('wizardClose') as HTMLButtonElement;
const wizardBackBtn = document.getElementById('wizardBackBtn') as HTMLButtonElement;
const wizardCancelBtn = document.getElementById('wizardCancelBtn') as HTMLButtonElement;
const wizardNextBtn = document.getElementById('wizardNextBtn') as HTMLButtonElement;
const sourceLocationSelect = document.getElementById('sourceLocation') as HTMLSelectElement;
const jobNameInput = document.getElementById('jobName') as HTMLInputElement;
const needByDateInput = document.getElementById('needByDate') as HTMLInputElement;
const returnByDateInput = document.getElementById('returnByDate') as HTMLInputElement;
const permanentTransferCheckbox = document.getElementById('permanentTransfer') as HTMLInputElement;
const returnDateGroup = document.getElementById('returnDateGroup') as HTMLDivElement;
const selectedEquipmentDiv = document.getElementById('selectedEquipment') as HTMLDivElement;
const partsSection = document.getElementById('partsSection') as HTMLDivElement;
const partsChecklist = document.getElementById('partsChecklist') as HTMLDivElement;
const addMoreItemsBtn = document.getElementById('addMoreItemsBtn') as HTMLButtonElement;
const additionalItemsDiv = document.getElementById('additionalItems') as HTMLDivElement;
const requestNotesTextarea = document.getElementById('requestNotes') as HTMLTextAreaElement;

// Item Picker Elements
const itemPickerModal = document.getElementById('itemPickerModal') as HTMLDivElement;
const itemPickerClose = document.getElementById('itemPickerClose') as HTMLButtonElement;
const itemPickerSearch = document.getElementById('itemPickerSearch') as HTMLInputElement;
const itemPickerGrid = document.getElementById('itemPickerGrid') as HTMLDivElement;

// Navigation & View Elements
const navTabs = document.querySelectorAll('.nav-tab');
const catalogView = document.getElementById('catalogView') as HTMLDivElement;
const myRequestsView = document.getElementById('myRequestsView') as HTMLDivElement;
const myRequestsTab = document.getElementById('myRequestsTab') as HTMLButtonElement;
const transferRequestsView = document.getElementById('transferRequestsView') as HTMLDivElement;
const transferRequestsTab = document.getElementById('transferRequestsTab') as HTMLButtonElement;
const inventoryView = document.getElementById('inventoryView') as HTMLDivElement;
const inventoryTab = document.getElementById('inventoryTab') as HTMLButtonElement;
const pageTitle = document.getElementById('pageTitle') as HTMLHeadingElement;

// My Requests Elements
const requestList = document.getElementById('requestList') as HTMLDivElement;
const requestsLoadingState = document.getElementById('requestsLoadingState') as HTMLDivElement;
const requestsEmptyState = document.getElementById('requestsEmptyState') as HTMLDivElement;
const requestSearchInput = document.getElementById('requestSearchInput') as HTMLInputElement;
const requestStatusFilterSelect = document.getElementById('requestStatusFilter') as HTMLSelectElement;
const newRequestFromEmpty = document.getElementById('newRequestFromEmpty') as HTMLButtonElement;

// Transfer Requests Elements (Hotels Only)
const transferQueue = document.getElementById('transferQueue') as HTMLDivElement;
const transferLoadingState = document.getElementById('transferLoadingState') as HTMLDivElement;
const transferEmptyState = document.getElementById('transferEmptyState') as HTMLDivElement;
const transferSearchInput = document.getElementById('transferSearchInput') as HTMLInputElement;
const transferStatusFilterSelect = document.getElementById('transferStatusFilter') as HTMLSelectElement;
const transferRequestsBadge = document.getElementById('transferRequestsBadge') as HTMLSpanElement;

// Branch Setup Elements
const branchSetupOverlay = document.getElementById('branchSetupOverlay') as HTMLDivElement;
const branchIdInput = document.getElementById('branchIdInput') as HTMLInputElement;
const branchValidation = document.getElementById('branchValidation') as HTMLDivElement;
const branchSubmitBtn = document.getElementById('branchSubmitBtn') as HTMLButtonElement;
const switchBranchBtn = document.getElementById('switchBranchBtn') as HTMLButtonElement;

// Approvals View Elements (Warehouse Only)
const approvalsTab = document.getElementById('approvalsTab') as HTMLButtonElement;
const approvalsBadge = document.getElementById('approvalsBadge') as HTMLSpanElement;
const approvalsView = document.getElementById('approvalsView') as HTMLDivElement;
const approvalQueue = document.getElementById('approvalQueue') as HTMLDivElement;
const approvalsLoadingState = document.getElementById('approvalsLoadingState') as HTMLDivElement;
const approvalsEmptyState = document.getElementById('approvalsEmptyState') as HTMLDivElement;
const approvalSearchInput = document.getElementById('approvalSearchInput') as HTMLInputElement;
const approvalStatusFilter = document.getElementById('approvalStatusFilter') as HTMLSelectElement;

// Denial Modal Elements
const denialModal = document.getElementById('denialModal') as HTMLDivElement;
const denialModalClose = document.getElementById('denialModalClose') as HTMLButtonElement;
const denialReasonInput = document.getElementById('denialReasonInput') as HTMLTextAreaElement;
const denialCancelBtn = document.getElementById('denialCancelBtn') as HTMLButtonElement;
const denialConfirmBtn = document.getElementById('denialConfirmBtn') as HTMLButtonElement;

// Inventory Management Elements (Warehouse Only)
const inventoryBody = document.getElementById('inventoryBody') as HTMLTableSectionElement;
const inventoryLoadingState = document.getElementById('inventoryLoadingState') as HTMLDivElement;
const inventoryEmptyState = document.getElementById('inventoryEmptyState') as HTMLDivElement;
const inventorySearchInput = document.getElementById('inventorySearchInput') as HTMLInputElement;
const inventoryCategoryFilterSelect = document.getElementById('inventoryCategoryFilter') as HTMLSelectElement;
const showMissingProfilesCheckbox = document.getElementById('showMissingProfiles') as HTMLInputElement;

// Shipping Profile Modal Elements
const shippingProfileModal = document.getElementById('shippingProfileModal') as HTMLDivElement;
const shippingProfileModalClose = document.getElementById('shippingProfileModalClose') as HTMLButtonElement;
const profileEquipmentName = document.getElementById('profileEquipmentName') as HTMLDivElement;
const profileLength = document.getElementById('profileLength') as HTMLInputElement;
const profileWidth = document.getElementById('profileWidth') as HTMLInputElement;
const profileHeight = document.getElementById('profileHeight') as HTMLInputElement;
const profileWeight = document.getElementById('profileWeight') as HTMLInputElement;
const profilePackaging = document.getElementById('profilePackaging') as HTMLSelectElement;
const profileDeclaredValue = document.getElementById('profileDeclaredValue') as HTMLInputElement;
const profileSpecialHandling = document.getElementById('profileSpecialHandling') as HTMLInputElement;
const profileHandlingInstructions = document.getElementById('profileHandlingInstructions') as HTMLTextAreaElement;
const shippingProfileCancelBtn = document.getElementById('shippingProfileCancelBtn') as HTMLButtonElement;
const shippingProfileSaveBtn = document.getElementById('shippingProfileSaveBtn') as HTMLButtonElement;


// ============================================================
// API Functions
// ============================================================

async function fetchEquipmentTypes(): Promise<EquipmentType[]> {
    const response = await fetch(getBackendUrl() + '/api/equipment-types');
    if (!response.ok) {
        throw new Error(`Failed to fetch equipment types: ${response.status}`);
    }
    return response.json();
}

async function fetchEquipmentTypeWithParts(typeId: number): Promise<EquipmentTypeWithParts> {
    const response = await fetch(`${getBackendUrl()}/api/equipment-types/${typeId}`);
    if (!response.ok) {
        throw new Error(`Failed to fetch equipment type: ${response.status}`);
    }
    return response.json();
}

async function fetchAvailability(typeId: number): Promise<AvailabilityResponse[]> {
    const response = await fetch(`${getBackendUrl()}/api/availability?equipment_type_id=${typeId}`);
    if (!response.ok) {
        throw new Error(`Failed to fetch availability: ${response.status}`);
    }
    return response.json();
}

// Batch async operations to avoid rate limiting (8 concurrent, 150ms between batches)
async function batchedFetch<T, R>(
    items: T[],
    fetchFn: (item: T) => Promise<R>,
    batchSize: number = 8,
    delayMs: number = 150
): Promise<Map<T, R | null>> {
    const results = new Map<T, R | null>();

    for (let i = 0; i < items.length; i += batchSize) {
        const batch = items.slice(i, i + batchSize);
        const batchResults = await Promise.all(
            batch.map(async (item) => {
                try {
                    return { item, result: await fetchFn(item) };
                } catch {
                    return { item, result: null };
                }
            })
        );

        for (const { item, result } of batchResults) {
            results.set(item, result);
        }

        // Delay before next batch (skip delay after last batch)
        if (i + batchSize < items.length) {
            await new Promise(resolve => setTimeout(resolve, delayMs));
        }
    }

    return results;
}

async function fetchLocations(): Promise<Location[]> {
    const response = await fetch(getBackendUrl() + '/api/locations');
    if (!response.ok) {
        throw new Error(`Failed to fetch locations: ${response.status}`);
    }
    return response.json();
}

async function createRequest(request: RequestCreate): Promise<void> {
    const response = await fetch(getBackendUrl() + '/api/requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
    });
    if (!response.ok) {
        const error = await response.json();
        throw new Error(error.detail || `Failed to create request: ${response.status}`);
    }
}

async function fetchMyRequests(): Promise<RequestDetail[]> {
    if (!currentBranch) {
        return [];
    }
    // Fetch only requests made BY this location
    const response = await fetch(`${getBackendUrl()}/api/requests?requesting_location_id=${currentBranch.locationId}`);
    if (!response.ok) {
        throw new Error(`Failed to fetch requests: ${response.status}`);
    }
    const requests: RequestResponse[] = await response.json();

    // Fetch full details for each request
    const details: RequestDetail[] = [];
    for (const req of requests) {
        try {
            const detailResponse = await fetch(`${getBackendUrl()}/api/requests/${req.id}`);
            if (detailResponse.ok) {
                details.push(await detailResponse.json());
            }
        } catch (error) {
            console.warn(`Failed to fetch details for request ${req.id}:`, error);
        }
    }
    return details;
}

async function fetchAllRequests(): Promise<RequestDetail[]> {
    // Fetch all requests (for warehouse/admin view)
    const response = await fetch(`${getBackendUrl()}/api/requests`);
    if (!response.ok) {
        throw new Error(`Failed to fetch requests: ${response.status}`);
    }
    const requests: RequestResponse[] = await response.json();

    // Fetch full details for each request
    const details: RequestDetail[] = [];
    for (const req of requests) {
        try {
            const detailResponse = await fetch(`${getBackendUrl()}/api/requests/${req.id}`);
            if (detailResponse.ok) {
                details.push(await detailResponse.json());
            }
        } catch (error) {
            console.warn(`Failed to fetch details for request ${req.id}:`, error);
        }
    }
    return details;
}

async function fetchTransferRequests(): Promise<RequestDetail[]> {
    // Fetch requests TO this location (transfer requests from other hotels)
    // These are requests where source_location_id is this branch
    if (!currentBranch) {
        return [];
    }
    
    // Fetch requests where source_location_id is this location
    const response = await fetch(`${getBackendUrl()}/api/requests?source_location_id=${currentBranch.locationId}`);
    if (!response.ok) {
        throw new Error(`Failed to fetch transfer requests: ${response.status}`);
    }
    const requests: RequestResponse[] = await response.json();

    // Fetch full details for each request
    const details: RequestDetail[] = [];
    for (const req of requests) {
        try {
            const detailResponse = await fetch(`${getBackendUrl()}/api/requests/${req.id}`);
            if (detailResponse.ok) {
                details.push(await detailResponse.json());
            }
        } catch (error) {
            console.warn(`Failed to fetch details for transfer request ${req.id}:`, error);
        }
    }
    return details;
}

async function fetchShippingProfiles(): Promise<EquipmentTypeWithShippingProfile[]> {
    const response = await fetch(`${getBackendUrl()}/api/shipping-profiles`);
    if (!response.ok) {
        throw new Error(`Failed to fetch shipping profiles: ${response.status}`);
    }
    return response.json();
}

async function updateShippingProfile(typeId: number, profileData: {
    length?: number | null;
    width?: number | null;
    height?: number | null;
    weight?: number | null;
    packaging_type?: string | null;
    requires_special_handling?: boolean;
    handling_instructions?: string | null;
    declared_value?: number | null;
}): Promise<void> {
    const response = await fetch(`${getBackendUrl()}/api/shipping-profiles/${typeId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(profileData)
    });
    if (!response.ok) {
        const error = await response.json().catch(() => ({ detail: 'Unknown error' }));
        throw new Error(error.detail || `Failed to update shipping profile: ${response.status}`);
    }
}

async function approveRequest(requestId: number): Promise<void> {
    const response = await fetch(`${getBackendUrl()}/api/requests/${requestId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            status: 'Approved',
            reviewed_by_user_id: currentBranch?.branchId ?? null
        })
    });
    if (!response.ok) {
        const error = await response.json().catch(() => ({ detail: 'Unknown error' }));
        throw new Error(error.detail || `Failed to approve request: ${response.status}`);
    }
}

async function denyRequest(requestId: number, reason: string): Promise<void> {
    const response = await fetch(`${getBackendUrl()}/api/requests/${requestId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            status: 'Denied',
            denial_reason: reason,
            reviewed_by_user_id: currentBranch?.branchId ?? null
        })
    });
    if (!response.ok) {
        const error = await response.json().catch(() => ({ detail: 'Unknown error' }));
        throw new Error(error.detail || `Failed to deny request: ${response.status}`);
    }
}

async function fetchShippingQuotes(requestId: number): Promise<ShippingQuotesResponse> {
    const response = await fetch(`${getBackendUrl()}/api/requests/${requestId}/shipping-quotes`);
    if (!response.ok) {
        const error = await response.json().catch(() => ({ detail: 'Unknown error' }));
        throw new Error(error.detail || `Failed to fetch shipping quotes: ${response.status}`);
    }
    return response.json();
}

async function selectShipping(requestId: number, serviceCode: string): Promise<RequestResponse> {
    const response = await fetch(`${getBackendUrl()}/api/requests/${requestId}/select-shipping`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ service_code: serviceCode })
    });
    if (!response.ok) {
        const error = await response.json().catch(() => ({ detail: 'Unknown error' }));
        throw new Error(error.detail || `Failed to select shipping: ${response.status}`);
    }
    return response.json();
}

async function fetchTracking(requestId: number): Promise<TrackingResponse> {
    const response = await fetch(`${getBackendUrl()}/api/requests/${requestId}/tracking`);
    if (!response.ok) {
        const error = await response.json().catch(() => ({ detail: 'Unknown error' }));
        throw new Error(error.detail || `Failed to fetch tracking: ${response.status}`);
    }
    return response.json();
}

// ============================================================
// Branch Setup Functions
// ============================================================

function loadSavedBranch(): BranchConfig | null {
    try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved) {
            return JSON.parse(saved);
        }
    } catch (error) {
        console.warn('Failed to load saved branch config:', error);
    }
    return null;
}

function saveBranchConfig(config: BranchConfig): void {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    } catch (error) {
        console.warn('Failed to save branch config:', error);
    }
}

async function validateBranchId(branchId: string): Promise<Location | null> {
    try {
        const response = await fetch(getBackendUrl() + '/api/locations');
        if (!response.ok) {
            throw new Error('Failed to fetch locations');
        }
        const allLocations: Location[] = await response.json();
        return allLocations.find(loc => loc.branch_id === branchId) ?? null;
    } catch (error) {
        console.error('Failed to validate branch:', error);
        return null;
    }
}

function showBranchSetup(): void {
    branchSetupOverlay.classList.remove('hidden');
    branchIdInput.value = '';
    branchIdInput.className = '';
    branchValidation.className = 'branch-validation';
    branchValidation.innerHTML = '';
    branchSubmitBtn.disabled = true;
    validatedLocation = null;
    branchIdInput.focus();
}

function hideBranchSetup(): void {
    branchSetupOverlay.classList.add('hidden');
}

function updateBranchValidationUI(state: 'loading' | 'success' | 'error', location?: Location): void {
    branchValidation.className = `branch-validation ${state}`;

    if (state === 'loading') {
        branchValidation.innerHTML = '<span>Validating...</span>';
        branchIdInput.className = '';
        branchSubmitBtn.disabled = true;
    } else if (state === 'success' && location) {
        const warehouseBadge = location.is_warehouse
            ? '<span class="branch-warehouse-badge">WAREHOUSE / ADMIN</span>'
            : '';
        branchValidation.innerHTML = `
            <span class="branch-name">${escapeHtml(location.name)}</span>
            <span class="branch-region">${escapeHtml(location.region ?? '')}</span>
            ${warehouseBadge}
        `;
        branchIdInput.className = 'valid';
        branchSubmitBtn.disabled = false;
        validatedLocation = location;
    } else {
        branchValidation.innerHTML = '<span>Branch not found. Please check the ID.</span>';
        branchIdInput.className = 'invalid';
        branchSubmitBtn.disabled = true;
        validatedLocation = null;
    }
}

let branchValidationTimeout: ReturnType<typeof setTimeout> | null = null;

async function handleBranchInput(): Promise<void> {
    const value = branchIdInput.value.replace(/\D/g, '').slice(0, 4);
    branchIdInput.value = value;

    // Clear any pending validation
    if (branchValidationTimeout) {
        clearTimeout(branchValidationTimeout);
        branchValidationTimeout = null;
    }

    // Reset if incomplete
    if (value.length < 4) {
        branchValidation.className = 'branch-validation';
        branchValidation.innerHTML = '';
        branchIdInput.className = '';
        branchSubmitBtn.disabled = true;
        validatedLocation = null;
        return;
    }

    // Debounce validation
    updateBranchValidationUI('loading');
    branchValidationTimeout = setTimeout(async () => {
        const location = await validateBranchId(value);
        if (location) {
            updateBranchValidationUI('success', location);
        } else {
            updateBranchValidationUI('error');
        }
    }, 300);
}

function handleBranchSubmit(): void {
    if (!validatedLocation) return;

    const config: BranchConfig = {
        branchId: validatedLocation.branch_id,
        locationId: validatedLocation.id,
        locationName: validatedLocation.name,
        isWarehouse: validatedLocation.is_warehouse,
        region: validatedLocation.region
    };

    saveBranchConfig(config);
    currentBranch = config;
    hideBranchSetup();

    // Update UI based on branch
    updateUIForBranch();
}

function updateUIForBranch(): void {
    if (!currentBranch) return;

    // Update page title to show branch
    if (pageTitle) {
        pageTitle.textContent = currentBranch.isWarehouse
            ? 'Equipment (Warehouse)'
            : `Equipment - ${currentBranch.locationName}`;
    }

    // Show/hide tabs and features based on role
    if (currentBranch.isWarehouse) {
        // Warehouse sees: Catalog (read-only), Inventory Management, Approval Queue
        document.body.classList.add('warehouse-mode');
        myRequestsTab.classList.add('hidden');
        transferRequestsTab.classList.add('hidden');
        inventoryTab.classList.remove('hidden');
        approvalsTab.classList.remove('hidden');
    } else {
        // Hotels see: Catalog (with Request action), My Requests, Transfer Requests
        document.body.classList.remove('warehouse-mode');
        myRequestsTab.classList.remove('hidden');
        transferRequestsTab.classList.remove('hidden');
        inventoryTab.classList.add('hidden');
        approvalsTab.classList.add('hidden');
    }

    // Update badge counts
    updateBadgeCounts();
}

async function updateBadgeCounts(): Promise<void> {
    if (!currentBranch) return;

    if (currentBranch.isWarehouse) {
        // Count pending approvals for warehouse
        try {
            const allRequests = await fetchAllRequests();
            const pendingCount = allRequests.filter((r: RequestDetail) => r.status === 'Submitted').length;
            if (approvalsBadge) {
                approvalsBadge.textContent = String(pendingCount);
                approvalsBadge.classList.toggle('hidden', pendingCount === 0);
            }
        } catch (error) {
            console.error('Failed to update approvals badge:', error);
        }
    } else {
        // Count pending transfer requests for hotels
        try {
            const transfers = await fetchTransferRequests();
            const pendingCount = transfers.filter((r: RequestDetail) => r.status === 'Submitted').length;
            if (transferRequestsBadge) {
                transferRequestsBadge.textContent = String(pendingCount);
                transferRequestsBadge.classList.toggle('hidden', pendingCount === 0);
            }
        } catch (error) {
            console.error('Failed to update transfer requests badge:', error);
        }
    }
}

// ============================================================
// Rendering Functions
// ============================================================

function getCategoryClass(category: string | null): string {
    if (!category) return '';
    const lower = category.toLowerCase();
    if (lower.includes('av') || lower.includes('audio') || lower.includes('video')) return 'av';
    if (lower.includes('furniture')) return 'furniture';
    if (lower.includes('staging')) return 'staging';
    if (lower.includes('lighting')) return 'lighting';
    if (lower.includes('accessor')) return 'accessories';
    return '';
}

function getCategoryIcon(category: string | null): string {
    if (!category) return '📦';
    const lower = category.toLowerCase();
    if (lower.includes('av') || lower.includes('audio') || lower.includes('video')) return '🎬';
    if (lower.includes('furniture')) return '🪑';
    if (lower.includes('staging')) return '🎪';
    if (lower.includes('lighting')) return '💡';
    if (lower.includes('accessor')) return '🔧';
    return '📦';
}

function renderEquipmentRow(type: EquipmentType): HTMLTableRowElement {
    const row = document.createElement('tr');
    row.className = 'catalog-row';
    row.dataset.typeId = String(type.id);

    const availability = availabilityByType.get(type.id);
    const totalAvailable = availability?.reduce((sum, a) => sum + a.available_items, 0) ?? 0;
    const totalItems = availability?.reduce((sum, a) => sum + a.total_items, 0) ?? 0;

    let availClass = '';
    if (totalAvailable === 0) availClass = 'avail-none';
    else if (totalAvailable < totalItems * 0.3) availClass = 'avail-low';

    row.innerHTML = `
        <td class="col-name">${escapeHtml(type.name)}</td>
        <td class="col-category">${escapeHtml(type.category ?? 'Uncategorized')}</td>
        <td class="col-available ${availClass}">${totalAvailable}</td>
        <td class="col-total">${totalItems}</td>
        <td class="col-action">
            <button class="btn btn-sm btn-primary request-btn" ${totalAvailable === 0 ? 'disabled' : ''}>Request</button>
        </td>
    `;

    // Click row to show details
    row.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).closest('.request-btn')) return;
        showDetailModal(type.id);
    });

    row.querySelector('.request-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        openRequestWizard(type.id);
    });

    return row;
}

function renderCatalog(): void {
    // Filter equipment types
    let filtered = equipmentTypes;

    if (currentFilter) {
        const search = currentFilter.toLowerCase();
        filtered = filtered.filter(t =>
            t.name.toLowerCase().includes(search) ||
            (t.category?.toLowerCase().includes(search)) ||
            (t.description?.toLowerCase().includes(search))
        );
    }

    if (currentCategory) {
        filtered = filtered.filter(t => t.category === currentCategory);
    }

    // Hide unavailable items unless checkbox is checked
    if (!showUnavailableCheckbox.checked) {
        filtered = filtered.filter(t => {
            const availability = availabilityByType.get(t.id);
            const totalAvailable = availability?.reduce((sum, a) => sum + a.available_items, 0) ?? 0;
            return totalAvailable > 0;
        });
    }

    // Sort
    filtered = [...filtered].sort((a, b) => {
        let aVal = sortColumn === 'name' ? a.name : (a.category ?? '');
        let bVal = sortColumn === 'name' ? b.name : (b.category ?? '');
        aVal = aVal.toLowerCase();
        bVal = bVal.toLowerCase();
        if (aVal < bVal) return sortDirection === 'asc' ? -1 : 1;
        if (aVal > bVal) return sortDirection === 'asc' ? 1 : -1;
        return 0;
    });

    // Update sort indicators
    updateSortIndicators();

    // Clear and render
    catalogBody.innerHTML = '';

    if (filtered.length === 0) {
        emptyState.classList.remove('hidden');
        return;
    }

    emptyState.classList.add('hidden');

    for (const type of filtered) {
        catalogBody.appendChild(renderEquipmentRow(type));
    }
}

function updateSortIndicators(): void {
    const headers = document.querySelectorAll('.catalog-table th[data-sort]');
    headers.forEach(th => {
        th.classList.remove('sort-asc', 'sort-desc');
        if (th.getAttribute('data-sort') === sortColumn) {
            th.classList.add(sortDirection === 'asc' ? 'sort-asc' : 'sort-desc');
        }
    });
}

function handleColumnSort(column: 'name' | 'category'): void {
    if (sortColumn === column) {
        sortDirection = sortDirection === 'asc' ? 'desc' : 'asc';
    } else {
        sortColumn = column;
        sortDirection = 'asc';
    }
    renderCatalog();
}

function populateCategoryFilter(): void {
    // Extract unique categories
    const cats = new Set<string>();
    for (const type of equipmentTypes) {
        if (type.category) cats.add(type.category);
    }
    categories = Array.from(cats).sort();

    // Populate select
    categoryFilter.innerHTML = '<option value="">All Categories</option>';
    for (const cat of categories) {
        const option = document.createElement('option');
        option.value = cat;
        option.textContent = cat;
        categoryFilter.appendChild(option);
    }
}

async function showDetailModal(typeId: number): Promise<void> {
    try {
        const type = await fetchEquipmentTypeWithParts(typeId);
        const allAvailability = availabilityByType.get(typeId) ?? [];

        // Filter to only locations with available items
        const availability = allAvailability.filter(a => a.available_items > 0);

        modalTitle.textContent = type.name;
        modalBody.innerHTML = `
            <div class="detail-section">
                <h3>Description</h3>
                <p class="detail-description">${escapeHtml(type.description ?? 'No description available.')}</p>
            </div>

            <div class="detail-section">
                <h3>Available Inventory</h3>
                ${availability.length > 0 ? `
                    <div class="inventory-list">
                        ${availability.map(a => `
                            <div class="inventory-item" data-location-id="${a.location_id}">
                                <div class="inventory-info">
                                    <div class="inventory-location">${escapeHtml(a.location_name ?? 'Unknown')}</div>
                                    <div class="inventory-count">
                                        <span class="inventory-available">${a.available_items}</span> available
                                        ${a.reserved_items > 0 ? `<span class="inventory-reserved">(${a.reserved_items} reserved)</span>` : ''}
                                    </div>
                                </div>
                                <button class="btn btn-sm btn-primary request-from-btn" data-location-id="${a.location_id}">
                                    Request
                                </button>
                            </div>
                        `).join('')}
                    </div>
                ` : `
                    <div class="no-inventory">
                        <p>No inventory currently available at any location.</p>
                    </div>
                `}
            </div>

            ${type.parts.length > 0 ? `
                <div class="detail-section">
                    <h3>Included Parts</h3>
                    <ul class="parts-list">
                        ${type.parts.map(p => `
                            <li>
                                <span class="part-name">
                                    ${escapeHtml(p.name)}
                                    ${p.required ? '<span class="part-required">Required</span>' : ''}
                                </span>
                                <span class="part-info">Qty: ${p.quantity}</span>
                            </li>
                        `).join('')}
                    </ul>
                </div>
            ` : ''}
        `;

        // Add click handlers for per-location request buttons
        modalBody.querySelectorAll('.request-from-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const locationId = parseInt((btn as HTMLElement).dataset.locationId ?? '0');
                if (locationId) {
                    openRequestWizard(typeId, locationId);
                }
            });
        });

        // Update main request button state (hide if no availability)
        const totalAvailable = availability.reduce((sum, a) => sum + a.available_items, 0);
        modalRequestBtn.disabled = totalAvailable === 0;
        modalRequestBtn.dataset.typeId = String(typeId);
        // Hide the main request button since we have per-location buttons
        modalRequestBtn.classList.toggle('hidden', availability.length > 0);

        detailModal.classList.add('active');
    } catch (error) {
        console.error('Failed to load equipment details:', error);
        alert('Failed to load equipment details');
    }
}

function closeModal(): void {
    detailModal.classList.remove('active');
}

// ============================================================
// Utility Functions
// ============================================================

function escapeHtml(text: string): string {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function updateBackendStatus(connected: boolean, message?: string): void {
    backendStatus.classList.remove('connected', 'error');
    const statusText = backendStatus.querySelector('.status-text') as HTMLSpanElement;

    if (connected) {
        backendStatus.classList.add('connected');
        statusText.textContent = message ?? 'Connected';
    } else {
        backendStatus.classList.add('error');
        statusText.textContent = message ?? 'Disconnected';
    }
}

// ============================================================
// Navigation Functions
// ============================================================

function switchView(view: 'catalog' | 'my-requests' | 'transfer-requests' | 'inventory' | 'approvals'): void {
    currentView = view;

    // Update tab states
    navTabs.forEach(tab => {
        const tabView = (tab as HTMLElement).dataset.view;
        tab.classList.toggle('active', tabView === view);
    });

    // Update view panels
    catalogView.classList.toggle('active', view === 'catalog');
    myRequestsView.classList.toggle('active', view === 'my-requests');
    transferRequestsView.classList.toggle('active', view === 'transfer-requests');
    inventoryView.classList.toggle('active', view === 'inventory');
    approvalsView.classList.toggle('active', view === 'approvals');

    // Load data for the view
    if (view === 'my-requests') {
        loadMyRequests();
    } else if (view === 'transfer-requests') {
        loadTransferRequests();
    } else if (view === 'approvals') {
        loadApprovals();
    } else if (view === 'inventory') {
        loadInventory();
    }
}

// ============================================================
// My Requests Functions
// ============================================================

async function loadMyRequests(): Promise<void> {
    requestsLoadingState.classList.remove('hidden');
    requestsEmptyState.classList.add('hidden');
    requestList.innerHTML = '';
    requestList.appendChild(requestsLoadingState);

    try {
        myRequests = await fetchMyRequests();
        requestsLoadingState.classList.add('hidden');
        renderMyRequests();
    } catch (error) {
        console.error('Failed to load requests:', error);
        requestsLoadingState.classList.add('hidden');
        requestsEmptyState.classList.remove('hidden');
    }
}

function renderMyRequests(): void {
    // Filter requests
    let filtered = myRequests;

    if (requestFilter) {
        const search = requestFilter.toLowerCase();
        filtered = filtered.filter(req => {
            const sourceName = req.source_location?.name?.toLowerCase() ?? '';
            const items = req.lines.map(l => l.equipment_type?.name?.toLowerCase() ?? '').join(' ');
            return sourceName.includes(search) ||
                   items.includes(search) ||
                   String(req.id).includes(search);
        });
    }

    if (requestStatusFilter) {
        filtered = filtered.filter(req => req.status === requestStatusFilter);
    }

    // Clear and render
    requestList.innerHTML = '';

    if (filtered.length === 0) {
        requestsEmptyState.classList.remove('hidden');
        return;
    }

    requestsEmptyState.classList.add('hidden');

    for (const req of filtered) {
        requestList.appendChild(renderRequestCard(req));
    }
}

function renderRequestCard(req: RequestDetail): HTMLDivElement {
    const card = document.createElement('div');
    card.className = 'request-card';
    card.dataset.requestId = String(req.id);

    const statusClass = req.status.toLowerCase();
    const submittedDate = new Date(req.submitted_at).toLocaleDateString();
    const itemCount = req.lines.reduce((sum, l) => sum + l.quantity, 0);
    const itemNames = req.lines
        .map(l => l.equipment_type?.name ?? `Type #${l.equipment_type_id}`)
        .slice(0, 2)
        .join(', ');
    const moreItems = req.lines.length > 2 ? ` +${req.lines.length - 2} more` : '';

    // Build shipping info rows
    let shippingInfoHtml = '';
    if (req.ship_by_date) {
        shippingInfoHtml += `
            <div class="request-info-item">
                <span class="request-info-label">Ship By</span>
                <span class="request-info-value">${new Date(req.ship_by_date).toLocaleDateString()}</span>
            </div>
        `;
    }
    if (req.shipping_service_code || req.shipping_cost) {
        const shippingDisplay = req.shipping_service_code || '';
        const costDisplay = req.shipping_cost ? `$${req.shipping_cost.toFixed(2)}` : '';
        const separator = shippingDisplay && costDisplay ? ' - ' : '';
        shippingInfoHtml += `
            <div class="request-info-item">
                <span class="request-info-label">Shipping</span>
                <span class="request-info-value">${escapeHtml(shippingDisplay)}${separator}${costDisplay}</span>
            </div>
        `;
    }

    // Build tracking section HTML
    const hasTracking = !!req.tracking_number;
    const trackingHtml = hasTracking ? `
        <div class="tracking-section">
            <div class="tracking-header">
                <span class="tracking-label">Tracking</span>
                <a href="https://www.ups.com/track?tracknum=${encodeURIComponent(req.tracking_number!)}"
                   target="_blank" rel="noopener noreferrer" class="tracking-number-link">
                    ${escapeHtml(req.tracking_number!)}
                </a>
            </div>
            <div class="tracking-content">
                <div class="tracking-loading">Loading tracking info...</div>
            </div>
        </div>
    ` : '';

    // Display job name if available, otherwise fall back to request ID
    const displayName = req.job_name ? escapeHtml(req.job_name) : `Request #${req.id}`;

    card.innerHTML = `
        <div class="request-card-header">
            <div class="request-card-left">
                <span class="request-id">${displayName}</span>
                <span class="request-date">${submittedDate}</span>
                <div class="request-summary">
                    <span class="request-summary-item">${itemCount} item${itemCount !== 1 ? 's' : ''}</span>
                    <span class="request-summary-item">${escapeHtml(itemNames)}${moreItems}</span>
                </div>
            </div>
            <div class="request-card-right">
                <span class="status-badge ${statusClass}">${escapeHtml(req.status)}</span>
                ${hasTracking ? '<span class="tracking-badge">📦 Tracking</span>' : ''}
                <span class="expand-icon">&#9660;</span>
            </div>
        </div>
        <div class="request-card-body">
            <div class="request-info-grid">
                <div class="request-info-item">
                    <span class="request-info-label">Source</span>
                    <span class="request-info-value">${escapeHtml(req.source_location?.name ?? 'Unknown')}</span>
                </div>
                <div class="request-info-item">
                    <span class="request-info-label">Destination</span>
                    <span class="request-info-value">${escapeHtml(req.requesting_location?.name ?? 'Unknown')}</span>
                </div>
                <div class="request-info-item">
                    <span class="request-info-label">Need By</span>
                    <span class="request-info-value">${req.needed_from_date}</span>
                </div>
                <div class="request-info-item">
                    <span class="request-info-label">Return By</span>
                    <span class="request-info-value">${req.needed_until_date ?? 'Permanent'}</span>
                </div>
                ${req.reviewed_at ? `
                <div class="request-info-item">
                    <span class="request-info-label">Reviewed</span>
                    <span class="request-info-value">${new Date(req.reviewed_at).toLocaleDateString()}</span>
                </div>
                ` : ''}
                ${shippingInfoHtml}
            </div>

            <div class="request-items-section">
                <h4>Requested Items</h4>
                <div class="request-items-list">
                    ${req.lines.map(line => `
                        <div class="request-item">
                            <div>
                                <span class="request-item-name">${escapeHtml(line.equipment_type?.name ?? `Type #${line.equipment_type_id}`)}</span>
                            </div>
                            <div class="flex-row-center">
                                <span class="request-item-qty">x${line.quantity}</span>
                                <span class="request-item-status ${line.assigned_item_id ? 'assigned' : 'pending'}">
                                    ${line.assigned_item_id ? 'Assigned' : 'Pending'}
                                </span>
                            </div>
                        </div>
                    `).join('')}
                </div>
            </div>

            ${req.notes ? `
            <div class="request-notes">
                <div class="request-notes-label">Notes</div>
                <div class="request-notes-text">${escapeHtml(req.notes)}</div>
            </div>
            ` : ''}

            ${req.denial_reason ? `
            <div class="denial-reason">
                <div class="denial-reason-label">Denial Reason</div>
                <div class="denial-reason-text">${escapeHtml(req.denial_reason)}</div>
            </div>
            ` : ''}

            ${trackingHtml}
        </div>
    `;

    // Track whether tracking has been loaded
    let trackingLoaded = false;

    // Toggle expansion on header click
    const header = card.querySelector('.request-card-header');
    header?.addEventListener('click', async () => {
        const wasExpanded = card.classList.contains('expanded');
        card.classList.toggle('expanded');

        // Fetch tracking data on first expand if tracking exists
        if (!wasExpanded && !trackingLoaded && hasTracking) {
            trackingLoaded = true;
            await loadTrackingInfo(card, req.id);
        }
    });

    // Helper to load tracking info
    async function loadTrackingInfo(cardEl: HTMLDivElement, requestId: number): Promise<void> {
        const container = cardEl.querySelector('.tracking-content');
        if (!container) return;

        try {
            const tracking = await fetchTracking(requestId);

            const statusIcon = tracking.status === 'Delivered' ? '✅' :
                              tracking.status === 'In Transit' ? '🚚' :
                              tracking.status === 'Out for Delivery' ? '📬' : '📦';

            container.innerHTML = `
                <div class="tracking-status">
                    <span class="tracking-status-icon">${statusIcon}</span>
                    <span class="tracking-status-text">${escapeHtml(tracking.status)}</span>
                    ${tracking.estimated_delivery && !tracking.delivered_at ? `
                        <span class="tracking-eta">Est. ${new Date(tracking.estimated_delivery).toLocaleDateString()}</span>
                    ` : ''}
                    ${tracking.delivered_at ? `
                        <span class="tracking-delivered">Delivered ${new Date(tracking.delivered_at).toLocaleDateString()}</span>
                    ` : ''}
                </div>
                ${tracking.events.length > 0 ? `
                    <div class="tracking-timeline">
                        ${tracking.events.slice(0, 5).map((event, idx) => `
                            <div class="tracking-event ${idx === 0 ? 'latest' : ''}">
                                <div class="tracking-event-time">
                                    ${new Date(event.timestamp).toLocaleDateString()} ${new Date(event.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                </div>
                                <div class="tracking-event-details">
                                    <span class="tracking-event-status">${escapeHtml(event.status)}</span>
                                    ${event.location ? `<span class="tracking-event-location">${escapeHtml(event.location)}</span>` : ''}
                                </div>
                                <div class="tracking-event-desc">${escapeHtml(event.description)}</div>
                            </div>
                        `).join('')}
                        ${tracking.events.length > 5 ? `
                            <div class="tracking-more">+ ${tracking.events.length - 5} more events</div>
                        ` : ''}
                    </div>
                ` : '<div class="tracking-no-events">No tracking events yet</div>'}
            `;
        } catch (error) {
            console.error('Failed to load tracking:', error);
            container.innerHTML = '<div class="tracking-error">Failed to load tracking info</div>';
        }
    }

    return card;
}

// ============================================================
// Approvals Functions (Warehouse Only)
// ============================================================

async function loadApprovals(): Promise<void> {
    approvalsLoadingState.classList.remove('hidden');
    approvalsEmptyState.classList.add('hidden');
    approvalQueue.innerHTML = '';
    approvalQueue.appendChild(approvalsLoadingState);

    try {
        approvalRequests = await fetchAllRequests(); // Warehouse sees all requests
        approvalsLoadingState.classList.add('hidden');
        renderApprovals();
    } catch (error) {
        console.error('Failed to load approval requests:', error);
        approvalsLoadingState.classList.add('hidden');
        approvalsEmptyState.classList.remove('hidden');
    }
}

function renderApprovals(): void {
    approvalQueue.innerHTML = '';

    // Filter requests
    let filtered = approvalRequests;

    // Filter by status
    if (approvalStatusFilterValue) {
        filtered = filtered.filter(r => r.status === approvalStatusFilterValue);
    }

    // Filter by search
    if (approvalFilter) {
        const search = approvalFilter.toLowerCase();
        filtered = filtered.filter(r =>
            r.requesting_location?.name?.toLowerCase().includes(search) ||
            r.source_location?.name?.toLowerCase().includes(search) ||
            r.notes?.toLowerCase().includes(search) ||
            r.lines.some(l => l.equipment_type?.name?.toLowerCase().includes(search))
        );
    }

    if (filtered.length === 0) {
        approvalsEmptyState.classList.remove('hidden');
        return;
    }

    approvalsEmptyState.classList.add('hidden');

    for (const req of filtered) {
        approvalQueue.appendChild(renderApprovalCard(req));
    }
}

function renderApprovalCard(req: RequestDetail): HTMLDivElement {
    const card = document.createElement('div');
    card.className = 'approval-card';
    card.dataset.requestId = String(req.id);

    const submittedDate = new Date(req.submitted_at).toLocaleDateString();
    const itemCount = req.lines.reduce((sum, l) => sum + l.quantity, 0);

    // Check stock levels for each line item
    let hasStockWarning = false;
    const lineStockInfo: Array<{ line: typeof req.lines[0], available: number, isLow: boolean, isInsufficient: boolean }> = [];

    for (const line of req.lines) {
        const availability = availabilityByType.get(line.equipment_type_id) ?? [];
        const sourceAvail = availability.find(a => a.location_id === req.source_location_id);
        const availableCount = sourceAvail?.available_items ?? 0;
        const isInsufficient = availableCount < line.quantity;
        const isLow = availableCount <= line.quantity && availableCount > 0;

        if (isInsufficient || isLow) {
            hasStockWarning = true;
        }

        lineStockInfo.push({ line, available: availableCount, isLow, isInsufficient });
    }

    if (hasStockWarning) {
        card.classList.add('has-warning');
    }

    // Check for chain transfer (source is not warehouse)
    const isChainTransfer = req.source_location && !req.source_location.is_warehouse;

    const isPending = req.status === 'Submitted';

    // Calculate ship-by date urgency
    let shipByHtml = '';
    let shipByWarningClass = '';
    let shipByWarningText = '';
    if (req.ship_by_date) {
        const shipByDate = new Date(req.ship_by_date);
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const daysUntil = Math.ceil((shipByDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

        if (daysUntil < 0) {
            shipByWarningClass = 'ship-by-overdue';
            shipByWarningText = `⚠️ Ship by date passed (${Math.abs(daysUntil)} day${Math.abs(daysUntil) > 1 ? 's' : ''} ago)`;
        } else if (daysUntil === 0) {
            shipByWarningClass = 'ship-by-overdue';
            shipByWarningText = '⚠️ Must ship today';
        } else if (daysUntil <= 2) {
            shipByWarningClass = 'ship-by-urgent';
            shipByWarningText = `Ships in ${daysUntil} day${daysUntil > 1 ? 's' : ''}`;
        }

        shipByHtml = `
            <div class="ship-by-date ${shipByWarningClass}">
                <span class="ship-by-icon">📦</span>
                <span>Ship by ${shipByDate.toLocaleDateString()}</span>
            </div>
            ${shipByWarningText ? `<div class="ship-by-warning-text ${shipByWarningClass}">${shipByWarningText}</div>` : ''}
        `;
    }

    const displayName = req.job_name ? escapeHtml(req.job_name) : `Request #${req.id}`;

    card.innerHTML = `
        <div class="approval-card-header">
            <div class="approval-card-left">
                <div class="approval-card-title">
                    <span class="approval-request-id">${displayName}</span>
                    <span class="approval-date">${submittedDate}</span>
                    <span class="status-badge ${req.status.toLowerCase()}">${escapeHtml(req.status)}</span>
                </div>
                <div class="approval-route">
                    <span>${escapeHtml(req.source_location?.name ?? 'Unknown')}</span>
                    <span class="arrow">→</span>
                    <span>${escapeHtml(req.requesting_location?.name ?? 'Unknown')}</span>
                </div>
            </div>
            <div class="approval-card-right">
                <span class="approval-item-count">${itemCount} item${itemCount !== 1 ? 's' : ''}</span>
                ${shipByHtml}
                ${hasStockWarning ? `
                    <div class="stock-warning">
                        <span class="stock-warning-icon">⚠️</span>
                        <span>Stock concern</span>
                    </div>
                ` : ''}
                ${isChainTransfer ? `
                    <div class="chain-transfer-warning" title="Equipment originates from ${escapeHtml(req.source_location?.name ?? 'another hotel')}, not from warehouse">
                        <span class="chain-transfer-icon">🔄</span>
                        <span>Hotel-to-Hotel</span>
                    </div>
                ` : ''}
            </div>
        </div>
        <div class="approval-card-body">
            <table class="approval-items-table">
                <thead>
                    <tr>
                        <th>Item</th>
                        <th class="qty-cell">Qty</th>
                        <th class="stock-cell">Available</th>
                    </tr>
                </thead>
                <tbody>
                    ${lineStockInfo.map(({ line, available, isLow, isInsufficient }) => `
                        <tr class="${isInsufficient ? 'row-insufficient' : ''}">
                            <td>${escapeHtml(line.equipment_type?.name ?? `Type #${line.equipment_type_id}`)}</td>
                            <td class="qty-cell">${line.quantity}</td>
                            <td class="stock-cell ${isInsufficient ? 'stock-insufficient' : isLow ? 'stock-low' : 'stock-ok'}">
                                ${isInsufficient
                                    ? `<span class="stock-partial-warning">${available} of ${line.quantity} available</span>`
                                    : available
                                }
                            </td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>

            ${req.notes ? `
                <div class="approval-notes">
                    <div class="approval-notes-label">Notes</div>
                    <div class="approval-notes-text">${escapeHtml(req.notes)}</div>
                </div>
            ` : ''}

            ${req.denial_reason ? `
                <div class="denial-reason">
                    <div class="denial-reason-label">Denial Reason</div>
                    <div class="denial-reason-text">${escapeHtml(req.denial_reason)}</div>
                </div>
            ` : ''}

            ${isPending ? `
                <div class="shipping-selector" data-request-id="${req.id}">
                    <div class="shipping-date-section">
                        <label class="shipping-date-label" for="ship-date-${req.id}">Ship Date</label>
                        <input type="date" id="ship-date-${req.id}" class="shipping-date-input" />
                        <span class="shipping-date-note"></span>
                    </div>
                    <div class="shipping-selector-label">Shipping Option</div>
                    <div class="shipping-quotes-container">
                        <div class="shipping-loading">Loading shipping options...</div>
                    </div>
                    <div class="shipping-selected-info hidden">
                        <span class="shipping-selected-service"></span>
                        <span class="shipping-selected-cost"></span>
                        <span class="shipping-selected-delivery"></span>
                    </div>
                </div>
                <div class="approval-actions">
                    <button class="btn btn-deny deny-btn" data-request-id="${req.id}">Deny</button>
                    <button class="btn btn-approve approve-btn" data-request-id="${req.id}" disabled>Approve</button>
                </div>
            ` : ''}
        </div>
    `;

    // Track shipping state for this card
    let quotesLoaded = false;
    let selectedServiceCode: string | null = null;

    // Toggle expansion on header click
    const header = card.querySelector('.approval-card-header');
    header?.addEventListener('click', async () => {
        const wasExpanded = card.classList.contains('expanded');
        card.classList.toggle('expanded');

        // Fetch shipping quotes on first expand
        if (!wasExpanded && !quotesLoaded && isPending) {
            quotesLoaded = true;
            await loadShippingQuotes(card, req.id);
        }
    });

    // Approve button handler
    const approveBtn = card.querySelector('.approve-btn') as HTMLButtonElement | null;
    approveBtn?.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (selectedServiceCode) {
            try {
                // Select shipping first
                await selectShipping(req.id, selectedServiceCode);
                // Then approve
                await handleApprove(req.id);
            } catch (error) {
                console.error('Failed to approve with shipping:', error);
                alert('Failed to process approval. Please try again.');
            }
        }
    });

    // Deny button handler
    const denyBtn = card.querySelector('.deny-btn');
    denyBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        openDenialModal(req.id);
    });

    // Helper to load shipping quotes
    async function loadShippingQuotes(cardEl: HTMLDivElement, requestId: number): Promise<void> {
        const container = cardEl.querySelector('.shipping-quotes-container');
        const shipDateInput = cardEl.querySelector(`#ship-date-${requestId}`) as HTMLInputElement | null;
        const shipDateNote = cardEl.querySelector('.shipping-date-note');
        if (!container) return;

        // Store quotes for recalculation
        let currentQuotes: ShippingQuote[] = [];
        let currentShipDate: Date | null = null;

        // Helper to calculate estimated delivery from ship date + transit days
        function calculateEstimatedDelivery(shipDate: Date, transitDays: number): Date {
            const delivery = new Date(shipDate);
            let daysAdded = 0;
            while (daysAdded < transitDays) {
                delivery.setDate(delivery.getDate() + 1);
                // Skip weekends (0 = Sunday, 6 = Saturday)
                if (delivery.getDay() !== 0 && delivery.getDay() !== 6) {
                    daysAdded++;
                }
            }
            return delivery;
        }

        // Helper to check if date is weekend
        function isWeekend(date: Date): boolean {
            const day = date.getDay();
            return day === 0 || day === 6;
        }

        // Helper to render quotes with current ship date
        function renderQuotes(): void {
            if (!currentShipDate || currentQuotes.length === 0 || !container) return;

            // Update weekend warning
            if (shipDateNote) {
                if (isWeekend(currentShipDate)) {
                    shipDateNote.textContent = '⚠️ Selected date is a weekend';
                    shipDateNote.className = 'shipping-date-note weekend-warning';
                } else {
                    shipDateNote.textContent = '';
                    shipDateNote.className = 'shipping-date-note';
                }
            }

            container.innerHTML = currentQuotes.map(quote => {
                const estimatedDelivery = calculateEstimatedDelivery(currentShipDate!, quote.transit_days);
                return `
                <label class="shipping-quote-option ${quote.recommended ? 'recommended' : ''}" data-service-code="${quote.service_code}">
                    <input type="radio" name="shipping-${requestId}" value="${quote.service_code}" ${quote.recommended ? 'checked' : ''}>
                    <div class="shipping-quote-details">
                        <span class="shipping-quote-service">${escapeHtml(quote.service_name)}</span>
                        ${quote.guaranteed ? '<span class="shipping-quote-badge">Guaranteed</span>' : ''}
                    </div>
                    <div class="shipping-quote-meta">
                        <span class="shipping-quote-cost">$${parseFloat(quote.total_cost).toFixed(2)}</span>
                        <span class="shipping-quote-delivery">Est. ${estimatedDelivery.toLocaleDateString()}</span>
                        <span class="shipping-quote-transit">${quote.transit_days} business day${quote.transit_days > 1 ? 's' : ''}</span>
                    </div>
                </label>
            `}).join('');

            // Re-attach event listeners
            container.querySelectorAll('input[type="radio"]').forEach(radio => {
                radio.addEventListener('change', (e) => {
                    const target = e.target as HTMLInputElement;
                    selectedServiceCode = target.value;
                    if (approveBtn) approveBtn.disabled = false;
                    const quote = currentQuotes.find(q => q.service_code === target.value);
                    if (quote && currentShipDate) {
                        updateSelectedInfoWithDate(cardEl, quote, currentShipDate);
                    }
                });
            });

            // Update selected info if we have a selection
            if (selectedServiceCode) {
                const selectedQuote = currentQuotes.find(q => q.service_code === selectedServiceCode);
                if (selectedQuote) {
                    updateSelectedInfoWithDate(cardEl, selectedQuote, currentShipDate!);
                }
            }
        }

        try {
            const quotesResponse = await fetchShippingQuotes(requestId);
            currentQuotes = quotesResponse.quotes;
            const recommendedQuote = currentQuotes.find(q => q.recommended);
            const recommended = recommendedQuote?.service_code || null;

            if (currentQuotes.length === 0) {
                container.innerHTML = '<div class="shipping-no-quotes">No shipping options available</div>';
                return;
            }

            // Set default ship date from recommended quote's ship_by_date
            // Source has full authority - no date restrictions
            if (shipDateInput && recommendedQuote?.ship_by_date) {
                shipDateInput.value = recommendedQuote.ship_by_date;
                currentShipDate = new Date(recommendedQuote.ship_by_date + 'T00:00:00');
            }

            // Initial render
            renderQuotes();

            // Pre-select recommended option
            if (recommended) {
                selectedServiceCode = recommended;
                if (approveBtn) approveBtn.disabled = false;
                if (currentShipDate) {
                    updateSelectedInfoWithDate(cardEl, recommendedQuote!, currentShipDate);
                }
            }

            // Handle ship date change
            shipDateInput?.addEventListener('change', () => {
                if (shipDateInput.value) {
                    currentShipDate = new Date(shipDateInput.value + 'T00:00:00');
                    renderQuotes();
                }
            });

        } catch (error) {
            console.error('Failed to load shipping quotes:', error);
            container.innerHTML = '<div class="shipping-error">Failed to load shipping options</div>';
        }
    }

    // Helper to update selected shipping info with custom ship date
    function updateSelectedInfoWithDate(cardEl: HTMLDivElement, quote: ShippingQuote, shipDate: Date): void {
        const infoEl = cardEl.querySelector('.shipping-selected-info');
        if (!infoEl) return;

        // Calculate estimated delivery
        const delivery = new Date(shipDate);
        let daysAdded = 0;
        while (daysAdded < quote.transit_days) {
            delivery.setDate(delivery.getDate() + 1);
            if (delivery.getDay() !== 0 && delivery.getDay() !== 6) {
                daysAdded++;
            }
        }

        infoEl.classList.remove('hidden');
        const serviceEl = infoEl.querySelector('.shipping-selected-service');
        const costEl = infoEl.querySelector('.shipping-selected-cost');
        const deliveryEl = infoEl.querySelector('.shipping-selected-delivery');

        if (serviceEl) serviceEl.textContent = quote.service_name;
        if (costEl) costEl.textContent = `$${parseFloat(quote.total_cost).toFixed(2)}`;
        if (deliveryEl) {
            deliveryEl.textContent = `Est. delivery: ${delivery.toLocaleDateString()}`;
        }
    }

    // Helper to update selected shipping info display
    function updateSelectedInfo(cardEl: HTMLDivElement, quote: ShippingQuote): void {
        const infoEl = cardEl.querySelector('.shipping-selected-info');
        if (!infoEl) return;

        infoEl.classList.remove('hidden');
        const serviceEl = infoEl.querySelector('.shipping-selected-service');
        const costEl = infoEl.querySelector('.shipping-selected-cost');
        const deliveryEl = infoEl.querySelector('.shipping-selected-delivery');

        if (serviceEl) serviceEl.textContent = quote.service_name;
        if (costEl) costEl.textContent = `$${parseFloat(quote.total_cost).toFixed(2)}`;
        if (deliveryEl && quote.estimated_delivery) {
            deliveryEl.textContent = `Est. delivery: ${new Date(quote.estimated_delivery).toLocaleDateString()}`;
        }
    }

    return card;
}

async function handleApprove(requestId: number): Promise<void> {
    logEvent(`Approving request: ${requestId}`);
    try {
        await approveRequest(requestId);
        logEvent(`Request approved: ${requestId}`);
        await loadApprovals(); // Reload the list
    } catch (error) {
        const errMsg = error instanceof Error ? error.message : 'Unknown error';
        logEvent(`Request approval failed: ${requestId} - ${errMsg}`, 'error');
        console.error('Failed to approve request:', error);
        alert(`Failed to approve: ${errMsg}`);
    }
}

function openDenialModal(requestId: number): void {
    pendingDenialRequestId = requestId;
    denialReasonInput.value = '';
    denialModal.classList.add('active');
    denialReasonInput.focus();
}

function closeDenialModal(): void {
    denialModal.classList.remove('active');
    pendingDenialRequestId = null;
    denialReasonInput.value = '';
}

async function handleDenyConfirm(): Promise<void> {
    if (!pendingDenialRequestId) return;

    const reason = denialReasonInput.value.trim();
    if (!reason) {
        alert('Please provide a reason for denial.');
        return;
    }

    const requestId = pendingDenialRequestId;
    logEvent(`Denying request: ${requestId}`);

    try {
        await denyRequest(requestId, reason);
        logEvent(`Request denied: ${requestId}`);
        closeDenialModal();
        await loadApprovals(); // Reload the list
    } catch (error) {
        const errMsg = error instanceof Error ? error.message : 'Unknown error';
        logEvent(`Request denial failed: ${requestId} - ${errMsg}`, 'error');
        console.error('Failed to deny request:', error);
        alert(`Failed to deny: ${errMsg}`);
    }
}

// ============================================================
// Transfer Requests Functions (Hotels Only)
// ============================================================

async function loadTransferRequests(): Promise<void> {
    transferLoadingState.classList.remove('hidden');
    transferEmptyState.classList.add('hidden');
    transferQueue.innerHTML = '';
    transferQueue.appendChild(transferLoadingState);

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

function renderTransferRequests(): void {
    // Filter transfer requests
    let filtered = transferRequests;

    if (transferFilter) {
        const search = transferFilter.toLowerCase();
        filtered = filtered.filter(req => {
            const requesterName = req.requesting_location?.name?.toLowerCase() ?? '';
            const items = req.lines.map(l => l.equipment_type?.name?.toLowerCase() ?? '').join(' ');
            return requesterName.includes(search) ||
                   items.includes(search) ||
                   String(req.id).includes(search);
        });
    }

    if (transferStatusFilter) {
        filtered = filtered.filter(req => req.status === transferStatusFilter);
    }

    // Clear and render
    transferQueue.innerHTML = '';

    if (filtered.length === 0) {
        transferEmptyState.classList.remove('hidden');
        return;
    }

    transferEmptyState.classList.add('hidden');

    for (const req of filtered) {
        transferQueue.appendChild(renderTransferCard(req));
    }
}

function renderTransferCard(req: RequestDetail): HTMLDivElement {
    const card = document.createElement('div');
    card.className = 'transfer-card';
    card.dataset.requestId = String(req.id);

    const statusClass = req.status.toLowerCase();
    const submittedDate = new Date(req.submitted_at).toLocaleDateString();
    const itemCount = req.lines.reduce((sum, l) => sum + l.quantity, 0);
    const itemNames = req.lines
        .map(l => l.equipment_type?.name ?? `Type #${l.equipment_type_id}`)
        .slice(0, 2)
        .join(', ');
    const moreItems = req.lines.length > 2 ? ` +${req.lines.length - 2} more` : '';

    card.innerHTML = `
        <div class="transfer-card-header">
            <div class="transfer-card-left">
                <span class="transfer-requester">${escapeHtml(req.requesting_location?.name ?? 'Unknown')}</span>
                <span class="transfer-date">${submittedDate}</span>
                <div class="transfer-summary">
                    <span class="transfer-summary-item">${itemCount} item${itemCount !== 1 ? 's' : ''}</span>
                    <span class="transfer-summary-item">${escapeHtml(itemNames)}${moreItems}</span>
                </div>
            </div>
            <div class="transfer-card-right">
                <span class="status-badge ${statusClass}">${escapeHtml(req.status)}</span>
            </div>
        </div>
        <div class="transfer-card-body">
            <div class="transfer-info-grid">
                <div class="transfer-info-item">
                    <span class="transfer-info-label">Requested By</span>
                    <span class="transfer-info-value">${escapeHtml(req.requesting_location?.name ?? 'Unknown')}</span>
                </div>
                <div class="transfer-info-item">
                    <span class="transfer-info-label">Need By</span>
                    <span class="transfer-info-value">${req.needed_from_date}</span>
                </div>
                <div class="transfer-info-item">
                    <span class="transfer-info-label">Return By</span>
                    <span class="transfer-info-value">${req.needed_until_date ?? 'Permanent'}</span>
                </div>
                ${req.job_name ? `
                <div class="transfer-info-item">
                    <span class="transfer-info-label">Job Name</span>
                    <span class="transfer-info-value">${escapeHtml(req.job_name)}</span>
                </div>
                ` : ''}
            </div>

            <div class="transfer-items-section">
                <h4>Items Requested</h4>
                <div class="transfer-items-list">
                    ${req.lines.map(line => `
                        <div class="transfer-item">
                            <div>
                                <span class="transfer-item-name">${escapeHtml(line.equipment_type?.name ?? `Type #${line.equipment_type_id}`)}</span>
                            </div>
                            <div class="flex-row-center">
                                <span class="transfer-item-qty">x${line.quantity}</span>
                                <span class="transfer-item-status ${line.assigned_item_id ? 'assigned' : 'pending'}">
                                    ${line.assigned_item_id ? 'Assigned' : 'Pending'}
                                </span>
                            </div>
                        </div>
                    `).join('')}
                </div>
            </div>

            ${req.notes ? `
            <div class="transfer-notes">
                <div class="transfer-notes-label">Notes</div>
                <div class="transfer-notes-text">${escapeHtml(req.notes)}</div>
            </div>
            ` : ''}

            ${req.denial_reason ? `
            <div class="denial-reason">
                <div class="denial-reason-label">Denial Reason</div>
                <div class="denial-reason-text">${escapeHtml(req.denial_reason)}</div>
            </div>
            ` : ''}

            ${(req.status === 'Submitted') ? `
            <div class="transfer-actions">
                <button class="btn btn-success btn-sm transfer-approve-btn" data-request-id="${req.id}">Approve</button>
                <button class="btn btn-danger btn-sm transfer-deny-btn" data-request-id="${req.id}">Deny</button>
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

let pendingTransferDenialRequestId: number | null = null;

function openTransferDenialModal(requestId: number): void {
    pendingTransferDenialRequestId = requestId;
    denialReasonInput.value = '';
    denialModal.classList.add('active');
    denialReasonInput.focus();
}

async function handleTransferApprove(requestId: number): Promise<void> {
    logEvent(`Approving transfer request: ${requestId}`);
    try {
        await approveRequest(requestId);
        logEvent(`Transfer request approved: ${requestId}`);
        await loadTransferRequests();
        await updateBadgeCounts();
    } catch (error) {
        const errMsg = error instanceof Error ? error.message : 'Unknown error';
        logEvent(`Transfer request approval failed: ${requestId} - ${errMsg}`, 'error');
        console.error('Failed to approve transfer request:', error);
        alert(`Failed to approve: ${errMsg}`);
    }
}

// ============================================================
// Inventory Management Functions (Warehouse Only)
// ============================================================

async function loadInventory(): Promise<void> {
    inventoryLoadingState.classList.remove('hidden');
    inventoryEmptyState.classList.add('hidden');
    inventoryBody.innerHTML = '';

    try {
        shippingProfiles = await fetchShippingProfiles();
        inventoryLoadingState.classList.add('hidden');

        // Populate category filter with unique categories
        const inventoryCategories = [...new Set(shippingProfiles.map(et => et.category).filter(Boolean))].sort();
        inventoryCategoryFilterSelect.innerHTML = '<option value="">All Categories</option>';
        for (const cat of inventoryCategories) {
            const option = document.createElement('option');
            option.value = cat!;
            option.textContent = cat!;
            inventoryCategoryFilterSelect.appendChild(option);
        }

        renderInventory();
    } catch (error) {
        console.error('Failed to load shipping profiles:', error);
        inventoryLoadingState.classList.add('hidden');
        inventoryEmptyState.classList.remove('hidden');
    }
}

function renderInventory(): void {
    inventoryBody.innerHTML = '';

    // Filter equipment types
    let filtered = shippingProfiles;

    // Filter by category
    if (inventoryCategoryFilter) {
        filtered = filtered.filter(et => et.category === inventoryCategoryFilter);
    }

    // Filter by search
    if (inventoryFilter) {
        const search = inventoryFilter.toLowerCase();
        filtered = filtered.filter(et =>
            et.name.toLowerCase().includes(search) ||
            (et.category && et.category.toLowerCase().includes(search))
        );
    }

    // Filter by missing profiles
    if (showMissingProfilesOnly) {
        filtered = filtered.filter(et => !et.shipping_profile);
    }

    if (filtered.length === 0) {
        inventoryEmptyState.classList.remove('hidden');
        return;
    }

    inventoryEmptyState.classList.add('hidden');

    for (const et of filtered) {
        inventoryBody.appendChild(renderInventoryRow(et));
    }
}

function renderInventoryRow(et: EquipmentTypeWithShippingProfile): HTMLTableRowElement {
    const row = document.createElement('tr');
    row.dataset.typeId = String(et.id);

    const profile = et.shipping_profile;
    const hasMissingProfile = !profile;

    if (hasMissingProfile) {
        row.classList.add('missing-profile');
    }

    // Format dimensions
    let dimensionsText = '-';
    if (profile && profile.length && profile.width && profile.height) {
        dimensionsText = `${parseFloat(profile.length).toFixed(0)}×${parseFloat(profile.width).toFixed(0)}×${parseFloat(profile.height).toFixed(0)}"`;
    }

    // Format weight
    let weightText = '-';
    if (profile && profile.weight) {
        weightText = `${parseFloat(profile.weight).toFixed(0)} lbs`;
    }

    // Format packaging
    let packagingText = '-';
    if (profile && profile.packaging_type) {
        packagingText = profile.packaging_type.replace(/_/g, ' ');
    }

    row.innerHTML = `
        <td class="col-name">${escapeHtml(et.name)}</td>
        <td class="col-category">${escapeHtml(et.category ?? 'Uncategorized')}</td>
        <td class="col-dimensions">${hasMissingProfile ? '<span class="missing-badge">Not set</span>' : dimensionsText}</td>
        <td class="col-weight">${hasMissingProfile ? '-' : weightText}</td>
        <td class="col-packaging">${hasMissingProfile ? '-' : packagingText}</td>
        <td class="col-action">
            <button class="btn btn-sm btn-secondary edit-profile-btn">Edit</button>
        </td>
    `;

    row.querySelector('.edit-profile-btn')?.addEventListener('click', () => {
        openShippingProfileModal(et);
    });

    return row;
}

function openShippingProfileModal(et: EquipmentTypeWithShippingProfile): void {
    editingProfileTypeId = et.id;
    const profile = et.shipping_profile;

    profileEquipmentName.textContent = et.name;

    // Populate form fields
    profileLength.value = profile?.length ? parseFloat(profile.length).toString() : '';
    profileWidth.value = profile?.width ? parseFloat(profile.width).toString() : '';
    profileHeight.value = profile?.height ? parseFloat(profile.height).toString() : '';
    profileWeight.value = profile?.weight ? parseFloat(profile.weight).toString() : '';
    profilePackaging.value = profile?.packaging_type ?? '';
    profileDeclaredValue.value = profile?.declared_value ? parseFloat(profile.declared_value).toString() : '';
    profileSpecialHandling.checked = profile?.requires_special_handling ?? false;
    profileHandlingInstructions.value = profile?.handling_instructions ?? '';

    shippingProfileModal.classList.add('active');
}

function closeShippingProfileModal(): void {
    shippingProfileModal.classList.remove('active');
    editingProfileTypeId = null;
}

async function saveShippingProfile(): Promise<void> {
    if (!editingProfileTypeId) return;

    const profileData = {
        length: profileLength.value ? parseFloat(profileLength.value) : null,
        width: profileWidth.value ? parseFloat(profileWidth.value) : null,
        height: profileHeight.value ? parseFloat(profileHeight.value) : null,
        weight: profileWeight.value ? parseFloat(profileWeight.value) : null,
        packaging_type: profilePackaging.value || null,
        declared_value: profileDeclaredValue.value ? parseFloat(profileDeclaredValue.value) : null,
        requires_special_handling: profileSpecialHandling.checked,
        handling_instructions: profileHandlingInstructions.value.trim() || null
    };

    try {
        await updateShippingProfile(editingProfileTypeId, profileData);
        closeShippingProfileModal();
        await loadInventory(); // Reload the list
    } catch (error) {
        const errMsg = error instanceof Error ? error.message : 'Unknown error';
        console.error('Failed to save shipping profile:', error);
        alert(`Failed to save: ${errMsg}`);
    }
}


// ============================================================
// Request Wizard Functions
// ============================================================

function resetWizard(): void {
    wizardStep = 1;
    wizardItems = [];
    primaryTypeId = null;
    jobNameInput.value = '';
    sourceLocationSelect.value = '';
    needByDateInput.value = '';
    returnByDateInput.value = '';
    permanentTransferCheckbox.checked = false;
    returnDateGroup.classList.remove('hidden');
    requestNotesTextarea.value = '';
    additionalItemsDiv.innerHTML = '';
    updateWizardStep();
}

async function openRequestWizard(typeId: number, preselectedSourceId?: number): Promise<void> {
    resetWizard();
    primaryTypeId = typeId;

    // Ensure locations are loaded
    if (locations.length === 0) {
        try {
            locations = await fetchLocations();
        } catch (error) {
            console.error('Failed to load locations:', error);
            alert('Failed to load locations');
            return;
        }
    }

    // Initially disable source location - user must select dates first
    sourceLocationSelect.innerHTML = '<option value="">Select date range first</option>';
    sourceLocationSelect.disabled = true;

    // Store preselected source for later use after dates are entered
    sourceLocationSelect.dataset.preselectedId = preselectedSourceId ? String(preselectedSourceId) : '';

    // Set default need-by date to tomorrow
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    needByDateInput.value = tomorrow.toISOString().split('T')[0];
    needByDateInput.min = new Date().toISOString().split('T')[0];
    returnByDateInput.min = needByDateInput.value;

    // Load primary equipment type with parts
    try {
        const type = await fetchEquipmentTypeWithParts(typeId);
        const item: WizardItem = {
            typeId,
            type,
            quantity: 1,
            includeParts: true,
            selectedPartIds: new Set(type.parts.filter(p => p.required).map(p => p.id)),
        };
        wizardItems = [item];
    } catch (error) {
        console.error('Failed to load equipment type:', error);
        alert('Failed to load equipment details');
        return;
    }

    // Close detail modal if open and show wizard
    closeModal();
    requestWizard.classList.add('active');
    updateWizardStep();

    // Update source location dropdown based on initial date state
    updateSourceLocationDropdown();
}

function closeWizard(): void {
    requestWizard.classList.remove('active');
    resetWizard();
}

function updateSourceLocationDropdown(): void {
    // Check if dates are valid
    const needByDate = needByDateInput.value;
    const isPermanent = permanentTransferCheckbox.checked;
    const returnByDate = returnByDateInput.value;

    const datesValid = needByDate && (isPermanent || returnByDate);

    if (!datesValid) {
        sourceLocationSelect.innerHTML = '<option value="">Select date range first</option>';
        sourceLocationSelect.disabled = true;
        return;
    }

    // Get availability for the primary equipment type
    if (!primaryTypeId) return;

    const availability = availabilityByType.get(primaryTypeId) ?? [];

    // Filter locations that have this equipment available
    const availableLocationIds = new Set(
        availability
            .filter(a => a.available_items > 0)
            .map(a => a.location_id)
    );

    // Filter out current branch (can't request from yourself)
    const currentBranchId = currentBranch?.locationId;

    // Populate dropdown with only available locations
    sourceLocationSelect.innerHTML = '<option value="">Select source location...</option>';
    let hasOptions = false;

    for (const loc of locations) {
        if (loc.id === currentBranchId) continue; // Skip own location
        if (!availableLocationIds.has(loc.id)) continue; // Skip locations without availability

        const option = document.createElement('option');
        option.value = String(loc.id);
        const avail = availability.find(a => a.location_id === loc.id);
        option.textContent = `${loc.name} (${avail?.available_items ?? 0} available)`;
        sourceLocationSelect.appendChild(option);
        hasOptions = true;
    }

    if (!hasOptions) {
        sourceLocationSelect.innerHTML = '<option value="">No locations have this item available</option>';
        sourceLocationSelect.disabled = true;
        return;
    }

    sourceLocationSelect.disabled = false;

    // Restore preselected source if it's still available
    const preselectedId = sourceLocationSelect.dataset.preselectedId;
    if (preselectedId && availableLocationIds.has(parseInt(preselectedId))) {
        sourceLocationSelect.value = preselectedId;
    }
}

function updateWizardStep(): void {
    // Update step indicators
    document.querySelectorAll('.wizard-step').forEach((el, idx) => {
        el.classList.remove('active', 'completed');
        if (idx + 1 < wizardStep) el.classList.add('completed');
        if (idx + 1 === wizardStep) el.classList.add('active');
    });

    // Update panels
    document.querySelectorAll('.wizard-panel').forEach((el, idx) => {
        el.classList.toggle('active', idx + 1 === wizardStep);
    });

    // Update buttons
    wizardBackBtn.classList.toggle('hidden', wizardStep <= 1);
    wizardNextBtn.textContent = wizardStep === 3 ? 'Submit Request' : 'Next';

    // Render step-specific content
    if (wizardStep === 2) {
        renderStep2();
    } else if (wizardStep === 3) {
        renderStep3();
    }
}

function renderStep2(): void {
    const primary = wizardItems[0];
    if (!primary) return;

    const icon = getCategoryIcon(primary.type.category);

    selectedEquipmentDiv.innerHTML = `
        <div class="selected-equipment-item">
            <div class="selected-equipment-icon">${icon}</div>
            <div class="selected-equipment-info">
                <div class="selected-equipment-name">${escapeHtml(primary.type.name)}</div>
                <div class="selected-equipment-category">${escapeHtml(primary.type.category ?? 'Uncategorized')}</div>
            </div>
            <div class="selected-equipment-qty">
                <label>Qty:</label>
                <input type="number" class="qty-input" id="primaryQty" value="${primary.quantity}" min="1" max="99" />
            </div>
        </div>
    `;

    // Quantity change handler
    const qtyInput = document.getElementById('primaryQty') as HTMLInputElement;
    qtyInput?.addEventListener('change', () => {
        primary.quantity = Math.max(1, parseInt(qtyInput.value) || 1);
    });

    // Render parts checklist
    if (primary.type.parts.length > 0) {
        partsSection.classList.remove('hidden');
        partsChecklist.innerHTML = primary.type.parts.map(part => `
            <div class="part-checkbox-item ${part.required ? 'required' : ''}">
                <input type="checkbox"
                       id="part_${part.id}"
                       ${part.required ? 'checked disabled' : (primary.selectedPartIds.has(part.id) ? 'checked' : '')}
                       data-part-id="${part.id}" />
                <div class="part-checkbox-label">
                    <span class="part-name">${escapeHtml(part.name)}</span>
                    <span class="part-qty">(x${part.quantity})</span>
                </div>
                ${part.required ? '<span class="part-required-badge">Required</span>' : ''}
            </div>
        `).join('');

        // Part checkbox handlers
        partsChecklist.querySelectorAll('input[type="checkbox"]:not([disabled])').forEach(cb => {
            cb.addEventListener('change', (e) => {
                const target = e.target as HTMLInputElement;
                const partId = parseInt(target.dataset.partId || '0');
                if (target.checked) {
                    primary.selectedPartIds.add(partId);
                } else {
                    primary.selectedPartIds.delete(partId);
                }
            });
        });
    } else {
        partsSection.classList.add('hidden');
    }

    // Render additional items
    renderAdditionalItems();
}

function renderAdditionalItems(): void {
    const additional = wizardItems.slice(1);
    if (additional.length === 0) {
        additionalItemsDiv.innerHTML = '';
        return;
    }

    additionalItemsDiv.innerHTML = additional.map((item, idx) => `
        <div class="additional-item" data-index="${idx + 1}">
            <div class="additional-item-info">
                <div class="additional-item-name">${escapeHtml(item.type.name)}</div>
                <div class="additional-item-category">${escapeHtml(item.type.category ?? 'Uncategorized')}</div>
            </div>
            <input type="number" class="qty-input additional-qty" value="${item.quantity}" min="1" max="99" data-index="${idx + 1}" />
            <button class="remove-item-btn" data-index="${idx + 1}">&times;</button>
        </div>
    `).join('');

    // Quantity handlers
    additionalItemsDiv.querySelectorAll('.additional-qty').forEach(input => {
        input.addEventListener('change', (e) => {
            const target = e.target as HTMLInputElement;
            const index = parseInt(target.dataset.index || '0');
            if (wizardItems[index]) {
                wizardItems[index].quantity = Math.max(1, parseInt(target.value) || 1);
            }
        });
    });

    // Remove handlers
    additionalItemsDiv.querySelectorAll('.remove-item-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const target = e.target as HTMLButtonElement;
            const index = parseInt(target.dataset.index || '0');
            wizardItems.splice(index, 1);
            renderAdditionalItems();
        });
    });
}

function renderStep3(): void {
    const sourceId = parseInt(sourceLocationSelect.value);
    const source = locations.find(l => l.id === sourceId);

    document.getElementById('reviewSource')!.textContent = source?.name ?? '-';
    document.getElementById('reviewNeedBy')!.textContent = needByDateInput.value || '-';
    document.getElementById('reviewReturnBy')!.textContent =
        permanentTransferCheckbox.checked ? 'Permanent Transfer' : (returnByDateInput.value || '-');

    const reviewItems = document.getElementById('reviewItems')!;
    reviewItems.innerHTML = wizardItems.map(item => {
        const partNames = item.type.parts
            .filter(p => item.selectedPartIds.has(p.id))
            .map(p => p.name)
            .join(', ');

        return `
            <div class="review-item">
                <div>
                    <div class="review-item-name">${escapeHtml(item.type.name)}</div>
                    ${partNames ? `<div class="review-item-parts">+ ${escapeHtml(partNames)}</div>` : ''}
                </div>
                <span class="review-item-qty">x${item.quantity}</span>
            </div>
        `;
    }).join('');
}

function validateStep1(): boolean {
    if (!jobNameInput.value.trim()) {
        alert('Please enter a job name');
        jobNameInput.focus();
        return false;
    }
    if (!sourceLocationSelect.value) {
        alert('Please select a source location');
        sourceLocationSelect.focus();
        return false;
    }
    if (!needByDateInput.value) {
        alert('Please select a need-by date');
        needByDateInput.focus();
        return false;
    }
    if (!permanentTransferCheckbox.checked && !returnByDateInput.value) {
        alert('Please select a return date or mark as permanent transfer');
        returnByDateInput.focus();
        return false;
    }
    if (!permanentTransferCheckbox.checked && returnByDateInput.value < needByDateInput.value) {
        alert('Return date must be after need-by date');
        returnByDateInput.focus();
        return false;
    }
    return true;
}

function validateStep2(): boolean {
    if (wizardItems.length === 0) {
        alert('Please select at least one equipment item');
        return false;
    }
    return true;
}

async function submitRequest(): Promise<void> {
    // Get requesting location from current branch
    if (!currentBranch) {
        alert('No branch selected');
        return;
    }

    const request: RequestCreate = {
        requesting_location_id: currentBranch.locationId,
        source_location_id: parseInt(sourceLocationSelect.value),
        needed_from_date: needByDateInput.value,
        needed_until_date: permanentTransferCheckbox.checked ? null : returnByDateInput.value,
        notes: requestNotesTextarea.value.trim() || null,
        job_name: jobNameInput.value.trim() || null,
        lines: wizardItems.map(item => ({
            equipment_type_id: item.typeId,
            quantity: item.quantity,
            include_parts: item.selectedPartIds.size > 0,
        })),
    };

    wizardNextBtn.disabled = true;
    wizardNextBtn.textContent = 'Submitting...';

    const itemCount = wizardItems.reduce((sum, item) => sum + item.quantity, 0);
    logEvent(`Submitting request: ${itemCount} items`);

    try {
        await createRequest(request);
        logEvent(`Request submitted successfully: ${itemCount} items`);
        closeWizard();
        alert('Request submitted successfully!');
    } catch (error) {
        const errMsg = error instanceof Error ? error.message : 'Unknown error';
        logEvent(`Request submission failed: ${errMsg}`, 'error');
        console.error('Failed to submit request:', error);
        alert(`Failed to submit request: ${errMsg}`);
    } finally {
        wizardNextBtn.disabled = false;
        wizardNextBtn.textContent = 'Submit Request';
    }
}

function nextWizardStep(): void {
    if (wizardStep === 1 && !validateStep1()) return;
    if (wizardStep === 2 && !validateStep2()) return;

    if (wizardStep === 3) {
        submitRequest();
        return;
    }

    wizardStep++;
    updateWizardStep();
}

function prevWizardStep(): void {
    if (wizardStep > 1) {
        wizardStep--;
        updateWizardStep();
    }
}

function openItemPicker(): void {
    itemPickerSearch.value = '';
    renderItemPicker();
    itemPickerModal.classList.add('active');
}

function closeItemPicker(): void {
    itemPickerModal.classList.remove('active');
}

function renderItemPicker(filter = ''): void {
    const search = filter.toLowerCase();
    const existingIds = new Set(wizardItems.map(i => i.typeId));

    const filtered = equipmentTypes.filter(t => {
        if (existingIds.has(t.id)) return false;
        if (!search) return true;
        return t.name.toLowerCase().includes(search) ||
               t.category?.toLowerCase().includes(search);
    });

    itemPickerGrid.innerHTML = filtered.map(type => {
        const avail = availabilityByType.get(type.id);
        const totalAvailable = avail?.reduce((sum, a) => sum + a.available_items, 0) ?? 0;
        const icon = getCategoryIcon(type.category);

        return `
            <div class="item-picker-card" data-type-id="${type.id}">
                <div class="item-picker-icon">${icon}</div>
                <div class="item-picker-name">${escapeHtml(type.name)}</div>
                <div class="item-picker-category">${escapeHtml(type.category ?? 'Uncategorized')}</div>
                <div class="item-picker-availability">${totalAvailable} available</div>
            </div>
        `;
    }).join('');

    // Click handlers
    itemPickerGrid.querySelectorAll('.item-picker-card').forEach(card => {
        card.addEventListener('click', async () => {
            const typeId = parseInt((card as HTMLElement).dataset.typeId || '0');
            try {
                const type = await fetchEquipmentTypeWithParts(typeId);
                wizardItems.push({
                    typeId,
                    type,
                    quantity: 1,
                    includeParts: true,
                    selectedPartIds: new Set(type.parts.filter(p => p.required).map(p => p.id)),
                });
                closeItemPicker();
                renderAdditionalItems();
            } catch (error) {
                console.error('Failed to add item:', error);
                alert('Failed to add item');
            }
        });
    });
}

// ============================================================
// Initialization
// ============================================================

async function loadData(): Promise<void> {
    loadingState.classList.remove('hidden');
    emptyState.classList.add('hidden');

    try {
        // Fetch equipment types
        equipmentTypes = await fetchEquipmentTypes();
        populateCategoryFilter();

        // Fetch availability in batches to avoid rate limiting (10 req/sec limit)
        const typeIds = equipmentTypes.map(t => t.id);
        const availResults = await batchedFetch(
            typeIds,
            (id) => fetchAvailability(id),
            8,   // 8 concurrent requests per batch
            1000 // 1 second delay to let rate limit window reset
        );

        for (const [typeId, avail] of availResults) {
            availabilityByType.set(typeId, avail ?? []);
        }

        loadingState.classList.add('hidden');
        renderCatalog();
        updateBackendStatus(true);
    } catch (error) {
        console.error('Failed to load equipment data:', error);
        loadingState.classList.add('hidden');
        emptyState.classList.remove('hidden');
        updateBackendStatus(false, 'Failed to load');
    }
}

async function init(): Promise<void> {
    // Set up event listeners
    searchInput.addEventListener('input', () => {
        currentFilter = searchInput.value.trim();
        renderCatalog();
    });

    categoryFilter.addEventListener('change', () => {
        currentCategory = categoryFilter.value;
        renderCatalog();
    });

    showUnavailableCheckbox.addEventListener('change', () => {
        renderCatalog();
    });

    // Column sort handlers
    document.querySelectorAll('.catalog-table th[data-sort]').forEach(th => {
        th.addEventListener('click', () => {
            const col = th.getAttribute('data-sort') as 'name' | 'category';
            if (col) handleColumnSort(col);
        });
    });

    modalClose.addEventListener('click', closeModal);
    modalCancelBtn.addEventListener('click', closeModal);
    detailModal.addEventListener('click', (e) => {
        if (e.target === detailModal) closeModal();
    });

    modalRequestBtn.addEventListener('click', () => {
        const typeId = parseInt(modalRequestBtn.dataset.typeId || '0');
        if (typeId) {
            openRequestWizard(typeId);
        }
    });

    // Wizard event listeners
    wizardClose.addEventListener('click', closeWizard);
    wizardCancelBtn.addEventListener('click', closeWizard);
    wizardBackBtn.addEventListener('click', prevWizardStep);
    wizardNextBtn.addEventListener('click', nextWizardStep);
    requestWizard.addEventListener('click', (e) => {
        if (e.target === requestWizard) closeWizard();
    });

    permanentTransferCheckbox.addEventListener('change', () => {
        returnDateGroup.classList.toggle('hidden', permanentTransferCheckbox.checked);
        updateSourceLocationDropdown();
    });

    needByDateInput.addEventListener('change', () => {
        returnByDateInput.min = needByDateInput.value;
        if (returnByDateInput.value && returnByDateInput.value < needByDateInput.value) {
            returnByDateInput.value = needByDateInput.value;
        }
        updateSourceLocationDropdown();
    });

    returnByDateInput.addEventListener('change', () => {
        updateSourceLocationDropdown();
    });

    addMoreItemsBtn.addEventListener('click', openItemPicker);

    // Item picker event listeners
    itemPickerClose.addEventListener('click', closeItemPicker);
    itemPickerModal.addEventListener('click', (e) => {
        if (e.target === itemPickerModal) closeItemPicker();
    });
    itemPickerSearch.addEventListener('input', () => {
        renderItemPicker(itemPickerSearch.value);
    });

    // Navigation tabs
    navTabs.forEach(tab => {
        tab.addEventListener('click', () => {
            const view = (tab as HTMLElement).dataset.view as 'catalog' | 'my-requests' | 'transfer-requests' | 'inventory' | 'approvals';
            if (view) {
                switchView(view);
            }
        });
    });

    // My Requests filters
    requestSearchInput.addEventListener('input', () => {
        requestFilter = requestSearchInput.value.trim();
        renderMyRequests();
    });

    requestStatusFilterSelect.addEventListener('change', () => {
        requestStatusFilter = requestStatusFilterSelect.value;
        renderMyRequests();
    });

    newRequestFromEmpty.addEventListener('click', () => {
        switchView('catalog');
    });

    // Transfer Requests filters (hotels only)
    transferSearchInput.addEventListener('input', () => {
        transferFilter = transferSearchInput.value.trim();
        renderTransferRequests();
    });

    transferStatusFilterSelect.addEventListener('change', () => {
        transferStatusFilter = transferStatusFilterSelect.value;
        renderTransferRequests();
    });

    // Branch setup event listeners
    branchIdInput.addEventListener('input', handleBranchInput);
    branchSubmitBtn.addEventListener('click', handleBranchSubmit);
    branchIdInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !branchSubmitBtn.disabled) {
            handleBranchSubmit();
        }
    });

    // Switch branch button
    switchBranchBtn.addEventListener('click', () => {
        localStorage.removeItem(STORAGE_KEY);
        currentBranch = null;
        showBranchSetup();
    });

    // Approval filters (warehouse only)
    approvalSearchInput.addEventListener('input', () => {
        approvalFilter = approvalSearchInput.value.trim();
        renderApprovals();
    });

    approvalStatusFilter.addEventListener('change', () => {
        approvalStatusFilterValue = approvalStatusFilter.value;
        renderApprovals();
    });

    // Inventory filters (warehouse only)
    inventorySearchInput.addEventListener('input', () => {
        inventoryFilter = inventorySearchInput.value.trim();
        renderInventory();
    });

    inventoryCategoryFilterSelect.addEventListener('change', () => {
        inventoryCategoryFilter = inventoryCategoryFilterSelect.value;
        renderInventory();
    });

    showMissingProfilesCheckbox.addEventListener('change', () => {
        showMissingProfilesOnly = showMissingProfilesCheckbox.checked;
        renderInventory();
    });

    // Shipping profile modal event listeners
    shippingProfileModalClose.addEventListener('click', closeShippingProfileModal);
    shippingProfileCancelBtn.addEventListener('click', closeShippingProfileModal);
    shippingProfileSaveBtn.addEventListener('click', saveShippingProfile);
    shippingProfileModal.addEventListener('click', (e) => {
        if (e.target === shippingProfileModal) closeShippingProfileModal();
    });

    // Denial modal event listeners
    denialModalClose.addEventListener('click', closeDenialModal);
    denialCancelBtn.addEventListener('click', closeDenialModal);
    denialConfirmBtn.addEventListener('click', handleDenyConfirm);
    denialModal.addEventListener('click', (e) => {
        if (e.target === denialModal) closeDenialModal();
    });

    // Escape key closes modals
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            if (shippingProfileModal.classList.contains('active')) {
                closeShippingProfileModal();
            } else if (denialModal.classList.contains('active')) {
                closeDenialModal();
            } else if (itemPickerModal.classList.contains('active')) {
                closeItemPicker();
            } else if (requestWizard.classList.contains('active')) {
                closeWizard();
            } else if (detailModal.classList.contains('active')) {
                closeModal();
            }
        }
    });

    // Wait for backend and load data
    try {
        updateBackendStatus(false, 'Connecting...');
        equipmentPort = await api.getEquipmentPort();
        if (!equipmentPort) {
            throw new Error('Equipment backend port not available');
        }
        logEvent(`Backend available on port ${equipmentPort}`);

        // Check for saved branch config
        currentBranch = loadSavedBranch();
        if (currentBranch) {
            // Branch already configured - hide setup and load data
            hideBranchSetup();
            updateUIForBranch();
            logEvent(`Branch configured: ${currentBranch}`);
            await loadData();
            logEvent('Equipment data loaded');
        } else {
            // First launch - show branch setup
            showBranchSetup();
            logEvent('Showing branch setup (first launch)');
            // Still load data in background so catalog is ready
            await loadData();
        }
    } catch (error) {
        const errMsg = error instanceof Error ? error.message : 'Unknown error';
        logEvent(`Backend connection failed: ${errMsg}`, 'error');
        console.error('Backend connection failed:', error);
        updateBackendStatus(false, 'Backend unavailable');
    }
}

// Start the app
init();

})(); // End IIFE
