import { readFileSync } from 'fs';
import { join } from 'path';
import { decryptSecrets, readKey } from './helpers/crypto';

export type DeepReadonly<T> =
  T extends (infer U)[] ? DeepReadonly<U>[] :
  T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } :
  T;

export interface AutomationConfig {
  name: string;
  parameters?: Record<string, unknown>;
}

export interface PreconditioningPreset {
  temperature: number;
  defrost: boolean;
  rear_window_heater: boolean;
  steering_wheel_heater: boolean;
  front_seat_heaters: boolean;
}

type FloorPlanPoint = [number, number];
type FloorPlanLine = [number, number, number, number];

export interface FloorPlanConfig {
  name: string;
  view_box: [number, number, number, number];
  walls: {
    exterior_outside: FloorPlanPoint[];
    exterior_inside: FloorPlanPoint[];
    interior: FloorPlanLine[];
  };
  windows: FloorPlanLine[];
  fixtures: { kind: 'unit' | 'carBody' | 'carGlass' | 'carRoof'; path: string; fill?: string }[];
  rooms: {
    name: string;
    room_id: number | null;
    climate_device_id: number | null;
    floor: FloorPlanPoint[];
    header: FloorPlanPoint;
    surface: 'standard' | 'shaded' | 'hatched';
  }[];
  doors: {
    device_id: number;
    wall: 'top' | 'bottom' | 'left' | 'right';
    from: number;
    to: number;
    wall_line: number;
    hinge: 'from' | 'to';
  }[];
  device_groups: {
    at: FloorPlanPoint;
    direction: 'horizontal' | 'vertical';
    devices: {
      device_id: number;
      tint?: FloorPlanPoint[];
    }[];
  }[];
  outside_temperature?: {
    device_id: number;
    at: FloorPlanPoint;
  };
}

