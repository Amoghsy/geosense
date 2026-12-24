import React from 'react';
import { View, StyleSheet, TouchableOpacity, Text, Platform } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '@/context/AppContext';
import { BottomNavBar } from '@/components/BottomNavBar';

// Authentication & Portal Screens
import { LoginPortalScreen } from '@/screens/auth/LoginPortalScreen';

// Citizen Screens
import { CitizenHomeScreen } from '@/screens/citizen/CitizenHomeScreen';
import { SafetyOutlookScreen } from '@/screens/citizen/SafetyOutlookScreen';
import { LiveRiskMapScreen } from '@/screens/citizen/LiveRiskMapScreen';
import { LocationRiskDetailsScreen } from '@/screens/citizen/LocationRiskDetailsScreen';
import { UnderstandRiskScreen } from '@/screens/citizen/UnderstandRiskScreen';
import { NearbyResourcesScreen } from '@/screens/citizen/NearbyResourcesScreen';
import { ReportIncidentStep1Screen } from '@/screens/citizen/ReportIncidentStep1Screen';
import { ReportIncidentStep2Screen } from '@/screens/citizen/ReportIncidentStep2Screen';
import { ReportIncidentSuccessScreen } from '@/screens/citizen/ReportIncidentSuccessScreen';
import { AlertsScreen } from '@/screens/citizen/AlertsScreen';
import { CitizenProfileScreen } from '@/screens/citizen/CitizenProfileScreen';
import { OfflineMapsScreen } from '@/screens/citizen/OfflineMapsScreen';
import { CitizenAssistantScreen } from '@/screens/citizen/CitizenAssistantScreen';

// Field Officer Screens
import { OfficerLoginScreen } from '@/screens/officer/OfficerLoginScreen';
import { OfficerHomeScreen } from '@/screens/officer/OfficerHomeScreen';
import { OfficerMissionScreen } from '@/screens/officer/OfficerMissionScreen';
import { OfficerIncidentVerificationScreen } from '@/screens/officer/OfficerIncidentVerificationScreen';
import { OfficerNewReportScreen } from '@/screens/officer/OfficerNewReportScreen';
import { OfficerAlertsScreen } from '@/screens/officer/OfficerAlertsScreen';
import { OfficerOfflineScreen } from '@/screens/officer/OfficerOfflineScreen';
import { OfficerProfileScreen } from '@/screens/officer/OfficerProfileScreen';

export default function AppMain() {
  const { currentScreen, role, navigate } = useApp();
  const insets = useSafeAreaInsets();
  const showCitizenFab =
    role === 'citizen' &&
    (currentScreen === 'citizen-home' ||
      currentScreen === 'map' ||
      currentScreen === 'alerts' ||
      currentScreen === 'profile' ||
      currentScreen === 'safety-outlook' ||
      currentScreen === 'location-details' ||
      currentScreen === 'resources' ||
      currentScreen === 'offline-maps');
  const bottomNavOffset = Math.max(insets.bottom, Platform.OS === 'android' ? 14 : 8) + 68;

  const renderScreen = () => {
    switch (currentScreen) {
      // Auth / Portal screen
      case 'login-portal':
        return <LoginPortalScreen />;

      // Citizen screens
      case 'citizen-home':
        return <CitizenHomeScreen />;
      case 'safety-outlook':
        return <SafetyOutlookScreen />;
      case 'map':
        return <LiveRiskMapScreen />;
      case 'location-details':
        return <LocationRiskDetailsScreen />;
      case 'understand-risk':
        return <UnderstandRiskScreen />;
      case 'resources':
        return <NearbyResourcesScreen />;
      case 'report-incident-1':
        return <ReportIncidentStep1Screen />;
      case 'report-incident-2':
        return <ReportIncidentStep2Screen />;
      case 'report-incident-success':
        return <ReportIncidentSuccessScreen />;
      case 'alerts':
        return <AlertsScreen />;
      case 'profile':
        return <CitizenProfileScreen />;
      case 'offline-maps':
        return <OfflineMapsScreen />;
      case 'citizen-assistant':
        return <CitizenAssistantScreen />;

      // Field Officer screens
      case 'officer-login':
        return <OfficerLoginScreen />;
      case 'officer-home':
        return <OfficerHomeScreen />;
      case 'officer-mission':
        return <OfficerMissionScreen />;
      case 'officer-verification':
        return <OfficerIncidentVerificationScreen />;
      case 'officer-report':
        return <OfficerNewReportScreen />;
      case 'officer-alerts':
        return <OfficerAlertsScreen />;
      case 'officer-offline':
        return <OfficerOfflineScreen />;
      case 'officer-profile':
        return <OfficerProfileScreen />;

      default:
        return <LoginPortalScreen />;
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.screenContainer}>{renderScreen()}</View>
      {showCitizenFab && (
        <TouchableOpacity
          style={[styles.fab, { bottom: bottomNavOffset }]}
          onPress={() => navigate('citizen-assistant')}
          activeOpacity={0.88}>
          <MaterialCommunityIcons name="robot-happy-outline" size={22} color="#FFFFFF" />
          <Text style={styles.fabText}>Emergency AI</Text>
        </TouchableOpacity>
      )}
      <BottomNavBar />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  screenContainer: {
    flex: 1,
  },
  fab: {
    position: 'absolute',
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#0D5C3A',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 28,
    borderWidth: 1.5,
    borderColor: '#10B981',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.22,
    shadowRadius: 8,
    elevation: 6,
    zIndex: 50,
  },
  fabText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
});
