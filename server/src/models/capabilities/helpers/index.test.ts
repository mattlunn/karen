jest.mock('../../../config', () => ({}));

import { getNumericProperty, setBooleanProperty, setNumericProperty, setStringProperty } from './index';
import { Event } from '../..';
import type { BaseCapabilityInstance } from '../base';

type MockCapability = ReturnType<typeof createMockCapability>;

function createMockCapability(capabilityInstanceId: number | null = 1) {
  return {
    providerDevice: { id: 1, provider: 'zwave', providerId: '12' },
    type: 'TEMPERATURE_SENSOR',
    providerInstanceId: null,
    id: capabilityInstanceId,
  };
}

// Mock the models
jest.mock('../..', () => ({
  Device: {},
  Event: {
    create: jest.fn(),
    findOne: jest.fn(),
  },
  BooleanEvent: jest.fn(),
  NumericEvent: jest.fn(),
  StringEvent: jest.fn(),
  Op: {},
}));

describe('setNumericProperty', () => {
  let mockCapability: MockCapability;
  let mockEvent: { start: Date; value: number; end: Date | null; lastReported: Date; save: jest.Mock; destroy: jest.Mock };

  beforeEach(() => {
    jest.clearAllMocks();
    mockCapability = createMockCapability();
    mockEvent = {
      start: new Date('2024-01-15T00:00:00Z'),
      value: 100,
      end: null,
      lastReported: new Date('2024-01-15T00:00:00Z'),
      save: jest.fn().mockResolvedValue(undefined),
      destroy: jest.fn().mockResolvedValue(undefined),
    };
  });

  describe('historic insert rejection', () => {
    it('throws error when timestamp is before latest event start', async () => {
      (Event.findOne as jest.Mock).mockResolvedValue(mockEvent);
      const historicTimestamp = new Date('2024-01-14T00:00:00Z');

      await expect(
        setNumericProperty(mockCapability as unknown as BaseCapabilityInstance, 'temperature', 50, false, historicTimestamp)
      ).rejects.toThrow('Cannot insert historic event');
    });
  });

  describe('fresh inserts', () => {
    it('creates new event when no existing event', async () => {
      (Event.findOne as jest.Mock).mockResolvedValue(null);
      const newEvent = { id: 1 };
      (Event.create as jest.Mock).mockResolvedValue(newEvent);

      const result = await setNumericProperty(
        mockCapability as unknown as BaseCapabilityInstance,
        'temperature',
        50,
        false,
        new Date('2024-01-15T00:00:00Z')
      );

      expect(Event.create).toHaveBeenCalledWith(expect.objectContaining({
        capabilityInstanceId: 1,
        type: 'temperature',
        value: 50,
      }));
      expect(result).toBe(newEvent);
    });

    it('creates new event when value changes', async () => {
      (Event.findOne as jest.Mock).mockResolvedValue(mockEvent);
      const newTimestamp = new Date('2024-01-16T00:00:00Z');
      const newEvent = { id: 2 };
      (Event.create as jest.Mock).mockResolvedValue(newEvent);

      const result = await setNumericProperty(
        mockCapability as unknown as BaseCapabilityInstance,
        'temperature',
        200,
        false,
        newTimestamp
      );

      expect(mockEvent.save).toHaveBeenCalled();
      expect(mockEvent.end).toEqual(newTimestamp);
      expect(Event.create).toHaveBeenCalled();
      expect(result).toBe(newEvent);
    });

    it('updates lastReported when value unchanged', async () => {
      (Event.findOne as jest.Mock).mockResolvedValue(mockEvent);
      const newTimestamp = new Date('2024-01-16T00:00:00Z');

      const result = await setNumericProperty(
        mockCapability as unknown as BaseCapabilityInstance,
        'temperature',
        100, // Same value
        false,
        newTimestamp
      );

      expect(mockEvent.save).toHaveBeenCalled();
      expect(mockEvent.lastReported).toEqual(newTimestamp);
      expect(Event.create).not.toHaveBeenCalled();
      expect(result).toBeNull();
    });
  });

  describe('same timestamp updates', () => {
    it('updates value in place when timestamp matches latest event', async () => {
      (Event.findOne as jest.Mock).mockResolvedValue(mockEvent);
      const sameTimestamp = new Date('2024-01-15T00:00:00Z');

      await setNumericProperty(
        mockCapability as unknown as BaseCapabilityInstance,
        'temperature',
        200, // Different value
        false,
        sameTimestamp
      );

      expect(mockEvent.value).toBe(200);
      expect(mockEvent.lastReported).toEqual(sameTimestamp);
      expect(mockEvent.save).toHaveBeenCalled();
      expect(Event.create).not.toHaveBeenCalled();
    });

    it('returns null when value unchanged at same timestamp', async () => {
      (Event.findOne as jest.Mock).mockResolvedValue(mockEvent);
      const sameTimestamp = new Date('2024-01-15T00:00:00Z');

      const result = await setNumericProperty(
        mockCapability as unknown as BaseCapabilityInstance,
        'temperature',
        100, // Same value
        false,
        sameTimestamp
      );

      expect(mockEvent.save).not.toHaveBeenCalled();
      expect(result).toBeNull();
    });
  });

  describe('isMomentary', () => {
    it('creates a self-closing event (start = end = timestamp)', async () => {
      (Event.findOne as jest.Mock).mockResolvedValue(null);
      const timestamp = new Date('2024-01-15T12:00:00Z');
      const newEvent = { id: 1 };
      (Event.create as jest.Mock).mockResolvedValue(newEvent);

      const result = await setNumericProperty(
        mockCapability as unknown as BaseCapabilityInstance,
        'counter',
        1,
        true,
        timestamp
      );

      expect(Event.create).toHaveBeenCalledWith(expect.objectContaining({
        start: timestamp,
        end: timestamp,
        value: 1,
      }));
      expect(result).toBe(newEvent);
    });
  });
});

