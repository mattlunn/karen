import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import config from '../../config';
import dayjs from '../../dayjs';
import type { Device } from '../../models';
import {
  carClimate, cancelAllTimers, controlMusic, describeHome, describeTemperature, describeTimers, findDevices, goingOut, playMusic, preheatOven, setBrightness, setHeating, setLights, setMusicVolume, setSwitches, setTelevisionMuted, setTelevisionPower, setTelevisionSource, setTelevisionVolume, setTimer,
} from './actions';
import { fetchForecast } from './weather';

const MAX_REQUESTS = 3;
const DEADLINE_MS = 10_000;
const TOO_SLOW = "Sorry, I couldn't find that out quickly enough.";

let client: Anthropic | undefined;

interface HouseTool<T extends z.ZodObject> {
  description: string;
  input: T;
  resultIsSpokenReply: boolean;
  run(satellite: Device, input: z.infer<T>, signal: AbortSignal): Promise<string>;
}

function houseTool<T extends z.ZodObject>(tool: HouseTool<T>): HouseTool<z.ZodObject> {
  return tool as unknown as HouseTool<z.ZodObject>;
}

const TOOLS: Record<string, HouseTool<z.ZodObject>> = {
  set_lights: houseTool({
    description: 'Turn lights on or off.',
    resultIsSpokenReply: true,
    input: z.object({
      targets: z.array(z.string()).describe('Light or room names, exactly as listed. Empty for the room the speaker is in.'),
      on: z.boolean(),
    }),
    run: async (satellite, { targets, on }) => setLights(await findDevices(satellite, 'LIGHT', targets), on),
  }),
  set_brightness: houseTool({
    description: 'Set how bright lights are, from 1 to 100 percent.',
    resultIsSpokenReply: true,
    input: z.object({
      targets: z.array(z.string()).describe('Light or room names, exactly as listed. Empty for the room the speaker is in.'),
      brightness: z.number().describe('A percentage, or with relative, the change in percentage points, e.g. -20 for dimmer.'),
      relative: z.boolean(),
    }),
    run: async (satellite, { targets, brightness, relative }) => setBrightness(await findDevices(satellite, 'LIGHT', targets), brightness, relative),
  }),
  set_switches: houseTool({
    description: 'Turn switches on or off.',
    resultIsSpokenReply: true,
    input: z.object({
      targets: z.array(z.string()).describe('Switch names, exactly as listed.'),
      on: z.boolean(),
    }),
    run: async (satellite, { targets, on }) => setSwitches(await findDevices(satellite, 'SWITCH', targets), on),
  }),
  set_tv_power: houseTool({
    description: 'Turn a TV on or off.',
    resultIsSpokenReply: true,
    input: z.object({
      tv: z.string().describe('A TV name, exactly as listed.'),
      on: z.boolean(),
    }),
    run: async (satellite, { tv, on }) => setTelevisionPower(await findDevices(satellite, 'TELEVISION', [tv]), on),
  }),
  set_tv_channel: houseTool({
    description: 'Put a channel, or the TV guide, on a TV, turning it on if needed.',
    resultIsSpokenReply: true,
    input: z.object({
      tv: z.string().describe('A TV name, exactly as listed.'),
      channel: z.string().describe("One of the TV's channels, exactly as listed, e.g. \"BBC ONE\" for \"BBC 1\"."),
    }),
    run: async (satellite, { tv, channel }) => setTelevisionSource(await findDevices(satellite, 'TELEVISION', [tv]), channel),
  }),
  set_tv_volume: houseTool({
    description: "Set a TV's volume, from 0 to 100.",
    resultIsSpokenReply: true,
    input: z.object({
      tv: z.string().describe('A TV name, exactly as listed.'),
      volume: z.number().describe('A level, or with relative, the change, e.g. -3 for a bit quieter.'),
      relative: z.boolean(),
    }),
    run: async (satellite, { tv, volume, relative }) => setTelevisionVolume(await findDevices(satellite, 'TELEVISION', [tv]), volume, relative),
  }),
  mute_tv: houseTool({
    description: 'Mute or unmute a TV.',
    resultIsSpokenReply: true,
    input: z.object({
      tv: z.string().describe('A TV name, exactly as listed.'),
      muted: z.boolean(),
    }),
    run: async (satellite, { tv, muted }) => setTelevisionMuted(await findDevices(satellite, 'TELEVISION', [tv]), muted),
  }),
  preheat_oven: houseTool({
    description: 'Preheat an oven.',
    resultIsSpokenReply: true,
    input: z.object({
      oven: z.string().describe('An oven name, exactly as listed.'),
    }),
    run: async (satellite, { oven }) => preheatOven(await findDevices(satellite, 'OVEN', [oven])),
  }),
  get_temperature: houseTool({
    description: "The temperature in one room, and what its heating is set to. Call it once for each room to compare rooms.",
    resultIsSpokenReply: false,
    input: z.object({
      room: z.string().nullable().describe('A room with temperature sensors, exactly as listed. Null for the room the speaker is in.'),
    }),
    run: async (satellite, { room }) => describeTemperature(await findDevices(satellite, 'TEMPERATURE_SENSOR', room === null ? [] : [room])),
  }),
  set_heating: houseTool({
    description: 'Set the temperature the heating aims for, until its next scheduled change.',
    resultIsSpokenReply: true,
    input: z.object({
      rooms: z.array(z.string()).describe('Rooms with heating controls, exactly as listed. Empty for the room the speaker is in.'),
      degrees: z.number().describe('Degrees Celsius, or with relative, the change, e.g. 1 for warmer.'),
      relative: z.boolean(),
    }),
    run: async (satellite, { rooms, degrees, relative }) => setHeating(await findDevices(satellite, 'THERMOSTAT', rooms), degrees, relative),
  }),
  set_timer: houseTool({
    description: 'Start a timer on the speaker.',
    resultIsSpokenReply: true,
    input: z.object({
      seconds: z.number(),
      name: z.string().nullable().describe('Only a name the person gave the timer, e.g. "pasta"; otherwise null.'),
    }),
    run: async (satellite, { seconds, name }) => (seconds >= 1 ? setTimer(satellite, Math.round(seconds), name) : 'A timer needs to be at least a second.'),
  }),
  cancel_timers: houseTool({
    description: 'Cancel every timer on the speaker.',
    resultIsSpokenReply: true,
    input: z.object({}),
    run: (satellite) => cancelAllTimers(satellite),
  }),
  list_timers: houseTool({
    description: 'How long is left on each timer on the speaker.',
    resultIsSpokenReply: true,
    input: z.object({}),
    run: async (satellite) => describeTimers(satellite),
  }),
  going_out: houseTool({
    description: "Record that someone is going out, and when they'll be back, so the house knows when to expect them.",
    resultIsSpokenReply: true,
    input: z.object({
      back_at: z.string().nullable().describe("Local date and time they'll be back, as YYYY-MM-DDTHH:mm, or null if they didn't say."),
    }),
    run: (_, { back_at }) => goingOut(back_at === null ? null : dayjs.tz(back_at, 'Europe/London')),
  }),
  car_climate: houseTool({
    description: 'Warm up or cool down the car before a journey, or turn its climate control off.',
    resultIsSpokenReply: true,
    input: z.object({ action: z.enum(['preheat', 'precool', 'stop']) }),
    run: (_, { action }) => carClimate(action),
  }),
  play_music: houseTool({
    description: 'Play music from Spotify.',
    resultIsSpokenReply: true,
    input: z.object({
      query: z.string().describe('What to search Spotify for, e.g. "hot potato the wiggles" or "relaxing jazz".'),
      type: z.enum(['track', 'artist', 'album', 'playlist']),
      account: z.string().nullable().describe('Whose Spotify, as listed, only if someone asked for theirs; otherwise null for the default.'),
      room: z.string().nullable().describe('A room music can play in, as listed, or null for the room the speaker is in.'),
    }),
    run: (satellite, { query, type, account, room }, signal) => playMusic(satellite, query, type, account, room, signal),
  }),
  control_music: houseTool({
    description: 'Pause, resume, stop or skip the music.',
    resultIsSpokenReply: true,
    input: z.object({
      action: z.enum(['pause', 'resume', 'stop', 'next']),
      room: z.string().nullable().describe('A room music can play in, as listed, or null for the room the speaker is in.'),
    }),
    run: (satellite, { action, room }) => controlMusic(satellite, action, room),
  }),
  set_music_volume: houseTool({
    description: 'Set how loud the music is, from 0 to 100.',
    resultIsSpokenReply: true,
    input: z.object({
      volume: z.number().describe('A level, or with relative, the change, e.g. -10 for quieter.'),
      relative: z.boolean(),
      room: z.string().nullable().describe('A room music can play in, as listed, or null for the room the speaker is in.'),
    }),
    run: (satellite, { volume, relative, room }) => setMusicVolume(satellite, volume, relative, room),
  }),
  get_forecast: houseTool({
    description: 'The forecast for home: current conditions, the next 24 hours by hour, and the next 7 days.',
    resultIsSpokenReply: false,
    input: z.object({}),
    run: async () => JSON.stringify(await fetchForecast(config.location.latitude, config.location.longitude)),
  }),
};

