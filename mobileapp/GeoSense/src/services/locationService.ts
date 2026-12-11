import * as Location from 'expo-location';
import { Platform } from 'react-native';
import { StoredLocation } from './offlineStorage';

export interface DeviceLocationResult {
  ok: boolean;
  location?: StoredLocation;
  permissionStatus: 'granted' | 'denied' | 'services_disabled' | 'unavailable';
  message: string;
}

export async function checkForegroundLocationPermission(): Promise<'granted' | 'denied' | 'undetermined'> {
  try {
    const { status } = await Location.getForegroundPermissionsAsync();
    if (status === 'granted') return 'granted';
    if (status === 'denied') return 'denied';
    return 'undetermined';
  } catch {
    return 'denied';
  }
}

export async function reverseGeocodeCoords(latitude: number, longitude: number): Promise<string | null> {
  try {
    const geo = await Location.reverseGeocodeAsync({ latitude, longitude });
    if (geo && geo.length > 0) {
      const g = geo[0];
      const parts = [g.city || g.subregion || g.district || g.name, g.region].filter(Boolean);
      if (parts.length > 0) {
        return parts.join(', ');
      }
    }
  } catch {
    // ignore native geocoder errors
  }
  try {
    const resp = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${latitude}&lon=${longitude}&zoom=12`,
      { headers: { 'User-Agent': 'GeoSense-Mobile/1.0' } }
    );
    if (resp.ok) {
      const data = await resp.json();
      const addr = data?.address || {};
      const city = addr.village || addr.town || addr.city || addr.county || addr.state_district;
      const state = addr.state;
      const parts = [city, state].filter(Boolean);
      if (parts.length > 0) return parts.join(', ');
      if (data?.display_name) {
        return String(data.display_name).split(',').slice(0, 2).join(',').trim();
      }
    }
  } catch {
    // ignore offline/network errors
  }
  return null;
}

export async function getCurrentDeviceLocation(promptIfNeeded = true): Promise<DeviceLocationResult> {
  try {
    if (Platform.OS !== 'web') {
      const servicesOn = await Location.hasServicesEnabledAsync().catch(() => true);
      if (!servicesOn) {
        return {
          ok: false,
          permissionStatus: 'services_disabled',
          message: 'Device location services (GPS) are turned off. Select a location manually or enable GPS.',
        };
      }
    }

    let perm = await Location.getForegroundPermissionsAsync();
    if (perm.status !== 'granted' && promptIfNeeded && perm.canAskAgain !== false) {
      perm = await Location.requestForegroundPermissionsAsync();
    }

    if (perm.status !== 'granted') {
      return {
        ok: false,
        permissionStatus: 'denied',
        message: 'Location permission was denied. You can still search or choose a monitoring location manually.',
      };
    }

    const pos = await Promise.race<Location.LocationObject>([
      Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('GPS request timed out (10s)')), 10000)
      ),
    ]);

    const lat = pos.coords.latitude;
    const lon = pos.coords.longitude;
    let label = `${lat.toFixed(4)}° N, ${lon.toFixed(4)}° E`;

    try {
      const geo = await Location.reverseGeocodeAsync({ latitude: lat, longitude: lon });
      if (geo && geo.length > 0) {
        const g = geo[0];
        const parts = [g.city || g.subregion || g.district || g.name, g.region].filter(Boolean);
        if (parts.length > 0) {
          label = parts.join(', ');
        }
      }
    } catch {
      // keep formatted coordinate label if reverse geocoder is unavailable offline
    }

    return {
      ok: true,
      permissionStatus: 'granted',
      location: {
        name: label,
        latitude: lat,
        longitude: lon,
        source: 'device',
        updatedAt: new Date().toISOString(),
      },
      message: 'Device location updated.',
    };
  } catch (err: any) {
    return {
      ok: false,
      permissionStatus: 'unavailable',
      message: err?.message || 'Unable to read device GPS coordinates.',
    };
  }
}
