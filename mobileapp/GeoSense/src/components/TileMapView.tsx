import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  Image,
  StyleSheet,
  TouchableOpacity,
  PanResponder,
  LayoutChangeEvent,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import {
  buildTileUrl,
  DEFAULT_TILE_ATTRIBUTION,
  getLocalTileUri,
} from '@/services/offlineMapService';

export interface MapMarker {
  id: string;
  title: string;
  subtitle?: string;
  latitude: number;
  longitude: number;
  color: string;
  kind?: 'hotspot' | 'resource' | 'selected' | 'device';
  raw?: any;
}

interface TileMapViewProps {
  centerLat: number;
  centerLon: number;
  zoom?: number;
  height?: number;
  isOnline: boolean;
  markers?: MapMarker[];
  onMarkerPress?: (marker: MapMarker) => void;
  onMapPress?: (lat: number, lon: number) => void;
  onCenterChange?: (lat: number, lon: number, zoom: number) => void;
}

function exactLonToTileX(lon: number, zoom: number): number {
  return ((lon + 180) / 360) * Math.pow(2, zoom);
}

function exactLatToTileY(lat: number, zoom: number): number {
  const rad = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * Math.pow(2, zoom);
}

function tileXToLon(x: number, zoom: number): number {
  return (x / Math.pow(2, zoom)) * 360 - 180;
}

function tileYToLat(y: number, zoom: number): number {
  const n = Math.PI - (2 * Math.PI * y) / Math.pow(2, zoom);
  return (180 / Math.PI) * Math.atan(Math.sinh(n));
}

