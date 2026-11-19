/**
 * Multi-User Login & Vault Connection Screen for Memoir Mobile.
 *
 * Allows any family member to sign in to their private account.
 * Persists auth credentials securely in expo-secure-store.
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
import { LoginRequest, LoginResponse, RegisterRequest } from '../types/contracts';

interface LoginScreenProps {
  initialServerUrl?: string;
  deviceId: string;
  onLoginSuccess: (token: string, serverUrl: string, username: string, displayName: string) => void;
}

export const SECURE_STORE_TOKEN_KEY = 'memoir_access_token';
export const SECURE_STORE_USERNAME_KEY = 'memoir_username';
export const SECURE_STORE_DISPLAY_NAME_KEY = 'memoir_display_name';
export const SECURE_STORE_SERVER_URL_KEY = 'memoir_server_url';

export const LoginScreen: React.FC<LoginScreenProps> = ({
  initialServerUrl = '',
  deviceId,
  onLoginSuccess,
}) => {
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [serverUrl, setServerUrl] = useState(initialServerUrl);
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [deviceName, setDeviceName] = useState(
    Platform.OS === 'ios' ? 'Family iPhone' : 'Family Android'
  );
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (initialServerUrl && !serverUrl) {
      setServerUrl(initialServerUrl);
    }
  }, [initialServerUrl, serverUrl]);

  const handleSubmit = async () => {
    const trimmedUrl = serverUrl.trim().replace(/\/+$/, '');
    const trimmedUser = username.trim().toLowerCase();
    const trimmedDisplayName = displayName.trim();

    if (!trimmedUrl) {
      Alert.alert('Missing Server URL', 'Please enter your Memoir vault LAN IP or hostname.');
      return;
    }
    if (authMode === 'register' && !trimmedDisplayName) {
      Alert.alert('Missing Name', 'Please enter your name (e.g. Mom, Joseph, Sarah).');
      return;
    }
    if (!trimmedUser || !password) {
      Alert.alert('Missing Credentials', 'Please enter a username and password.');
      return;
    }
    if (authMode === 'register' && trimmedUser.length < 3) {
      Alert.alert('Invalid Username', 'Username must be at least 3 characters.');
      return;
    }

    setIsLoading(true);

    try {
      const endpoint = authMode === 'register' ? '/api/v1/auth/register' : '/api/v1/auth/login';
      const payload: LoginRequest | RegisterRequest = authMode === 'register'
        ? {
            username: trimmedUser,
            password,
            display_name: trimmedDisplayName,
            device_id: deviceId,
            device_name: deviceName.trim() || 'Mobile Device',
            os_type: Platform.OS === 'ios' ? 'IOS' : 'ANDROID',
            app_version: '2.1.0',
          }
        : {
            username: trimmedUser,
            password,
            device_id: deviceId,
            device_name: deviceName.trim() || 'Mobile Device',
            os_type: Platform.OS === 'ios' ? 'IOS' : 'ANDROID',
            app_version: '2.1.0',
          };

      const res = await fetch(`${trimmedUrl}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        const msg = errorData.detail?.message || errorData.message || `${authMode === 'register' ? 'Registration' : 'Login'} failed (HTTP ${res.status})`;
        Alert.alert(authMode === 'register' ? 'Registration Failed' : 'Authentication Failed', msg);
        setIsLoading(false);
        return;
      }

      const data: LoginResponse = await res.json();

      // Persist auth details securely
      await SecureStore.setItemAsync(SECURE_STORE_TOKEN_KEY, data.access_token);
      await SecureStore.setItemAsync(SECURE_STORE_USERNAME_KEY, trimmedUser);
      await SecureStore.setItemAsync(SECURE_STORE_DISPLAY_NAME_KEY, data.display_name);
      await SecureStore.setItemAsync(SECURE_STORE_SERVER_URL_KEY, trimmedUrl);

      onLoginSuccess(data.access_token, trimmedUrl, trimmedUser, data.display_name);
    } catch (err: any) {
      Alert.alert(
        'Connection Error',
        `Unable to reach Memoir vault at ${trimmedUrl}.\n\nEnsure your phone is connected to the same Wi-Fi network as the vault.`
      );
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.keyboardView}
      >
        <ScrollView contentContainerStyle={styles.scrollContent}>
          {/* Header */}
          <View style={styles.header}>
            <Text style={styles.logoIcon}>💎</Text>
            <Text style={styles.title}>Memoir</Text>
            <Text style={styles.subtitle}>Air-Gapped Private Family Vault</Text>
          </View>

          {/* Form */}
          <View style={styles.card}>
            {/* Mode Switcher */}
            <View style={styles.segmentedContainer}>
              <TouchableOpacity
                style={[styles.segmentButton, authMode === 'login' && styles.segmentButtonActive]}
                onPress={() => setAuthMode('login')}
              >
                <Text
                  style={[
                    styles.segmentButtonText,
                    authMode === 'login' && styles.segmentButtonTextActive,
                  ]}
                >
                  Sign In
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.segmentButton, authMode === 'register' && styles.segmentButtonActive]}
                onPress={() => setAuthMode('register')}
              >
                <Text
                  style={[
                    styles.segmentButtonText,
                    authMode === 'register' && styles.segmentButtonTextActive,
                  ]}
                >
                  Join Vault
                </Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.cardTitle}>
              {authMode === 'register' ? 'Create Family Account' : 'Sign In to Vault'}
            </Text>

            <Text style={styles.label}>Vault Server Address</Text>
            <TextInput
              style={styles.input}
              value={serverUrl}
              onChangeText={setServerUrl}
              placeholder="http://192.168.1.50:8443"
              placeholderTextColor="#555"
              autoCapitalize="none"
              autoCorrect={false}
            />

            {authMode === 'register' && (
              <>
                <Text style={styles.label}>Your Name / Display Name</Text>
                <TextInput
                  style={styles.input}
                  value={displayName}
                  onChangeText={setDisplayName}
                  placeholder="e.g. Mom, Joseph, Sarah"
                  placeholderTextColor="#555"
                />
              </>
            )}

            <Text style={styles.label}>Username</Text>
            <TextInput
              style={styles.input}
              value={username}
              onChangeText={setUsername}
              placeholder="e.g. sahil, joseph, mom"
              placeholderTextColor="#555"
              autoCapitalize="none"
              autoCorrect={false}
            />

            <Text style={styles.label}>Password</Text>
            <TextInput
              style={styles.input}
              value={password}
              onChangeText={setPassword}
              placeholder="Enter password"
              placeholderTextColor="#555"
              secureTextEntry
              autoCapitalize="none"
            />

            <Text style={styles.label}>Device Name</Text>
            <TextInput
              style={styles.input}
              value={deviceName}
              onChangeText={setDeviceName}
              placeholder="e.g. Pixel 8, Dad's iPhone"
              placeholderTextColor="#555"
            />

            <TouchableOpacity
              style={[styles.loginButton, isLoading && styles.buttonDisabled]}
              onPress={handleSubmit}
              disabled={isLoading}
            >
              {isLoading ? (
                <ActivityIndicator color="#fff" size="small" />
              ) : (
                <Text style={styles.loginButtonText}>
                  {authMode === 'register' ? 'Join Family Vault' : 'Connect to Vault'}
                </Text>
              )}
            </TouchableOpacity>
          </View>

          {/* Security Notice */}
          <View style={styles.noticeContainer}>
            <Text style={styles.noticeText}>
              🔒 100% Offline & Private. Your credentials and memories never leave your home network.
            </Text>
          </View>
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
  keyboardView: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingVertical: 32,
    justifyContent: 'center',
  },
  header: {
    alignItems: 'center',
    marginBottom: 32,
  },
  logoIcon: {
    fontSize: 48,
    marginBottom: 12,
  },
  title: {
    fontSize: 32,
    fontWeight: '800',
    color: '#ffffff',
    letterSpacing: 0.5,
  },
  subtitle: {
    fontSize: 14,
    color: '#8b8b9e',
    marginTop: 4,
  },
  card: {
    backgroundColor: '#16161e',
    borderRadius: 16,
    padding: 24,
    borderWidth: 1,
    borderColor: '#232332',
  },
  segmentedContainer: {
    flexDirection: 'row',
    backgroundColor: '#0d0d12',
    borderRadius: 10,
    padding: 4,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: '#2b2b3d',
  },
  segmentButton: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: 8,
  },
  segmentButtonActive: {
    backgroundColor: '#3b82f6',
  },
  segmentButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#8b8b9e',
  },
  segmentButtonTextActive: {
    color: '#ffffff',
    fontWeight: '700',
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#ffffff',
    marginBottom: 20,
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
    color: '#a0a0b8',
    marginBottom: 8,
    marginTop: 12,
  },
  input: {
    backgroundColor: '#0d0d12',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#2b2b3d',
    color: '#ffffff',
    fontSize: 15,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  loginButton: {
    backgroundColor: '#3b82f6',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 24,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  loginButtonText: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '700',
  },
  noticeContainer: {
    marginTop: 24,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  noticeText: {
    fontSize: 12,
    color: '#63637a',
    textAlign: 'center',
    lineHeight: 18,
  },
});
