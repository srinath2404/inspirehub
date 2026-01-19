"""FastAPI application for Equipment module v2."""

import argparse
import asyncio
import logging
import secrets
import signal
import sys
import time
from collections import defaultdict
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from pathlib import Path
from threading import Lock

import uvicorn
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import and_, func
from sqlalchemy.orm import Session, joinedload
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import JSONResponse

# Add parent directory to path for shared imports
sys.path.insert(0, str(Path(__file__).parent.parent))
from database import Base, engine, get_db
from models import (
    EquipmentItem,
    EquipmentShippingProfile,
    EquipmentType,
    ItemCondition,
    Location,
    RequestLine,
    RequestStatus,
    equipment_type_parts,
)
from models import (
    Request as RequestModel,
)
from schemas import (
    AvailabilityResponse,
    EquipmentItemCreate,
    EquipmentItemDetail,
    EquipmentItemResponse,
    EquipmentItemUpdate,
    EquipmentTypeCreate,
    EquipmentTypeResponse,
    EquipmentTypeUpdate,
    EquipmentTypeWithParts,
    EquipmentTypeWithShippingProfile,
    LocationCreate,
    LocationResponse,
    LocationUpdate,
    PartAssignment,
    PartInfo,
    RequestCreate,
    RequestDetail,
    RequestLineResponse,
    RequestResponse,
    RequestUpdate,
    SelectShippingRequest,
    ShippingProfileResponse,
    ShippingProfileUpdate,
    ShippingQuoteResponse,
    ShippingQuotesResponse,
    TrackingEventResponse,
    TrackingResponse,
)
from shipping import ShippingService
from shipping.models import PackageDimensions, ShippingAddress

from shared.logging import get_logger
from shared.logging import setup_logging as shared_setup_logging

# Configuration
MAX_REQUEST_BODY_SIZE = 10 * 1024 * 1024  # 10MB limit for request bodies
RATE_LIMIT_REQUESTS = 10  # Maximum requests per second per endpoint
RATE_LIMIT_WINDOW = 1.0  # Time window in seconds

# Shutdown token for graceful shutdown
shutdown_token: str | None = None
# Event loop reference for graceful shutdown
main_event_loop: asyncio.AbstractEventLoop | None = None


class RateLimiter:
    """
    Simple token bucket rate limiter for API endpoints.

    Tracks request counts per endpoint within a sliding time window.
    Thread-safe using a lock for concurrent access.
    """

    def __init__(self, max_requests: int = RATE_LIMIT_REQUESTS, window_seconds: float = RATE_LIMIT_WINDOW):
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self.requests: dict[str, list[float]] = defaultdict(list)
        self.lock = Lock()

    def is_allowed(self, endpoint: str) -> bool:
        """
        Check if a request to the given endpoint is allowed.

        Returns True if the request is within rate limits, False otherwise.
        """
        now = time.time()
        cutoff = now - self.window_seconds

        with self.lock:
            # Remove expired timestamps
            self.requests[endpoint] = [t for t in self.requests[endpoint] if t > cutoff]

            # Check if under limit
            if len(self.requests[endpoint]) < self.max_requests:
                self.requests[endpoint].append(now)
                return True
            return False

    def reset(self) -> None:
        """Reset all rate limiting state. Useful for testing."""
        with self.lock:
            self.requests.clear()


# Global rate limiter instance
rate_limiter = RateLimiter()


class RateLimitMiddleware(BaseHTTPMiddleware):
    """Middleware to enforce rate limiting on all endpoints."""

    async def dispatch(self, request: Request, call_next):
        endpoint = request.url.path
        if not rate_limiter.is_allowed(endpoint):
            return JSONResponse(
                status_code=429,
                content={"detail": "Rate limit exceeded. Please try again later."}
            )
        return await call_next(request)


