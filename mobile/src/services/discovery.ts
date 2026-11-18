/**
 * Multi-Network Server Discovery Service for Memoir Mobile.
 *
 * Implements 4-tier discovery strategy:
 * 1. Saved Trusted Networks (Cached IPs with 1.5s ping)
 * 2. mDNS hostname lookup (memoir.local:8443)
 * 3. Parallel /24 LAN Subnet Sweep (Fallback for AP Client Isolation / Mesh drops)
 * 4. QR Code Pairing Parser
 */

import * as Network from 'expo-network';
import { getTrustedNetworks, saveTrustedNetwork, updateServerIpForSSID } from '../db/ledger_queries';
import { SystemPingResponse } from '../types/contracts';

export interface DiscoveredServer {
  baseUrl: string;
  ip: string;
  port: number;
  serverUuid: string;
  serverName: string;
  ssdDriveRoot: string;
  ssdFreeBytes: number;
  ssdTotalBytes: number;
  discoveryMethod: 'TRUSTED_CACHE' | 'MDNS' | 'SUBNET_SWEEP' | 'QR_CODE';
}

export interface QRPairingPayload {
  server_uuid: string;
  ips: string[];
  api_port: number;
  expo_port: number;
}

const DEFAULT_API_PORT = 8443;
const PING_TIMEOUT_MS = 1500;
const SWEEP_TIMEOUT_MS = 800;

/**
 * Pings candidate server URL with timeout.
 */
