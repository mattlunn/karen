import logger from '../../logger';
import { stringify } from 'querystring';

export type Token = {
  accessToken: string,
  refreshToken: string,
  expiresAt: number
};

export type ISODateTime = string;

export type ZoneActiveTimetableId = 0 | 1 | 2;

export type ZoneSetting = {
  type: "HEATING",
} & ({ 
  power: "ON"
  temperature: {
    celsius: number,
    fahrenheit: number
  }
} | {
  power: "OFF"
  temperature: null
});

export type ZoneTimetableBlock = {
  dayType: "MONDAY_TO_SUNDAY" | "MONDAY_TO_FRIDAY",
  start: string,
  end: string,
  geolocationOverride: boolean,
  setting: ZoneSetting
};

export type ZoneState = {
  tadoMode: "HOME",
  setting: ZoneSetting,
  openWindow: null,
  link: {
    state: "ONLINE" | "OFFLINE"
  },
  runningOfflineSchedule: false,
  activityDataPoints: {
    heatingPower: {
      type: "PERCENTAGE",
      percentage: number,
      timestamp: ISODateTime
    }
  },
  sensorDataPoints: {
    insideTemperature: {
      celsius: number,
      fahrenheit: number,
      timestamp: ISODateTime,
      type: "TEMPERATURE",
      precision: {
        celsius: number,
        fahrenheit: number
      }
    },
    humidity: {
      type: "PERCENTAGE",
      percentage: number,
      timestamp: ISODateTime
    }
  }
} & ({
 nextScheduleChange: {
    start: ISODateTime,
    setting: ZoneSetting
  },
  nextTimeBlock: {
    start: ISODateTime
  }
} | {
  nextScheduleChange: null,
  nextTimeBlock: null
}) & ({
  overlayType: "MANUAL",
  overlay: {
    type: "MANUAL",
    setting: ZoneSetting,
    termination: {
      type: "TIMER",
      typeSkillBasedApp: "NEXT_TIME_BLOCK" | "TIMER",
      durationInSeconds: number,
      expiry: ISODateTime,
      remainingTimeInSeconds: number,
      projectedExpiry: ISODateTime
    } | {
      type: "MANUAL",
      typeSkillBasedApp: "MANUAL",
      projectedExpiry: null
    }
  }
} | {
  overlayType: null,
  overlay: null
});

export type ZonesState = Record<number, ZoneState>;

export type OverlayTermination = 'NEXT_TIME_BLOCK' | 'MANUAL' | { durationInSeconds: number };

export type ZoneOverlayResponse = {
  type: "MANUAL",
  setting: ZoneSetting,
  termination: {
    type: "TIMER" | "MANUAL",
    typeSkillBasedApp: "NEXT_TIME_BLOCK" | "TIMER" | "MANUAL",
    projectedExpiry: string | null
  }
};

export type ZoneDevice = {
  deviceType: string;
  serialNo: string;
  shortSerialNo: string;
  currentFwVersion: string;
  connectionState: {
    value: boolean;
    timestamp: ISODateTime;
  };
  characteristics: {
    capabilities: string[];
  };
  mountingState?: {
    value: string;
    timestamp: ISODateTime;
  };
  batteryState?: 'NORMAL' | 'LOW';
};

export type Zone = {
  id: number;
  name: string;
  type: 'HEATING' | 'HOT_WATER';
  devices: ZoneDevice[];
};

export class TadoClientError extends Error {
  code: string;

  constructor(code: string, message: string) {
    super(`${code}: ${message}`);

    this.code = code;
  }
}

export async function exchangeRefreshTokenForAccessToken(refreshToken: string): Promise<Token> {
  const response = await fetch('https://login.tado.com/oauth2/token', {
    method: 'POST',
    body: stringify({
      client_id: '1bb50063-6b0c-4d11-bd99-387f4a91cc46',
      grant_type: 'refresh_token',
      refresh_token: refreshToken
    }),
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded'
    }
  });

  if (!response.ok) {
    throw new Error(`Unable to get Access Token: HTTP status code was '${response.status}'`);
  }

  const { access_token, expires_in, refresh_token } = await response.json();

  if (process.env.NODE_ENV === 'development') {
    logger.debug(`Tado access_token is '${access_token}'`);
  }

  return {
    accessToken: access_token,
    refreshToken: refresh_token,
    expiresAt: Date.now() + (expires_in * 1000)
  };
}

export default class TadoClient {
  private accessToken: string;
  private homeId: number;

  constructor(accessToken: string, homeId: number) {
    this.accessToken = accessToken;
    this.homeId = homeId;
  }

  async _request(url: string, body?: object | null, verb?: 'PUT' | 'GET' | 'DELETE') {
    let response;

    try {
      response = await fetch(`https://my.tado.com/api/v2/homes/${this.homeId}${url}`, {
        method: verb || (body ? 'PUT' : 'GET'),
        body: body ? JSON.stringify(body) : undefined,
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          'Content-Type': 'application/json'
        }
      });
    } catch (e: any) {
      throw new Error(`Tado request to ${url} failed: ${e.message} (code=${e.code}, type=${e.type}, errno=${e.errno})`);
    }

    const rateLimitPolicy = response.headers.get('ratelimit-policy');
    const rateLimit = response.headers.get('ratelimit');

    logger.info(`Tado: Policy: ${rateLimitPolicy}, Current State: ${rateLimit}`);

    if (response.status === 204) {
      return Promise.resolve();
    }

    const json = await response.json();

    if (json.errors && json.errors.length) {
      throw new TadoClientError(json.errors[0].code, json.errors[0].title);
    }

    return json;
  }

  getZones(): Promise<Zone[]> {
    return this._request('/zones');
  }

  async getZonesState(): Promise<ZonesState> {
    const data = await this._request(`/zoneStates`);

    return data.zoneStates;
  }

  async getActiveTimetableId(zone: string): Promise<ZoneActiveTimetableId> {
    const data = await this._request(`/zones/${zone}/schedule/activeTimetable`);

    return data.id;
  }

  getTimetableBlocks(zone: string, timetable: ZoneActiveTimetableId): Promise<ZoneTimetableBlock[]> {
    return this._request(`/zones/${zone}/schedule/timetables/${timetable}/blocks`);
  }

  async getMinimumAwayTemperatureForZone(zone: string): Promise<number> {
    const data = await this._request(`/zones/${zone}/awayConfiguration`);

    return data.minimumAwayTemperature.celsius;
  }

  setHeatingPowerForZone(zone: string, value: number | false, termination: OverlayTermination): Promise<ZoneOverlayResponse> {
    return this._request(`/zones/${zone}/overlay`, {
      setting: {
        type: 'HEATING',
        power: value === false ? 'OFF' : 'ON',
        temperature: value === false ? null : {
          celsius: value
        }
      },
      termination: typeof termination === 'string'
        ? { typeSkillBasedApp: termination }
        : { typeSkillBasedApp: 'TIMER', durationInSeconds: termination.durationInSeconds }
    });
  }

  endManualHeatingForZone(zone: string) {
    return this._request(`/zones/${zone}/overlay`, null, 'DELETE');
  }
}