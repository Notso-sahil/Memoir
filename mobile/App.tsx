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
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  SafeAreaView,
  StatusBar as RNStatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { getClientDatabase } from './src/db/client_db';
import { AlbumsRuleScreen } from './src/screens/AlbumsRuleScreen';
import {
  LoginScreen,
  SECURE_STORE_SERVER_URL_KEY,
  SECURE_STORE_TOKEN_KEY,
} from './src/screens/LoginScreen';
import { MediaViewerModal } from './src/screens/MediaViewerModal';
import { NetworkSetupScreen } from './src/screens/NetworkSetupScreen';
import { PrivateFolderScreen } from './src/screens/PrivateFolderScreen';
import { ProfileScreen } from './src/screens/ProfileScreen';
import { SharedAlbumScreen } from './src/screens/SharedAlbumScreen';
import { SyncConsoleScreen } from './src/screens/SyncConsoleScreen';
import { TimelineScreen } from './src/screens/TimelineScreen';
import { discoverMemoirServer } from './src/services/discovery';
import { requestMediaPermissions, scanAndSyncAlbumRules } from './src/services/scanner';
import { getMyProfile } from './src/services/users_api';
import { LocalAssetLedgerRow, UserProfileResponse } from './src/types/contracts';

const SECURE_STORE_DEVICE_ID_KEY = 'memoir_device_id';

