/**
 * Memoir Mobile Profile & Account Screen.
 *
 * Implements:
 * 1. User avatar circle with initials
 * 2. Editable display name with inline save to backend PATCH /api/v1/users/me
 * 3. Permanent, read-only SSD storage folder_name slug display with explanation
 * 4. Local & SSD vault statistics (photos, videos, storage used, shared count)
 * 5. Sign out button clearing persisted credentials from SecureStore
 */

import * as SecureStore from 'expo-secure-store';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  SafeAreaView,
  ScrollView,
  StatusBar as RNStatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { getUserMediaStats, UserMediaStats } from '../db/ledger_queries';
import { updateMyProfile } from '../services/users_api';
import { UserProfileResponse } from '../types/contracts';
import {
  SECURE_STORE_DISPLAY_NAME_KEY,
  SECURE_STORE_SERVER_URL_KEY,
  SECURE_STORE_TOKEN_KEY,
  SECURE_STORE_USERNAME_KEY,
} from './LoginScreen';

interface ProfileScreenProps {
  userProfile: UserProfileResponse | null;
  serverBaseUrl: string;
  token: string;
  onProfileUpdated: (updatedProfile: UserProfileResponse) => void;
  onSignOut: () => void;
  onBack?: () => void;
  onNavigateNetwork?: () => void;
  onNavigateSync?: () => void;
  onNavigateTrash?: () => void;
}