function toolDefinitions(): Anthropic.Beta.Messages.BetaToolUnion[] {
  const { city, region, country } = config.voice.claude.location;
  const houseTools = Object.entries(TOOLS).map(([name, tool]): Anthropic.Beta.Messages.BetaTool => {
    const { $schema: _, ...inputSchema } = z.toJSONSchema(tool.input);

    return { name, description: tool.description, input_schema: inputSchema as Anthropic.Beta.Messages.BetaTool.InputSchema, strict: true };
  });

  return [
    ...houseTools,
    {
      type: 'web_search_20260318',
      name: 'web_search',
      max_uses: 3,
      user_location: { type: 'approximate', city, region, country, timezone: 'Europe/London' },
    },
  ];
}

async function systemPrompt(satellite: Device): Promise<string> {
  return [
    'You are the voice assistant in a family home, answering through a smart speaker.',
    'Your reply is read aloud, so keep it as short as possible: usually one short sentence of plain spoken English, with only the detail the question needs, and no markdown, lists, links or citations.',
    'Never mention checking the forecast, searching or using tools; just give the answer.',
    'Say numbers the way a person would out loud: round temperatures to whole degrees and say "degrees", not symbols or units like °C.',
    'Latency-sensitive; begin your visible answer immediately.',
    "Use your tools to act on the house or check the weather at home, and web search for anything else current, such as weather elsewhere, news, sport or opening times, and for facts you're unsure of. If asked to do something in the house that no tool covers, say you can't.",
    config.voice.claude.context,
    await describeHome(satellite),
  ].join('\n\n');
}

