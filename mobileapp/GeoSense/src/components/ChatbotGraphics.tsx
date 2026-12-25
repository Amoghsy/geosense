import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import Svg, {
  Circle,
  Defs,
  LinearGradient,
  Path,
  Rect,
  Stop,
} from 'react-native-svg';

interface ChatbotAvatarProps {
  size?: number;
  isOnline?: boolean;
  showStatusDot?: boolean;
}

/**
 * Sleek circular GeoSense AI bot avatar rendered with crisp vector graphics.
 */
export function ChatbotAvatar({
  size = 36,
  isOnline = true,
  showStatusDot = true,
}: ChatbotAvatarProps) {
  const dotSize = Math.max(8, Math.round(size * 0.28));

  return (
    <View style={{ width: size, height: size, position: 'relative' }}>
      <Svg width={size} height={size} viewBox="0 0 48 48">
        <Defs>
          <LinearGradient id="botBg" x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor="#10B981" />
            <Stop offset="100%" stopColor="#065F46" />
          </LinearGradient>
          <LinearGradient id="visorGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <Stop offset="0%" stopColor="#0F172A" />
            <Stop offset="100%" stopColor="#1E293B" />
          </LinearGradient>
        </Defs>

        {/* Outer badge circle */}
        <Circle cx="24" cy="24" r="23" fill="url(#botBg)" stroke="#A7F3D0" strokeWidth="1.5" />

        {/* Antenna */}
        <Path d="M24 7 L24 12" stroke="#ECFDF5" strokeWidth="2.2" strokeLinecap="round" />
        <Circle cx="24" cy="6" r="2.3" fill="#34D399" />

        {/* Bot head */}
        <Rect x="11" y="13" width="26" height="22" rx="8" fill="#ECFDF5" />

        {/* Visor */}
        <Rect x="14.5" y="18" width="19" height="9.5" rx="4.5" fill="url(#visorGrad)" />

        {/* Glowing AI eyes */}
        <Circle cx="20" cy="22.8" r="2.1" fill="#34D399" />
        <Circle cx="28" cy="22.8" r="2.1" fill="#34D399" />

        {/* Friendly smile / audio wave */}
        <Path
          d="M19.5 30.8 Q24 33.4 28.5 30.8"
          stroke="#059669"
          strokeWidth="2"
          strokeLinecap="round"
          fill="none"
        />
      </Svg>

      {showStatusDot && (
        <View
          style={[
            styles.statusDot,
            {
              width: dotSize,
              height: dotSize,
              borderRadius: dotSize / 2,
              backgroundColor: isOnline ? '#22C55E' : '#F59E0B',
            },
          ]}
        />
      )}
    </View>
  );
}

/**
 * Animated radar-pulse hero illustration for the Citizen Assistant welcome state.
 */
export function ChatbotHeroGraphic({ isOnline = true }: { isOnline?: boolean }) {
  const pulseAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(pulseAnim, {
        toValue: 1,
        duration: 2400,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      })
    );
    loop.start();
    return () => loop.stop();
  }, [pulseAnim]);

  const ringScale = pulseAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.9, 1.45],
  });
  const ringOpacity = pulseAnim.interpolate({
    inputRange: [0, 0.7, 1],
    outputRange: [0.45, 0.15, 0],
  });

  return (
    <View style={styles.heroContainer}>
      <Svg
        width="100%"
        height="100%"
        viewBox="0 0 360 116"
        preserveAspectRatio="xMidYMid slice"
        style={styles.heroSvgBg}>
        <Defs>
          <LinearGradient id="skyGrad" x1="0%" y1="0%" x2="0%" y2="100%">
            <Stop offset="0%" stopColor="#ECFDF5" />
            <Stop offset="100%" stopColor="#F8FAFC" />
          </LinearGradient>
          <LinearGradient id="hill1" x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor="#A7F3D0" stopOpacity="0.65" />
            <Stop offset="100%" stopColor="#6EE7B7" stopOpacity="0.35" />
          </LinearGradient>
          <LinearGradient id="hill2" x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor="#34D399" stopOpacity="0.4" />
            <Stop offset="100%" stopColor="#10B981" stopOpacity="0.2" />
          </LinearGradient>
        </Defs>

        <Rect x="0" y="0" width="360" height="116" fill="url(#skyGrad)" />

        {/* Full-width terrain contour hills */}
        <Path
          d="M0 92 Q75 58 165 82 T310 70 L360 84 L360 116 L0 116 Z"
          fill="url(#hill1)"
        />
        <Path
          d="M0 103 Q105 76 205 94 T360 86 L360 116 L0 116 Z"
          fill="url(#hill2)"
        />

        {/* Signal arc waves centered around x=180 */}
        <Path
          d="M134 54 A46 46 0 0 1 226 54"
          stroke="#10B981"
          strokeOpacity="0.22"
          strokeWidth="2"
          strokeDasharray="4 4"
          fill="none"
        />
        <Path
          d="M120 54 A60 60 0 0 1 240 54"
          stroke="#10B981"
          strokeOpacity="0.14"
          strokeWidth="2"
          strokeDasharray="4 4"
          fill="none"
        />
      </Svg>

      <View style={styles.heroAvatarCenter}>
        <Animated.View
          style={[
            styles.pulseRing,
            {
              transform: [{ scale: ringScale }],
              opacity: ringOpacity,
              borderColor: isOnline ? '#10B981' : '#F59E0B',
            },
          ]}
        />
        <ChatbotAvatar size={64} isOnline={isOnline} showStatusDot />
      </View>
    </View>
  );
}

