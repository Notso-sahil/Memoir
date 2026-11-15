/**
 * Multi-Network Setup & Server Pairing Screen for Memoir Mobile.
 *
 * Implements:
 * 1. Automatic multi-LAN discovery (mDNS, Subnet Sweep, Trusted Cache)
 * 2. Terminal QR code pairing parser
 * 3. Manual IP / Port connection & test ping
 * 4. Trusted network profiles manager
 */

import * as Network from 'expo-network';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  SafeAreaView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { getTrustedNetworks, saveTrustedNetwork } from '../db/ledger_queries';
import {
  discoverMemoirServer,
  parseAndConnectQrCode,
  pingServer,
} from '../services/discovery';
import { TrustedNetworkProfile } from '../types/contracts';

interface NetworkSetupScreenProps {
  currentServerUrl: string;
  onServerConnected: (url: string) => void;
  onBack?: () => void;
}

export const NetworkSetupScreen: React.FC<NetworkSetupScreenProps> = ({
  currentServerUrl,
  onServerConnected,
  onBack,
}) => {
  const [deviceIp, setDeviceIp] = useState<string>('Detecting...');
  const [manualHost, setManualHost] = useState('');
  const [qrInput, setQrInput] = useState('');
  const [trustedNetworks, setTrustedNetworks] = useState<TrustedNetworkProfile[]>([]);
  const [isDiscovering, setIsDiscovering] = useState(false);
  const [isTestingManual, setIsTestingManual] = useState(false);

  const loadNetworkInfo = useCallback(async () => {
    try {
      const ip = await Network.getIpAddressAsync();
      setDeviceIp(ip || 'No LAN Connection');

      const profiles = await getTrustedNetworks();
      setTrustedNetworks(profiles);
    } catch {
      // Network read error
    }
  }, []);

  useEffect(() => {
    loadNetworkInfo();
  }, [loadNetworkInfo]);

  // 1. Auto-Discovery
  const handleAutoDiscover = async () => {
    setIsDiscovering(true);
    try {
      const server = await discoverMemoirServer();
      if (server) {
        onServerConnected(server.baseUrl);
        Alert.alert('Vault Discovered!', `Connected to ${server.serverName} at ${server.baseUrl} via ${server.discoveryMethod}`);
        await loadNetworkInfo();
      } else {
        Alert.alert(
          'Discovery Failed',
          'Could not find Memoir SSD on your current network.\n\nMake sure the SSD is plugged in and start-vault.ps1 is running.'
        );
      }
    } catch (err: any) {
      Alert.alert('Error', err.message || 'Auto discovery failed');
    } finally {
      setIsDiscovering(false);
    }
  };

  // 2. Manual IP connection
  const handleManualConnect = async () => {
    let host = manualHost.trim();
    if (!host) {
      Alert.alert('Invalid Address', 'Please enter a server IP or hostname (e.g. 192.168.1.50:8443)');
      return;
    }

    if (!host.startsWith('http://') && !host.startsWith('https://')) {
      host = `http://${host}`;
    }

    setIsTestingManual(true);
    try {
      const ping = await pingServer(host, 3000);
      if (ping) {
        onServerConnected(host);
        const hostWithoutProtocol = host.replace(/^https?:\/\//, '').split(':')[0];
        await saveTrustedNetwork({
          network_ssid: 'ManualConnection',
          subnet_cidr: `${hostWithoutProtocol}/32`,
          last_known_server_ip: hostWithoutProtocol,
          auto_sync_enabled: 1,
        });

        Alert.alert('Connected!', `Successfully paired with Memoir Vault at ${host}`);
        setManualHost('');
        await loadNetworkInfo();
      } else {
        Alert.alert('Connection Failed', `Could not reach Memoir Server at ${host}. Verify port 8443 is open.`);
      }
    } catch (err: any) {
      Alert.alert('Error', err.message || 'Connection attempt failed');
    } finally {
      setIsTestingManual(false);
    }
  };

  // 3. QR Code pairing string parser
  const handleParseQr = async () => {
    if (!qrInput.trim()) {
      Alert.alert('Empty Input', 'Please paste the pairing code or JSON from your Windows Terminal.');
      return;
    }

    try {
      const server = await parseAndConnectQrCode(qrInput.trim());
      if (server) {
        onServerConnected(server.baseUrl);
        Alert.alert('QR Paired!', `Connected to ${server.serverName} at ${server.baseUrl}`);
        setQrInput('');
        await loadNetworkInfo();
      } else {
        Alert.alert('Pairing Failed', 'Invalid QR data or server is not reachable on those IPs.');
      }
    } catch (err: any) {
      Alert.alert('Error', err.message || 'Failed to parse QR data');
    }
  };

  const renderTrustedItem = ({ item }: { item: TrustedNetworkProfile }) => (
    <View style={styles.trustedRow}>
      <View style={styles.trustedInfo}>
        <Text style={styles.trustedSsid}>{item.network_ssid}</Text>
        <Text style={styles.trustedIp}>IP: {item.last_known_server_ip}</Text>
      </View>
      <TouchableOpacity
        style={styles.connectSmallButton}
        onPress={() => onServerConnected(`http://${item.last_known_server_ip}:8443`)}
      >
        <Text style={styles.connectSmallText}>Connect</Text>
      </TouchableOpacity>
    </View>
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="light" />

      {/* Header */}
      <View style={styles.header}>
        {onBack && (
          <TouchableOpacity onPress={onBack} style={styles.backButton}>
            <Text style={styles.backButtonText}>← Back</Text>
          </TouchableOpacity>
        )}
        <Text style={styles.headerTitle}>Network & Server Pairing</Text>
        <View style={styles.headerSpacer} />
      </View>

      <FlatList
        data={trustedNetworks}
        renderItem={renderTrustedItem}
        keyExtractor={(item) => String(item.id || item.network_ssid)}
        contentContainerStyle={styles.scrollContent}
        ListHeaderComponent={
          <View>
            {/* Current Status Box */}
            <View style={styles.statusBox}>
              <Text style={styles.statusLabel}>Phone LAN IP:</Text>
              <Text style={styles.statusValue}>{deviceIp}</Text>
              <Text style={[styles.statusLabel, { marginTop: 10 }]}>Active Vault URL:</Text>
              <Text style={styles.statusValue}>{currentServerUrl || 'Not Connected'}</Text>
            </View>

            {/* Auto-Discovery Button */}
            <TouchableOpacity
              style={styles.autoDiscoverButton}
              onPress={handleAutoDiscover}
              disabled={isDiscovering}
            >
              {isDiscovering ? (
                <View style={styles.row}>
                  <ActivityIndicator size="small" color="#fff" />
                  <Text style={styles.autoDiscoverText}>Scanning LAN Subnet...</Text>
                </View>
              ) : (
                <Text style={styles.autoDiscoverText}>🔍 Auto-Discover Memoir SSD</Text>
              )}
            </TouchableOpacity>

            {/* Manual Connect Card */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Manual Server Address</Text>
              <View style={styles.inputRow}>
                <TextInput
                  style={styles.textInput}
                  placeholder="192.168.1.50:8443"
                  placeholderTextColor="#6c757d"
                  value={manualHost}
                  onChangeText={setManualHost}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <TouchableOpacity
                  style={styles.connectButton}
                  onPress={handleManualConnect}
                  disabled={isTestingManual}
                >
                  {isTestingManual ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <Text style={styles.connectButtonText}>Connect</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>

            {/* QR Code Card */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Pair via Terminal QR Code</Text>
              <Text style={styles.cardSub}>
                Paste the terminal pairing JSON or memoir:// URI from start-vault.ps1:
              </Text>
              <TextInput
                style={[styles.textInput, styles.multilineInput]}
                placeholder='{"server_uuid":"...","ips":["192.168.1.50"]}'
                placeholderTextColor="#6c757d"
                value={qrInput}
                onChangeText={setQrInput}
                multiline
              />
              <TouchableOpacity style={styles.pairQrButton} onPress={handleParseQr}>
                <Text style={styles.pairQrButtonText}>Pair with Vault</Text>
              </TouchableOpacity>
            </View>

            {/* Saved Networks Header */}
            <Text style={styles.sectionHeader}>Saved Trusted Networks</Text>
          </View>
        }
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Text style={styles.emptyText}>No saved network profiles yet.</Text>
          </View>
        }
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#121212',
  },
  header: {
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#222222',
  },
  backButton: {
    padding: 6,
  },
  backButtonText: {
    color: '#4dabf7',
    fontSize: 15,
    fontWeight: '600',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#ffffff',
  },
  headerSpacer: {
    width: 40,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 32,
  },
  statusBox: {
    backgroundColor: '#1c1c1c',
    padding: 16,
    borderRadius: 8,
    marginBottom: 16,
  },
  statusLabel: {
    color: '#868e96',
    fontSize: 12,
    fontWeight: '600',
  },
  statusValue: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
    marginTop: 2,
  },
  autoDiscoverButton: {
    backgroundColor: '#1971c2',
    paddingVertical: 14,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  autoDiscoverText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: 'bold',
    marginLeft: 8,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  card: {
    backgroundColor: '#1c1c1c',
    padding: 16,
    borderRadius: 8,
    marginBottom: 16,
  },
  cardTitle: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 8,
  },
  cardSub: {
    color: '#adb5bd',
    fontSize: 12,
    marginBottom: 10,
    lineHeight: 16,
  },
  inputRow: {
    flexDirection: 'row',
  },
  textInput: {
    flex: 1,
    backgroundColor: '#121212',
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#ffffff',
    fontSize: 14,
    borderWidth: 1,
    borderColor: '#333333',
  },
  multilineInput: {
    height: 60,
    textAlignVertical: 'top',
    marginBottom: 10,
  },
  connectButton: {
    backgroundColor: '#2b8a3e',
    paddingHorizontal: 16,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 6,
    marginLeft: 8,
  },
  connectButtonText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: 'bold',
  },
  pairQrButton: {
    backgroundColor: '#3b5bdb',
    paddingVertical: 10,
    borderRadius: 6,
    alignItems: 'center',
  },
  pairQrButtonText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
  },
  sectionHeader: {
    color: '#ced4da',
    fontSize: 15,
    fontWeight: '700',
    marginTop: 10,
    marginBottom: 10,
  },
  trustedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#1c1c1c',
    padding: 14,
    borderRadius: 8,
    marginBottom: 8,
  },
  trustedInfo: {
    flex: 1,
  },
  trustedSsid: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '600',
  },
  trustedIp: {
    color: '#868e96',
    fontSize: 12,
    marginTop: 2,
  },
  connectSmallButton: {
    backgroundColor: '#212529',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#343a40',
  },
  connectSmallText: {
    color: '#74c0fc',
    fontSize: 12,
    fontWeight: '600',
  },
  emptyBox: {
    padding: 20,
    alignItems: 'center',
  },
  emptyText: {
    color: '#6c757d',
    fontSize: 13,
  },
});