async function runTool(satellite: Device, block: Anthropic.Beta.Messages.BetaToolUseBlock, signal: AbortSignal): Promise<{ result: Anthropic.Beta.Messages.BetaToolResultBlockParam; spoken: string | null }> {
  const tool = TOOLS[block.name];
  const input = tool?.input.safeParse(block.input);

  if (tool === undefined || !input?.success) {
    return { result: { type: 'tool_result', tool_use_id: block.id, content: `Invalid call to ${block.name}`, is_error: true }, spoken: null };
  }

  const content = await tool.run(satellite, input.data, signal);

  return { result: { type: 'tool_result', tool_use_id: block.id, content }, spoken: tool.resultIsSpokenReply ? content : null };
}

export interface ClaudeAnswer {
  speech: string;
  tools: string[];
  spokenDirectly: boolean;
  outcome: 'answered' | 'too_slow' | 'refused';
}

export async function askClaude(question: string, satellite: Device): Promise<ClaudeAnswer> {
  client ??= new Anthropic({ apiKey: config.voice.claude.api_key, maxRetries: 0 });

  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: 'user', content: question }];
  // Built once, as the thinking blocks sent back with a tool result are only valid behind the same prompt.
  const system = await systemPrompt(satellite);
  const toolDefinitionsForRequest = toolDefinitions();
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), DEADLINE_MS);
  const tools: string[] = [];
  const tooSlow = (): ClaudeAnswer => ({ speech: TOO_SLOW, tools, spokenDirectly: false, outcome: 'too_slow' });

  try {
    for (let request = 0; request < MAX_REQUESTS; request++) {
      const response = await client.beta.messages.create({
        model: 'claude-haiku-5-5',
        max_tokens: 16000,
        output_config: { effort: 'low' },
        system,
        tools: toolDefinitionsForRequest,
        messages,
      }, { signal: deadline.signal });

      tools.push(...response.content.filter((block) => block.type === 'tool_use' || block.type === 'server_tool_use').map((block) => block.name));

      // The server pauses a web search that's running long; better to say so than keep the speaker waiting.
      if (response.stop_reason === 'pause_turn') {
        return tooSlow();
      }

      if (response.stop_reason === 'tool_use') {
        const calls = response.content.filter((block): block is Anthropic.Beta.Messages.BetaToolUseBlock => block.type === 'tool_use');
        const outcomes = await Promise.all(calls.map((call) => runTool(satellite, call, deadline.signal)));

        if (outcomes.every((outcome) => outcome.spoken !== null)) {
          return { speech: outcomes.map((outcome) => outcome.spoken).join(' '), tools, spokenDirectly: true, outcome: 'answered' };
        }

        if (deadline.signal.aborted) {
          return tooSlow();
        }

        messages.push({ role: 'assistant', content: response.content });
        messages.push({ role: 'user', content: outcomes.map((outcome) => outcome.result) });
        continue;
      }

      if (response.stop_reason === 'refusal') {
        return { speech: "Sorry, I can't help with that.", tools, spokenDirectly: false, outcome: 'refused' };
      }

      const speech = response.content
        .filter((block): block is Anthropic.Beta.Messages.BetaTextBlock => block.type === 'text')
        .map((block) => block.text)
        .join('')
        .trim();

      return { speech, tools, spokenDirectly: false, outcome: 'answered' };
    }

    return tooSlow();
  } catch (error) {
    if (deadline.signal.aborted) {
      return tooSlow();
    }

    throw error;
  } finally {
    clearTimeout(timer);
  }
}
