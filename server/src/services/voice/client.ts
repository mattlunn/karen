import config from '../../config';

export interface ProxySatellite {
  id: string;
  connected: boolean;
}

export type TimerEvent = 'started' | 'updated' | 'cancelled' | 'finished';

async function request<T>(path: string, method: 'GET' | 'POST' = 'GET', body?: unknown): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${config.voice.proxy_api_token}`,
  };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(`${config.voice.proxy_url}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (!response.ok) {
    throw new Error(`esphome-voice-http-proxy request failed (${response.status} ${method} ${path}): ${await response.text()}`);
  }

  return response.json();
}

export function listSatellites(): Promise<ProxySatellite[]> {
  return request('/satellites');
}

export async function announce(satelliteId: string, announcement: { text: string; voice?: string } | { media_url: string }): Promise<void> {
  await request(`/satellites/${satelliteId}/announce`, 'POST', announcement);
}

export async function sendTimerEvent(
  satelliteId: string,
  timerId: string,
  event: TimerEvent,
  name: string | null,
  totalSeconds: number,
  secondsLeft: number
): Promise<void> {
  await request(`/satellites/${satelliteId}/timers/${timerId}`, 'POST', {
    event,
    name,
    total_seconds: totalSeconds,
    seconds_left: secondsLeft,
    is_active: event !== 'cancelled' && event !== 'finished',
  });
}