type ActiveTab = 'timeline' | 'shared' | 'private' | 'albums' | 'sync' | 'network';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('timeline');
  const [serverBaseUrl, setServerBaseUrl] = useState<string>('');
  const [token, setToken] = useState<string>('');
  const [deviceId, setDeviceId] = useState<string>('');
  const [userProfile, setUserProfile] = useState<UserProfileResponse | null>(null);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [viewerAssets, setViewerAssets] = useState<LocalAssetLedgerRow[]>([]);
  const [viewerIndex, setViewerIndex] = useState<number>(0);
  const [isViewerOpen, setIsViewerOpen] = useState<boolean>(false);
  const [isInitializing, setIsInitializing] = useState(true);

  const handleOpenViewer = (
    asset: LocalAssetLedgerRow,
    index: number = 0,
    assetList?: LocalAssetLedgerRow[]
  ) => {
    const list = assetList && assetList.length > 0 ? assetList : [asset];
    setViewerAssets(list);
    setViewerIndex(Math.max(0, index));
    setIsViewerOpen(true);
  };

  useEffect(() => {
    let isSubscribed = true;
    if (serverBaseUrl && token) {
      getMyProfile(serverBaseUrl, token)
        .then((profile) => {
          if (isSubscribed) setUserProfile(profile);
        })
        .catch(async (err: any) => {
          console.warn('Profile fetch warning:', err?.message);
          if (
            err?.message?.includes('401') ||
            err?.message?.includes('404') ||
            err?.message?.includes('USER_NOT_FOUND') ||
            err?.message?.includes('Unauthorized')
          ) {
            if (isSubscribed) {
              setToken('');
              setUserProfile(null);
              try {
                await SecureStore.deleteItemAsync(SECURE_STORE_TOKEN_KEY);
              } catch {}
            }
          }
        });
    }
    return () => {
      isSubscribed = false;
    };
  }, [serverBaseUrl, token]);

  useEffect(() => {
    let isMounted = true;

    async function initializeApp() {
      try {
        // 0. Ensure unique device UUID in SecureStore
        let currentDeviceId = await SecureStore.getItemAsync(SECURE_STORE_DEVICE_ID_KEY);
        if (!currentDeviceId) {
          currentDeviceId = Crypto.randomUUID();
          await SecureStore.setItemAsync(SECURE_STORE_DEVICE_ID_KEY, currentDeviceId);
        }
        if (isMounted) {
          setDeviceId(currentDeviceId);
        }

        // 1. PRIORITY: Restore persisted auth session & server URL FIRST
        // This ensures the user stays permanently logged in across app launches and reloads.
        try {
          const savedToken = await SecureStore.getItemAsync(SECURE_STORE_TOKEN_KEY);
          const savedServer = await SecureStore.getItemAsync(SECURE_STORE_SERVER_URL_KEY);
          if (isMounted) {
            if (savedToken) {
              setToken(savedToken);
            }
            if (savedServer) {
              setServerBaseUrl(savedServer);
            }
          }
        } catch (authErr) {
          console.warn('Non-fatal SecureStore auth restoration warning:', authErr);
        }

        // 2. Initialize local SQLite ledger
        try {
          await getClientDatabase();
        } catch (dbErr) {
          console.warn('Non-fatal SQLite database initialization warning:', dbErr);
        }

        // 3. Auto-discover Memoir server on LAN in background
        try {
          const discovered = await discoverMemoirServer();
          if (isMounted && discovered?.baseUrl) {
            setServerBaseUrl(discovered.baseUrl);
          }
        } catch (discErr) {
          console.warn('Non-fatal mDNS server discovery warning:', discErr);
        }

        // 4. Request media permissions & scan albums safely isolated
        try {
          const granted = await requestMediaPermissions();
          if (granted) {
            await scanAndSyncAlbumRules();
          }
        } catch (permErr) {
          console.warn('Non-fatal initial media permission/album scan warning:', permErr);
        }
      } catch (fatalErr) {
        console.error('Fatal initialization error:', fatalErr);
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
  }, []);

  if (isInitializing || !deviceId) {
    return (
      <SafeAreaView style={styles.loadingContainer}>
        <StatusBar style="light" />
        <ActivityIndicator size="large" color="#4dabf7" />
        <Text style={styles.loadingTitle}>Opening Memoir...</Text>
        <Text style={styles.loadingSubtitle}>Air-Gapped Private Family Vault</Text>
      </SafeAreaView>
    );
  }

  // If not authenticated, present the Multi-User Login Screen
  if (!token) {
    return (
      <LoginScreen
        initialServerUrl={serverBaseUrl}
        deviceId={deviceId}
        onLoginSuccess={(accessToken, url) => {
          setToken(accessToken);
          setServerBaseUrl(url);
        }}
      />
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
            deviceId={deviceId}
            userProfile={userProfile}
            onSelectAsset={(asset, idx, list) => handleOpenViewer(asset, idx ?? 0, list)}
            onNavigateSync={() => setActiveTab('sync')}
            onNavigateProfile={() => setIsProfileOpen(true)}
          />
        )}

        {activeTab === 'shared' && (
          <SharedAlbumScreen
            serverBaseUrl={serverBaseUrl}
            token={token}
            currentUserId={userProfile?.user_id || ''}
            onSelectAsset={(asset, idx, list) => handleOpenViewer(asset, idx ?? 0, list)}
            onNavigateProfile={() => setIsProfileOpen(true)}
          />
        )}

        {activeTab === 'private' && (
          <PrivateFolderScreen
            serverBaseUrl={serverBaseUrl}
            token={token}
            displayName={userProfile?.display_name || ''}
            folderName={userProfile?.folder_name || ''}
            onSelectAsset={(asset, idx, list) => handleOpenViewer(asset, idx ?? 0, list)}
            onNavigateProfile={() => setIsProfileOpen(true)}
          />
        )}

        {activeTab === 'albums' && (
          <AlbumsRuleScreen
            serverBaseUrl={serverBaseUrl}
            token={token}
            deviceId={deviceId}
            onBack={() => setActiveTab('timeline')}
            onNavigateSync={() => setActiveTab('sync')}
          />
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

      {/* Full-Screen High-Resolution Swipeable Media Viewer Modal */}
      <MediaViewerModal
        visible={isViewerOpen}
        assets={viewerAssets}
        initialIndex={viewerIndex}
        serverBaseUrl={serverBaseUrl}
        token={token}
        onClose={() => {
          setIsViewerOpen(false);
          setViewerAssets([]);
        }}
      />

      {/* Profile & Account Modal */}
      <Modal
        visible={isProfileOpen}
        animationType="slide"
        onRequestClose={() => setIsProfileOpen(false)}
      >
        <ProfileScreen
          userProfile={userProfile}
          serverBaseUrl={serverBaseUrl}
          token={token}
          onProfileUpdated={(updated) => setUserProfile(updated)}
          onSignOut={async () => {
            setToken('');
            setUserProfile(null);
            setIsProfileOpen(false);
            try {
              await SecureStore.deleteItemAsync(SECURE_STORE_TOKEN_KEY);
            } catch {}
          }}
          onBack={() => setIsProfileOpen(false)}
        />
      </Modal>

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
          style={[styles.navItem, activeTab === 'shared' && styles.navItemActive]}
          onPress={() => setActiveTab('shared')}
        >
          <Text style={[styles.navIcon, activeTab === 'shared' && styles.navIconActive]}>👥</Text>
          <Text style={[styles.navLabel, activeTab === 'shared' && styles.navLabelActive]}>
            Shared
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.navItem, activeTab === 'private' && styles.navItemActive]}
          onPress={() => setActiveTab('private')}
        >
          <Text style={[styles.navIcon, activeTab === 'private' && styles.navIconActive]}>🔒</Text>
          <Text style={[styles.navLabel, activeTab === 'private' && styles.navLabelActive]}>
            Private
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
    paddingTop: Platform.OS === 'android' ? (RNStatusBar.currentHeight || 28) : 0,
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
    paddingHorizontal: 8,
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
    fontSize: 10,
    fontWeight: '600',
    marginTop: 2,
  },
  navLabelActive: {
    color: '#4dabf7',
  },
});