describe('setBooleanProperty', () => {
  let mockCapability: MockCapability;
  let mockEventOn: { start: Date; value: number; end: Date | null; lastReported: Date; save: jest.Mock; destroy: jest.Mock };
  let mockEventOff: { start: Date; value: number; end: Date; lastReported: Date; save: jest.Mock; destroy: jest.Mock };

  beforeEach(() => {
    jest.clearAllMocks();
    mockCapability = createMockCapability();
    mockEventOn = {
      start: new Date('2024-01-15T00:00:00Z'),
      value: 1,
      end: null, // On = no end
      lastReported: new Date('2024-01-15T00:00:00Z'),
      save: jest.fn().mockResolvedValue(undefined),
      destroy: jest.fn().mockResolvedValue(undefined),
    };
    mockEventOff = {
      start: new Date('2024-01-15T00:00:00Z'),
      value: 1,
      end: new Date('2024-01-15T01:00:00Z'), // Off = has end
      lastReported: new Date('2024-01-15T01:00:00Z'),
      save: jest.fn().mockResolvedValue(undefined),
      destroy: jest.fn().mockResolvedValue(undefined),
    };
  });

  describe('historic insert rejection', () => {
    it('throws error when timestamp is before latest event start', async () => {
      (Event.findOne as jest.Mock).mockResolvedValue(mockEventOn);
      const historicTimestamp = new Date('2024-01-14T00:00:00Z');

      await expect(
        setBooleanProperty(mockCapability as unknown as BaseCapabilityInstance, 'isOn', true, false, historicTimestamp)
      ).rejects.toThrow('Cannot insert historic event');
    });
  });

  describe('fresh inserts', () => {
    it('creates new event when turning on (no prior event)', async () => {
      (Event.findOne as jest.Mock).mockResolvedValue(null);
      const newEvent = { id: 1 };
      (Event.create as jest.Mock).mockResolvedValue(newEvent);

      const result = await setBooleanProperty(
        mockCapability as unknown as BaseCapabilityInstance,
        'isOn',
        true,
        false,
        new Date('2024-01-15T00:00:00Z')
      );

      expect(Event.create).toHaveBeenCalledWith(expect.objectContaining({
        capabilityInstanceId: 1,
        type: 'isOn',
        value: 1,
      }));
      expect(result).toBe(newEvent);
    });

    it('creates new event when turning on (prior event was off)', async () => {
      (Event.findOne as jest.Mock).mockResolvedValue(mockEventOff);
      const newTimestamp = new Date('2024-01-16T00:00:00Z');
      const newEvent = { id: 2 };
      (Event.create as jest.Mock).mockResolvedValue(newEvent);

      const result = await setBooleanProperty(
        mockCapability as unknown as BaseCapabilityInstance,
        'isOn',
        true,
        false,
        newTimestamp
      );

      expect(Event.create).toHaveBeenCalled();
      expect(result).toBe(newEvent);
    });

    it('closes existing event when turning off', async () => {
      (Event.findOne as jest.Mock).mockResolvedValue(mockEventOn);
      const newTimestamp = new Date('2024-01-16T00:00:00Z');

      await setBooleanProperty(
        mockCapability as unknown as BaseCapabilityInstance,
        'isOn',
        false,
        false,
        newTimestamp
      );

      expect(mockEventOn.end).toEqual(newTimestamp);
      expect(mockEventOn.save).toHaveBeenCalled();
      expect(Event.create).not.toHaveBeenCalled();
    });

    it('updates lastReported when already on (true -> true)', async () => {
      (Event.findOne as jest.Mock).mockResolvedValue(mockEventOn);
      const newTimestamp = new Date('2024-01-16T00:00:00Z');

      const result = await setBooleanProperty(
        mockCapability as unknown as BaseCapabilityInstance,
        'isOn',
        true,
        false,
        newTimestamp
      );

      expect(mockEventOn.lastReported).toEqual(newTimestamp);
      expect(mockEventOn.save).toHaveBeenCalled();
      expect(Event.create).not.toHaveBeenCalled();
      expect(result).toBeNull();
    });

    it('does nothing when already off (false -> false)', async () => {
      (Event.findOne as jest.Mock).mockResolvedValue(mockEventOff);
      const newTimestamp = new Date('2024-01-16T00:00:00Z');

      const result = await setBooleanProperty(
        mockCapability as unknown as BaseCapabilityInstance,
        'isOn',
        false,
        false,
        newTimestamp
      );

      expect(mockEventOff.lastReported).toEqual(newTimestamp);
      expect(mockEventOff.save).toHaveBeenCalled();
      expect(Event.create).not.toHaveBeenCalled();
      expect(result).toBeNull();
    });
  });

  describe('same timestamp updates', () => {
    it('updates lastReported when on -> on at same timestamp', async () => {
      (Event.findOne as jest.Mock).mockResolvedValue(mockEventOn);
      const sameTimestamp = new Date('2024-01-15T00:00:00Z');

      const result = await setBooleanProperty(
        mockCapability as unknown as BaseCapabilityInstance,
        'isOn',
        true,
        false,
        sameTimestamp
      );

      expect(mockEventOn.save).toHaveBeenCalled();
      expect(mockEventOn.destroy).not.toHaveBeenCalled();
      expect(result).toBeNull();
    });

    it('deletes event when on -> off at same timestamp', async () => {
      (Event.findOne as jest.Mock).mockResolvedValue(mockEventOn);
      const sameTimestamp = new Date('2024-01-15T00:00:00Z');

      const result = await setBooleanProperty(
        mockCapability as unknown as BaseCapabilityInstance,
        'isOn',
        false,
        false,
        sameTimestamp
      );

      expect(mockEventOn.destroy).toHaveBeenCalled();
      expect(mockEventOn.save).not.toHaveBeenCalled();
      expect(result).toBeNull();
    });

    it('throws error when off -> on at same timestamp', async () => {
      (Event.findOne as jest.Mock).mockResolvedValue(mockEventOff);
      const sameTimestamp = new Date('2024-01-15T00:00:00Z');

      await expect(
        setBooleanProperty(mockCapability as unknown as BaseCapabilityInstance, 'isOn', true, false, sameTimestamp)
      ).rejects.toThrow('Cannot turn on');
    });

    it('updates lastReported when off -> off at same timestamp', async () => {
      (Event.findOne as jest.Mock).mockResolvedValue(mockEventOff);
      const sameTimestamp = new Date('2024-01-15T00:00:00Z');

      const result = await setBooleanProperty(
        mockCapability as unknown as BaseCapabilityInstance,
        'isOn',
        false,
        false,
        sameTimestamp
      );

      expect(mockEventOff.save).toHaveBeenCalled();
      expect(mockEventOff.destroy).not.toHaveBeenCalled();
      expect(result).toBeNull();
    });
  });

  describe('isMomentary', () => {
    it('creates a self-closing event (start = end = timestamp)', async () => {
      (Event.findOne as jest.Mock).mockResolvedValue(null);
      const timestamp = new Date('2024-01-15T12:00:00Z');
      const newEvent = { id: 1 };
      (Event.create as jest.Mock).mockResolvedValue(newEvent);

      const result = await setBooleanProperty(
        mockCapability as unknown as BaseCapabilityInstance,
        'pressed',
        true,
        true,
        timestamp
      );

      expect(Event.create).toHaveBeenCalledWith(expect.objectContaining({
        start: timestamp,
        end: timestamp,
        value: 1,
      }));
      expect(result).toBe(newEvent);
    });

    it('still rejects historic inserts', async () => {
      (Event.findOne as jest.Mock).mockResolvedValue(mockEventOn);
      const historicTimestamp = new Date('2024-01-14T00:00:00Z');

      await expect(
        setBooleanProperty(mockCapability as unknown as BaseCapabilityInstance, 'pressed', true, true, historicTimestamp)
      ).rejects.toThrow('Cannot insert historic event');
    });
  });
});