export async function pingServer(baseUrl: string, timeoutMs: number = PING_TIMEOUT_MS): Promise<SystemPingResponse | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const url = `${baseUrl}/api/v1/system/ping`;
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      return null;
    }

    const data: SystemPingResponse = await response.json();
    if (data.status === 'ONLINE' && data.server_uuid) {
      return data;
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Master Discovery Orchestrator: Finds the active Memoir SSD server on the local network.
 */
export async function discoverMemoirServer(): Promise<DiscoveredServer | null> {
  // Step 1: Probe Trusted Networks (fast cached IPs)
  const cachedServer = await probeTrustedNetworks();
  if (cachedServer) {
    return cachedServer;
  }

  // Step 2: Try mDNS hostname fallback (memoir.local)
  const mdnsServer = await probeMdnsHostname();
  if (mdnsServer) {
    return mdnsServer;
  }

  // Step 3: Run parallel /24 Subnet Sweep across current LAN
  const sweptServer = await runSubnetSweep();
  if (sweptServer) {
    return sweptServer;
  }

  return null;
}

/**
 * 1. Probes saved trusted network profiles.
 */
async function probeTrustedNetworks(): Promise<DiscoveredServer | null> {
  try {
    const profiles = await getTrustedNetworks();
    for (const profile of profiles) {
      if (!profile.last_known_server_ip) continue;

      const baseUrl = `http://${profile.last_known_server_ip}:${DEFAULT_API_PORT}`;
      const pingResult = await pingServer(baseUrl, PING_TIMEOUT_MS);

      if (pingResult) {
        return {
          baseUrl,
          ip: profile.last_known_server_ip,
          port: pingResult.api_port || DEFAULT_API_PORT,
          serverUuid: pingResult.server_uuid,
          serverName: pingResult.server_name,
          ssdDriveRoot: pingResult.ssd_drive_root,
          ssdFreeBytes: pingResult.ssd_free_bytes,
          ssdTotalBytes: pingResult.ssd_total_bytes,
          discoveryMethod: 'TRUSTED_CACHE',
        };
      }
    }
  } catch {
    // Continue to next discovery method
  }
  return null;
}

/**
 * 2. Probes mDNS hostname (memoir.local).
 */
async function probeMdnsHostname(): Promise<DiscoveredServer | null> {
  const mdnsHosts = ['memoir.local', 'memoir-windows11.local', '10.0.2.2', 'localhost'];
  for (const host of mdnsHosts) {
    const baseUrl = `http://${host}:${DEFAULT_API_PORT}`;
    const pingResult = await pingServer(baseUrl, PING_TIMEOUT_MS);
    if (pingResult) {
      return {
        baseUrl,
        ip: host,
        port: pingResult.api_port || DEFAULT_API_PORT,
        serverUuid: pingResult.server_uuid,
        serverName: pingResult.server_name,
        ssdDriveRoot: pingResult.ssd_drive_root,
        ssdFreeBytes: pingResult.ssd_free_bytes,
        ssdTotalBytes: pingResult.ssd_total_bytes,
        discoveryMethod: 'MDNS',
      };
    }
  }
  return null;
}

/**
 * 3. Probes the phone's current /24 LAN subnet in parallel batches.
 */
export async function runSubnetSweep(port: number = DEFAULT_API_PORT): Promise<DiscoveredServer | null> {
  try {
    const clientIp = await Network.getIpAddressAsync();
    if (!clientIp || clientIp === '0.0.0.0' || !clientIp.includes('.')) {
      return null;
    }

    const segments = clientIp.split('.');
    if (segments.length !== 4) return null;

    const subnetBase = `${segments[0]}.${segments[1]}.${segments[2]}`;
    const clientLastOctet = parseInt(segments[3], 10);

    // Build candidate IPs (skip the phone's own IP, .0, .255)
    const targetIps: string[] = [];
    for (let i = 1; i <= 254; i++) {
      if (i !== clientLastOctet) {
        targetIps.push(`${subnetBase}.${i}`);
      }
    }

    // Sweep in parallel chunks of 25 to respect mobile socket limits
    const CHUNK_SIZE = 25;
    for (let i = 0; i < targetIps.length; i += CHUNK_SIZE) {
      const chunk = targetIps.slice(i, i + CHUNK_SIZE);
      const sweepPromises = chunk.map(async (ip) => {
        const baseUrl = `http://${ip}:${port}`;
        const pingResult = await pingServer(baseUrl, SWEEP_TIMEOUT_MS);
        if (pingResult) {
          return { ip, baseUrl, pingResult };
        }
        return null;
      });

      const results = await Promise.all(sweepPromises);
      const hit = results.find((r) => r !== null);
      if (hit) {
        // Discovered server: cache to trusted networks
        await saveTrustedNetwork({
          network_ssid: 'AutoDiscoveredLAN',
          subnet_cidr: `${subnetBase}.0/24`,
          last_known_server_ip: hit.ip,
          auto_sync_enabled: 1,
        });

        return {
          baseUrl: hit.baseUrl,
          ip: hit.ip,
          port: hit.pingResult.api_port || port,
          serverUuid: hit.pingResult.server_uuid,
          serverName: hit.pingResult.server_name,
          ssdDriveRoot: hit.pingResult.ssd_drive_root,
          ssdFreeBytes: hit.pingResult.ssd_free_bytes,
          ssdTotalBytes: hit.pingResult.ssd_total_bytes,
          discoveryMethod: 'SUBNET_SWEEP',
        };
      }
    }
  } catch {
    // Subnet sweep failed or interrupted
  }
  return null;
}

/**
 * 4. Parses QR code payload generated by start-vault.ps1.
 * Supports both JSON format and URL query string format.
 */
export async function parseAndConnectQrCode(qrData: string): Promise<DiscoveredServer | null> {
  try {
    let payload: QRPairingPayload | null = null;

    if (qrData.startsWith('{')) {
      // JSON format: {"server_uuid":"...","ips":["192.168.1.50"],"api_port":8443,"expo_port":8082}
      payload = JSON.parse(qrData);
    } else if (qrData.includes('memoir://') || qrData.includes('vault://')) {
      // URI format: memoir://pair?host=192.168.1.50&port=8443&server_uuid=...
      const url = new URL(qrData);
      const host = url.searchParams.get('host');
      const portStr = url.searchParams.get('port');
      const uuid = url.searchParams.get('server_uuid');
      if (host) {
        payload = {
          server_uuid: uuid || '',
          ips: [host],
          api_port: portStr ? parseInt(portStr, 10) : DEFAULT_API_PORT,
          expo_port: 8082,
        };
      }
    }

    if (!payload || !payload.ips || payload.ips.length === 0) {
      return null;
    }

    const port = payload.api_port || DEFAULT_API_PORT;

    for (const ip of payload.ips) {
      const baseUrl = `http://${ip}:${port}`;
      const pingResult = await pingServer(baseUrl, PING_TIMEOUT_MS);
      if (pingResult) {
        await saveTrustedNetwork({
          network_ssid: 'QRPairedVault',
          subnet_cidr: `${ip}/32`,
          last_known_server_ip: ip,
          auto_sync_enabled: 1,
        });

        return {
          baseUrl,
          ip,
          port,
          serverUuid: pingResult.server_uuid,
          serverName: pingResult.server_name,
          ssdDriveRoot: pingResult.ssd_drive_root,
          ssdFreeBytes: pingResult.ssd_free_bytes,
          ssdTotalBytes: pingResult.ssd_total_bytes,
          discoveryMethod: 'QR_CODE',
        };
      }
    }
  } catch {
    return null;
  }
  return null;
}
