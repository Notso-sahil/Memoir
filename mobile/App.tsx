/**
 * Memoir Mobile Root Application Container.
 *
 * Implements:
 * 1. Bottom Tab Navigation (Timeline, Albums, Sync, Network)
 * 2. Automatic Server Discovery on App Launch
 * 3. Full-Screen High-Res Media Viewer Modal
 * 4. Local SQLite Database & Permission Initialization
 */

import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  SafeAreaView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { getClientDatabase } from './src/db/client_db';
import { AlbumsRuleScreen } from './src/screens/AlbumsRuleScreen';
import { MediaViewerModal } from './src/screens/MediaViewerModal';
import { NetworkSetupScreen } from './src/screens/NetworkSetupScreen';
import { SyncConsoleScreen } from './src/screens/SyncConsoleScreen';
import { TimelineScreen } from './src/screens/TimelineScreen';
import { discoverMemoirServer } from './src/services/discovery';
import { requestMediaPermissions, scanAndSyncAlbumRules } from './src/services/scanner';
import { LocalAssetLedgerRow } from './src/types/contracts';

type ActiveTab = 'timeline' | 'albums' | 'sync' | 'network';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('timeline');
  const [serverBaseUrl, setServerBaseUrl] = useState<string>('');
  const [token, setToken] = useState<string>('');
  const [deviceId] = useState<string>('memoir-device-mobile-001');
  const [selectedAsset, setSelectedAsset] = useState<LocalAssetLedgerRow | null>(null);
  const [isInitializing, setIsInitializing] = useState(true);

  useEffect(() => {
    let isMounted = true;

    async function initializeApp() {
      try {
        // 1. Initialize local SQLite ledger
        await getClientDatabase();

        // 2. Request media permissions & scan albums
        const granted = await requestMediaPermissions();
        if (granted) {
          await scanAndSyncAlbumRules();
        }

        // 3. Auto-discover Memoir server on LAN in background
        const discovered = await discoverMemoirServer();
        if (isMounted && discovered) {
          setServerBaseUrl(discovered.baseUrl);
          // Auto-login to obtain fresh JWT token
          try {
            const loginRes = await fetch(`${discovered.baseUrl}/api/v1/auth/login`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                username: 'sahil',
                password: 'PlaintextPasswordOverLocalLAN',
                device_id: deviceId,
                device_name: Platform.OS === 'ios' ? "Sahil's iPhone" : "Sahil's Android",
                os_type: Platform.OS === 'ios' ? 'IOS' : 'ANDROID',
                app_version: '1.0.0',
              }),
            });

            if (loginRes.ok) {
              const loginData = await loginRes.json();
              if (isMounted && loginData.access_token) {
                setToken(loginData.access_token);
              }
            }
          } catch {
            // Auto-login failed; will retry in Network screen
          }
        }
      } catch {
        // Non-fatal initialization error
      } finally {
        if (isMounted) {
          setIsInitializing(false);
        }
      }
    }

    initializeApp();

    return () => {
      isMounted = false;
    };
  }, [deviceId]);

  if (isInitializing) {
    return (
      <SafeAreaView style={styles.loadingContainer}>
        <StatusBar style="light" />
        <ActivityIndicator size="large" color="#4dabf7" />
        <Text style={styles.loadingTitle}>Opening Memoir...</Text>
        <Text style={styles.loadingSubtitle}>Air-Gapped Private Family Vault</Text>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar style="light" />

      {/* Main Tab Screen Content */}
      <View style={styles.tabContent}>
        {activeTab === 'timeline' && (
          <TimelineScreen
            serverBaseUrl={serverBaseUrl}
            token={token}
            onSelectAsset={(asset) => setSelectedAsset(asset)}
            onNavigateSync={() => setActiveTab('sync')}
          />
        )}

        {activeTab === 'albums' && (
          <AlbumsRuleScreen onBack={() => setActiveTab('timeline')} />
        )}

        {activeTab === 'sync' && (
          <SyncConsoleScreen
            serverBaseUrl={serverBaseUrl}
            token={token}
            deviceId={deviceId}
            onBack={() => setActiveTab('timeline')}
          />
        )}

        {activeTab === 'network' && (
          <NetworkSetupScreen
            currentServerUrl={serverBaseUrl}
            onServerConnected={(url) => setServerBaseUrl(url)}
            onBack={() => setActiveTab('timeline')}
          />
        )}
      </View>

      {/* Full-Screen High-Resolution Media Viewer Modal */}
      <MediaViewerModal
        visible={Boolean(selectedAsset)}
        asset={selectedAsset}
        serverBaseUrl={serverBaseUrl}
        token={token}
        onClose={() => setSelectedAsset(null)}
      />

      {/* Bottom Navigation Bar */}
      <View style={styles.bottomNav}>
        <TouchableOpacity
          style={[styles.navItem, activeTab === 'timeline' && styles.navItemActive]}
          onPress={() => setActiveTab('timeline')}
        >
          <Text style={[styles.navIcon, activeTab === 'timeline' && styles.navIconActive]}>🖼️</Text>
          <Text style={[styles.navLabel, activeTab === 'timeline' && styles.navLabelActive]}>
            Photos
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.navItem, activeTab === 'albums' && styles.navItemActive]}
          onPress={() => setActiveTab('albums')}
        >
          <Text style={[styles.navIcon, activeTab === 'albums' && styles.navIconActive]}>📁</Text>
          <Text style={[styles.navLabel, activeTab === 'albums' && styles.navLabelActive]}>
            Albums
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.navItem, activeTab === 'sync' && styles.navItemActive]}
          onPress={() => setActiveTab('sync')}
        >
          <Text style={[styles.navIcon, activeTab === 'sync' && styles.navIconActive]}>⚡</Text>
          <Text style={[styles.navLabel, activeTab === 'sync' && styles.navLabelActive]}>Sync</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.navItem, activeTab === 'network' && styles.navItemActive]}
          onPress={() => setActiveTab('network')}
        >
          <Text style={[styles.navIcon, activeTab === 'network' && styles.navIconActive]}>🌐</Text>
          <Text style={[styles.navLabel, activeTab === 'network' && styles.navLabelActive]}>
            Vault
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#121212',
  },
  loadingContainer: {
    flex: 1,
    backgroundColor: '#121212',
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingTitle: {
    color: '#ffffff',
    fontSize: 20,
    fontWeight: '700',
    marginTop: 16,
  },
  loadingSubtitle: {
    color: '#868e96',
    fontSize: 13,
    marginTop: 4,
  },
  tabContent: {
    flex: 1,
  },
  bottomNav: {
    height: 60,
    backgroundColor: '#181818',
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: '#282828',
    justifyContent: 'space-around',
    alignItems: 'center',
  },
  navItem: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    paddingHorizontal: 16,
  },
  navItemActive: {
    borderTopWidth: 2,
    borderTopColor: '#4dabf7',
  },
  navIcon: {
    fontSize: 18,
    opacity: 0.6,
  },
  navIconActive: {
    opacity: 1,
  },
  navLabel: {
    color: '#868e96',
    fontSize: 11,
    fontWeight: '600',
    marginTop: 2,
  },
  navLabelActive: {
    color: '#4dabf7',
  },
});