class RequestSizeLimitMiddleware(BaseHTTPMiddleware):
    """Middleware to enforce request body size limits."""

    async def dispatch(self, request: Request, call_next):
        content_length = request.headers.get("content-length")
        if content_length and int(content_length) > MAX_REQUEST_BODY_SIZE:
            return JSONResponse(
                status_code=413,
                content={"detail": f"Request body too large. Maximum size is {MAX_REQUEST_BODY_SIZE // (1024 * 1024)}MB"}
            )
        return await call_next(request)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Lifespan context manager for startup/shutdown."""
    # Startup: create tables if they don't exist
    Base.metadata.create_all(bind=engine)
    yield
    # Shutdown: cleanup if needed
    pass


app = FastAPI(
    title="Equipment API v2",
    description="Equipment inventory and request management for InspireHub",
    version="2.0.0",
    lifespan=lifespan,
)

# CORS middleware for Electron renderer
# Security: Restrict origins to localhost and file:// for Electron
# Using allow_origin_regex to match localhost ports and file:// protocol
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"^(http://localhost(:\d+)?|http://127\.0\.0\.1(:\d+)?|file://)$",
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type"],
)

# Add rate limiting and request size limit middleware
app.add_middleware(RateLimitMiddleware)
app.add_middleware(RequestSizeLimitMiddleware)


# ============================================================
# Health & Utility Endpoints
# ============================================================

@app.get("/api/health")
def health_check():
    """Health check endpoint."""
    return {"status": "ok", "version": "2.0.0"}


@app.post("/api/shutdown")
async def shutdown(token: str):
    """Graceful shutdown endpoint (requires valid token)."""
    # Security: Use constant-time comparison to prevent timing attacks
    # Also ensure shutdown_token is set before comparing
    if not shutdown_token or not token or not secrets.compare_digest(token, shutdown_token):
        raise HTTPException(status_code=403, detail="Invalid shutdown token")

    # Schedule graceful shutdown after response is sent
    async def delayed_shutdown():
        await asyncio.sleep(0.1)  # Brief delay to allow response to complete
        if main_event_loop:
            main_event_loop.call_soon_threadsafe(
                lambda: signal.raise_signal(signal.SIGTERM)
            )

    asyncio.create_task(delayed_shutdown())
    return {"message": "Server shutting down"}


# ============================================================
# Location Endpoints
# ============================================================

@app.get("/api/locations", response_model=list[LocationResponse])
def list_locations(
    region: str | None = None,
    db: Session = Depends(get_db)
):
    """List all locations, optionally filtered by region."""
    query = db.query(Location)
    if region:
        query = query.filter(Location.region == region)
    locations = query.order_by(Location.branch_id).all()
    # Add is_warehouse property to response
    return [
        LocationResponse(
            id=loc.id,
            branch_id=loc.branch_id,
            name=loc.name,
            address=loc.address,
            region=loc.region,
            created_at=loc.created_at,
            is_warehouse=loc.is_warehouse
        )
        for loc in locations
    ]


@app.get("/api/locations/{location_id}", response_model=LocationResponse)
def get_location(location_id: int, db: Session = Depends(get_db)):
    """Get a single location by ID."""
    location = db.query(Location).filter(Location.id == location_id).first()
    if not location:
        raise HTTPException(status_code=404, detail="Location not found")
    return LocationResponse(
        id=location.id,
        branch_id=location.branch_id,
        name=location.name,
        address=location.address,
        region=location.region,
        created_at=location.created_at,
        is_warehouse=location.is_warehouse
    )


@app.get("/api/locations/branch/{branch_id}", response_model=LocationResponse)
def get_location_by_branch(branch_id: str, db: Session = Depends(get_db)):
    """Get a location by branch ID."""
    location = db.query(Location).filter(Location.branch_id == branch_id).first()
    if not location:
        raise HTTPException(status_code=404, detail="Location not found")
    return LocationResponse(
        id=location.id,
        branch_id=location.branch_id,
        name=location.name,
        address=location.address,
        region=location.region,
        created_at=location.created_at,
        is_warehouse=location.is_warehouse
    )


@app.post("/api/locations", response_model=LocationResponse, status_code=201)
def create_location(location: LocationCreate, db: Session = Depends(get_db)):
    """Create a new location."""
    # Check for duplicate branch_id
    existing = db.query(Location).filter(Location.branch_id == location.branch_id).first()
    if existing:
        raise HTTPException(status_code=400, detail="Branch ID already exists")

    db_location = Location(**location.model_dump())
    db.add(db_location)
    db.commit()
    db.refresh(db_location)
    return LocationResponse(
        id=db_location.id,
        branch_id=db_location.branch_id,
        name=db_location.name,
        address=db_location.address,
        region=db_location.region,
        created_at=db_location.created_at,
        is_warehouse=db_location.is_warehouse
    )


@app.patch("/api/locations/{location_id}", response_model=LocationResponse)
def update_location(
    location_id: int,
    location: LocationUpdate,
    db: Session = Depends(get_db)
):
    """Update a location."""
    db_location = db.query(Location).filter(Location.id == location_id).first()
    if not db_location:
        raise HTTPException(status_code=404, detail="Location not found")

    update_data = location.model_dump(exclude_unset=True)
    for key, value in update_data.items():
        setattr(db_location, key, value)

    db.commit()
    db.refresh(db_location)
    return LocationResponse(
        id=db_location.id,
        branch_id=db_location.branch_id,
        name=db_location.name,
        address=db_location.address,
        region=db_location.region,
        created_at=db_location.created_at,
        is_warehouse=db_location.is_warehouse
    )


# ============================================================
# Equipment Type Endpoints
# ============================================================

@app.get("/api/equipment-types", response_model=list[EquipmentTypeResponse])
def list_equipment_types(
    category: str | None = None,
    db: Session = Depends(get_db)
):
    """List all equipment types, optionally filtered by category."""
    query = db.query(EquipmentType)
    if category:
        query = query.filter(EquipmentType.category == category)
    return query.order_by(EquipmentType.name).all()


@app.get("/api/equipment-types/{type_id}", response_model=EquipmentTypeWithParts)
def get_equipment_type(type_id: int, db: Session = Depends(get_db)):
    """Get a single equipment type with its parts."""
    eq_type = db.query(EquipmentType).filter(EquipmentType.id == type_id).first()
    if not eq_type:
        raise HTTPException(status_code=404, detail="Equipment type not found")

    # Get parts with their relationship data
    parts_query = db.execute(
        equipment_type_parts.select().where(
            equipment_type_parts.c.parent_type_id == type_id
        )
    ).fetchall()

    parts = []
    for row in parts_query:
        part_type = db.query(EquipmentType).filter(
            EquipmentType.id == row.part_type_id
        ).first()
        if part_type:
            parts.append(PartInfo(
                id=part_type.id,
                name=part_type.name,
                category=part_type.category,
                required=row.required,
                quantity=row.quantity
            ))

    return EquipmentTypeWithParts(
        id=eq_type.id,
        name=eq_type.name,
        category=eq_type.category,
        description=eq_type.description,
        image_url=eq_type.image_url,
        created_at=eq_type.created_at,
        updated_at=eq_type.updated_at,
        parts=parts
    )


@app.post("/api/equipment-types", response_model=EquipmentTypeResponse, status_code=201)
def create_equipment_type(eq_type: EquipmentTypeCreate, db: Session = Depends(get_db)):
    """Create a new equipment type."""
    db_type = EquipmentType(**eq_type.model_dump())
    db.add(db_type)
    db.commit()
    db.refresh(db_type)
    return db_type


@app.patch("/api/equipment-types/{type_id}", response_model=EquipmentTypeResponse)
def update_equipment_type(
    type_id: int,
    eq_type: EquipmentTypeUpdate,
    db: Session = Depends(get_db)
):
    """Update an equipment type."""
    db_type = db.query(EquipmentType).filter(EquipmentType.id == type_id).first()
    if not db_type:
        raise HTTPException(status_code=404, detail="Equipment type not found")

    update_data = eq_type.model_dump(exclude_unset=True)
    for key, value in update_data.items():
        setattr(db_type, key, value)

    db.commit()
    db.refresh(db_type)
    return db_type


@app.post("/api/equipment-types/{type_id}/parts", status_code=201)
def add_part_to_type(
    type_id: int,
    part: PartAssignment,
    db: Session = Depends(get_db)
):
    """Add a part to an equipment type."""
    # Verify both types exist
    parent = db.query(EquipmentType).filter(EquipmentType.id == type_id).first()
    if not parent:
        raise HTTPException(status_code=404, detail="Equipment type not found")

    part_type = db.query(EquipmentType).filter(EquipmentType.id == part.part_type_id).first()
    if not part_type:
        raise HTTPException(status_code=404, detail="Part type not found")

    # Prevent self-reference
    if type_id == part.part_type_id:
        raise HTTPException(status_code=400, detail="Cannot add type as its own part")

    # Insert into association table
    db.execute(
        equipment_type_parts.insert().values(
            parent_type_id=type_id,
            part_type_id=part.part_type_id,
            required=part.required,
            quantity=part.quantity
        )
    )
    db.commit()
    return {"message": "Part added successfully"}


@app.delete("/api/equipment-types/{type_id}/parts/{part_type_id}")
def remove_part_from_type(
    type_id: int,
    part_type_id: int,
    db: Session = Depends(get_db)
):
    """Remove a part from an equipment type."""
    result = db.execute(
        equipment_type_parts.delete().where(
            and_(
                equipment_type_parts.c.parent_type_id == type_id,
                equipment_type_parts.c.part_type_id == part_type_id
            )
        )
    )
    db.commit()
    if result.rowcount == 0:  # type: ignore[attr-defined]
        raise HTTPException(status_code=404, detail="Part relationship not found")
    return {"message": "Part removed successfully"}


# ============================================================
# Shipping Profile Endpoints (Inventory Management)
# ============================================================

@app.get("/api/shipping-profiles", response_model=list[EquipmentTypeWithShippingProfile])
def list_shipping_profiles(
    category: str | None = None,
    has_profile: bool | None = None,
    db: Session = Depends(get_db)
):
    """List all equipment types with their shipping profiles.

    Used by Inventory Management to display and edit shipping dimensions/weight.
    """
    query = db.query(EquipmentType).options(
        joinedload(EquipmentType.shipping_profile)
    ).order_by(EquipmentType.category, EquipmentType.name)

    if category:
        query = query.filter(EquipmentType.category == category)

    equipment_types = query.all()

    # Filter by has_profile if specified
    if has_profile is not None:
        if has_profile:
            equipment_types = [et for et in equipment_types if et.shipping_profile is not None]
        else:
            equipment_types = [et for et in equipment_types if et.shipping_profile is None]

    return equipment_types


@app.get("/api/shipping-profiles/{type_id}", response_model=EquipmentTypeWithShippingProfile)
def get_shipping_profile(type_id: int, db: Session = Depends(get_db)):
    """Get a single equipment type with its shipping profile."""
    equipment_type = db.query(EquipmentType).options(
        joinedload(EquipmentType.shipping_profile)
    ).filter(EquipmentType.id == type_id).first()

    if not equipment_type:
        raise HTTPException(status_code=404, detail="Equipment type not found")

    return equipment_type


@app.put("/api/shipping-profiles/{type_id}", response_model=ShippingProfileResponse)
def update_shipping_profile(
    type_id: int,
    profile_data: ShippingProfileUpdate,
    db: Session = Depends(get_db)
):
    """Update or create a shipping profile for an equipment type."""
    # Verify equipment type exists
    equipment_type = db.query(EquipmentType).filter(EquipmentType.id == type_id).first()
    if not equipment_type:
        raise HTTPException(status_code=404, detail="Equipment type not found")

    # Get existing profile or create new one
    profile = db.query(EquipmentShippingProfile).filter(
        EquipmentShippingProfile.equipment_type_id == type_id
    ).first()

    if profile:
        # Update existing profile
        for field, value in profile_data.model_dump(exclude_unset=True).items():
            setattr(profile, field, value)
        profile.updated_at = datetime.now(UTC)
    else:
        # Create new profile
        profile = EquipmentShippingProfile(
            equipment_type_id=type_id,
            **profile_data.model_dump(exclude_unset=True)
        )
        db.add(profile)

    db.commit()
    db.refresh(profile)
    return profile


# ============================================================
# Equipment Item Endpoints
# ============================================================

@app.get("/api/equipment-items", response_model=list[EquipmentItemResponse])
def list_equipment_items(
    equipment_type_id: int | None = None,
    location_id: int | None = None,
    condition: str | None = None,
    location_type: str | None = None,
    db: Session = Depends(get_db)
):
    """List equipment items with optional filters."""
    query = db.query(EquipmentItem)

    if equipment_type_id:
        query = query.filter(EquipmentItem.equipment_type_id == equipment_type_id)
    if location_id:
        query = query.filter(EquipmentItem.location_id == location_id)
    if condition:
        query = query.filter(EquipmentItem.condition == condition)
    if location_type:
        query = query.filter(EquipmentItem.location_type == location_type)

    return query.order_by(EquipmentItem.id).all()


@app.get("/api/equipment-items/{item_id}", response_model=EquipmentItemDetail)
def get_equipment_item(item_id: int, db: Session = Depends(get_db)):
    """Get a single equipment item with details."""
    item = db.query(EquipmentItem).options(
        joinedload(EquipmentItem.equipment_type),
        joinedload(EquipmentItem.location)
    ).filter(EquipmentItem.id == item_id).first()

    if not item:
        raise HTTPException(status_code=404, detail="Equipment item not found")

    return EquipmentItemDetail(
        id=item.id,
        equipment_type_id=item.equipment_type_id,
        serial_number=item.serial_number,
        barcode=item.barcode,
        condition=item.condition,
        location_type=item.location_type,
        location_id=item.location_id,
        parent_item_id=item.parent_item_id,
        created_at=item.created_at,
        updated_at=item.updated_at,
        equipment_type=item.equipment_type,
        location=LocationResponse(
            id=item.location.id,
            branch_id=item.location.branch_id,
            name=item.location.name,
            address=item.location.address,
            region=item.location.region,
            created_at=item.location.created_at,
            is_warehouse=item.location.is_warehouse
        ) if item.location else None
    )


@app.post("/api/equipment-items", response_model=EquipmentItemResponse, status_code=201)
def create_equipment_item(item: EquipmentItemCreate, db: Session = Depends(get_db)):
    """Create a new equipment item."""
    # Verify equipment type exists
    eq_type = db.query(EquipmentType).filter(
        EquipmentType.id == item.equipment_type_id
    ).first()
    if not eq_type:
        raise HTTPException(status_code=404, detail="Equipment type not found")

    # Verify location if provided
    if item.location_id:
        location = db.query(Location).filter(Location.id == item.location_id).first()
        if not location:
            raise HTTPException(status_code=404, detail="Location not found")

    # Check for duplicate serial/barcode
    if item.serial_number:
        existing = db.query(EquipmentItem).filter(
            EquipmentItem.serial_number == item.serial_number
        ).first()
        if existing:
            raise HTTPException(status_code=400, detail="Serial number already exists")

    if item.barcode:
        existing = db.query(EquipmentItem).filter(
            EquipmentItem.barcode == item.barcode
        ).first()
        if existing:
            raise HTTPException(status_code=400, detail="Barcode already exists")

    db_item = EquipmentItem(**item.model_dump())
    db.add(db_item)
    db.commit()
    db.refresh(db_item)
    return db_item


@app.patch("/api/equipment-items/{item_id}", response_model=EquipmentItemResponse)
def update_equipment_item(
    item_id: int,
    item: EquipmentItemUpdate,
    db: Session = Depends(get_db)
):
    """Update an equipment item."""
    db_item = db.query(EquipmentItem).filter(EquipmentItem.id == item_id).first()
    if not db_item:
        raise HTTPException(status_code=404, detail="Equipment item not found")

    update_data = item.model_dump(exclude_unset=True)

    # Check for duplicate serial/barcode if being updated
    if "serial_number" in update_data and update_data["serial_number"]:
        existing = db.query(EquipmentItem).filter(
            EquipmentItem.serial_number == update_data["serial_number"],
            EquipmentItem.id != item_id
        ).first()
        if existing:
            raise HTTPException(status_code=400, detail="Serial number already exists")

    if "barcode" in update_data and update_data["barcode"]:
        existing = db.query(EquipmentItem).filter(
            EquipmentItem.barcode == update_data["barcode"],
            EquipmentItem.id != item_id
        ).first()
        if existing:
            raise HTTPException(status_code=400, detail="Barcode already exists")

    for key, value in update_data.items():
        setattr(db_item, key, value)

    db.commit()
    db.refresh(db_item)
    return db_item


# ============================================================
# Request Endpoints
# ============================================================

@app.get("/api/requests", response_model=list[RequestResponse])
def list_requests(
    status: str | None = None,
    requesting_location_id: int | None = None,
    source_location_id: int | None = None,
    db: Session = Depends(get_db)
):
    """List requests with optional filters."""
    query = db.query(RequestModel)

    if status:
        query = query.filter(RequestModel.status == status)
    if requesting_location_id:
        query = query.filter(RequestModel.requesting_location_id == requesting_location_id)
    if source_location_id:
        query = query.filter(RequestModel.source_location_id == source_location_id)

    return query.order_by(RequestModel.submitted_at.desc()).all()


@app.get("/api/requests/{request_id}", response_model=RequestDetail)
def get_request(request_id: int, db: Session = Depends(get_db)):
    """Get a single request with full details."""
    req = db.query(RequestModel).options(
        joinedload(RequestModel.requesting_location),
        joinedload(RequestModel.source_location),
        joinedload(RequestModel.lines).joinedload(RequestLine.equipment_type)
    ).filter(RequestModel.id == request_id).first()

    if not req:
        raise HTTPException(status_code=404, detail="Request not found")

    return RequestDetail(
        id=req.id,
        requesting_location_id=req.requesting_location_id,
        source_location_id=req.source_location_id,
        requester_user_id=req.requester_user_id,
        status=req.status,
        needed_from_date=req.needed_from_date,
        needed_until_date=req.needed_until_date,
        submitted_at=req.submitted_at,
        reviewed_at=req.reviewed_at,
        reviewed_by_user_id=req.reviewed_by_user_id,
        denial_reason=req.denial_reason,
        notes=req.notes,
        job_name=req.job_name,
        requesting_location=LocationResponse(
            id=req.requesting_location.id,
            branch_id=req.requesting_location.branch_id,
            name=req.requesting_location.name,
            address=req.requesting_location.address,
            region=req.requesting_location.region,
            created_at=req.requesting_location.created_at,
            is_warehouse=req.requesting_location.is_warehouse
        ),
        source_location=LocationResponse(
            id=req.source_location.id,
            branch_id=req.source_location.branch_id,
            name=req.source_location.name,
            address=req.source_location.address,
            region=req.source_location.region,
            created_at=req.source_location.created_at,
            is_warehouse=req.source_location.is_warehouse
        ),
        lines=[
            RequestLineResponse(
                id=line.id,
                equipment_type_id=line.equipment_type_id,
                quantity=line.quantity,
                assigned_item_id=line.assigned_item_id,
                include_parts=line.include_parts,
                equipment_type=line.equipment_type
            )
            for line in req.lines
        ]
    )


@app.post("/api/requests", response_model=RequestResponse, status_code=201)
def create_request(req: RequestCreate, db: Session = Depends(get_db)):
    """Create a new equipment request."""
    # Verify locations exist
    requesting = db.query(Location).filter(
        Location.id == req.requesting_location_id
    ).first()
    if not requesting:
        raise HTTPException(status_code=404, detail="Requesting location not found")

    source = db.query(Location).filter(Location.id == req.source_location_id).first()
    if not source:
        raise HTTPException(status_code=404, detail="Source location not found")

    # Verify equipment types exist
    for line in req.lines:
        eq_type = db.query(EquipmentType).filter(
            EquipmentType.id == line.equipment_type_id
        ).first()
        if not eq_type:
            raise HTTPException(
                status_code=404,
                detail=f"Equipment type {line.equipment_type_id} not found"
            )

    # Create request
    db_request = RequestModel(
        requesting_location_id=req.requesting_location_id,
        source_location_id=req.source_location_id,
        requester_user_id=req.requester_user_id,
        needed_from_date=req.needed_from_date,
        needed_until_date=req.needed_until_date,
        notes=req.notes,
        job_name=req.job_name,
        status=RequestStatus.SUBMITTED.value
    )
    db.add(db_request)
    db.flush()  # Get the request ID

    # Create request lines
    for line in req.lines:
        db_line = RequestLine(
            request_id=db_request.id,
            equipment_type_id=line.equipment_type_id,
            quantity=line.quantity,
            include_parts=line.include_parts
        )
        db.add(db_line)

    db.commit()
    db.refresh(db_request)
    return db_request


@app.patch("/api/requests/{request_id}", response_model=RequestResponse)
def update_request(
    request_id: int,
    req: RequestUpdate,
    db: Session = Depends(get_db)
):
    """Update request status (approve/deny)."""
    db_request = db.query(RequestModel).filter(RequestModel.id == request_id).first()
    if not db_request:
        raise HTTPException(status_code=404, detail="Request not found")

    # Validate status transition
    current = db_request.status
    new = req.status

    valid_transitions = {
        RequestStatus.SUBMITTED.value: [
            RequestStatus.APPROVED.value,
            RequestStatus.DENIED.value
        ],
        RequestStatus.APPROVED.value: [
            RequestStatus.FULFILLED.value,
            RequestStatus.DENIED.value
        ],
        RequestStatus.FULFILLED.value: [
            RequestStatus.RETURNED.value
        ],
        # Terminal states - no transitions allowed
        RequestStatus.DENIED.value: [],
        RequestStatus.RETURNED.value: [],
    }

    if new not in valid_transitions.get(current, []):
        raise HTTPException(
            status_code=400,
            detail=f"Cannot transition from {current} to {new}"
        )

    # Update fields
    db_request.status = new
    if req.reviewed_by_user_id:
        db_request.reviewed_by_user_id = req.reviewed_by_user_id
    if req.denial_reason:
        db_request.denial_reason = req.denial_reason
    if req.notes:
        db_request.notes = req.notes

    # Set reviewed_at for approval/denial
    if new in [RequestStatus.APPROVED.value, RequestStatus.DENIED.value]:
        db_request.reviewed_at = datetime.now(UTC)

    db.commit()
    db.refresh(db_request)
    return db_request


@app.post("/api/requests/{request_id}/lines/{line_id}/assign")
def assign_item_to_line(
    request_id: int,
    line_id: int,
    item_id: int,
    db: Session = Depends(get_db)
):
    """Assign a specific equipment item to a request line."""
    # Verify request and line exist
    req = db.query(RequestModel).filter(RequestModel.id == request_id).first()
    if not req:
        raise HTTPException(status_code=404, detail="Request not found")

    line = db.query(RequestLine).filter(
        RequestLine.id == line_id,
        RequestLine.request_id == request_id
    ).first()
    if not line:
        raise HTTPException(status_code=404, detail="Request line not found")

    # Verify item exists and matches type
    item = db.query(EquipmentItem).filter(EquipmentItem.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Equipment item not found")

    if item.equipment_type_id != line.equipment_type_id:
        raise HTTPException(
            status_code=400,
            detail="Item type does not match request line type"
        )

    # Assign item
    line.assigned_item_id = item_id
    db.commit()

    return {"message": "Item assigned successfully"}


# ============================================================
# Shipping Endpoints
# ============================================================

# Singleton shipping service instance
_shipping_service: ShippingService | None = None


def get_shipping_service() -> ShippingService:
    """Get or create the shipping service singleton."""
    global _shipping_service
    if _shipping_service is None:
        _shipping_service = ShippingService()
    return _shipping_service


def _build_shipping_address_from_location(location: Location) -> ShippingAddress | None:
    """Build a ShippingAddress from a Location's shipping fields."""
    # Check required fields are present
    if not all([
        location.shipping_address_line1,
        location.shipping_city,
        location.shipping_state,
        location.shipping_postal_code,
    ]):
        return None

    # Type narrowing - these are guaranteed non-None after the check above
    assert location.shipping_address_line1 is not None
    assert location.shipping_city is not None
    assert location.shipping_state is not None
    assert location.shipping_postal_code is not None

    return ShippingAddress(
        name=location.name,
        attention=location.shipping_contact_name,
        address_line1=location.shipping_address_line1,
        address_line2=location.shipping_address_line2,
        city=location.shipping_city,
        state=location.shipping_state,
        postal_code=location.shipping_postal_code,
        country=location.shipping_country,
        phone=location.shipping_phone,
        is_residential=False,
    )


