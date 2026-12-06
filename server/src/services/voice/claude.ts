import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import config from '../../config';
import dayjs from '../../dayjs';
import type { Device } from '../../models';
import { carClimate, cancelAllTimers, describeHome, describeTimers, goingOut, setLights, setTimer } from './actions';
import { fetchForecast } from './weather';

const MAX_REQUESTS = 5;

let client: Anthropic | undefined;

interface HouseTool<T extends z.ZodObject> {
  description: string;
  input: T;
  run(satellite: Device, input: z.infer<T>): Promise<string>;
}

function houseTool<T extends z.ZodObject>(tool: HouseTool<T>): HouseTool<z.ZodObject> {
  return tool as unknown as HouseTool<z.ZodObject>;
}

const TOOLS: Record<string, HouseTool<z.ZodObject>> = {
  set_lights: houseTool({
    description: 'Turn lights on or off.',
    input: z.object({
      targets: z.array(z.string()).describe('Light or room names, exactly as listed. Empty for the room the speaker is in.'),
      on: z.boolean(),
    }),
    run: (satellite, { targets, on }) => setLights(satellite, on, targets),
  }),
  set_timer: houseTool({
    description: 'Start a timer on the speaker.',
    input: z.object({ seconds: z.number(), name: z.string().nullable() }),
    run: async (satellite, { seconds, name }) => (seconds >= 1 ? setTimer(satellite, Math.round(seconds), name) : 'A timer needs to be at least a second.'),
  }),
  cancel_timers: houseTool({
    description: 'Cancel every timer on the speaker.',
    input: z.object({}),
    run: (satellite) => cancelAllTimers(satellite),
  }),
  list_timers: houseTool({
    description: 'How long is left on each timer on the speaker.',
    input: z.object({}),
    run: async (satellite) => describeTimers(satellite),
  }),
  going_out: houseTool({
    description: "Record that someone is going out, and when they'll be back, so the house knows when to expect them.",
    input: z.object({
      back_at: z.string().nullable().describe("Local date and time they'll be back, as YYYY-MM-DDTHH:mm, or null if they didn't say."),
    }),
    run: (_, { back_at }) => goingOut(back_at === null ? null : dayjs.tz(back_at, 'Europe/London')),
  }),
  car_climate: houseTool({
    description: 'Warm up or cool down the car before a journey, or turn its climate control off.',
    input: z.object({ action: z.enum(['preheat', 'precool', 'stop']) }),
    run: (_, { action }) => carClimate(action),
  }),
  get_forecast: houseTool({
    description: 'The forecast for home: current conditions, the next 24 hours by hour, and the next 7 days.',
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

async function runTool(satellite: Device, block: Anthropic.Beta.Messages.BetaToolUseBlock): Promise<Anthropic.Beta.Messages.BetaToolResultBlockParam> {
  const tool = TOOLS[block.name];
  const input = tool?.input.safeParse(block.input);

  if (tool === undefined || !input?.success) {
    return { type: 'tool_result', tool_use_id: block.id, content: `Invalid call to ${block.name}`, is_error: true };
  }

  return { type: 'tool_result', tool_use_id: block.id, content: await tool.run(satellite, input.data) };
}

export async function askClaude(question: string, satellite: Device): Promise<string> {
  client ??= new Anthropic({ apiKey: config.voice.claude.api_key, timeout: 25_000, maxRetries: 1 });

  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: 'user', content: question }];
  // Built once, as the thinking blocks sent back with a tool result are only valid behind the same prompt.
  const system = await systemPrompt(satellite);
  const tools = toolDefinitions();

  for (let request = 0; request < MAX_REQUESTS; request++) {
    const response = await client.beta.messages.create({
      model: 'claude-haiku-5-5',
      max_tokens: 16000,
      output_config: { effort: 'low' },
      system,
      tools,
      messages,
    });

    // A long web search can pause the server's turn; sending it back unchanged resumes it.
    if (response.stop_reason === 'pause_turn') {
      messages.push({ role: 'assistant', content: response.content });
      continue;
    }

    if (response.stop_reason === 'tool_use') {
      const calls = response.content.filter((block): block is Anthropic.Beta.Messages.BetaToolUseBlock => block.type === 'tool_use');

      messages.push({ role: 'assistant', content: response.content });
      messages.push({ role: 'user', content: await Promise.all(calls.map((call) => runTool(satellite, call))) });
      continue;
    }

    if (response.stop_reason === 'refusal') {
      return "Sorry, I can't help with that.";
    }

    return response.content
      .filter((block): block is Anthropic.Beta.Messages.BetaTextBlock => block.type === 'text')
      .map((block) => block.text)
      .join('')
      .trim();
  }

  throw new Error(`Claude hadn't answered after ${MAX_REQUESTS} requests`);
}
