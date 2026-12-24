import { Platform } from 'react-native';
import { geoSenseApi } from './api';
import { ScreenName } from '@/context/AppContext';

let handlerConfigured = false;

function getNotificationsModule(): typeof import('expo-notifications') | null {
  try {
    // Lazy require prevents top-level native module crashes if a dev client needs rebuild
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-notifications') as typeof import('expo-notifications');
    if (!handlerConfigured && mod?.setNotificationHandler) {
      mod.setNotificationHandler({
        handleNotification: async () => ({
          shouldShowAlert: true,
          shouldPlaySound: true,
          shouldSetBadge: true,
          shouldShowBanner: true,
          shouldShowList: true,
        }),
      });
      handlerConfigured = true;
    }
    return mod;
  } catch {
    return null;
  }
}

export async function registerDeviceForPush(
  fcmToken: string,
  platform: 'android' | 'ios' | 'web' = 'android'
): Promise<string | null> {
  if (!geoSenseApi.getToken() || !fcmToken) return null;
  try {
    const res = await geoSenseApi.registerFcmDevice(fcmToken, platform);
    return res.device_id;
  } catch {
    return null;
  }
}

export async function syncDevicePushToken(): Promise<{ ok: boolean; deviceId?: string | null; reason?: string }> {
  if (!geoSenseApi.getToken()) {
    return { ok: false, reason: 'Not authenticated' };
  }
  if (Platform.OS === 'web') {
    return { ok: false, reason: 'Native FCM push tokens are not supported on web' };
  }
  const Notifications = getNotificationsModule();
  if (!Notifications) {
    return { ok: false, reason: 'expo-notifications native module unavailable; rebuild dev client.' };
  }
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('geosense_alerts', {
        name: 'GeoSense Landslide Alerts',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#DC2626',
      });
    }

    const existing = await Notifications.getPermissionsAsync();
    let finalStatus = existing.status;
    if (finalStatus !== 'granted') {
      const req = await Notifications.requestPermissionsAsync();
      finalStatus = req.status;
    }
    if (finalStatus !== 'granted') {
      return { ok: false, reason: 'Notification permission denied' };
    }

    const pushToken = await Notifications.getDevicePushTokenAsync();
    const tokenStr = typeof pushToken?.data === 'string' ? pushToken.data : String(pushToken?.data || '');
    if (!tokenStr) {
      return { ok: false, reason: 'Empty FCM token returned' };
    }

    const plat = Platform.OS === 'ios' ? 'ios' : 'android';
    const deviceId = await registerDeviceForPush(tokenStr, plat);
    return { ok: Boolean(deviceId), deviceId };
  } catch (err: any) {
    return { ok: false, reason: err?.message || 'Push registration failed' };
  }
}

export function resolveAlertDeepLink(alertType?: string, role: 'citizen' | 'officer' = 'citizen'): ScreenName {
  if (role === 'officer') {
    return 'officer-alerts';
  }
  if (alertType === 'HEAVY_RAINFALL') return 'safety-outlook';
  if (alertType === 'VERIFIED_INCIDENT') return 'map';
  return 'alerts';
}