describe('setStringProperty', () => {
  let mockCapability: MockCapability;
  let mockEvent: { start: Date; stringValue: string | null; end: Date | null; lastReported: Date; save: jest.Mock };

  beforeEach(() => {
    jest.clearAllMocks();
    mockCapability = createMockCapability();
    mockEvent = {
      start: new Date('2024-01-15T00:00:00Z'),
      stringValue: 'HEATING',
      end: null,
      lastReported: new Date('2024-01-15T00:00:00Z'),
      save: jest.fn().mockResolvedValue(undefined),
    };
  });

  describe('historic insert rejection', () => {
    it('throws error when timestamp is before latest event start', async () => {
      (Event.findOne as jest.Mock).mockResolvedValue(mockEvent);
      const historicTimestamp = new Date('2024-01-14T00:00:00Z');

      await expect(
        setStringProperty(mockCapability as unknown as BaseCapabilityInstance, 'mode', 'DHW', false, historicTimestamp)
      ).rejects.toThrow('Cannot insert historic event');
    });
  });

  describe('fresh inserts', () => {
    it('creates new event when no existing event', async () => {
      (Event.findOne as jest.Mock).mockResolvedValue(null);
      const newEvent = { id: 1 };
      (Event.create as jest.Mock).mockResolvedValue(newEvent);

      const result = await setStringProperty(
        mockCapability as unknown as BaseCapabilityInstance,
        'mode',
        'HEATING',
        false,
        new Date('2024-01-15T00:00:00Z')
      );

      expect(Event.create).toHaveBeenCalledWith(expect.objectContaining({
        capabilityInstanceId: 1,
        type: 'mode',
        stringValue: 'HEATING',
      }));
      expect(result).toBe(newEvent);
    });

    it('closes old event and creates new one when value changes', async () => {
      (Event.findOne as jest.Mock).mockResolvedValue(mockEvent);
      const newTimestamp = new Date('2024-01-16T00:00:00Z');
      const newEvent = { id: 2 };
      (Event.create as jest.Mock).mockResolvedValue(newEvent);

      const result = await setStringProperty(
        mockCapability as unknown as BaseCapabilityInstance,
        'mode',
        'DHW',
        false,
        newTimestamp
      );

      expect(mockEvent.end).toEqual(newTimestamp);
      expect(mockEvent.save).toHaveBeenCalled();
      expect(Event.create).toHaveBeenCalledWith(expect.objectContaining({
        capabilityInstanceId: 1,
        type: 'mode',
        stringValue: 'DHW',
      }));
      expect(result).toBe(newEvent);
    });

    it('updates lastReported when value unchanged', async () => {
      (Event.findOne as jest.Mock).mockResolvedValue(mockEvent);
      const newTimestamp = new Date('2024-01-16T00:00:00Z');

      const result = await setStringProperty(
        mockCapability as unknown as BaseCapabilityInstance,
        'mode',
        'HEATING',
        false,
        newTimestamp
      );

      expect(mockEvent.lastReported).toEqual(newTimestamp);
      expect(mockEvent.save).toHaveBeenCalled();
      expect(Event.create).not.toHaveBeenCalled();
      expect(result).toBeNull();
    });

    it('stores null as a new value', async () => {
      (Event.findOne as jest.Mock).mockResolvedValue(mockEvent);
      const newTimestamp = new Date('2024-01-16T00:00:00Z');
      (Event.create as jest.Mock).mockResolvedValue({ id: 2 });

      await setStringProperty(mockCapability as unknown as BaseCapabilityInstance, 'mode', null, false, newTimestamp);

      expect(mockEvent.end).toEqual(newTimestamp);
      expect(Event.create).toHaveBeenCalledWith(expect.objectContaining({ stringValue: null }));
    });

    it('treats a repeated null as unchanged', async () => {
      mockEvent.stringValue = null;
      (Event.findOne as jest.Mock).mockResolvedValue(mockEvent);
      const newTimestamp = new Date('2024-01-16T00:00:00Z');

      const result = await setStringProperty(mockCapability as unknown as BaseCapabilityInstance, 'mode', null, false, newTimestamp);

      expect(mockEvent.lastReported).toEqual(newTimestamp);
      expect(Event.create).not.toHaveBeenCalled();
      expect(result).toBeNull();
    });
  });

  describe('same timestamp updates', () => {
    it('updates stringValue in place when timestamp matches latest event', async () => {
      (Event.findOne as jest.Mock).mockResolvedValue(mockEvent);
      const sameTimestamp = new Date('2024-01-15T00:00:00Z');

      await setStringProperty(
        mockCapability as unknown as BaseCapabilityInstance,
        'mode',
        'DHW',
        false,
        sameTimestamp
      );

      expect(mockEvent.stringValue).toBe('DHW');
      expect(mockEvent.lastReported).toEqual(sameTimestamp);
      expect(mockEvent.save).toHaveBeenCalled();
      expect(Event.create).not.toHaveBeenCalled();
    });

    it('returns null when value unchanged at same timestamp', async () => {
      (Event.findOne as jest.Mock).mockResolvedValue(mockEvent);
      const sameTimestamp = new Date('2024-01-15T00:00:00Z');

      const result = await setStringProperty(
        mockCapability as unknown as BaseCapabilityInstance,
        'mode',
        'HEATING',
        false,
        sameTimestamp
      );

      expect(mockEvent.save).not.toHaveBeenCalled();
      expect(result).toBeNull();
    });
  });
});

