#!/usr/bin/env python3
"""
Demo script for UPS shipping integration.

This script demonstrates the shipping service capabilities without
making actual API calls (uses mock data when credentials not configured).

Usage:
    python -m shipping.demo

With real UPS credentials:
    UPS_CLIENT_ID=xxx UPS_CLIENT_SECRET=xxx UPS_ACCOUNT_NUMBER=xxx python -m shipping.demo
"""

import asyncio
from datetime import date, timedelta
from decimal import Decimal

from .config import TEST_HOTEL_ADDRESSES, WAREHOUSE_ADDRESS, get_shipping_config
from .models import PackageDimensions, ShippingAddress, ShippingQuote
from .shipping_service import ShippingService


def print_header(title: str) -> None:
    """Print a section header."""
    print(f"\n{'=' * 60}")
    print(f" {title}")
    print("=" * 60)


def print_quote(quote: ShippingQuote, index: int) -> None:
    """Print a shipping quote."""
    rec = " [RECOMMENDED]" if quote.recommended else ""
    print(f"\n  {index}. {quote.service_name}{rec}")
    print(f"     Transit: {quote.transit_days} days")
    print(f"     Estimated Delivery: {quote.estimated_delivery}")
    print(f"     Ship By: {quote.ship_by_date}")
    print(f"     Cost: ${quote.total_cost:.2f}")
    if quote.guaranteed:
        print("     Delivery Guaranteed")
    if quote.recommendation_reason:
        print(f"     Note: {quote.recommendation_reason}")


async def demo_ship_by_calculation() -> None:
    """Demo ship-by date calculations."""
    print_header("Ship-By Date Calculation")

    service = ShippingService()

    # Scenario: Need equipment by January 25
    needed_by = date(2025, 1, 25)

    print(f"\nScenario: Equipment needed by {needed_by}")
    print("\nShip-by dates for different services:")

    services = [
        ("UPS Ground", 5),
        ("UPS 3 Day Select", 3),
        ("UPS 2nd Day Air", 2),
        ("UPS Next Day Air", 1),
    ]

    for service_name, transit_days in services:
        ship_by = service.calculate_ship_by_date(needed_by, transit_days)
        print(f"  {service_name} ({transit_days} days): Ship by {ship_by}")


async def demo_equipment_dimensions() -> None:
    """Demo equipment dimension lookup."""
    print_header("Equipment Shipping Dimensions")

    service = ShippingService()

    equipment = [
        ("Allen & Heath 24 Channel Mixer", "AV Equipment"),
        ("Ethercon Snake", "Accessories"),
        ("Stage Head", "Accessories"),
        ("QSC Powered Speaker", "AV Equipment"),
        ("Pipe and Drape Kit", "Staging"),
        ("Unknown Widget", None),  # Will use default
    ]

    print("\nEquipment shipping profiles:")
    for name, category in equipment:
        dims = service.get_equipment_dimensions(name, category)
        print(f"\n  {name}")
        print(f"    Dimensions: {dims.length}L x {dims.width}W x {dims.height}H inches")
        print(f"    Weight: {dims.weight} lbs")
        print(f"    Billable Weight: {dims.billable_weight:.1f} lbs")


async def demo_mock_quotes() -> None:
    """Demo shipping quotes with mock data."""
    print_header("Shipping Quotes (Mock Data)")

    # Create mock quotes for demo
    needed_by = date.today() + timedelta(days=7)

    print("\nRoute: Dallas Warehouse -> Austin Grand Hotel")
    print("Equipment: Allen & Heath 24ch Mixer + Accessories")
    print(f"Needed by: {needed_by}")

    # Mock quotes that would come from UPS API
    mock_quotes = [
        ShippingQuote(
            service_code="03",
            service_name="UPS Ground",
            transit_days=2,
            ship_by_date=needed_by - timedelta(days=3),
            estimated_delivery=needed_by - timedelta(days=1),
            guaranteed=False,
            base_rate=Decimal("38.50"),
            fuel_surcharge=Decimal("5.20"),
            total_cost=Decimal("43.70"),
            recommended=True,
            recommendation_reason="Meets deadline at lowest cost",
        ),
        ShippingQuote(
            service_code="12",
            service_name="UPS 3 Day Select",
            transit_days=3,
            ship_by_date=needed_by - timedelta(days=4),
            estimated_delivery=needed_by,
            guaranteed=True,
            base_rate=Decimal("48.00"),
            fuel_surcharge=Decimal("6.50"),
            total_cost=Decimal("54.50"),
            recommendation_reason="Guaranteed delivery for slight premium",
        ),
        ShippingQuote(
            service_code="02",
            service_name="UPS 2nd Day Air",
            transit_days=2,
            ship_by_date=needed_by - timedelta(days=3),
            estimated_delivery=needed_by - timedelta(days=1),
            guaranteed=True,
            base_rate=Decimal("72.00"),
            fuel_surcharge=Decimal("9.80"),
            total_cost=Decimal("81.80"),
        ),
        ShippingQuote(
            service_code="01",
            service_name="UPS Next Day Air",
            transit_days=1,
            ship_by_date=needed_by - timedelta(days=2),
            estimated_delivery=needed_by - timedelta(days=1),
            guaranteed=True,
            base_rate=Decimal("125.00"),
            fuel_surcharge=Decimal("17.00"),
            total_cost=Decimal("142.00"),
        ),
    ]

    print("\nAvailable shipping options:")
    for i, quote in enumerate(mock_quotes, 1):
        print_quote(quote, i)