export const ProfileScreen: React.FC<ProfileScreenProps> = ({
  userProfile,
  serverBaseUrl,
  token,
  onProfileUpdated,
  onSignOut,
  onBack,
  onNavigateNetwork,
  onNavigateSync,
  onNavigateTrash,
}) => {
  const [displayName, setDisplayName] = useState(userProfile?.display_name || '');
  const [isSaving, setIsSaving] = useState(false);
  const [stats, setStats] = useState<UserMediaStats>({
    totalPhotos: 0,
    totalVideos: 0,
    totalSyncedBytes: 0,
    sharedCount: 0,
  });

  useEffect(() => {
    if (userProfile?.display_name) {
      setDisplayName(userProfile.display_name);
    }
  }, [userProfile]);

  useEffect(() => {
    getUserMediaStats().then(setStats).catch(() => {});
  }, []);

  const formatBytes = (bytes: number): string => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
  };

  const handleSaveDisplayName = async () => {
    const trimmed = displayName.trim();
    if (!trimmed) {
      Alert.alert('Invalid Name', 'Display name cannot be empty.');
      return;
    }

    if (trimmed === userProfile?.display_name) {
      Alert.alert('No Changes', 'Display name is already set to this value.');
      return;
    }

    setIsSaving(true);
    try {
      const updated = await updateMyProfile(serverBaseUrl, token, trimmed);
      onProfileUpdated(updated);
      Alert.alert('Saved', 'Your display name has been updated successfully!');
    } catch (err: any) {
      Alert.alert('Update Failed', err.message || 'Could not update display name.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSignOut = () => {
    Alert.alert(
      'Sign Out',
      'Are you sure you want to sign out of this Memoir vault? Your photos on the SSD remain 100% safe.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Sign Out',
          style: 'destructive',
          onPress: async () => {
            try {
              await SecureStore.deleteItemAsync(SECURE_STORE_TOKEN_KEY);
              await SecureStore.deleteItemAsync(SECURE_STORE_SERVER_URL_KEY);
              await SecureStore.deleteItemAsync(SECURE_STORE_USERNAME_KEY);
              await SecureStore.deleteItemAsync(SECURE_STORE_DISPLAY_NAME_KEY);
              onSignOut();
            } catch {
              onSignOut();
            }
          },
        },
      ]
    );
  };

  const initials = (userProfile?.display_name || userProfile?.username || 'M')
    .slice(0, 2)
    .toUpperCase();

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView
        style={styles.keyboardContainer}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {/* Header */}
        <View style={styles.header}>
          {onBack ? (
            <TouchableOpacity onPress={onBack} style={styles.backButton}>
              <Text style={styles.backButtonText}>← Back</Text>
            </TouchableOpacity>
          ) : (
            <View style={styles.headerLeftPad} />
          )}
          <Text style={styles.headerTitle}>{onBack ? 'Account & Profile' : 'My Account'}</Text>
          <View style={styles.headerSpacer} />
        </View>

        <ScrollView contentContainerStyle={styles.content}>
          {/* Avatar Section */}
          <View style={styles.avatarSection}>
            <View style={styles.avatarCircle}>
              <Text style={styles.avatarText}>{initials}</Text>
            </View>
            <Text style={styles.profileUsername}>@{userProfile?.username || 'user'}</Text>
            <Text style={styles.profileRole}>Family Member</Text>
          </View>

          {/* Display Name Section */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Display Name</Text>
            <Text style={styles.cardDescription}>
              This is the name other family members see in the Family Shared Album.
            </Text>
            <View style={styles.inputRow}>
              <TextInput
                style={styles.textInput}
                value={displayName}
                onChangeText={setDisplayName}
                placeholder="Enter display name"
                placeholderTextColor="#6b7280"
                autoCapitalize="words"
              />
              <TouchableOpacity
                style={[
                  styles.saveButton,
                  (!displayName.trim() || displayName.trim() === userProfile?.display_name || isSaving) &&
                    styles.saveButtonDisabled,
                ]}
                onPress={handleSaveDisplayName}
                disabled={
                  !displayName.trim() || displayName.trim() === userProfile?.display_name || isSaving
                }
              >
                {isSaving ? (
                  <ActivityIndicator size="small" color="#ffffff" />
                ) : (
                  <Text style={styles.saveButtonText}>Save</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>

          {/* Storage Folder Section */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Permanent SSD Vault Folder</Text>
            <Text style={styles.cardDescription}>
              All your photos and videos are stored in your dedicated folder on the SSD.
            </Text>
            <View style={styles.folderRow}>
              <Text style={styles.folderIcon}>📁</Text>
              <Text style={styles.folderText}>
                storage/{userProfile?.folder_name || 'user'}/
              </Text>
            </View>
            <View style={styles.lockNotice}>
              <Text style={styles.lockNoticeText}>
                🔒 Folder name is permanent and cannot be renamed to protect physical SSD paths and prevent broken file references.
              </Text>
            </View>
          </View>

          {/* Vault Stats Section */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Vault Statistics</Text>
            <View style={styles.statsGrid}>
              <View style={styles.statBox}>
                <Text style={styles.statValue}>{stats.totalPhotos.toLocaleString()}</Text>
                <Text style={styles.statLabel}>Photos</Text>
              </View>
              <View style={styles.statBox}>
                <Text style={styles.statValue}>{stats.totalVideos.toLocaleString()}</Text>
                <Text style={styles.statLabel}>Videos</Text>
              </View>
              <View style={styles.statBox}>
                <Text style={styles.statValue}>{formatBytes(stats.totalSyncedBytes)}</Text>
                <Text style={styles.statLabel}>Vault Storage</Text>
              </View>
              <View style={styles.statBox}>
                <Text style={styles.statValue}>{stats.sharedCount.toLocaleString()}</Text>
                <Text style={styles.statLabel}>Shared</Text>
              </View>
            </View>
          </View>

          {/* Vault Server Connection */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Vault Connection</Text>
            <Text style={styles.connectionUrl} numberOfLines={1}>
              {serverBaseUrl || 'Not connected'}
            </Text>
            <Text style={styles.connectionNote}>
              Air-Gapped Private LAN • Zero External Cloud
            </Text>
          </View>

          {/* Settings & Diagnostics */}
          {(onNavigateNetwork || onNavigateSync || onNavigateTrash) && (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Settings & Diagnostics</Text>
              {onNavigateNetwork && (
                <TouchableOpacity style={styles.menuRow} onPress={onNavigateNetwork}>
                  <Text style={styles.menuIcon}>🌐</Text>
                  <View style={styles.menuTextContainer}>
                    <Text style={styles.menuTitle}>Network & Server Pairing</Text>
                    <Text style={styles.menuSubtitle}>Auto-discover SSD, manual IP, or QR pairing</Text>
                  </View>
                  <Text style={styles.menuArrow}>➔</Text>
                </TouchableOpacity>
              )}
              {onNavigateSync && (
                <TouchableOpacity style={styles.menuRow} onPress={onNavigateSync}>
                  <Text style={styles.menuIcon}>⚡</Text>
                  <View style={styles.menuTextContainer}>
                    <Text style={styles.menuTitle}>Sync Diagnostics & Free Space</Text>
                    <Text style={styles.menuSubtitle}>View ledger counts & free up phone storage</Text>
                  </View>
                  <Text style={styles.menuArrow}>➔</Text>
                </TouchableOpacity>
              )}
              {onNavigateTrash && (
                <TouchableOpacity style={styles.menuRow} onPress={onNavigateTrash}>
                  <Text style={styles.menuIcon}>🗑️</Text>
                  <View style={styles.menuTextContainer}>
                    <Text style={styles.menuTitle}>Recently Deleted (SSD Trash)</Text>
                    <Text style={styles.menuSubtitle}>View, recover, or permanently purge 30-day trash</Text>
                  </View>
                  <Text style={styles.menuArrow}>➔</Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          {/* Sign Out Button */}
          <TouchableOpacity style={styles.signOutButton} onPress={handleSignOut} activeOpacity={0.8}>
            <Text style={styles.signOutButtonText}>🚪 Sign Out of Memoir Vault</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0a0a0c',
    paddingTop: Platform.OS === 'android' ? (RNStatusBar.currentHeight || 28) : 0,
  },
  keyboardContainer: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#1f1f2e',
  },
  backButton: {
    paddingVertical: 6,
    paddingRight: 12,
  },
  backButtonText: {
    color: '#3b82f6',
    fontSize: 16,
    fontWeight: '600',
  },
  headerTitle: {
    color: '#ffffff',
    fontSize: 18,
    fontWeight: '700',
  },
  headerSpacer: {
    width: 50,
  },
  headerLeftPad: {
    width: 50,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#1f1f2e',
  },
  menuIcon: {
    fontSize: 20,
    marginRight: 12,
  },
  menuTextContainer: {
    flex: 1,
  },
  menuTitle: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '600',
  },
  menuSubtitle: {
    color: '#8b8b9e',
    fontSize: 11,
    marginTop: 2,
  },
  menuArrow: {
    color: '#6b7280',
    fontSize: 14,
    marginLeft: 8,
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },
  avatarSection: {
    alignItems: 'center',
    marginVertical: 16,
  },
  avatarCircle: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: '#3b82f6',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 10,
    borderWidth: 2,
    borderColor: '#60a5fa',
  },
  avatarText: {
    fontSize: 28,
    fontWeight: '800',
    color: '#ffffff',
  },
  profileUsername: {
    fontSize: 18,
    fontWeight: '700',
    color: '#ffffff',
  },
  profileRole: {
    fontSize: 12,
    color: '#8b8b9e',
    marginTop: 2,
  },
  card: {
    backgroundColor: '#16161e',
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#2b2b3d',
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#ffffff',
    marginBottom: 4,
  },
  cardDescription: {
    fontSize: 12,
    color: '#8b8b9e',
    marginBottom: 12,
    lineHeight: 18,
  },
  inputRow: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
  },
  textInput: {
    flex: 1,
    height: 44,
    backgroundColor: '#0a0a0c',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#3b3b4f',
    paddingHorizontal: 12,
    color: '#ffffff',
    fontSize: 15,
  },
  saveButton: {
    height: 44,
    paddingHorizontal: 18,
    backgroundColor: '#3b82f6',
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  saveButtonDisabled: {
    backgroundColor: '#263447',
    opacity: 0.6,
  },
  saveButtonText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
  folderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0a0a0c',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#2b2b3d',
    marginBottom: 10,
  },
  folderIcon: {
    fontSize: 16,
    marginRight: 8,
  },
  folderText: {
    color: '#60a5fa',
    fontSize: 14,
    fontWeight: '600',
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
  },
  lockNotice: {
    backgroundColor: 'rgba(59, 130, 246, 0.1)',
    borderRadius: 8,
    padding: 10,
    borderWidth: 1,
    borderColor: 'rgba(59, 130, 246, 0.2)',
  },
  lockNoticeText: {
    color: '#93c5fd',
    fontSize: 11,
    lineHeight: 16,
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  statBox: {
    flex: 1,
    minWidth: '45%',
    backgroundColor: '#0a0a0c',
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#2b2b3d',
    alignItems: 'center',
  },
  statValue: {
    fontSize: 18,
    fontWeight: '800',
    color: '#ffffff',
    marginBottom: 4,
  },
  statLabel: {
    fontSize: 11,
    color: '#8b8b9e',
  },
  connectionUrl: {
    color: '#4ade80',
    fontSize: 13,
    fontWeight: '600',
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
    marginBottom: 4,
  },
  connectionNote: {
    fontSize: 11,
    color: '#8b8b9e',
  },
  signOutButton: {
    marginTop: 8,
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.3)',
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
  },
  signOutButtonText: {
    color: '#f87171',
    fontSize: 15,
    fontWeight: '700',
  },
});