describe('capabilities', () => {
  let mockCapability: MockCapability;

  beforeEach(() => {
    jest.clearAllMocks();
    mockCapability = createMockCapability(5);
    (Event.findOne as jest.Mock).mockResolvedValue(null);
    (Event.create as jest.Mock).mockResolvedValue({ id: 1 });
  });

  it('reads the event series of the capability', async () => {
    await setBooleanProperty(mockCapability as unknown as BaseCapabilityInstance, 'motion', true, false, new Date('2024-01-15T00:00:00Z'));

    expect(Event.findOne).toHaveBeenCalledWith(expect.objectContaining({ where: { capabilityInstanceId: 5, type: 'motion' } }));
  });

  it('stamps the capability onto newly created events', async () => {
    await setBooleanProperty(mockCapability as unknown as BaseCapabilityInstance, 'motion', true, false, new Date('2024-01-15T00:00:00Z'));

    expect(Event.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'motion', capabilityInstanceId: 5 }));
  });

  it('stamps the capability onto momentary events too', async () => {
    await setBooleanProperty(mockCapability as unknown as BaseCapabilityInstance, 'pressed', true, true, new Date('2024-01-15T00:00:00Z'));

    expect(Event.create).toHaveBeenCalledWith(expect.objectContaining({ capabilityInstanceId: 5 }));
  });

  it('refuses a write to a capability instance with no row', async () => {
    mockCapability = createMockCapability(null);

    await expect(setNumericProperty(mockCapability as unknown as BaseCapabilityInstance, 'temperature', 21, false, new Date('2024-01-15T00:00:00Z'))).rejects.toThrow('has no TEMPERATURE_SENSOR capability instance');
    expect(Event.create).not.toHaveBeenCalled();
  });

  it('reads nothing for a capability instance with no row', async () => {
    mockCapability = createMockCapability(null);

    expect(await getNumericProperty(mockCapability as unknown as BaseCapabilityInstance, 'temperature')).toBe(0);
    expect(Event.findOne).not.toHaveBeenCalled();
  });
});

