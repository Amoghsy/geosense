import React from 'react';
import { View, Text, Image, StyleSheet } from 'react-native';

interface GeoSenseLogoProps {
  color?: string;
  textColor?: string;
  size?: number;
  showText?: boolean;
  textSize?: number;
}

export function GeoSenseLogo({
  textColor = '#0F172A',
  size = 32,
  showText = true,
  textSize = 22,
}: GeoSenseLogoProps) {
  return (
    <View style={styles.container}>
      <Image
        source={require('../../assets/images/icon.png')}
        style={{
          width: size,
          height: size,
          borderRadius: Math.round(size * 0.24),
          backgroundColor: '#FFFFFF',
        }}
        resizeMode="contain"
      />
      {showText && (
        <Text style={[styles.text, { color: textColor, fontSize: textSize }]}>
          Geo<Text style={{ fontWeight: '700' }}>Sense</Text>
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  text: {
    fontWeight: '600',
    letterSpacing: -0.5,
  },
});

