"""
UPS REST API Client.

Handles OAuth authentication and provides methods for:
- Time in Transit
- Rating
- Shipping (label creation)
- Tracking
- Pickup
- Address Validation

Reference: https://developer.ups.com/api/reference
"""

import base64
import logging
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any

import httpx

from .models import (
    AddressValidationResult,
    PackageDimensions,
    PickupRequest,
    PickupResponse,
    ShipmentRequest,
    ShipmentResponse,
    ShipmentStatus,
    ShippingAddress,
    ShippingQuote,
    TrackingEvent,
    TrackingInfo,
    UPSServiceCode,
)

logger = logging.getLogger(__name__)


class UPSClientError(Exception):
    """Base exception for UPS API errors."""

    def __init__(self, message: str, code: str | None = None, details: dict | None = None):
        super().__init__(message)
        self.code = code
        self.details = details or {}


class UPSAuthError(UPSClientError):
    """Authentication/authorization error."""

    pass


class UPSRateLimitError(UPSClientError):
    """Rate limit exceeded."""

    pass


class UPSClient:
    """
    UPS REST API client with OAuth 2.0 authentication.

    Usage:
        client = UPSClient(
            client_id="your_client_id",
            client_secret="your_client_secret",
            account_number="your_account"
        )

        # Get transit times
        quotes = await client.get_time_in_transit(
            origin=origin_address,
            destination=dest_address,
            ship_date=date.today(),
            packages=[PackageDimensions(...)]
        )
    """

    # API base URLs
    SANDBOX_URL = "https://wwwcie.ups.com"
    PRODUCTION_URL = "https://onlinetools.ups.com"

    # API versions
    OAUTH_VERSION = "v1"
    RATING_VERSION = "v1"
    SHIPPING_VERSION = "v1"
    TRACKING_VERSION = "v1"
    TIME_IN_TRANSIT_VERSION = "v1"
    ADDRESS_VALIDATION_VERSION = "v1"
    PICKUP_VERSION = "v1"

    def __init__(
        self,
        client_id: str,
        client_secret: str,
        account_number: str,
        sandbox: bool = True,
        timeout: float = 30.0,
    ):
        """
        Initialize UPS API client.

        Args:
            client_id: OAuth client ID from UPS Developer Portal
            client_secret: OAuth client secret
            account_number: UPS account number for billing
            sandbox: Use sandbox/CIE environment (default True for safety)
            timeout: Request timeout in seconds
        """
        self.client_id = client_id
        self.client_secret = client_secret
        self.account_number = account_number
        self.sandbox = sandbox
        self.timeout = timeout

        self.base_url = self.SANDBOX_URL if sandbox else self.PRODUCTION_URL

        # OAuth token cache
        self._access_token: str | None = None
        self._token_expires_at: datetime | None = None

        # HTTP client (reusable)
        self._http_client: httpx.AsyncClient | None = None

    async def _get_http_client(self) -> httpx.AsyncClient:
        """Get or create HTTP client."""
        if self._http_client is None or self._http_client.is_closed:
            self._http_client = httpx.AsyncClient(
                timeout=self.timeout,
                follow_redirects=True,
            )
        return self._http_client

    async def close(self) -> None:
        """Close HTTP client."""
        if self._http_client and not self._http_client.is_closed:
            await self._http_client.aclose()

    async def _get_access_token(self) -> str:
        """
        Get OAuth access token, refreshing if expired.

        UPS OAuth uses client_credentials grant type.
        Token endpoint: /security/v1/oauth/token
        """
        # Check if we have a valid cached token
        if self._access_token and self._token_expires_at:
            # Refresh 60 seconds before expiry
            if datetime.utcnow() < self._token_expires_at - timedelta(seconds=60):
                return self._access_token

        # Request new token
        client = await self._get_http_client()

        # Basic auth with client_id:client_secret
        credentials = f"{self.client_id}:{self.client_secret}"
        basic_auth = base64.b64encode(credentials.encode()).decode()

        try:
            response = await client.post(
                f"{self.base_url}/security/{self.OAUTH_VERSION}/oauth/token",
                headers={
                    "Authorization": f"Basic {basic_auth}",
                    "Content-Type": "application/x-www-form-urlencoded",
                },
                data={"grant_type": "client_credentials"},
            )

            if response.status_code == 401:
                raise UPSAuthError("Invalid client credentials")
            elif response.status_code == 429:
                raise UPSRateLimitError("Rate limit exceeded for OAuth endpoint")
            elif response.status_code != 200:
                raise UPSClientError(
                    f"OAuth token request failed: {response.status_code}",
                    details={"response": response.text},
                )

            data = response.json()
            self._access_token = data["access_token"]

            # Calculate expiry (UPS typically returns expires_in in seconds)
            expires_in = int(data.get("expires_in", 3600))
            self._token_expires_at = datetime.utcnow() + timedelta(seconds=expires_in)

            logger.debug(f"UPS OAuth token refreshed, expires in {expires_in}s")
            return self._access_token

        except httpx.RequestError as e:
            raise UPSClientError(f"Network error during OAuth: {e}") from e

    async def _request(
        self,
        method: str,
        endpoint: str,
        json_data: dict | None = None,
        params: dict | None = None,
    ) -> dict[str, Any]:
        """
        Make authenticated API request.

        Args:
            method: HTTP method (GET, POST, etc.)
            endpoint: API endpoint path (without base URL)
            json_data: JSON body for POST/PUT requests
            params: Query parameters

        Returns:
            Parsed JSON response

        Raises:
            UPSClientError: On API errors
            UPSAuthError: On authentication errors
            UPSRateLimitError: On rate limit errors
        """
        token = await self._get_access_token()
        client = await self._get_http_client()

        headers = {
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "transId": f"inspirehub-{datetime.utcnow().isoformat()}",
            "transactionSrc": "InspireHub Equipment",
        }

        url = f"{self.base_url}{endpoint}"

        try:
            response = await client.request(
                method=method,
                url=url,
                headers=headers,
                json=json_data,
                params=params,
            )

            # Handle common error codes
            if response.status_code == 401:
                # Token may have expired, clear cache and retry once
                self._access_token = None
                self._token_expires_at = None
                raise UPSAuthError("Authentication failed")

            if response.status_code == 429:
                raise UPSRateLimitError("Rate limit exceeded")

            if response.status_code >= 400:
                error_data = response.json() if response.text else {}
                error_msg = error_data.get("response", {}).get("errors", [{}])[0].get(
                    "message", f"API error {response.status_code}"
                )
                raise UPSClientError(
                    error_msg,
                    code=str(response.status_code),
                    details=error_data,
                )

            result: dict[str, Any] = response.json()
            return result

        except httpx.RequestError as e:
            raise UPSClientError(f"Network error: {e}") from e

    # =========================================================================
    # Time in Transit API
    # =========================================================================

    async def get_time_in_transit(
        self,
        origin: ShippingAddress,
        destination: ShippingAddress,
        ship_date: date,
        packages: list[PackageDimensions],
    ) -> list[ShippingQuote]:
        """
        Get transit times for all available services.

        Args:
            origin: Ship from address
            destination: Ship to address
            ship_date: Date package will be shipped
            packages: List of package dimensions/weights

        Returns:
            List of ShippingQuote with transit times and estimated delivery dates
        """
        # Calculate total weight
        total_weight = sum(pkg.billable_weight for pkg in packages)

        request_body = {
            "originCountryCode": origin.country,
            "originStateProvince": origin.state,
            "originCityName": origin.city,
            "originPostalCode": origin.postal_code,
            "destinationCountryCode": destination.country,
            "destinationStateProvince": destination.state,
            "destinationCityName": destination.city,
            "destinationPostalCode": destination.postal_code,
            "weight": str(float(total_weight)),
            "weightUnitOfMeasure": "LBS",
            "shipDate": ship_date.strftime("%Y-%m-%d"),
            "shipTime": "10:00:00",  # Assume mid-morning ship time
            "residentialIndicator": "02" if destination.is_residential else "01",
            "numberOfPackages": str(len(packages)),
        }

        response = await self._request(
            "POST",
            f"/api/shipments/{self.TIME_IN_TRANSIT_VERSION}/transittimes",
            json_data=request_body,
        )

        quotes = []
        services = response.get("emsResponse", {}).get("services", [])

        for service in services:
            service_code = service.get("serviceCode", "")
            if not service_code:
                continue

            # Parse delivery date
            delivery_date_str = service.get("deliveryDate", "")
            try:
                delivery_date = datetime.strptime(delivery_date_str, "%Y-%m-%d").date()
            except ValueError:
                continue

            # Calculate transit days
            transit_days = (delivery_date - ship_date).days

            # Determine if service meets any reasonable deadline
            try:
                ups_service = UPSServiceCode(service_code)
                service_name = ups_service.display_name
                guaranteed = ups_service.is_guaranteed
            except ValueError:
                service_name = service.get("serviceLevelDescription", f"Service {service_code}")
                guaranteed = False

            quote = ShippingQuote(
                carrier="UPS",
                service_code=service_code,
                service_name=service_name,
                transit_days=transit_days,
                ship_by_date=ship_date,
                estimated_delivery=delivery_date,
                guaranteed=guaranteed,
                base_rate=Decimal("0"),  # Time in Transit doesn't include rates
                total_cost=Decimal("0"),
                quoted_at=datetime.utcnow(),
            )
            quotes.append(quote)

        # Sort by transit days (fastest first)
        quotes.sort(key=lambda q: q.transit_days)
        return quotes

    # =========================================================================
    # Rating API
    # =========================================================================

    async def get_rates(
        self,
        origin: ShippingAddress,
        destination: ShippingAddress,
        packages: list[PackageDimensions],
        service_code: str | None = None,
    ) -> list[ShippingQuote]:
        """
        Get shipping rates, optionally for a specific service.

        If service_code is None, returns rates for all available services (shop).

        Args:
            origin: Ship from address
            destination: Ship to address
            packages: List of package dimensions/weights
            service_code: Optional specific service code

        Returns:
            List of ShippingQuote with rates and transit times
        """
        # Build package list
        package_list = []
        for pkg in packages:
            package_list.append(
                {
                    "PackagingType": {"Code": "02"},  # Customer-supplied package
                    "Dimensions": {
                        "UnitOfMeasurement": {"Code": "IN"},
                        "Length": str(float(pkg.length)),
                        "Width": str(float(pkg.width)),
                        "Height": str(float(pkg.height)),
                    },
                    "PackageWeight": {
                        "UnitOfMeasurement": {"Code": "LBS"},
                        "Weight": str(float(pkg.weight)),
                    },
                }
            )

        # Determine request option
        # "Rate" = specific service, "Shop" = all services, "Shoptimeintransit" = all with transit times
        request_option = "Rate" if service_code else "Shoptimeintransit"

        # Build shipment dict
        shipment: dict[str, Any] = {
            "Shipper": {
                "Name": origin.name,
                "ShipperNumber": self.account_number,
                "Address": {
                    "AddressLine": [origin.address_line1]
                    + ([origin.address_line2] if origin.address_line2 else []),
                    "City": origin.city,
                    "StateProvinceCode": origin.state,
                    "PostalCode": origin.postal_code,
                    "CountryCode": origin.country,
                },
            },
            "ShipTo": {
                "Name": destination.name,
                "Address": {
                    "AddressLine": [destination.address_line1]
                    + ([destination.address_line2] if destination.address_line2 else []),
                    "City": destination.city,
                    "StateProvinceCode": destination.state,
                    "PostalCode": destination.postal_code,
                    "CountryCode": destination.country,
                    "ResidentialAddressIndicator": "Y" if destination.is_residential else "",
                },
            },
            "ShipFrom": {
                "Name": origin.name,
                "Address": {
                    "AddressLine": [origin.address_line1]
                    + ([origin.address_line2] if origin.address_line2 else []),
                    "City": origin.city,
                    "StateProvinceCode": origin.state,
                    "PostalCode": origin.postal_code,
                    "CountryCode": origin.country,
                },
            },
            "Package": package_list,
        }

        # Add specific service if requested
        if service_code:
            shipment["Service"] = {"Code": service_code}

        request_body = {
            "RateRequest": {
                "Request": {
                    "RequestOption": request_option,
                    "TransactionReference": {
                        "CustomerContext": "InspireHub Equipment Request",
                    },
                },
                "Shipment": shipment,
            }
        }

        response = await self._request(
            "POST",
            f"/api/rating/{self.RATING_VERSION}/Rate",
            json_data=request_body,
        )

        quotes = []
        rated_shipments = response.get("RateResponse", {}).get("RatedShipment", [])

        # Ensure it's a list
        if isinstance(rated_shipments, dict):
            rated_shipments = [rated_shipments]

        for rated in rated_shipments:
            svc = rated.get("Service", {})
            svc_code = svc.get("Code", "")

            # Get service name
            try:
                ups_service = UPSServiceCode(svc_code)
                service_name = ups_service.display_name
                guaranteed = ups_service.is_guaranteed
            except ValueError:
                service_name = f"UPS Service {svc_code}"
                guaranteed = False

            # Parse costs
            total_charges = rated.get("TotalCharges", {})
            base_charges = rated.get("BaseServiceCharge", {})
            total_cost = Decimal(total_charges.get("MonetaryValue", "0"))
            base_rate = Decimal(base_charges.get("MonetaryValue", str(total_cost)))

            # Parse transit time if available
            transit_days = 0
            estimated_delivery = date.today()
            time_in_transit = rated.get("TimeInTransit", {})
            if time_in_transit:
                svc_summary = time_in_transit.get("ServiceSummary", {})
                if svc_summary:
                    estimated_arrival = svc_summary.get("EstimatedArrival", {})
                    arrival_date = estimated_arrival.get("Arrival", {}).get("Date", "")
                    if arrival_date:
                        try:
                            estimated_delivery = datetime.strptime(arrival_date, "%Y%m%d").date()
                            transit_days = (estimated_delivery - date.today()).days
                        except ValueError:
                            pass

            quote = ShippingQuote(
                carrier="UPS",
                service_code=svc_code,
                service_name=service_name,
                transit_days=transit_days,
                ship_by_date=date.today(),
                estimated_delivery=estimated_delivery,
                guaranteed=guaranteed,
                base_rate=base_rate,
                fuel_surcharge=Decimal("0"),  # Could parse from itemized charges
                total_cost=total_cost,
                quoted_at=datetime.utcnow(),
            )
            quotes.append(quote)

        # Sort by cost
        quotes.sort(key=lambda q: q.total_cost)
        return quotes

    # =========================================================================
    # Tracking API
    # =========================================================================

    async def track_shipment(self, tracking_number: str) -> TrackingInfo:
        """
        Get current tracking status for a shipment.

        Args:
            tracking_number: UPS tracking number (1Z...)

        Returns:
            TrackingInfo with status and event history
        """
        response = await self._request(
            "GET",
            f"/api/track/{self.TRACKING_VERSION}/details/{tracking_number}",
        )

        shipment = response.get("trackResponse", {}).get("shipment", [{}])[0]
        package = shipment.get("package", [{}])[0]

        # Current status
        current_status = package.get("currentStatus", {})
        status_code = current_status.get("code", "")
        status_desc = current_status.get("description", "Unknown")

        # Map UPS status codes to our enum
        status_mapping = {
            "D": ShipmentStatus.DELIVERED,
            "I": ShipmentStatus.IN_TRANSIT,
            "P": ShipmentStatus.SHIPPED,
            "M": ShipmentStatus.SHIPPED,
            "X": ShipmentStatus.EXCEPTION,
            "O": ShipmentStatus.OUT_FOR_DELIVERY,
        }
        status = status_mapping.get(status_code[:1] if status_code else "", ShipmentStatus.IN_TRANSIT)

        # Delivery date
        delivery_date = package.get("deliveryDate", [{}])[0]
        estimated_delivery = None
        if delivery_date.get("date"):
            try:
                est_date = datetime.strptime(delivery_date["date"], "%Y%m%d")
                if delivery_date.get("time"):
                    est_time = datetime.strptime(delivery_date["time"], "%H%M%S").time()
                    estimated_delivery = datetime.combine(est_date.date(), est_time)
                else:
                    estimated_delivery = est_date
            except ValueError:
                pass

        # Activity/events
        events = []
        activities = package.get("activity", [])
        for activity in activities:
            location = activity.get("location", {}).get("address", {})
            activity_date = activity.get("date", "")
            activity_time = activity.get("time", "")

            try:
                event_dt = datetime.strptime(f"{activity_date}{activity_time}", "%Y%m%d%H%M%S")
            except ValueError:
                event_dt = datetime.utcnow()

            event = TrackingEvent(
                timestamp=event_dt,
                description=activity.get("status", {}).get("description", ""),
                status_code=activity.get("status", {}).get("code", ""),
                city=location.get("city"),
                state=location.get("stateProvince"),
                postal_code=location.get("postalCode"),
                country=location.get("country"),
            )
            events.append(event)

        # Sort events by timestamp (most recent first)
        events.sort(key=lambda e: e.timestamp, reverse=True)

        # Current location from most recent event
        current_city = events[0].city if events else None
        current_state = events[0].state if events else None

        return TrackingInfo(
            tracking_number=tracking_number,
            status=status,
            status_description=status_desc,
            estimated_delivery=estimated_delivery,
            current_city=current_city,
            current_state=current_state,
            events=events,
        )

    # =========================================================================
    # Shipping API (Label Creation)
    # =========================================================================

    async def create_shipment(self, request: ShipmentRequest) -> ShipmentResponse:
        """
        Create a shipment and generate shipping label.

        Args:
            request: ShipmentRequest with addresses, packages, and options

        Returns:
            ShipmentResponse with tracking number and label data
        """
        ship_date = request.ship_date or date.today()

        # Build package list
        package_list = []
        for pkg in request.packages:
            package_list.append(
                {
                    "Description": request.description or "Equipment",
                    "Packaging": {"Code": "02"},  # Customer-supplied
                    "Dimensions": {
                        "UnitOfMeasurement": {"Code": "IN"},
                        "Length": str(float(pkg.length)),
                        "Width": str(float(pkg.width)),
                        "Height": str(float(pkg.height)),
                    },
                    "PackageWeight": {
                        "UnitOfMeasurement": {"Code": "LBS"},
                        "Weight": str(float(pkg.weight)),
                    },
                }
            )

        request_body = {
            "ShipmentRequest": {
                "Request": {
                    "RequestOption": "nonvalidate",
                    "TransactionReference": {
                        "CustomerContext": request.reference_number or "InspireHub",
                    },
                },
                "Shipment": {
                    "Description": request.description or "Equipment Shipment",
                    "Shipper": {
                        "Name": request.ship_from.name,
                        "AttentionName": request.ship_from.attention or request.ship_from.name,
                        "ShipperNumber": request.shipper_account or self.account_number,
                        "Phone": {"Number": request.ship_from.phone or ""},
                        "Address": {
                            "AddressLine": [request.ship_from.address_line1]
                            + ([request.ship_from.address_line2] if request.ship_from.address_line2 else []),
                            "City": request.ship_from.city,
                            "StateProvinceCode": request.ship_from.state,
                            "PostalCode": request.ship_from.postal_code,
                            "CountryCode": request.ship_from.country,
                        },
                    },
                    "ShipTo": {
                        "Name": request.ship_to.name,
                        "AttentionName": request.ship_to.attention or request.ship_to.name,
                        "Phone": {"Number": request.ship_to.phone or ""},
                        "Address": {
                            "AddressLine": [request.ship_to.address_line1]
                            + ([request.ship_to.address_line2] if request.ship_to.address_line2 else []),
                            "City": request.ship_to.city,
                            "StateProvinceCode": request.ship_to.state,
                            "PostalCode": request.ship_to.postal_code,
                            "CountryCode": request.ship_to.country,
                        },
                    },
                    "ShipFrom": {
                        "Name": request.ship_from.name,
                        "AttentionName": request.ship_from.attention or request.ship_from.name,
                        "Phone": {"Number": request.ship_from.phone or ""},
                        "Address": {
                            "AddressLine": [request.ship_from.address_line1]
                            + ([request.ship_from.address_line2] if request.ship_from.address_line2 else []),
                            "City": request.ship_from.city,
                            "StateProvinceCode": request.ship_from.state,
                            "PostalCode": request.ship_from.postal_code,
                            "CountryCode": request.ship_from.country,
                        },
                    },
                    "PaymentInformation": {
                        "ShipmentCharge": {
                            "Type": "01",  # Transportation
                            "BillShipper": {"AccountNumber": self.account_number},
                        }
                    },
                    "Service": {"Code": request.service_code},
                    "Package": package_list,
                },
                "LabelSpecification": {
                    "LabelImageFormat": {"Code": "PNG"},
                    "LabelStockSize": {"Height": "6", "Width": "4"},
                },
            }
        }

        response = await self._request(
            "POST",
            f"/api/shipments/{self.SHIPPING_VERSION}/ship",
            json_data=request_body,
        )

        shipment_results = response.get("ShipmentResponse", {}).get("ShipmentResults", {})

        tracking_number = shipment_results.get("ShipmentIdentificationNumber", "")

        # Get package results (for label)
        package_results = shipment_results.get("PackageResults", {})
        if isinstance(package_results, list):
            package_results = package_results[0]

        label_image = package_results.get("ShippingLabel", {}).get("GraphicImage", "")

        # Get charges
        shipment_charges = shipment_results.get("ShipmentCharges", {})
        total_charges = shipment_charges.get("TotalCharges", {})
        total_cost = Decimal(total_charges.get("MonetaryValue", "0"))

        # Get service name
        try:
            ups_service = UPSServiceCode(request.service_code)
            service_name = ups_service.display_name
        except ValueError:
            service_name = f"UPS Service {request.service_code}"

        return ShipmentResponse(
            shipment_id=tracking_number,
            tracking_number=tracking_number,
            service_code=request.service_code,
            service_name=service_name,
            ship_date=ship_date,
            estimated_delivery=ship_date + timedelta(days=5),  # Approximate
            total_cost=total_cost,
            label_format="PNG",
            label_data=label_image,
        )

    # =========================================================================
    # Address Validation API
    # =========================================================================

    async def validate_address(self, address: ShippingAddress) -> AddressValidationResult:
        """
        Validate and classify an address.

        Args:
            address: Address to validate

        Returns:
            AddressValidationResult with validated address and classification
        """
        # Use endpoint version 3 for validation + classification
        request_body = {
            "XAVRequest": {
                "AddressKeyFormat": {
                    "ConsigneeName": address.name,
                    "AddressLine": [address.address_line1]
                    + ([address.address_line2] if address.address_line2 else []),
                    "PoliticalDivision2": address.city,
                    "PoliticalDivision1": address.state,
                    "PostcodePrimaryLow": address.postal_code,
                    "CountryCode": address.country,
                }
            }
        }

        response = await self._request(
            "POST",
            f"/api/addressvalidation/{self.ADDRESS_VALIDATION_VERSION}/3",  # 3 = validate + classify
            json_data=request_body,
        )

        xav_response = response.get("XAVResponse", {})

        # Check for valid indicator
        valid_indicator = xav_response.get("ValidAddressIndicator")
        is_valid = valid_indicator is not None

        # Address classification
        classification = xav_response.get("AddressClassification", {})
        class_code = classification.get("Code", "0")
        is_residential = class_code == "2"  # 1=Commercial, 2=Residential

        # Get candidate addresses
        candidates = []
        candidate_list = xav_response.get("Candidate", [])
        if isinstance(candidate_list, dict):
            candidate_list = [candidate_list]

        for candidate in candidate_list:
            addr_key = candidate.get("AddressKeyFormat", {})
            candidates.append(
                ShippingAddress(
                    name=address.name,
                    attention=address.attention,
                    address_line1=addr_key.get("AddressLine", [""])[0],
                    address_line2=addr_key.get("AddressLine", ["", ""])[1] if len(addr_key.get("AddressLine", [])) > 1 else None,
                    city=addr_key.get("PoliticalDivision2", ""),
                    state=addr_key.get("PoliticalDivision1", ""),
                    postal_code=f"{addr_key.get('PostcodePrimaryLow', '')}-{addr_key.get('PostcodeExtendedLow', '')}".rstrip("-"),
                    country=addr_key.get("CountryCode", "US"),
                    is_residential=is_residential,
                )
            )

        validated_address = candidates[0] if candidates else None

        return AddressValidationResult(
            is_valid=is_valid,
            is_residential=is_residential,
            input_address=address,
            validated_address=validated_address,
            candidates=candidates,
        )

    # =========================================================================
    # Pickup API
    # =========================================================================

    async def schedule_pickup(self, request: PickupRequest) -> PickupResponse:
        """
        Schedule a package pickup.

        Args:
            request: PickupRequest with location and time details

        Returns:
            PickupResponse with confirmation number
        """
        # Build pickup address dict
        pickup_address: dict[str, Any] = {
            "CompanyName": request.location.name,
            "ContactName": request.contact_name,
            "AddressLine": request.location.address_line1,
            "City": request.location.city,
            "StateProvince": request.location.state,
            "PostalCode": request.location.postal_code,
            "CountryCode": request.location.country,
            "ResidentialIndicator": "Y" if request.location.is_residential else "N",
            "Phone": {"Number": request.contact_phone},
        }

        if request.special_instructions:
            pickup_address["PickupSpecialInstructions"] = request.special_instructions

        request_body = {
            "PickupCreationRequest": {
                "RatePickupIndicator": "Y",
                "Shipper": {
                    "Account": {"AccountNumber": self.account_number},
                },
                "PickupDateInfo": {
                    "CloseTime": request.close_time.replace(":", ""),
                    "ReadyTime": request.ready_time.replace(":", ""),
                    "PickupDate": request.pickup_date.strftime("%Y%m%d"),
                },
                "PickupAddress": pickup_address,
                "AlternateAddressIndicator": "N",
                "PickupPiece": [
                    {
                        "ServiceCode": request.service_code,
                        "Quantity": str(request.package_count),
                        "DestinationCountryCode": "US",
                    }
                ],
                "TotalWeight": {
                    "Weight": str(float(request.total_weight)),
                    "UnitOfMeasurement": "LBS",
                },
                "OverweightIndicator": "N",
                "PaymentMethod": "01",  # Bill to shipper account
            }
        }

        response = await self._request(
            "POST",
            f"/api/pickups/{self.PICKUP_VERSION}/pickup",
            json_data=request_body,
        )

        pickup_response = response.get("PickupCreationResponse", {})

        return PickupResponse(
            pickup_confirmation_number=pickup_response.get("PRN", ""),
            pickup_date=request.pickup_date,
            ready_time=request.ready_time,
            close_time=request.close_time,
            charge_amount=Decimal(pickup_response.get("RateResult", {}).get("GrandTotalOfAllCharge", "0") or "0"),
        )