@app.get("/api/requests/{request_id}/shipping-quotes", response_model=ShippingQuotesResponse)
async def get_shipping_quotes(request_id: int, db: Session = Depends(get_db)):
    """Get shipping quotes for a request based on needed_from_date."""
    # Get request with locations
    req = db.query(RequestModel).options(
        joinedload(RequestModel.requesting_location),
        joinedload(RequestModel.source_location),
        joinedload(RequestModel.lines).joinedload(RequestLine.equipment_type)
    ).filter(RequestModel.id == request_id).first()

    if not req:
        raise HTTPException(status_code=404, detail="Request not found")

    # Validate request status (only quotes for submitted/approved)
    if req.status not in [RequestStatus.SUBMITTED.value, RequestStatus.APPROVED.value]:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot get shipping quotes for request in {req.status} status"
        )

    # Build shipping addresses from locations
    origin = _build_shipping_address_from_location(req.source_location)
    if not origin:
        raise HTTPException(
            status_code=400,
            detail="Source location does not have complete shipping address"
        )

    destination = _build_shipping_address_from_location(req.requesting_location)
    if not destination:
        raise HTTPException(
            status_code=400,
            detail="Requesting location does not have complete shipping address"
        )

    # Build package dimensions from request lines
    shipping_service = get_shipping_service()
    packages: list[PackageDimensions] = []
    for line in req.lines:
        dims = shipping_service.get_equipment_dimensions(
            line.equipment_type.name,
            line.equipment_type.category
        )
        # Add package for each quantity
        for _ in range(line.quantity):
            packages.append(dims)

    if not packages:
        raise HTTPException(status_code=400, detail="Request has no equipment lines")

    # Get quotes from shipping service
    try:
        quotes = await shipping_service.get_shipping_quotes(
            origin=origin,
            destination=destination,
            packages=packages,
            needed_by=req.needed_from_date,
        )
    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to get shipping quotes: {e!s}"
        ) from e

    return ShippingQuotesResponse(
        request_id=request_id,
        needed_by_date=req.needed_from_date,
        quotes=[
            ShippingQuoteResponse(
                carrier=q.carrier,
                service_code=q.service_code,
                service_name=q.service_name,
                transit_days=q.transit_days,
                ship_by_date=q.ship_by_date,
                estimated_delivery=q.estimated_delivery,
                guaranteed=q.guaranteed,
                base_rate=q.base_rate,
                fuel_surcharge=q.fuel_surcharge,
                other_charges=q.other_charges,
                total_cost=q.total_cost,
                recommended=q.recommended,
                recommendation_reason=q.recommendation_reason,
            )
            for q in quotes
        ]
    )