export interface AppConfig {
  s3: {
    access_key_id: string;
    secret_access_key: string;
    bucket_name: string;
    bucket_region: string;
    endpoint?: string;
  };
  location: {
    client_id: string;
    unclaimed_eta_search_window_in_minutes: number;
    latitude: number;
    longitude: number;
  };
  pushover: {
    admin_token: string;
    application_token: string;
    mode: 'readonly' | 'readwrite' | undefined;
  };
  twilio: {
    account_sid: string;
    auth_token: string;
    number: string;
    mode: 'readonly' | 'readwrite' | undefined;
  };
  database: {
    host: string;
    name: string;
    user: string;
    password: string;
  };
  zwave: {
    host: string;
    user: string;
    password: string;
    ping_after_quiet_hours: number;
  };
  tado: {
    home_id: number;
    sync_cron: string;
    passive_zone_names: string[];
  };
  shelly: {
    user: string;
    password: string;
    mqtt: {
      url: string;
      user: string;
      password: string;
    };
  };
  samsung_tv: {
    devices: {
      name: string;
      model: string;
      host: string;
      mac: string;
    }[];
    wake_on_lan_host: string;
    poll_cron: string;
    connect_timeout_milliseconds: number;
  };
  sony_bravia: {
    devices: {
      name: string;
      host: string;
      psk: string;
      channels: { label: string; number: number }[];
    }[];
    poll_cron: string;
    connect_timeout_milliseconds: number;
  };
  tplink: {
    sync_cron: string;
    connect_timeout_milliseconds: number;
    tapo_email: string;
    tapo_password: string;
  };
  ups: {
    host: string;
    port: number;
    ups_name: string;
    poll_cron: string;
    connect_timeout_milliseconds: number;
    runtime_change_threshold_percentage: number;
  };
  tuya: {
    devices: {
      name: string;
      id: string;
      key: string;
      ip: string;
      version: string;
    }[];
    poll_cron: string;
    connect_timeout_milliseconds: number;
  };
  synology: {
    length_of_motion_event_in_seconds: number;
    maximum_length_of_event_in_seconds: number;
    secret: string;
  };
  newrelic: {
    app_name: string;
    license_key: string;
  };
  unifi: {
    host: string;
    port: number;
    username: string;
    password: string;
    device_considered_gone_after_in_seconds: number;
    device_check_cron: string;
  };
  ebusd: {
    host: string;
    port: number;
    poll_cron: string;
    min_mode_duration_minutes: number | undefined;
    dhw_plan_mode: 'readonly' | 'readwrite' | undefined;
    dhw_planning_horizon_hours: number;
    dhw_permitted_windows: { start: string; end: string }[];
    dhw_check_cron: string;
    dhw_standard_target_temp: number;
    dhw_plunge_target_temp: number;
    dhw_legionella_target_temp: number;
    dhw_legionella_temp_tolerance: number;
    dhw_legionella_max_interval_days: number;
    dhw_legionella_alert_grace_days: number;
    dhw_legionella_alert_check_cron: string;
    system_pressure_check_cron: string;
    system_pressure_average_minutes: number;
    system_pressure_low_bar: number;
    system_pressure_recovered_bar: number;
  };
  homeconnect: {
    client_id: string;
    client_secret: string;
    dishwasher_power_profile_kwh: number[];
    dishwasher_run_minutes: number;
  };
  raildata: {
    api_key: string;
  };
  octopus: {
    api_key: string;
    account_number: string;
    poll_rates_cron: string;
    poll_current_power_cron: string;
    forward_price_check_cron: string;
    mpan: string;
    serial_number: string;
  };
  vehicle: {
    bridge_url: string;
    bridge_api_token: string;
    charge_plan_mode: 'readonly' | 'readwrite' | undefined;
    default_charge_limit: number;
    charge_power_watts: number;
    battery_capacity_kwh: number;
    charge_start_buffer_hours: number;
    charge_schedules: {
      target_percentage: number;
      target_time_of_day: string;
      anchor_date: string;
      interval_weeks: number;
    }[];
    charge_plunge_limit: number;
    charge_deadline_engage_days: number;
    preconditioning: {
      duration_minutes: number;
      heat: PreconditioningPreset;
      cool: PreconditioningPreset;
    };
  };
  eink: {
    secret: string;
    appliance_schedule: {
      render_cron: string;
      transfer_gap_minutes: number;
      negligible_saving_pence: number;
      appliances: {
        id: string;
        label: string;
        cycle_minutes: number;
        power_profile_kwh: number[];
        delay_min_hours: number;
        delay_max_hours: number;
      }[];
      wash_then_dry: {
        washer_id: string;
        dryer_id: string;
        label: string;
      };
    };
  };
  immich: {
    url: string;
    api_key: string;
  };
  kiosk: {
    secret: string;
    immich_excluded_album_ids: string[];
    album_cache_minutes: number;
    photos_without_people_percent: number;
    hidden_people: string[];
    wake_light_name: string;
  };
  bins: {
    until: string;
    overrides: {
      originalDate: string;
      newDate: string;
    }[];
    items: {
      id: string;
      name: string;
      color: string;
      anchorDate: string;
      intervalWeeks: number;
    }[];
  };
  music_assistant: {
    host: string;
    api_token: string;
    // The first is used when nobody's account is asked for.
    spotify_accounts: {
      name: string;
      provider: string;
    }[];
    players: {
      player_id: string;
      name: string;
    }[];
  };
  voice: {
    sounds_url: string;
    proxy_url: string;
    proxy_api_token: string;
    webhook_token: string;
    claude: {
      api_key: string;
      context: string;
      location: {
        city: string;
        region: string;
        country: string;
      };
    };
    satellites: {
      id: string;
      name: string;
    }[];
  };
  automations: AutomationConfig[];
  floor_plans: FloorPlanConfig[];
  port: number;
  trust_proxy: boolean;
  days_to_keep_recordings_while_home: number;
}

const appJson = JSON.parse(readFileSync(join(__dirname, '../config/app.json'), 'utf8'));
let key: Buffer | undefined;

const config: DeepReadonly<AppConfig> = decryptSecrets(appJson, () => key ??= readKey(join(__dirname, '../config/config.key'))) as AppConfig;

export default config;