export function TileMapView({
  centerLat,
  centerLon,
  zoom: initialZoom = 11,
  height = 360,
  isOnline,
  markers = [],
  onMarkerPress,
  onMapPress,
  onCenterChange,
}: TileMapViewProps) {
  const [viewSize, setViewSize] = useState({ width: 360, height });
  const [zoom, setZoom] = useState(initialZoom);
  const [lat, setLat] = useState(centerLat);
  const [lon, setLon] = useState(centerLon);
  const [localTileMap, setLocalTileMap] = useState<Record<string, string | null>>({});

  useEffect(() => {
    setLat(centerLat);
    setLon(centerLon);
  }, [centerLat, centerLon]);

  useEffect(() => {
    setZoom(initialZoom);
  }, [initialZoom]);

  const dragStartRef = useRef({ tx: 0, ty: 0, moved: false });
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const latRef = useRef(lat);
  latRef.current = lat;
  const lonRef = useRef(lon);
  lonRef.current = lon;

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_, gs) => Math.abs(gs.dx) > 3 || Math.abs(gs.dy) > 3,
        onPanResponderGrant: () => {
          dragStartRef.current = {
            tx: exactLonToTileX(lonRef.current, zoomRef.current),
            ty: exactLatToTileY(latRef.current, zoomRef.current),
            moved: false,
          };
        },
        onPanResponderMove: (_, gs) => {
          if (Math.hypot(gs.dx, gs.dy) > 4) {
            dragStartRef.current.moved = true;
          }
          const nextTx = dragStartRef.current.tx - gs.dx / 256;
          const nextTy = dragStartRef.current.ty - gs.dy / 256;
          const nLat = Math.max(-80, Math.min(80, tileYToLat(nextTy, zoomRef.current)));
          const nLon = Math.max(-179.9, Math.min(179.9, tileXToLon(nextTx, zoomRef.current)));
          setLat(nLat);
          setLon(nLon);
        },
        onPanResponderRelease: (evt) => {
          if (!dragStartRef.current.moved && onMapPress) {
            const { locationX, locationY } = evt.nativeEvent;
            const cTx = exactLonToTileX(lonRef.current, zoomRef.current);
            const cTy = exactLatToTileY(latRef.current, zoomRef.current);
            const clickTx = cTx + (locationX - viewSize.width / 2) / 256;
            const clickTy = cTy + (locationY - viewSize.height / 2) / 256;
            onMapPress(tileYToLat(clickTy, zoomRef.current), tileXToLon(clickTx, zoomRef.current));
          } else if (dragStartRef.current.moved && onCenterChange) {
            onCenterChange(latRef.current, lonRef.current, zoomRef.current);
          }
        },
      }),
    [onMapPress, onCenterChange, viewSize.width, viewSize.height]
  );

  const cTx = exactLonToTileX(lon, zoom);
  const cTy = exactLatToTileY(lat, zoom);
  const w = viewSize.width;
  const h = viewSize.height;

  const minTx = Math.floor(cTx - w / 512);
  const maxTx = Math.floor(cTx + w / 512);
  const minTy = Math.floor(cTy - h / 512);
  const maxTy = Math.floor(cTy + h / 512);
  const maxIdx = Math.pow(2, zoom) - 1;

  const visibleTiles = useMemo(() => {
    const arr: { key: string; z: number; x: number; y: number; left: number; top: number }[] = [];
    for (let tx = minTx; tx <= maxTx; tx++) {
      for (let ty = minTy; ty <= maxTy; ty++) {
        if (tx < 0 || tx > maxIdx || ty < 0 || ty > maxIdx) continue;
        arr.push({
          key: `${zoom}/${tx}/${ty}`,
          z: zoom,
          x: tx,
          y: ty,
          left: w / 2 + (tx - cTx) * 256,
          top: h / 2 + (ty - cTy) * 256,
        });
      }
    }
    return arr;
  }, [zoom, minTx, maxTx, minTy, maxTy, maxIdx, w, h, cTx, cTy]);

  useEffect(() => {
    let active = true;
    visibleTiles.forEach((t) => {
      if (localTileMap[t.key] !== undefined) return;
      getLocalTileUri(t.z, t.x, t.y).then((uri) => {
        if (active) {
          setLocalTileMap((prev) => (prev[t.key] === uri ? prev : { ...prev, [t.key]: uri }));
        }
      });
    });
    return () => {
      active = false;
    };
  }, [visibleTiles, localTileMap]);

  const handleLayout = (e: LayoutChangeEvent) => {
    const { width: lw, height: lh } = e.nativeEvent.layout;
    if (lw > 0 && lh > 0 && (Math.abs(lw - viewSize.width) > 2 || Math.abs(lh - viewSize.height) > 2)) {
      setViewSize({ width: lw, height: lh });
    }
  };

  const adjustZoom = (delta: number) => {
    const nextZ = Math.max(6, Math.min(15, zoom + delta));
    setZoom(nextZ);
    onCenterChange?.(lat, lon, nextZ);
  };

  return (
    <View style={[styles.container, { height }]} onLayout={handleLayout} {...panResponder.panHandlers}>
      {visibleTiles.map((t) => {
        const localUri = localTileMap[t.key];
        const uri = localUri || (isOnline ? buildTileUrl(t.z, t.x, t.y) : null);
        return (
          <View
            key={t.key}
            style={[
              styles.tileCell,
              {
                left: t.left,
                top: t.top,
              },
            ]}>
            {uri ? (
              <Image source={{ uri }} style={styles.tileImg} resizeMode="cover" />
            ) : (
              <View style={styles.missingTile}>
                <Text style={styles.missingTileText}>Tile not cached</Text>
              </View>
            )}
          </View>
        );
      })}

      {/* Markers */}
      {markers.map((m) => {
        const px = w / 2 + (exactLonToTileX(m.longitude, zoom) - cTx) * 256;
        const py = h / 2 + (exactLatToTileY(m.latitude, zoom) - cTy) * 256;
        if (px < -20 || px > w + 20 || py < -20 || py > h + 20) return null;
        return (
          <TouchableOpacity
            key={m.id}
            onPress={() => onMarkerPress?.(m)}
            activeOpacity={0.85}
            style={[styles.markerWrap, { left: px - 12, top: py - 12 }]}>
            <View style={[styles.markerDot, { backgroundColor: m.color }]}>
              {m.kind === 'selected' && <View style={styles.selectedInnerDot} />}
            </View>
            <View style={styles.markerLabelBox}>
              <Text numberOfLines={1} style={styles.markerLabelText}>
                {m.title}
              </Text>
            </View>
          </TouchableOpacity>
        );
      })}

      {/* Zoom Controls */}
      <View style={styles.controlsCol}>
        <TouchableOpacity style={styles.ctrlBtn} onPress={() => adjustZoom(1)}>
          <Feather name="plus" size={16} color="#0F172A" />
        </TouchableOpacity>
        <TouchableOpacity style={styles.ctrlBtn} onPress={() => adjustZoom(-1)}>
          <Feather name="minus" size={16} color="#0F172A" />
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.ctrlBtn}
          onPress={() => {
            setLat(centerLat);
            setLon(centerLon);
            setZoom(initialZoom);
          }}>
          <Feather name="crosshair" size={16} color="#00875A" />
        </TouchableOpacity>
      </View>

      {/* Top-left Status Badge */}
      <View style={[styles.modePill, isOnline ? styles.modeOnline : styles.modeOffline]}>
        <View style={[styles.modeDot, { backgroundColor: isOnline ? '#10B981' : '#F59E0B' }]} />
        <Text style={styles.modeText}>
          {isOnline ? `Live Tiles · Z${zoom}` : `Offline Cache · Z${zoom}`}
        </Text>
      </View>

      {/* Attribution */}
      <View style={styles.attrPill}>
        <Text style={styles.attrText}>{DEFAULT_TILE_ATTRIBUTION}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    backgroundColor: '#E2EAE5',
    borderRadius: 16,
    overflow: 'hidden',
    position: 'relative',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  tileCell: {
    position: 'absolute',
    width: 256,
    height: 256,
  },
  tileImg: {
    width: 256,
    height: 256,
  },
  missingTile: {
    width: 256,
    height: 256,
    backgroundColor: '#F1F5F9',
    borderWidth: 0.5,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  missingTileText: {
    fontSize: 10,
    color: '#94A3B8',
    fontWeight: '600',
  },
  markerWrap: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  markerDot: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 4,
  },
  selectedInnerDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#FFFFFF',
  },
  markerLabelBox: {
    backgroundColor: 'rgba(255,255,255,0.92)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    maxWidth: 140,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  markerLabelText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#0F172A',
  },
  controlsCol: {
    position: 'absolute',
    right: 10,
    top: 10,
    gap: 6,
  },
  ctrlBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.94)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 2,
  },
  modePill: {
    position: 'absolute',
    left: 10,
    top: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.94)',
    borderWidth: 1,
  },
  modeOnline: {
    borderColor: '#A7F3D0',
  },
  modeOffline: {
    borderColor: '#FDE68A',
  },
  modeDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  modeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#0F172A',
  },
  attrPill: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    backgroundColor: 'rgba(255,255,255,0.86)',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  attrText: {
    fontSize: 9,
    color: '#475569',
    fontWeight: '600',
  },
});
