"""
Shipping Service for InspireHub Equipment.

Provides high-level shipping operations integrated with the Equipment module:
- Calculate ship-by dates based on needed-by dates
- Get shipping quotes with recommendations
- Create shipments with label generation
- Track shipments
- Schedule returns

This service abstracts the carrier-specific details and provides
Equipment-domain-aware shipping logic.
"""

import logging
import os
from datetime import date, timedelta
from decimal import Decimal

from .models import (
    PackageDimensions,
    PickupRequest,
    PickupResponse,
    ShipmentRequest,
    ShipmentResponse,
    ShippingAddress,
    ShippingQuote,
    TrackingInfo,
    UPSServiceCode,
)
from .ups_client import UPSClient, UPSClientError

logger = logging.getLogger(__name__)


# Default equipment shipping profiles (weight/dimensions in lbs/inches)
# These can be overridden by equipment_shipping_profiles table
DEFAULT_EQUIPMENT_PROFILES: dict[str, PackageDimensions] = {
    # AV Equipment
    "projector_standard": PackageDimensions(length=Decimal("18"), width=Decimal("14"), height=Decimal("8"), weight=Decimal("15")),
    "projector_large": PackageDimensions(length=Decimal("24"), width=Decimal("20"), height=Decimal("12"), weight=Decimal("35")),
    "mixer_24ch": PackageDimensions(length=Decimal("28"), width=Decimal("22"), height=Decimal("12"), weight=Decimal("45")),
    "mixer_16ch": PackageDimensions(length=Decimal("24"), width=Decimal("18"), height=Decimal("10"), weight=Decimal("30")),
    "speaker_powered": PackageDimensions(length=Decimal("20"), width=Decimal("14"), height=Decimal("14"), weight=Decimal("40")),
    "microphone_kit": PackageDimensions(length=Decimal("24"), width=Decimal("18"), height=Decimal("6"), weight=Decimal("12")),
    # Staging/Furniture
    "backdrop_stand": PackageDimensions(length=Decimal("60"), width=Decimal("8"), height=Decimal("8"), weight=Decimal("20")),
    "pipe_drape_kit": PackageDimensions(length=Decimal("72"), width=Decimal("10"), height=Decimal("10"), weight=Decimal("65")),
    "folding_table": PackageDimensions(length=Decimal("72"), width=Decimal("30"), height=Decimal("4"), weight=Decimal("50")),
    "folding_chair": PackageDimensions(length=Decimal("36"), width=Decimal("18"), height=Decimal("4"), weight=Decimal("12")),
    # Lighting
    "lighting_fixture": PackageDimensions(length=Decimal("24"), width=Decimal("12"), height=Decimal("12"), weight=Decimal("25")),
    "lighting_controller": PackageDimensions(length=Decimal("20"), width=Decimal("16"), height=Decimal("8"), weight=Decimal("18")),
    # Accessories
    "cable_kit": PackageDimensions(length=Decimal("18"), width=Decimal("12"), height=Decimal("6"), weight=Decimal("10")),
    "ethercon_snake": PackageDimensions(length=Decimal("24"), width=Decimal("18"), height=Decimal("8"), weight=Decimal("20")),
    "stage_head": PackageDimensions(length=Decimal("24"), width=Decimal("20"), height=Decimal("12"), weight=Decimal("35")),
    # Default for unknown
    "default": PackageDimensions(length=Decimal("24"), width=Decimal("18"), height=Decimal("12"), weight=Decimal("25")),
}