@app.post("/api/requests/{request_id}/select-shipping", response_model=RequestResponse)
async def select_shipping(
    request_id: int,
    selection: SelectShippingRequest,
    db: Session = Depends(get_db)
):
    """Select a shipping option and calculate ship-by date."""
    req = db.query(RequestModel).filter(RequestModel.id == request_id).first()

    if not req:
        raise HTTPException(status_code=404, detail="Request not found")

    # Validate request status
    if req.status not in [RequestStatus.SUBMITTED.value, RequestStatus.APPROVED.value]:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot select shipping for request in {req.status} status"
        )

    # Get transit days for the selected service
    shipping_service = get_shipping_service()
    transit_days = shipping_service.get_transit_days_for_service(selection.service_code)

    # Calculate ship-by date
    ship_by = shipping_service.calculate_ship_by_date(
        req.needed_from_date,
        transit_days
    )

    # Update request with shipping info
    req.shipping_service_code = selection.service_code
    req.ship_by_date = ship_by

    db.commit()
    db.refresh(req)

    return req


@app.get("/api/requests/{request_id}/tracking", response_model=TrackingResponse)
async def get_tracking(request_id: int, db: Session = Depends(get_db)):
    """Get tracking information for a shipped request."""
    req = db.query(RequestModel).filter(RequestModel.id == request_id).first()

    if not req:
        raise HTTPException(status_code=404, detail="Request not found")

    if not req.tracking_number:
        raise HTTPException(
            status_code=400,
            detail="Request does not have a tracking number"
        )

    # Get tracking info from shipping service
    shipping_service = get_shipping_service()
    try:
        tracking = await shipping_service.track_shipment(req.tracking_number)
    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to get tracking info: {e!s}"
        ) from e

    return TrackingResponse(
        request_id=request_id,
        tracking_number=tracking.tracking_number,
        status=tracking.status.value,
        status_description=tracking.status_description,
        estimated_delivery=tracking.estimated_delivery,
        actual_delivery=tracking.actual_delivery,
        signed_by=tracking.signed_by,
        current_city=tracking.current_city,
        current_state=tracking.current_state,
        current_location_display=tracking.current_location_display,
        events=[
            TrackingEventResponse(
                timestamp=e.timestamp,
                description=e.description,
                status_code=e.status_code,
                city=e.city,
                state=e.state,
                postal_code=e.postal_code,
                country=e.country,
                location_display=e.location_display,
            )
            for e in tracking.events
        ]
    )


