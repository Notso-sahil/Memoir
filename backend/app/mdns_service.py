"""Multi-LAN mDNS / Zeroconf Broadcaster for Memoir."""

import logging
import os
import socket
from typing import Any

from zeroconf import Error as ZeroconfError
from zeroconf import IPVersion, ServiceInfo
from zeroconf.asyncio import AsyncZeroconf

from app.config import get_settings

logger = logging.getLogger("memoir.mdns")

_zeroconf_instance: AsyncZeroconf | None = None
_service_infos: list[ServiceInfo] = []


def get_local_ipv4_addresses() -> list[str]:
    """Discovers active physical Wi-Fi/Ethernet IPv4 addresses on the host."""
    # 1. Environment variable injected by start-vault.ps1 (highest priority)
    env_ip = os.environ.get("MEMOIR_LAN_IP", "").strip()
    if env_ip and not env_ip.startswith("127.") and not env_ip.startswith("169.254."):
        return [env_ip]

    addresses: list[str] = []
    # 2. Kernel routing table probe for active default gateway interface
    for probe in ("1.1.1.1", "192.168.1.1", "10.0.0.1", "172.16.0.1"):
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.connect((probe, 80))
            ip = s.getsockname()[0]
            s.close()
            if not ip.startswith("127.") and not ip.startswith("169.254."):
                addresses.append(ip)
                break
        except OSError:
            pass

    # 3. Fallback: filter socket host addresses to exclude VMware / virtual subnets
    if not addresses:
        try:
            hostname = socket.gethostname()
            for ip in socket.gethostbyname_ex(hostname)[2]:
                if (
                    not ip.startswith("127.")
                    and not ip.startswith("169.254.")
                    and not ip.startswith("192.168.157.")
                    and not ip.startswith("192.168.244.")
                ):
                    addresses.append(ip)
        except OSError as exc:
            logger.warning("Failed to resolve local IP addresses via socket: %s", exc)

    if not addresses:
        addresses = ["127.0.0.1"]

    return list(dict.fromkeys(addresses))


async def start_mdns_broadcaster() -> None:
    """Registers _memoir._tcp.local. mDNS service asynchronously on physical LAN IP."""
    global _zeroconf_instance, _service_infos

    settings = get_settings()
    service_type = settings.MDNS_SERVICE_TYPE
    if not service_type.endswith("."):
        service_type += "."

    ips = get_local_ipv4_addresses()
    if not ips or ips == ["127.0.0.1"]:
        logger.warning("No active physical LAN IP found for mDNS broadcast.")
        return

    _zeroconf_instance = AsyncZeroconf(ip_version=IPVersion.V4Only)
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
            await _zeroconf_instance.async_register_service(
                info,
                allow_name_change=True,
                cooperating_responders=True,
            )
            _service_infos.append(info)
            logger.info("Broadcasting mDNS service '%s' on %s:%d", service_name, ip, settings.API_PORT)
        except (OSError, RuntimeError, ZeroconfError) as exc:
            logger.warning("Failed to register mDNS service on %s: %s", ip, exc)


async def stop_mdns_broadcaster() -> None:
    """Unregisters all active Memoir mDNS services asynchronously."""
    global _zeroconf_instance, _service_infos

    if _zeroconf_instance:
        logger.info("Unregistering Memoir mDNS services...")
        for info in _service_infos:
            try:
                await _zeroconf_instance.async_unregister_service(info)
            except (OSError, RuntimeError) as exc:
                logger.debug("Error unregistering service %s: %s", info.name, exc)
        try:
            await _zeroconf_instance.async_close()
        except (OSError, RuntimeError) as exc:
            logger.debug("Error closing AsyncZeroconf: %s", exc)
        _zeroconf_instance = None
        _service_infos = []
        logger.info("mDNS broadcaster stopped.")
