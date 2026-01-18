"""
Shipping integration module for InspireHub Equipment.

Provides UPS API integration for:
- Time in Transit calculations
- Rating/quotes
- Shipment creation and label generation
- Tracking
- Pickup scheduling
"""

from .models import (
    PackageDimensions,
    ShipmentRequest,
    ShipmentResponse,
    ShippingAddress,
    ShippingQuote,
    TrackingEvent,
    TrackingInfo,
)
from .shipping_service import ShippingService
from .ups_client import UPSClient

__all__ = [
    "UPSClient",
    "ShippingService",
    "ShippingQuote",
    "ShipmentRequest",
    "ShipmentResponse",
    "TrackingInfo",
    "TrackingEvent",
    "PackageDimensions",
    "ShippingAddress",
]