class ShippingService:
    """
    High-level shipping service for Equipment module.

    Integrates carrier APIs with Equipment business logic:
    - Calculates optimal ship-by dates
    - Recommends shipping services based on deadline and cost
    - Handles multi-package shipments for equipment with parts
    """

    def __init__(
        self,
        ups_client_id: str | None = None,
        ups_client_secret: str | None = None,
        ups_account_number: str | None = None,
        sandbox: bool = True,
    ):
        """
        Initialize shipping service.

        Credentials can be passed directly or loaded from environment:
        - UPS_CLIENT_ID
        - UPS_CLIENT_SECRET
        - UPS_ACCOUNT_NUMBER
        - UPS_SANDBOX (default: true)

        Args:
            ups_client_id: UPS OAuth client ID
            ups_client_secret: UPS OAuth client secret
            ups_account_number: UPS account number
            sandbox: Use sandbox environment
        """
        self.ups_client_id = ups_client_id or os.getenv("UPS_CLIENT_ID", "")
        self.ups_client_secret = ups_client_secret or os.getenv("UPS_CLIENT_SECRET", "")
        self.ups_account_number = ups_account_number or os.getenv("UPS_ACCOUNT_NUMBER", "")
        self.sandbox = sandbox if sandbox is not None else os.getenv("UPS_SANDBOX", "true").lower() == "true"

        self._ups_client: UPSClient | None = None

    @property
    def is_configured(self) -> bool:
        """Check if UPS credentials are configured."""
        return bool(self.ups_client_id and self.ups_client_secret and self.ups_account_number)

    def _get_ups_client(self) -> UPSClient:
        """Get or create UPS client."""
        if not self.is_configured:
            raise ShippingServiceError("UPS credentials not configured")

        # Type narrowing: is_configured guarantees these are not None
        assert self.ups_client_id is not None
        assert self.ups_client_secret is not None
        assert self.ups_account_number is not None

        if self._ups_client is None:
            self._ups_client = UPSClient(
                client_id=self.ups_client_id,
                client_secret=self.ups_client_secret,
                account_number=self.ups_account_number,
                sandbox=self.sandbox,
            )
        return self._ups_client

    async def close(self) -> None:
        """Close underlying clients."""
        if self._ups_client:
            await self._ups_client.close()

    # =========================================================================
    # Demo Mode (when UPS credentials not configured)
    # =========================================================================

    def _get_demo_quotes(self, needed_by: date, ship_date: date) -> list[ShippingQuote]:
        """Return mock shipping quotes for demo/testing without UPS credentials."""
        from datetime import timedelta

        quotes = [
            ShippingQuote(
                service_code="03",
                service_name="UPS Ground",
                base_rate=Decimal("19.99"),
                fuel_surcharge=Decimal("3.00"),
                other_charges=Decimal("2.00"),
                total_cost=Decimal("24.99"),
                transit_days=5,
                estimated_delivery=ship_date + timedelta(days=5),
                guaranteed=False,
                ship_by_date=self.calculate_ship_by_date(needed_by, 5),
            ),
            ShippingQuote(
                service_code="02",
                service_name="UPS 2nd Day Air",
                base_rate=Decimal("39.99"),
                fuel_surcharge=Decimal("6.00"),
                other_charges=Decimal("4.00"),
                total_cost=Decimal("49.99"),
                transit_days=2,
                estimated_delivery=ship_date + timedelta(days=2),
                guaranteed=True,
                ship_by_date=self.calculate_ship_by_date(needed_by, 2),
            ),
            ShippingQuote(
                service_code="01",
                service_name="UPS Next Day Air",
                base_rate=Decimal("69.99"),
                fuel_surcharge=Decimal("12.00"),
                other_charges=Decimal("8.00"),
                total_cost=Decimal("89.99"),
                transit_days=1,
                estimated_delivery=ship_date + timedelta(days=1),
                guaranteed=True,
                ship_by_date=self.calculate_ship_by_date(needed_by, 1),
            ),
        ]

        # Mark recommendations based on deadline
        meets_deadline = [q for q in quotes if q.estimated_delivery <= needed_by]
        misses_deadline = [q for q in quotes if q.estimated_delivery > needed_by]

        meets_deadline.sort(key=lambda q: q.total_cost)
        misses_deadline.sort(key=lambda q: q.total_cost)

        if meets_deadline:
            meets_deadline[0].recommended = True
            meets_deadline[0].recommendation_reason = "Meets deadline at lowest cost"

        for quote in misses_deadline:
            days_late = (quote.estimated_delivery - needed_by).days
            quote.recommendation_reason = f"Arrives {days_late} days late"

        return meets_deadline + misses_deadline

    # =========================================================================
    # Ship-By Date Calculation
    # =========================================================================

    def calculate_ship_by_date(
        self,
        needed_by: date,
        transit_days: int,
        buffer_days: int = 1,
    ) -> date:
        """
        Calculate when a package must ship to arrive by needed_by date.

        Args:
            needed_by: Date equipment is needed
            transit_days: Carrier transit time in business days
            buffer_days: Safety buffer (default 1 day)

        Returns:
            Last date to ship for on-time delivery
        """
        # Work backwards from needed_by date
        ship_by = needed_by

        # Subtract transit days (business days)
        days_to_subtract = transit_days + buffer_days
        while days_to_subtract > 0:
            ship_by -= timedelta(days=1)
            # Skip weekends (UPS doesn't ship Sat/Sun for most services)
            if ship_by.weekday() < 5:  # Monday = 0, Friday = 4
                days_to_subtract -= 1

        return ship_by

    def is_deadline_achievable(
        self,
        needed_by: date,
        ship_date: date,
        transit_days: int,
    ) -> bool:
        """
        Check if shipping on ship_date can meet the needed_by deadline.

        Args:
            needed_by: Date equipment is needed
            ship_date: Proposed ship date
            transit_days: Transit time in business days

        Returns:
            True if deadline is achievable
        """
        required_ship_by = self.calculate_ship_by_date(needed_by, transit_days, buffer_days=0)
        return ship_date <= required_ship_by

    def get_transit_days_for_service(self, service_code: str) -> int:
        """
        Get estimated transit days for a UPS service code.

        This provides default transit times when we don't have origin/destination
        specific time-in-transit data.

        Args:
            service_code: UPS service code (e.g., "03" for Ground)

        Returns:
            Estimated transit days
        """
        # Default transit times by service
        transit_times = {
            UPSServiceCode.NEXT_DAY_AIR_EARLY.value: 1,  # "14"
            UPSServiceCode.NEXT_DAY_AIR.value: 1,  # "01"
            UPSServiceCode.NEXT_DAY_AIR_SAVER.value: 1,  # "13"
            UPSServiceCode.SECOND_DAY_AIR_AM.value: 2,  # "59"
            UPSServiceCode.SECOND_DAY_AIR.value: 2,  # "02"
            UPSServiceCode.THREE_DAY_SELECT.value: 3,  # "12"
            UPSServiceCode.GROUND.value: 5,  # "03" - conservative estimate
        }
        return transit_times.get(service_code, 5)  # Default to 5 days if unknown

    # =========================================================================
    # Package Dimensions
    # =========================================================================

    def get_equipment_dimensions(
        self,
        equipment_type_name: str,
        category: str | None = None,
    ) -> PackageDimensions:
        """
        Get shipping dimensions for an equipment type.

        First tries to match by equipment name, then by category,
        finally falls back to default.

        Args:
            equipment_type_name: Name of the equipment type
            category: Equipment category (AV Equipment, Furniture, etc.)

        Returns:
            PackageDimensions for the equipment
        """
        # Normalize name for lookup
        name_key = equipment_type_name.lower().replace(" ", "_").replace("-", "_")

        # Direct name match
        for key, dims in DEFAULT_EQUIPMENT_PROFILES.items():
            if key in name_key or name_key in key:
                return dims

        # Category-based defaults
        category_defaults = {
            "av equipment": "projector_standard",
            "furniture": "folding_table",
            "staging": "pipe_drape_kit",
            "lighting": "lighting_fixture",
            "accessories": "cable_kit",
        }

        if category:
            category_key = category.lower()
            if category_key in category_defaults:
                profile_key = category_defaults[category_key]
                return DEFAULT_EQUIPMENT_PROFILES[profile_key]

        return DEFAULT_EQUIPMENT_PROFILES["default"]

    # =========================================================================
    # Shipping Quotes
    # =========================================================================

    async def get_shipping_quotes(
        self,
        origin: ShippingAddress,
        destination: ShippingAddress,
        packages: list[PackageDimensions],
        needed_by: date,
        ship_date: date | None = None,
    ) -> list[ShippingQuote]:
        """
        Get shipping quotes with recommendations based on deadline.

        Returns quotes for all available services, sorted by recommendation:
        1. Services that meet deadline, sorted by cost
        2. Services that don't meet deadline, marked appropriately

        Args:
            origin: Ship from address
            destination: Ship to address
            packages: List of package dimensions
            needed_by: Date equipment is needed
            ship_date: Proposed ship date (default: today)

        Returns:
            List of ShippingQuote with recommendations
        """
        ship_date = ship_date or date.today()

        # Demo mode: return mock quotes when credentials not configured
        if not self.is_configured:
            return self._get_demo_quotes(needed_by, ship_date)

        ups_client = self._get_ups_client()

        try:
            # Get rates with transit times
            quotes = await ups_client.get_rates(origin, destination, packages)

            # Also get time in transit for more accurate delivery dates
            transit_info = await ups_client.get_time_in_transit(
                origin, destination, ship_date, packages
            )

            # Merge transit info into quotes
            transit_by_service = {t.service_code: t for t in transit_info}
            for quote in quotes:
                if quote.service_code in transit_by_service:
                    transit = transit_by_service[quote.service_code]
                    quote.transit_days = transit.transit_days
                    quote.estimated_delivery = transit.estimated_delivery
                    quote.ship_by_date = self.calculate_ship_by_date(
                        needed_by, transit.transit_days
                    )

            # Determine recommendations
            meets_deadline = []
            misses_deadline = []

            for quote in quotes:
                if quote.estimated_delivery <= needed_by:
                    meets_deadline.append(quote)
                else:
                    misses_deadline.append(quote)

            # Sort by cost within each group
            meets_deadline.sort(key=lambda q: q.total_cost)
            misses_deadline.sort(key=lambda q: q.total_cost)

            # Mark recommendations
            if meets_deadline:
                # Cheapest that meets deadline is recommended
                meets_deadline[0].recommended = True
                meets_deadline[0].recommendation_reason = "Meets deadline at lowest cost"

                # Check if there's a guaranteed option worth mentioning
                guaranteed = [q for q in meets_deadline if q.guaranteed and not q.recommended]
                if guaranteed and guaranteed[0].total_cost < meets_deadline[0].total_cost * Decimal("1.5"):
                    guaranteed[0].recommendation_reason = "Guaranteed delivery for slight premium"

            # Add warning to quotes that miss deadline
            for quote in misses_deadline:
                quote.recommendation_reason = f"Arrives {(quote.estimated_delivery - needed_by).days} days late"

            return meets_deadline + misses_deadline

        except UPSClientError as e:
            logger.error(f"UPS API error getting quotes: {e}")
            raise ShippingServiceError(f"Failed to get shipping quotes: {e}") from e

    async def get_quote_for_equipment_request(
        self,
        origin_location: dict,  # Location dict from DB
        destination_location: dict,
        equipment_items: list[dict],  # List of {equipment_type, quantity}
        needed_by: date,
    ) -> list[ShippingQuote]:
        """
        Get shipping quotes for an equipment request.

        Convenience method that converts Equipment module entities to shipping addresses
        and calculates package dimensions.

        Args:
            origin_location: Origin location dict with address fields
            destination_location: Destination location dict
            equipment_items: List of equipment type/quantity dicts
            needed_by: Date equipment is needed

        Returns:
            List of shipping quotes
        """
        # Convert locations to shipping addresses
        origin = ShippingAddress(
            name=origin_location.get("name", "Inspire Solutions"),
            attention=origin_location.get("shipping_attention"),
            address_line1=origin_location.get("shipping_address_line1") or origin_location.get("address", ""),
            address_line2=origin_location.get("shipping_address_line2"),
            city=origin_location.get("shipping_city") or origin_location.get("city", ""),
            state=origin_location.get("shipping_state") or origin_location.get("state", ""),
            postal_code=origin_location.get("shipping_postal_code") or origin_location.get("postal_code", ""),
            country=origin_location.get("shipping_country", "US"),
            phone=origin_location.get("shipping_phone"),
            is_residential=origin_location.get("is_residential", False),
        )

        destination = ShippingAddress(
            name=destination_location.get("name", ""),
            attention=destination_location.get("shipping_attention"),
            address_line1=destination_location.get("shipping_address_line1") or destination_location.get("address", ""),
            address_line2=destination_location.get("shipping_address_line2"),
            city=destination_location.get("shipping_city") or destination_location.get("city", ""),
            state=destination_location.get("shipping_state") or destination_location.get("state", ""),
            postal_code=destination_location.get("shipping_postal_code") or destination_location.get("postal_code", ""),
            country=destination_location.get("shipping_country", "US"),
            phone=destination_location.get("shipping_phone"),
            is_residential=destination_location.get("is_residential", False),
        )

        # Calculate packages from equipment items
        packages = []
        for item in equipment_items:
            eq_type = item.get("equipment_type", {})
            quantity = item.get("quantity", 1)

            dims = self.get_equipment_dimensions(
                eq_type.get("name", ""),
                eq_type.get("category"),
            )

            # Add one package per item (simplification - could combine small items)
            for _ in range(quantity):
                packages.append(dims)

        return await self.get_shipping_quotes(origin, destination, packages, needed_by)

    # =========================================================================
    # Shipment Creation
    # =========================================================================

    async def create_shipment(
        self,
        origin: ShippingAddress,
        destination: ShippingAddress,
        packages: list[PackageDimensions],
        service_code: str,
        reference: str | None = None,
        description: str | None = None,
    ) -> ShipmentResponse:
        """
        Create a shipment and generate label.

        Args:
            origin: Ship from address
            destination: Ship to address
            packages: Package dimensions
            service_code: UPS service code
            reference: Reference number (e.g., request ID)
            description: Package description

        Returns:
            ShipmentResponse with tracking number and label
        """
        ups_client = self._get_ups_client()

        request = ShipmentRequest(
            ship_from=origin,
            ship_to=destination,
            packages=packages,
            service_code=service_code,
            reference_number=reference,
            description=description or "Equipment Shipment - Inspire Solutions",
        )

        try:
            return await ups_client.create_shipment(request)
        except UPSClientError as e:
            logger.error(f"UPS API error creating shipment: {e}")
            raise ShippingServiceError(f"Failed to create shipment: {e}") from e

    # =========================================================================
    # Tracking
    # =========================================================================

    async def track_shipment(self, tracking_number: str) -> TrackingInfo:
        """
        Get current tracking status.

        Args:
            tracking_number: UPS tracking number

        Returns:
            TrackingInfo with status and events
        """
        ups_client = self._get_ups_client()

        try:
            return await ups_client.track_shipment(tracking_number)
        except UPSClientError as e:
            logger.error(f"UPS API error tracking shipment: {e}")
            raise ShippingServiceError(f"Failed to track shipment: {e}") from e

    # =========================================================================
    # Pickup Scheduling
    # =========================================================================

    async def schedule_pickup(
        self,
        location: ShippingAddress,
        pickup_date: date,
        ready_time: str,
        close_time: str,
        package_count: int,
        total_weight: Decimal,
        contact_name: str,
        contact_phone: str,
        service_code: str = UPSServiceCode.GROUND.value,
        special_instructions: str | None = None,
    ) -> PickupResponse:
        """
        Schedule a package pickup.

        Args:
            location: Pickup location
            pickup_date: Date for pickup
            ready_time: Time packages ready (HH:MM)
            close_time: Location closes (HH:MM)
            package_count: Number of packages
            total_weight: Total weight in pounds
            contact_name: Contact person name
            contact_phone: Contact phone number
            service_code: UPS service code
            special_instructions: Optional pickup instructions

        Returns:
            PickupResponse with confirmation number
        """
        ups_client = self._get_ups_client()

        request = PickupRequest(
            location=location,
            pickup_date=pickup_date,
            ready_time=ready_time,
            close_time=close_time,
            package_count=package_count,
            total_weight=total_weight,
            contact_name=contact_name,
            contact_phone=contact_phone,
            service_code=service_code,
            special_instructions=special_instructions,
        )

        try:
            return await ups_client.schedule_pickup(request)
        except UPSClientError as e:
            logger.error(f"UPS API error scheduling pickup: {e}")
            raise ShippingServiceError(f"Failed to schedule pickup: {e}") from e


class ShippingServiceError(Exception):
    """Shipping service error."""

    pass