async def demo_request_flow() -> None:
    """Demo the full equipment request shipping flow."""
    print_header("Equipment Request Shipping Flow")

    print("""
    WORKFLOW: Hotel requests equipment with shipping integration

    1. HOTEL: Creates request for Allen & Heath 24ch Mixer
       - Needed by: January 25, 2025
       - Auto-includes: Ethercon Snake, Stage Head (default parts)

    2. SYSTEM: Auto-calculates shipping quotes
       - Fetches UPS rates for all services
       - Calculates ship-by dates
       - Recommends cheapest option that meets deadline

    3. WAREHOUSE: Reviews request in Approval Queue
       - Sees "Ship By: Jan 22" deadline
       - Sees recommended: UPS Ground ($43.70)
       - Approves request, selects shipping method

    4. SYSTEM: Creates UPS shipment
       - Generates shipping label (PDF/PNG)
       - Gets tracking number: 1Z999AA10123456784

    5. WAREHOUSE: Ships equipment
       - Prints label
       - Scans package (marks as shipped)

    6. HOTEL: Tracks shipment in "My Requests"
       - Real-time status updates
       - "In transit - Memphis, TN"
       - "Out for delivery"
       - "Delivered"

    7. RETURN (if temporary loan):
       - System generates return label before needed_until_date
       - Hotel prints label, ships back
       - Warehouse receives, marks returned
    """)


async def demo_live_api() -> None:
    """Demo with live UPS API (if credentials configured)."""
    print_header("Live UPS API Demo")

    config = get_shipping_config()

    if not config.is_configured:
        print("\n  UPS credentials not configured.")
        print("  Set these environment variables to test live API:")
        print("    - UPS_CLIENT_ID")
        print("    - UPS_CLIENT_SECRET")
        print("    - UPS_ACCOUNT_NUMBER")
        print("\n  Using mock data instead.")
        return

    print(f"\n  Environment: {'Sandbox' if config.ups_sandbox else 'PRODUCTION'}")
    print("  Credentials: Configured")

    service = ShippingService()

    # Test addresses
    origin = ShippingAddress(**WAREHOUSE_ADDRESS)
    destination = ShippingAddress(**TEST_HOTEL_ADDRESSES["0101"])

    # Test package
    packages = [
        PackageDimensions(
            length=Decimal("28"),
            width=Decimal("22"),
            height=Decimal("12"),
            weight=Decimal("45"),
        )
    ]

    needed_by = date.today() + timedelta(days=7)

    print(f"\n  Route: {origin.city}, {origin.state} -> {destination.city}, {destination.state}")
    print(f"  Needed by: {needed_by}")

    try:
        print("\n  Fetching quotes from UPS API...")
        quotes = await service.get_shipping_quotes(
            origin=origin,
            destination=destination,
            packages=packages,
            needed_by=needed_by,
        )

        print(f"\n  Received {len(quotes)} quotes:")
        for i, quote in enumerate(quotes, 1):
            print_quote(quote, i)

    except Exception as e:
        print(f"\n  API Error: {e}")
        print("  This is expected in sandbox without valid test credentials.")

    finally:
        await service.close()


async def main() -> None:
    """Run all demos."""
    print("\n" + "=" * 60)
    print(" InspireHub Equipment - UPS Shipping Integration Demo")
    print("=" * 60)

    await demo_ship_by_calculation()
    await demo_equipment_dimensions()
    await demo_mock_quotes()
    await demo_request_flow()
    await demo_live_api()

    print("\n" + "=" * 60)
    print(" Demo Complete")
    print("=" * 60 + "\n")


if __name__ == "__main__":
    asyncio.run(main())
