"""Multi-LAN mDNS / Zeroconf Broadcaster for Memoir."""

import logging
import socket
from typing import Any

from zeroconf import IPVersion, ServiceInfo, Zeroconf

from app.config import get_settings

logger = logging.getLogger("memoir.mdns")

_zeroconf_instance: Zeroconf | None = None
_service_infos: list[ServiceInfo] = []


def get_local_ipv4_addresses() -> list[str]:
    """Discovers active non-loopback IPv4 addresses on the host."""
    addresses: list[str] = []
    try:
        hostname = socket.gethostname()
        for ip in socket.gethostbyname_ex(hostname)[2]:
            if not ip.startswith("127.") and not ip.startswith("169.254."):
                addresses.append(ip)
    except OSError as exc:
        logger.warning("Failed to resolve local IP addresses via socket: %s", exc)

    if not addresses:
        # Fallback via connection trick
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.connect(("10.255.255.255", 1))
            ip = s.getsockname()[0]
            s.close()
            if not ip.startswith("127."):
                addresses.append(ip)
        except OSError:
            addresses = ["127.0.0.1"]

    return list(dict.fromkeys(addresses))


def start_mdns_broadcaster() -> None:
    """Registers _memoir._tcp.local. mDNS service on all local LAN IPs."""
    global _zeroconf_instance, _service_infos

    settings = get_settings()
    service_type = settings.MDNS_SERVICE_TYPE
    if not service_type.endswith("."):
        service_type += "."

    ips = get_local_ipv4_addresses()
    if not ips:
        logger.warning("No active LAN IP found for mDNS broadcast.")
        return

    _zeroconf_instance = Zeroconf(ip_version=IPVersion.V4Only)
    _service_infos = []

    properties: dict[str, Any] = {
        "server_uuid": settings.SERVER_UUID,
        "server_name": settings.SERVER_NAME,
        "api_port": str(settings.API_PORT),
        "expo_port": str(settings.EXPO_PORT),
        "version": "2.1.0",
    }

    for ip in ips:
        try:
            parsed_ip = socket.inet_aton(ip)
            service_name = f"Memoir-{ip.replace('.', '-')}.{service_type}"
            info = ServiceInfo(
                type_=service_type,
                name=service_name,
                addresses=[parsed_ip],
                port=settings.API_PORT,
                properties=properties,
                server=f"{settings.SERVER_NAME.lower()}.local.",
            )
            _zeroconf_instance.register_service(info)
            _service_infos.append(info)
            logger.info("Broadcasting mDNS service '%s' on %s:%d", service_name, ip, settings.API_PORT)
        except OSError as exc:
            logger.warning("Failed to register mDNS service on %s: %s", ip, exc)


def stop_mdns_broadcaster() -> None:
    """Unregisters all active Memoir mDNS services."""
    global _zeroconf_instance, _service_infos

    if _zeroconf_instance:
        logger.info("Unregistering Memoir mDNS services...")
        for info in _service_infos:
            try:
                _zeroconf_instance.unregister_service(info)
            except (OSError, RuntimeError) as exc:
                logger.debug("Error unregistering service %s: %s", info.name, exc)
        _zeroconf_instance.close()
        _zeroconf_instance = None
        _service_infos = []
        logger.info("mDNS broadcaster stopped.")