/**
 * Realistic bouncing-dots typing indicator bubble when the assistant is thinking.
 */
export function TypingIndicatorBubble({ isOnline = true }: { isOnline?: boolean }) {
  const dot1 = useRef(new Animated.Value(0)).current;
  const dot2 = useRef(new Animated.Value(0)).current;
  const dot3 = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const animateDot = (val: Animated.Value, delay: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(val, {
            toValue: -5,
            duration: 260,
            easing: Easing.ease,
            useNativeDriver: true,
          }),
          Animated.timing(val, {
            toValue: 0,
            duration: 260,
            easing: Easing.ease,
            useNativeDriver: true,
          }),
          Animated.delay(400 - delay),
        ])
      );

    const a1 = animateDot(dot1, 0);
    const a2 = animateDot(dot2, 140);
    const a3 = animateDot(dot3, 280);
    a1.start();
    a2.start();
    a3.start();
    return () => {
      a1.stop();
      a2.stop();
      a3.stop();
    };
  }, [dot1, dot2, dot3]);

  return (
    <View style={styles.typingRow}>
      <ChatbotAvatar size={32} isOnline={isOnline} showStatusDot={false} />
      <View style={styles.typingBubble}>
        <View style={styles.dotsWrap}>
          <Animated.View style={[styles.typingDot, { transform: [{ translateY: dot1 }] }]} />
          <Animated.View style={[styles.typingDot, { transform: [{ translateY: dot2 }] }]} />
          <Animated.View style={[styles.typingDot, { transform: [{ translateY: dot3 }] }]} />
        </View>
        <Text style={styles.typingLabel}>GeoSense AI is checking safety data...</Text>
      </View>
    </View>
  );
}

/**
 * Visual risk gauge bar rendered inside assistant risk responses.
 */
export function RiskGaugeBar({ score }: { score: number }) {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const barColor =
    clamped >= 70 ? '#DC2626' : clamped >= 45 ? '#D97706' : '#059669';

  return (
    <View style={styles.gaugeTrack}>
      <View style={[styles.gaugeFill, { width: `${clamped}%`, backgroundColor: barColor }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  statusDot: {
    position: 'absolute',
    right: -1,
    bottom: -1,
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  heroContainer: {
    width: '100%',
    height: 116,
    borderRadius: 14,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  heroSvgBg: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  heroAvatarCenter: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  pulseRing: {
    position: 'absolute',
    width: 72,
    height: 72,
    borderRadius: 36,
    borderWidth: 2.5,
  },
  typingRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingVertical: 4,
  },
  typingBubble: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    borderBottomLeftRadius: 4,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  dotsWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 16,
  },
  typingDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#059669',
  },
  typingLabel: {
    fontSize: 12,
    color: '#475569',
    fontWeight: '500',
  },
  gaugeTrack: {
    height: 7,
    backgroundColor: '#DBEAFE',
    borderRadius: 4,
    overflow: 'hidden',
    marginTop: 6,
  },
  gaugeFill: {
    height: '100%',
    borderRadius: 4,
  },
});
