import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { geoSenseApi } from '@/services/api';

interface BackendUrlModalProps {
  visible: boolean;
  onClose: () => void;
}

/**
 * Settings modal for configuring a custom backend API URL or resetting to the default URL.
 */
export function BackendUrlModal({ visible, onClose }: BackendUrlModalProps) {
  const defaultUrl = geoSenseApi.getDefaultBaseUrl();
  const [urlInput, setUrlInput] = useState(geoSenseApi.getBaseUrl());
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (visible) {
      setUrlInput(geoSenseApi.getBaseUrl());
      setStatusMsg(null);
    }
  }, [visible]);

  const isDefaultSelected = urlInput.trim().replace(/\/+$/, '') === defaultUrl;

  const normalizeAndValidate = (raw: string): string | null => {
    const trimmed = raw.trim().replace(/\/+$/, '');
    if (!trimmed) return null;
    if (!/^https?:\/\/.+/i.test(trimmed)) {
      return null;
    }
    return trimmed;
  };

  const handleTestConnection = async () => {
    const valid = normalizeAndValidate(urlInput);
    if (!valid) {
      setStatusMsg({
        type: 'err',
        text: 'Enter a valid URL starting with http:// or https://',
      });
      return;
    }

    setTesting(true);
    setStatusMsg(null);
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 6000) : null;

    try {
      const res = await fetch(`${valid}/health`, {
        method: 'GET',
        signal: controller?.signal,
      });
      if (res.ok) {
        setStatusMsg({ type: 'ok', text: `Connected successfully (${res.status} OK)` });
      } else {
        setStatusMsg({ type: 'err', text: `Server responded with status ${res.status}` });
      }
    } catch (err: any) {
      setStatusMsg({
        type: 'err',
        text: err?.name === 'AbortError' ? 'Connection timed out (6s)' : 'Could not reach server',
      });
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      setTesting(false);
    }
  };

  const handleSetDefault = async () => {
    setSaving(true);
    try {
      const next = await geoSenseApi.resetBaseUrlToDefault();
      setUrlInput(next);
      setStatusMsg({ type: 'ok', text: 'Reset to default backend URL.' });
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async () => {
    const valid = normalizeAndValidate(urlInput);
    if (!valid) {
      setStatusMsg({
        type: 'err',
        text: 'Enter a valid URL starting with http:// or https://',
      });
      return;
    }
    setSaving(true);
    try {
      await geoSenseApi.setCustomBaseUrl(valid === defaultUrl ? null : valid);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.headerRow}>
            <View style={styles.titleWrap}>
              <View style={styles.iconCircle}>
                <Feather name="server" size={18} color="#00875A" />
              </View>
              <View>
                <Text style={styles.title}>Backend Server Settings</Text>
                <Text style={styles.subtitle}>Configure API endpoint URL</Text>
              </View>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Feather name="x" size={20} color="#64748B" />
            </TouchableOpacity>
          </View>

          <View style={styles.activeBadgeRow}>
            <View style={[styles.modeBadge, isDefaultSelected ? styles.modeBadgeDefault : styles.modeBadgeCustom]}>
              <Text style={[styles.modeBadgeText, isDefaultSelected ? { color: '#065F46' } : { color: '#1D4ED8' }]}>
                {isDefaultSelected ? 'DEFAULT URL' : 'CUSTOM URL'}
              </Text>
            </View>
            <Text style={styles.defaultHint} numberOfLines={1}>
              Default: {defaultUrl}
            </Text>
          </View>

          <Text style={styles.label}>Backend URL</Text>
          <TextInput
            value={urlInput}
            onChangeText={(val) => {
              setUrlInput(val);
              setStatusMsg(null);
            }}
            placeholder={defaultUrl}
            placeholderTextColor="#94A3B8"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            style={styles.input}
          />

          {statusMsg && (
            <View
              style={[
                styles.statusBox,
                statusMsg.type === 'ok' ? styles.statusBoxOk : styles.statusBoxErr,
              ]}>
              <Feather
                name={statusMsg.type === 'ok' ? 'check-circle' : 'alert-circle'}
                size={15}
                color={statusMsg.type === 'ok' ? '#059669' : '#DC2626'}
              />
              <Text
                style={[
                  styles.statusText,
                  { color: statusMsg.type === 'ok' ? '#065F46' : '#B91C1C' },
                ]}>
                {statusMsg.text}
              </Text>
            </View>
          )}

          <View style={styles.secondaryActions}>
            <TouchableOpacity
              style={styles.outlineBtn}
              onPress={handleTestConnection}
              disabled={testing || saving}>
              {testing ? (
                <ActivityIndicator size="small" color="#0F172A" />
              ) : (
                <Feather name="activity" size={14} color="#0F172A" />
              )}
              <Text style={styles.outlineBtnText}>Test Connection</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.outlineBtn, { borderColor: '#10B981', backgroundColor: '#ECFDF5' }]}
              onPress={handleSetDefault}
              disabled={saving || testing}>
              <Feather name="rotate-ccw" size={14} color="#065F46" />
              <Text style={[styles.outlineBtnText, { color: '#065F46' }]}>Use Default URL</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.footerRow}>
            <TouchableOpacity style={styles.cancelBtn} onPress={onClose} disabled={saving}>
              <Text style={styles.cancelBtnText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.saveBtn} onPress={handleSave} disabled={saving}>
              {saving ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.saveBtnText}>Save URL</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.58)',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  titleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  iconCircle: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
  },
  subtitle: {
    fontSize: 12,
    color: '#64748B',
  },
  closeBtn: {
    padding: 4,
  },
  activeBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  modeBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  modeBadgeDefault: {
    backgroundColor: '#DCFCE7',
  },
  modeBadgeCustom: {
    backgroundColor: '#DBEAFE',
  },
  modeBadgeText: {
    fontSize: 10,
    fontWeight: '800',
  },
  defaultHint: {
    fontSize: 11,
    color: '#64748B',
    flex: 1,
  },
  label: {
    fontSize: 12,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 6,
  },
  input: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 14,
    color: '#0F172A',
  },
  statusBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
    padding: 10,
    borderRadius: 10,
  },
  statusBoxOk: {
    backgroundColor: '#ECFDF5',
  },
  statusBoxErr: {
    backgroundColor: '#FEF2F2',
  },
  statusText: {
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
  },
  secondaryActions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
  },
  outlineBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingVertical: 9,
    paddingHorizontal: 8,
    backgroundColor: '#F8FAFC',
  },
  outlineBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
  },
  footerRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 16,
  },
  cancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
  },
  cancelBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#475569',
  },
  saveBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#00875A',
    alignItems: 'center',
  },
  saveBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
