"""
Shipping configuration and environment setup.

Environment variables:
    UPS_CLIENT_ID - OAuth client ID from UPS Developer Portal
    UPS_CLIENT_SECRET - OAuth client secret
    UPS_ACCOUNT_NUMBER - UPS account number for billing
    UPS_SANDBOX - Use sandbox environment (default: true)

Test tracking numbers for sandbox:
    1ZCIETST0111111114 - Generates multiple tracking events
    1ZCIETST0422222228 - Generates multiple tracking events
    1ZCIETST0111111116 - Generates multiple tracking events
"""

import os
from dataclasses import dataclass
from typing import TypedDict


class AddressDict(TypedDict, total=False):
    """Type for address dictionary used in config."""

    name: str
    attention: str | None
    address_line1: str
    address_line2: str | None
    city: str
    state: str
    postal_code: str
    country: str
    phone: str | None
    is_residential: bool


@dataclass
class ShippingConfig:
    """Shipping configuration loaded from environment."""

    # UPS API credentials
    ups_client_id: str
    ups_client_secret: str
    ups_account_number: str
    ups_sandbox: bool

    # Default shipper info
    shipper_name: str = "Inspire Solutions"
    shipper_phone: str = ""

    # Feature flags
    auto_quote_on_request: bool = True  # Auto-fetch quotes when request created
    auto_track_updates: bool = True  # Background tracking updates
    require_address_validation: bool = False  # Require validated addresses

    @classmethod
    def from_env(cls) -> "ShippingConfig":
        """Load configuration from environment variables."""
        return cls(
            ups_client_id=os.getenv("UPS_CLIENT_ID", ""),
            ups_client_secret=os.getenv("UPS_CLIENT_SECRET", ""),
            ups_account_number=os.getenv("UPS_ACCOUNT_NUMBER", ""),
            ups_sandbox=os.getenv("UPS_SANDBOX", "true").lower() == "true",
            shipper_name=os.getenv("UPS_SHIPPER_NAME", "Inspire Solutions"),
            shipper_phone=os.getenv("UPS_SHIPPER_PHONE", ""),
            auto_quote_on_request=os.getenv("SHIPPING_AUTO_QUOTE", "true").lower() == "true",
            auto_track_updates=os.getenv("SHIPPING_AUTO_TRACK", "true").lower() == "true",
            require_address_validation=os.getenv("SHIPPING_REQUIRE_VALIDATION", "false").lower() == "true",
        )

    @property
    def is_configured(self) -> bool:
        """Check if UPS credentials are configured."""
        return bool(self.ups_client_id and self.ups_client_secret and self.ups_account_number)

    def validate(self) -> list[str]:
        """Validate configuration, return list of errors."""
        errors = []
        if not self.ups_client_id:
            errors.append("UPS_CLIENT_ID is not set")
        if not self.ups_client_secret:
            errors.append("UPS_CLIENT_SECRET is not set")
        if not self.ups_account_number:
            errors.append("UPS_ACCOUNT_NUMBER is not set")
        return errors


# Singleton config instance
_config: ShippingConfig | None = None


def get_shipping_config() -> ShippingConfig:
    """Get shipping configuration (singleton)."""
    global _config
    if _config is None:
        _config = ShippingConfig.from_env()
    return _config


def reset_shipping_config() -> None:
    """Reset config singleton (for testing)."""
    global _config
    _config = None


# Warehouse address (default ship-from for outbound)
WAREHOUSE_ADDRESS: AddressDict = {
    "name": "Inspire Solutions - Warehouse",
    "address_line1": "1234 Logistics Way",
    "address_line2": "Suite 100",
    "city": "Dallas",
    "state": "TX",
    "postal_code": "75201",
    "country": "US",
    "phone": "214-555-0100",
    "is_residential": False,
}

# Test hotel addresses for development
TEST_HOTEL_ADDRESSES: dict[str, AddressDict] = {
    "0101": {
        "name": "Austin Grand Hotel",
        "address_line1": "100 Congress Avenue",
        "city": "Austin",
        "state": "TX",
        "postal_code": "78701",
        "country": "US",
        "phone": "512-555-0101",
        "is_residential": False,
    },
    "0201": {
        "name": "Houston Downtown Hotel",
        "address_line1": "1000 Main Street",
        "city": "Houston",
        "state": "TX",
        "postal_code": "77002",
        "country": "US",
        "phone": "713-555-0201",
        "is_residential": False,
    },
    "0301": {
        "name": "Phoenix Resort & Spa",
        "address_line1": "5000 E Camelback Road",
        "city": "Phoenix",
        "state": "AZ",
        "postal_code": "85018",
        "country": "US",
        "phone": "602-555-0301",
        "is_residential": False,
    },
}
