import { geoSenseApi } from './api';
import { loadOfflineQueue, saveOfflineQueue, QueuedOperation } from './offlineStorage';

const BACKOFF_MS = [5000, 15000, 45000, 120000];

function isPermanentError(err: any): boolean {
  const status = typeof err?.status === 'number' ? err.status : 0;
  if (status >= 400 && status < 500 && status !== 408 && status !== 409 && status !== 429) {
    return true;
  }
  const m = String(err?.message || '').toLowerCase();
  return (
    m.includes('(400)') ||
    m.includes('(401)') ||
    m.includes('(403)') ||
    m.includes('(422)') ||
    m.includes('validation') ||
    m.includes('unauthorized')
  );
}

export function createOperationId(): string {
  return `op_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export async function enqueueIncidentReport(payload: {
  incident_category: string;
  description: string;
  latitude: number;
  longitude: number;
  location_name?: string;
  state?: string;
  district?: string;
  incident_time?: string;
  contact_info?: string;
  photoUri?: string;
}): Promise<QueuedOperation> {
  if (!payload.description || !payload.description.trim()) {
    throw new Error('Incident description is required.');
  }
  const op: QueuedOperation = {
    operationId: createOperationId(),
    type: 'submit_incident',
    payload: {
      ...payload,
      client_operation_id: undefined,
    },
    createdAt: new Date().toISOString(),
    status: 'queued',
    retryCount: 0,
  };
  op.payload.client_operation_id = op.operationId;
  const current = await loadOfflineQueue();
  const next = [op, ...current].slice(0, 50);
  await saveOfflineQueue(next);
  return op;
}

export async function flushOfflineQueue(forceRetry = false): Promise<{
  synced: number;
  failed: number;
  remaining: number;
  queue: QueuedOperation[];
}> {
  const queue = await loadOfflineQueue();
  if (!geoSenseApi.getToken() || queue.length === 0) {
    return {
      synced: 0,
      failed: queue.filter((q) => q.status === 'failed').length,
      remaining: queue.filter((q) => q.status === 'queued').length,
      queue,
    };
  }

  let synced = 0;
  let failed = 0;
  const now = Date.now();
  const updated: QueuedOperation[] = [];

  for (const item of queue) {
    if (item.status === 'synced') {
      updated.push(item);
      continue;
    }
    if (item.status === 'failed' || (!forceRetry && item.nextRetryAt && item.nextRetryAt > now)) {
      if (item.status === 'failed') failed++;
      updated.push(item);
      continue;
    }

    try {
      const res = await geoSenseApi.submitIncident({
        ...item.payload,
        client_operation_id: item.operationId,
      });
      synced++;
      updated.push({
        ...item,
        status: 'synced',
        serverId: res.incident_id,
        lastError: undefined,
      });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 0;
      const msg = err?.message || 'Sync error';
      if (status === 409 || msg.includes('(409)') || msg.toLowerCase().includes('duplicate')) {
        synced++;
        updated.push({
          ...item,
          status: 'synced',
          lastError: undefined,
        });
      } else if (isPermanentError(err)) {
        failed++;
        updated.push({
          ...item,
          status: 'failed',
          lastError: msg,
        });
      } else {
        const nextRetry = item.retryCount + 1;
        const delay = BACKOFF_MS[Math.min(nextRetry - 1, BACKOFF_MS.length - 1)];
        updated.push({
          ...item,
          status: 'queued',
          retryCount: nextRetry,
          nextRetryAt: now + delay,
          lastError: msg,
        });
      }
    }
  }

  await saveOfflineQueue(updated);
  return {
    synced,
    failed,
    remaining: updated.filter((q) => q.status === 'queued').length,
    queue: updated,
  };
}

export async function clearFailedQueueItems(): Promise<QueuedOperation[]> {
  const queue = await loadOfflineQueue();
  const next = queue.filter((q) => q.status !== 'failed');
  await saveOfflineQueue(next);
  return next;
}