# ============================================================
# Availability Endpoints
# ============================================================

@app.get("/api/availability", response_model=list[AvailabilityResponse])
def check_availability(
    equipment_type_id: int,
    location_id: int | None = None,
    db: Session = Depends(get_db)
):
    """Check availability of equipment type at location(s)."""
    # Verify equipment type exists
    eq_type = db.query(EquipmentType).filter(
        EquipmentType.id == equipment_type_id
    ).first()
    if not eq_type:
        raise HTTPException(status_code=404, detail="Equipment type not found")

    # Base query for items
    query = db.query(
        EquipmentItem.location_id,
        func.count(EquipmentItem.id).label("total")
    ).filter(
        EquipmentItem.equipment_type_id == equipment_type_id,
        EquipmentItem.condition != ItemCondition.RETIRED.value,
        EquipmentItem.location_id.isnot(None)
    )

    if location_id:
        query = query.filter(EquipmentItem.location_id == location_id)

    query = query.group_by(EquipmentItem.location_id)

    results = []
    for row in query.all():
        location = db.query(Location).filter(Location.id == row.location_id).first()
        if not location:
            continue

        # Count reserved items (assigned to approved/fulfilled requests)
        reserved = db.query(func.count(RequestLine.assigned_item_id)).join(
            RequestModel
        ).join(
            EquipmentItem, RequestLine.assigned_item_id == EquipmentItem.id
        ).filter(
            EquipmentItem.location_id == row.location_id,
            EquipmentItem.equipment_type_id == equipment_type_id,
            RequestModel.status.in_([
                RequestStatus.APPROVED.value,
                RequestStatus.FULFILLED.value
            ])
        ).scalar() or 0

        results.append(AvailabilityResponse(
            equipment_type_id=equipment_type_id,
            equipment_type_name=eq_type.name,
            location_id=location.id,
            location_name=location.name,
            total_items=row.total,
            available_items=row.total - reserved,
            reserved_items=reserved
        ))

    return results


