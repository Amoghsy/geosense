import React, { useCallback, useEffect } from 'react';
import { View } from 'react-native';
import { Slot } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppProvider } from '@/context/AppContext';

export default function RootLayout() {
  const hideSplash = useCallback(() => {
    try {
      if (typeof (SplashScreen as any).hide === 'function') {
        (SplashScreen as any).hide();
      }
    } catch {
      // ignore
    }
    SplashScreen.hideAsync().catch(() => {});
  }, []);

  useEffect(() => {
    hideSplash();
    const t = setTimeout(hideSplash, 400);
    return () => clearTimeout(t);
  }, [hideSplash]);

  return (
    <View style={{ flex: 1, backgroundColor: '#F8FAFC' }} onLayout={hideSplash}>
      <SafeAreaProvider>
        <AppProvider>
          <Slot />
        </AppProvider>
      </SafeAreaProvider>
    </View>
  );
}