describe('concurrent writes to one series', () => {
  type FakeEvent = { start: Date; value: number; end: Date | null; lastReported: Date; save: jest.Mock };

  let latestEvent: FakeEvent | null;
  let mockCapability: MockCapability;

  const tick = () => new Promise((resolve) => setImmediate(resolve));

  beforeEach(() => {
    jest.clearAllMocks();
    latestEvent = {
      start: new Date('2024-01-15T00:00:00Z'),
      value: 23,
      end: null,
      lastReported: new Date('2024-01-15T00:00:00Z'),
      save: jest.fn().mockImplementation(tick),
    };
    mockCapability = createMockCapability();
    (Event.findOne as jest.Mock).mockImplementation(async () => latestEvent);
    (Event.create as jest.Mock).mockImplementation(async (attributes: FakeEvent) => {
      await tick();
      latestEvent = { ...attributes, end: null, save: jest.fn().mockImplementation(tick) };

      return latestEvent;
    });
  });

  it('records a duplicated reading once', async () => {
    await Promise.all([
      setNumericProperty(mockCapability as unknown as BaseCapabilityInstance, 'energy_current_power', 11, false, new Date('2024-01-15T00:00:01.000Z')),
      setNumericProperty(mockCapability as unknown as BaseCapabilityInstance, 'energy_current_power', 11, false, new Date('2024-01-15T00:00:01.003Z')),
    ]);

    expect(Event.create).toHaveBeenCalledTimes(1);
  });

  it('closes each event before starting the next', async () => {
    const original = latestEvent!;

    await Promise.all([
      setNumericProperty(mockCapability as unknown as BaseCapabilityInstance, 'energy_current_power', 11, false, new Date('2024-01-15T00:00:01.000Z')),
      setNumericProperty(mockCapability as unknown as BaseCapabilityInstance, 'energy_current_power', 12, false, new Date('2024-01-15T00:00:01.003Z')),
    ]);

    const firstCreated = (Event.create as jest.Mock).mock.results[0].value;

    expect(original.end).toEqual(new Date('2024-01-15T00:00:01.000Z'));
    expect((await firstCreated).end).toEqual(new Date('2024-01-15T00:00:01.003Z'));
  });

  it('keeps writing after a failed write', async () => {
    const historic = setNumericProperty(mockCapability as unknown as BaseCapabilityInstance, 'energy_current_power', 11, false, new Date('2024-01-14T00:00:00Z'));
    const next = setNumericProperty(mockCapability as unknown as BaseCapabilityInstance, 'energy_current_power', 12, false, new Date('2024-01-15T00:00:01Z'));

    await expect(historic).rejects.toThrow('Cannot insert historic event');
    await expect(next).resolves.toEqual(expect.objectContaining({ value: 12 }));
  });
});