# ============================================================
# Main Entry Point
# ============================================================

def main():
    """Main entry point for the equipment API server."""
    global shutdown_token, main_event_loop

    parser = argparse.ArgumentParser(description="Equipment API Server v2")
    parser.add_argument("--port", type=int, default=8090, help="Port to run on")
    parser.add_argument("--host", type=str, default="127.0.0.1", help="Host to bind to")
    args = parser.parse_args()

    # Set up logging to /tmp/inspirehub-equipment.log for Bug Spray
    shared_setup_logging('equipment', level=logging.INFO, also_stdout=True)
    logger = get_logger(__name__)

    # Generate shutdown token
    shutdown_token = secrets.token_urlsafe(32)

    # Print READY signal for python-bridge.ts
    print(f"READY:{args.port}:{shutdown_token}", flush=True)
    logger.info(f"Equipment API starting on {args.host}:{args.port}")

    # Store event loop reference for graceful shutdown
    main_event_loop = asyncio.new_event_loop()
    asyncio.set_event_loop(main_event_loop)

    # Configure uvicorn with graceful shutdown support
    config = uvicorn.Config(
        app,
        host=args.host,
        port=args.port,
        log_level="info",
        loop="asyncio"
    )
    server = uvicorn.Server(config)

    # Run server (handles SIGTERM gracefully)
    main_event_loop.run_until_complete(server.serve())


if __name__ == "__main__":
    main()
