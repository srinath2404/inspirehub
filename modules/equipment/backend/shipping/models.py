"""
Data models for shipping integration.

These are Pydantic models for the shipping service layer,
separate from SQLAlchemy ORM models.
"""

from datetime import date, datetime
from decimal import Decimal
from enum import Enum

from pydantic import BaseModel, Field


class ShipmentDirection(str, Enum):
    """Direction of shipment relative to warehouse."""

    OUTBOUND = "outbound"  # Warehouse/hotel -> destination
    RETURN = "return"  # Hotel -> warehouse


class ShipmentStatus(str, Enum):
    """Shipment lifecycle status."""

    PENDING = "Pending"  # Quote selected, not yet shipped
    LABEL_CREATED = "Label Created"  # Label generated
    SHIPPED = "Shipped"  # Handed to carrier
    IN_TRANSIT = "In Transit"  # Moving through network
    OUT_FOR_DELIVERY = "Out for Delivery"
    DELIVERED = "Delivered"
    EXCEPTION = "Exception"  # Delivery issue
    RETURN_TO_SENDER = "Return to Sender"  # UPS delivery failure, returned to shipper


class UPSServiceCode(str, Enum):
    """UPS service codes for domestic US shipments."""

    NEXT_DAY_AIR_EARLY = "14"  # Next Day Air Early (morning)
    NEXT_DAY_AIR = "01"  # Next Day Air
    NEXT_DAY_AIR_SAVER = "13"  # Next Day Air Saver (afternoon)
    SECOND_DAY_AIR_AM = "59"  # 2nd Day Air A.M.
    SECOND_DAY_AIR = "02"  # 2nd Day Air
    THREE_DAY_SELECT = "12"  # 3 Day Select
    GROUND = "03"  # Ground

    @property
    def display_name(self) -> str:
        """Human-readable service name."""
        names = {
            "14": "UPS Next Day Air Early",
            "01": "UPS Next Day Air",
            "13": "UPS Next Day Air Saver",
            "59": "UPS 2nd Day Air A.M.",
            "02": "UPS 2nd Day Air",
            "12": "UPS 3 Day Select",
            "03": "UPS Ground",
        }
        return names.get(self.value, f"UPS Service {self.value}")

    @property
    def is_guaranteed(self) -> bool:
        """Whether this service has a delivery guarantee."""
        # Ground is not guaranteed, air services are
        return self.value != "03"


class PackageDimensions(BaseModel):
    """Package physical dimensions."""

    length: Decimal = Field(..., description="Length in inches")
    width: Decimal = Field(..., description="Width in inches")
    height: Decimal = Field(..., description="Height in inches")
    weight: Decimal = Field(..., description="Weight in pounds")

    @property
    def dimensional_weight(self) -> Decimal:
        """Calculate dimensional weight (L x W x H / 139 for UPS)."""
        return (self.length * self.width * self.height) / Decimal("139")

    @property
    def billable_weight(self) -> Decimal:
        """The greater of actual weight or dimensional weight."""
        return max(self.weight, self.dimensional_weight)


class ShippingAddress(BaseModel):
    """Shipping address with contact info."""

    name: str = Field(..., description="Company or recipient name")
    attention: str | None = Field(None, description="Attention/contact name")
    address_line1: str
    address_line2: str | None = None
    city: str
    state: str = Field(..., description="2-letter state code")
    postal_code: str
    country: str = Field(default="US", description="2-letter country code")
    phone: str | None = None
    is_residential: bool = False


class ShippingQuote(BaseModel):
    """A shipping rate quote from carrier."""

    carrier: str = "UPS"
    service_code: str
    service_name: str

    # Transit info
    transit_days: int
    ship_by_date: date
    estimated_delivery: date
    guaranteed: bool = False

    # Cost breakdown
    base_rate: Decimal
    fuel_surcharge: Decimal = Decimal("0")
    other_charges: Decimal = Decimal("0")
    total_cost: Decimal

    # Recommendation
    recommended: bool = False
    recommendation_reason: str | None = None

    # Validity
    quoted_at: datetime = Field(default_factory=datetime.utcnow)
    valid_until: datetime | None = None


class ShipmentRequest(BaseModel):
    """Request to create a shipment."""

    # Addresses
    ship_from: ShippingAddress
    ship_to: ShippingAddress

    # Service
    service_code: str = UPSServiceCode.GROUND.value

    # Package(s)
    packages: list[PackageDimensions]

    # Reference
    reference_number: str | None = None  # e.g., request ID
    description: str | None = None

    # Options
    ship_date: date | None = None
    saturday_delivery: bool = False
    signature_required: bool = False

    # Billing
    shipper_account: str | None = None  # If different from default


class ShipmentResponse(BaseModel):
    """Response from creating a shipment."""

    shipment_id: str  # UPS shipment identification number
    tracking_number: str
    service_code: str
    service_name: str

    # Dates
    ship_date: date
    estimated_delivery: date

    # Cost
    total_cost: Decimal

    # Label
    label_format: str  # 'PNG', 'PDF', 'ZPL'
    label_data: str  # Base64 encoded


class TrackingEvent(BaseModel):
    """A single tracking event/milestone."""

    timestamp: datetime
    description: str
    status_code: str | None = None

    # Location
    city: str | None = None
    state: str | None = None
    postal_code: str | None = None
    country: str | None = None

    @property
    def location_display(self) -> str:
        """Formatted location string."""
        parts = [p for p in [self.city, self.state] if p]
        return ", ".join(parts) if parts else "Unknown"


class TrackingInfo(BaseModel):
    """Current tracking status for a shipment."""

    tracking_number: str
    status: ShipmentStatus
    status_description: str

    # Delivery info
    estimated_delivery: datetime | None = None
    actual_delivery: datetime | None = None
    signed_by: str | None = None

    # Current location
    current_city: str | None = None
    current_state: str | None = None

    # Event history (most recent first)
    events: list[TrackingEvent] = []

    @property
    def current_location_display(self) -> str:
        """Formatted current location."""
        parts = [p for p in [self.current_city, self.current_state] if p]
        return ", ".join(parts) if parts else "Unknown"


class AddressValidationResult(BaseModel):
    """Result from address validation."""

    is_valid: bool
    is_residential: bool | None = None

    # Original input
    input_address: ShippingAddress

    # Validated/corrected address (if valid)
    validated_address: ShippingAddress | None = None

    # Candidates if ambiguous
    candidates: list[ShippingAddress] = []

    # Messages
    messages: list[str] = []


class PickupRequest(BaseModel):
    """Request to schedule a carrier pickup."""

    location: ShippingAddress
    pickup_date: date
    ready_time: str = Field(..., description="Time packages ready (HH:MM)")
    close_time: str = Field(..., description="Location closes (HH:MM)")

    # Packages
    package_count: int
    total_weight: Decimal

    # Service
    service_code: str = UPSServiceCode.GROUND.value

    # Contact
    contact_name: str
    contact_phone: str

    # Notes
    special_instructions: str | None = None


class PickupResponse(BaseModel):
    """Response from scheduling a pickup."""

    pickup_confirmation_number: str
    pickup_date: date
    ready_time: str
    close_time: str

    # Charge info
    charge_amount: Decimal | None = None
