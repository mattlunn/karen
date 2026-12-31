import type { AccountConfig } from '../../../config';
import type { TariffPeriod } from '../../../helpers/tariffs';

export interface TelemetryReading {
  readAt: Date;
  demandWatts: number;
}

export interface RateInterval {
  start: Date;
  end: Date; // clamped to the fetch window; only `start` and `value` are persisted
  value: number; // pence (inc. VAT)
}

interface RateResult {
  value_inc_vat: number;
  valid_from: string;
  valid_to: string | null;
}

// Kraken (GraphQL) tokens are short-lived (~1h). Cache and refresh ahead of expiry
// rather than re-authenticating on every telemetry poll.
let cachedToken: { token: string; expiresAt: number } | null = null;

async function graphqlRequest<T>(account: AccountConfig, query: string, variables: Record<string, unknown>, authToken?: string): Promise<T> {
  let response;

  try {
    response = await fetch(`${account.base_url}/v1/graphql/`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(authToken && { Authorization: authToken })
      },
      body: JSON.stringify({ query, variables })
    });
  } catch (e: any) {
    throw new Error(`Kraken GraphQL request failed: ${e.message}`);
  }

  if (!response.ok) {
    throw new Error(`Kraken GraphQL request failed with HTTP status ${response.status}: ${await response.text()}`);
  }

  const body = await response.json() as { data: T; errors?: { message: string }[] };

  if (body.errors) {
    throw new Error(`Kraken GraphQL request failed: ${body.errors.map(e => e.message).join(', ')}`);
  }

  return body.data;
}

async function getGraphQLToken(account: AccountConfig): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60 * 1000) {
    return cachedToken.token;
  }

  const data = await graphqlRequest<{ obtainKrakenToken: { token: string } }>(
    account,
    `mutation krakenTokenAuthentication($apiKey: String!) {
      obtainKrakenToken(input: { APIKey: $apiKey }) { token }
    }`,
    { apiKey: account.api_key }
  );

  const token = data.obtainKrakenToken.token;
  const { exp } = JSON.parse(Buffer.from(token.split('.')[1], 'base64').toString('utf8'));

  cachedToken = { token, expiresAt: exp * 1000 };

  return token;
}

export async function getSmartMeterDeviceId(account: AccountConfig): Promise<string> {
  const token = await getGraphQLToken(account);
  const data = await graphqlRequest<{
    account: { electricityAgreements: { meterPoint: { meters: { smartDevices: { deviceId: string; status: string }[] }[] } }[] };
  }>(
    account,
    `query getSmartDevices($accountNumber: String!) {
      account(accountNumber: $accountNumber) {
        electricityAgreements(active: true) {
          meterPoint { meters { smartDevices { deviceId status } } }
        }
      }
    }`,
    { accountNumber: account.account_number },
    token
  );

  const smartDevices = data.account.electricityAgreements
    .flatMap(a => a.meterPoint.meters)
    .flatMap(m => m.smartDevices);

  const device = smartDevices.find(d => d.status === 'COMMISSIONED');

  if (!device) {
    throw new Error(`No smart meter telemetry device found for Kraken account ${account.account_number}`);
  }

  return device.deviceId;
}

export async function getTelemetry(account: AccountConfig, deviceId: string, since: Date, until: Date): Promise<TelemetryReading[]> {
  const token = await getGraphQLToken(account);
  const data = await graphqlRequest<{
    smartMeterTelemetry: { readAt: string; demand: string }[];
  }>(
    account,
    `query getTelemetry($deviceId: String!, $start: DateTime!, $end: DateTime!, $grouping: TelemetryGrouping!) {
      smartMeterTelemetry(deviceId: $deviceId, start: $start, end: $end, grouping: $grouping) {
        readAt
        demand
      }
    }`,
    { deviceId, start: since.toISOString(), end: until.toISOString(), grouping: 'ONE_MINUTE' },
    token
  );

  return data.smartMeterTelemetry.map(r => ({
    readAt: new Date(r.readAt),
    demandWatts: Math.round(Number(r.demand))
  }));
}

async function request<T>(url: string): Promise<T> {
  let response;

  try {
    response = await fetch(url);
  } catch (e: any) {
    throw new Error(`Kraken request to ${url} failed: ${e.message}`);
  }

  if (!response.ok) {
    throw new Error(`Kraken request to ${url} failed with HTTP status ${response.status}`);
  }

  return response.json() as Promise<T>;
}

// Kraken list endpoints are paginated via an absolute `next` URL.
async function requestAllPages<T>(url: string): Promise<T[]> {
  const results: T[] = [];
  let next: string | null = url;

  while (next !== null) {
    const page: { results: T[]; next: string | null } = await request(next);
    results.push(...page.results);
    next = page.next;
  }

  return results;
}

// The product code is embedded in the tariff code: a tariff like
// `E-1R-AGILE-FLEX-22-11-25-C` belongs to product `AGILE-FLEX-22-11-25`
// (strip the `E-1R-` prefix and the trailing `-<GSP>` region letter).
function productCodeFromTariff(tariffCode: string): string {
  return tariffCode.replace(/^E-1R-/, '').replace(/-[A-Z]$/, '');
}

export async function getUnitRates(tariffs: TariffPeriod[], since: Date, until: Date): Promise<RateInterval[]> {
  return fetchAcrossTariffs(tariffs, since, until, 'standard-unit-rates');
}

export async function getStandingCharges(tariffs: TariffPeriod[], since: Date, until: Date): Promise<RateInterval[]> {
  return fetchAcrossTariffs(tariffs, since, until, 'standing-charges');
}

// Kraken serves rates for any product, whether or not the house was on it at the
// time, so each tariff is only fetched for, and clamped to, the period it was in
// force. Flat tariffs and standing charges return a single open-ended interval
// whose `valid_from` reaches back months, which we want to land as an event at
// the window boundary rather than discard as historic.
async function fetchAcrossTariffs(tariffs: TariffPeriod[], since: Date, until: Date, path: string): Promise<RateInterval[]> {
  const relevant = tariffs.filter(t => t.start < until && (t.end === null || t.end > since));
  const intervals: RateInterval[] = [];

  for (const tariff of relevant) {
    const windowStart = Math.max(since.getTime(), tariff.start.getTime());
    const windowEnd = Math.min(until.getTime(), tariff.end?.getTime() ?? until.getTime());
    const url = `${tariff.baseUrl}/v1/products/${productCodeFromTariff(tariff.tariffCode)}/electricity-tariffs/${tariff.tariffCode}`
      + `/${path}/?period_from=${new Date(windowStart).toISOString()}&period_to=${new Date(windowEnd).toISOString()}&page_size=25000`;

    for (const r of await requestAllPages<RateResult>(url)) {
      // Clamp each slot to the tariff's window. The endpoint returns whole
      // slots either side of period_from/period_to, and a flat tariff returns a
      // single open-ended slot reaching back months - but a slot only counts for
      // the tariff in force during it, and a slot that collapses to nothing
      // belongs wholly to the adjacent tariff. This also keeps starts
      // strictly increasing across tariffs for sync().
      const start = Math.max(new Date(r.valid_from).getTime(), windowStart);
      const end = Math.min(r.valid_to ? new Date(r.valid_to).getTime() : windowEnd, windowEnd);

      if (start >= end) {
        continue;
      }

      intervals.push({ start: new Date(start), end: new Date(end), value: r.value_inc_vat });
    }
  }

  return intervals.sort((a, b) => a.start.getTime() - b.start.getTime());
}
