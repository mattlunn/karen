import { ApplianceEvent, EventStreamMessage, parseEventStream } from './event-stream';

const API_BASE = 'https://api.home-connect.com/api';
// Home Connect sends a KEEP-ALIVE every 55 seconds, so a longer silence means the connection has died.
const EVENT_STREAM_IDLE_TIMEOUT_MS = 3 * 60 * 1000;

export type Appliance = {
  connected: boolean;
  haId: string;
  name: string;
  type: string;
};

export type ProgramOption = {
  key: string;
  value: number | string | boolean;
  unit?: string;
};

export type Program = {
  key: string;
  options: ProgramOption[];
};

export default class ApiClient {
  #getAccessToken: () => Promise<string>;

  constructor(getAccessToken: () => Promise<string>) {
    this.#getAccessToken = getAccessToken;
  }

  async #request(path: string, init: RequestInit = {}): Promise<unknown> {
    const res = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${await this.#getAccessToken()}`,
        Accept: 'application/vnd.bsh.sdk.v1+json',
        'Content-Type': 'application/vnd.bsh.sdk.v1+json',
      },
    });

    if (res.status === 204) {
      return null;
    }

    const body = await res.json();

    if (!res.ok) {
      throw new Error(body.error?.description ?? `Home Connect API returned ${res.status} for ${path}`);
    }

    return body.data;
  }

  async getAppliances(): Promise<Appliance[]> {
    const data = await this.#request('/homeappliances') as { homeappliances: Appliance[] };

    return data.homeappliances;
  }

  async getOperationState(haId: string): Promise<string> {
    const data = await this.#request(`/homeappliances/${haId}/status/BSH.Common.Status.OperationState`) as { value: string };

    return data.value;
  }

  async getStatus(haId: string): Promise<ApplianceEvent[]> {
    const data = await this.#request(`/homeappliances/${haId}/status`) as { status: ApplianceEvent[] };

    return data.status;
  }

  async getSetting(haId: string, key: string): Promise<ApplianceEvent['value']> {
    const data = await this.#request(`/homeappliances/${haId}/settings/${key}`) as { value: ApplianceEvent['value'] };

    return data.value;
  }

  async setSetting(haId: string, key: string, value: ApplianceEvent['value']): Promise<void> {
    await this.#request(`/homeappliances/${haId}/settings/${key}`, {
      method: 'PUT',
      body: JSON.stringify({ data: { key, value } }),
    });
  }

  async getActiveProgram(haId: string): Promise<Program> {
    return await this.#request(`/homeappliances/${haId}/programs/active`) as Program;
  }

  async getCurrentEvents(haId: string): Promise<ApplianceEvent[]> {
    const data = await this.#request(`/homeappliances/${haId}/events`) as { events: ApplianceEvent[] };

    return data.events;
  }

  async openEventStream(): Promise<AsyncGenerator<EventStreamMessage>> {
    const accessToken = await this.#getAccessToken();
    const controller = new AbortController();
    const idleTimeout = setTimeout(() => controller.abort(), EVENT_STREAM_IDLE_TIMEOUT_MS);
    let res: Response;

    try {
      res = await fetch(`${API_BASE}/homeappliances/events`, {
        headers: { Authorization: `Bearer ${accessToken}`, Accept: 'text/event-stream' },
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(idleTimeout);

      throw err;
    }

    if (!res.ok) {
      clearTimeout(idleTimeout);

      throw new Error(`Home Connect event stream returned ${res.status}: ${await res.text()}`);
    }

    async function* chunks(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
      const decoder = new TextDecoder();

      try {
        for await (const bytes of body) {
          idleTimeout.refresh();

          yield decoder.decode(bytes, { stream: true });
        }
      } finally {
        clearTimeout(idleTimeout);
        controller.abort();
      }
    }

    return parseEventStream(chunks(res.body!));
  }

  async startProgram(haId: string, program: Program): Promise<void> {
    await this.#request(`/homeappliances/${haId}/programs/active`, {
      method: 'PUT',
      body: JSON.stringify({ data: program }),
    });
  }

  async stopProgram(haId: string): Promise<void> {
    await this.#request(`/homeappliances/${haId}/programs/active`, { method: 'DELETE' });
  }

  async setActiveProgramOption(haId: string, option: ProgramOption): Promise<void> {
    await this.#request(`/homeappliances/${haId}/programs/active/options/${option.key}`, {
      method: 'PUT',
      body: JSON.stringify({ data: option }),
    });
  }
}
