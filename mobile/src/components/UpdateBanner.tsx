/**
 * 1-Tap Android LAN APK Update Banner Component for Memoir Mobile.
 *
 * Checks latest version manifest on Memoir SSD server.
 * Provides 1-tap download, SHA-256 validation, and native package installer launch.
 */

import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { checkForApkUpdate, downloadAndInstallApk, UpdateCheckResult } from '../services/apk_updater';

interface UpdateBannerProps {
  serverBaseUrl: string;
}

export const UpdateBanner: React.FC<UpdateBannerProps> = ({ serverBaseUrl }) => {
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);
  const [progressPercent, setProgressPercent] = useState<number>(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isDismissed, setIsDismissed] = useState(false);

  useEffect(() => {
    if (Platform.OS !== 'android' || !serverBaseUrl) return;

    let isMounted = true;
    checkForApkUpdate(serverBaseUrl).then((result) => {
      if (isMounted && result?.hasUpdate) {
        setUpdateInfo(result);
      }
    });

    return () => {
      isMounted = false;
    };
  }, [serverBaseUrl]);

  if (Platform.OS !== 'android' || !updateInfo || isDismissed) {
    return null;
  }

  const handleInstall = async () => {
    try {
      setIsUpdating(true);
      setErrorMessage(null);
      await downloadAndInstallApk(serverBaseUrl, updateInfo.apkSha256, (pct) => {
        setProgressPercent(pct);
      });
    } catch (err: any) {
      setErrorMessage(err.message || 'Update failed');
    } finally {
      setIsUpdating(false);
    }
  };

  return (
    <View style={styles.bannerContainer}>
      <View style={styles.textContainer}>
        <Text style={styles.titleText}>
          Update Available: v{updateInfo.latestVersion}
        </Text>
        <Text style={styles.subText}>
          {updateInfo.changelog || 'Tap to install the latest Memoir release over LAN'}
        </Text>
        {errorMessage && <Text style={styles.errorText}>{errorMessage}</Text>}
      </View>

      <View style={styles.actionContainer}>
        {isUpdating ? (
          <View style={styles.progressRow}>
            <ActivityIndicator size="small" color="#fff" />
            <Text style={styles.progressText}>{progressPercent}%</Text>
          </View>
        ) : (
          <TouchableOpacity style={styles.updateButton} onPress={handleInstall}>
            <Text style={styles.updateButtonText}>Install</Text>
          </TouchableOpacity>
        )}

        <TouchableOpacity style={styles.dismissButton} onPress={() => setIsDismissed(true)}>
          <Text style={styles.dismissButtonText}>✕</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  bannerContainer: {
    backgroundColor: '#1b4332',
    paddingHorizontal: 16,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    borderBottomColor: '#2d6a4f',
  },
  textContainer: {
    flex: 1,
    marginRight: 10,
  },
  titleText: {
    color: '#d8f3dc',
    fontSize: 14,
    fontWeight: '700',
  },
  subText: {
    color: '#95d5b2',
    fontSize: 12,
    marginTop: 2,
  },
  errorText: {
    color: '#ff8787',
    fontSize: 11,
    marginTop: 4,
  },
  actionContainer: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  progressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
  },
  progressText: {
    color: '#fff',
    fontSize: 12,
    marginLeft: 6,
    fontWeight: '600',
  },
  updateButton: {
    backgroundColor: '#40916c',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 6,
    marginRight: 8,
  },
  updateButtonText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: 'bold',
  },
  dismissButton: {
    padding: 6,
  },
  dismissButtonText: {
    color: '#95d5b2',
    fontSize: 14,
  },
});
