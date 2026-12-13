import { Sequelize, DataTypes, Model, InferAttributes, InferCreationAttributes, CreationOptional } from 'sequelize';
import type { Device } from './device';
import { onlyDevice, type BaseCapabilityInstance } from './capabilities/base';

export class Event extends Model<InferAttributes<Event>, InferCreationAttributes<Event>> {
  declare public id: CreationOptional<number>;
  declare public capabilityInstanceId: number;
  declare public start: Date;
  declare public end: Date | null;
  declare public lastReported: Date;
  declare public type: string;
  declare public value: CreationOptional<number>;
  declare public stringValue: CreationOptional<string | null>;
  declare public createdAt: CreationOptional<Date>;
  declare public updatedAt: CreationOptional<Date>;
}

export default function (sequelize: Sequelize) {
  Event.init({
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
      allowNull: false,
    },

    capabilityInstanceId: {
      type: DataTypes.INTEGER,
      allowNull: false
    },

    start: {
      type: DataTypes.DATE(3),
      allowNull: false
    },

    end: {
      type: DataTypes.DATE(3),
      allowNull: true,
      defaultValue: null
    },

    lastReported: {
      type: DataTypes.DATE(3),
      allowNull: false
    },

    type: {
      type: DataTypes.STRING,
      allowNull: false
    },

    value: {
      type: DataTypes.FLOAT,
      allowNull: true,
      defaultValue: null
    },

    stringValue: {
      type: DataTypes.STRING(255),
      allowNull: true,
      defaultValue: null
    },

    createdAt: {
      type: DataTypes.DATE(3),
      allowNull: false
    },

    updatedAt: {
      type: DataTypes.DATE(3),
      allowNull: false
    }
  }, {
    sequelize: sequelize,
    modelName: 'event'
  });
}

abstract class CapabilityEvent<T> {
  protected event: Event;
  #capability: BaseCapabilityInstance;
  #devices: Promise<Device[]> | undefined;

  public id: number;
  public capabilityInstanceId: number;
  public type: string;
  public start: Date;
  public end: Date | null;
  public lastReported: Date;
  public updatedAt: Date;
  public abstract value: T;

  constructor(e: Event, capability: BaseCapabilityInstance) {
    this.event = e;
    this.#capability = capability;
    this.id = e.id;
    this.capabilityInstanceId = e.capabilityInstanceId;
    this.type = e.type;
    this.start = e.start;
    this.end = e.end;
    this.lastReported = e.lastReported;
    this.updatedAt = e.updatedAt;
  }

  getCapabilityInstance(): BaseCapabilityInstance {
    return this.#capability;
  }

  getDevices(): Promise<Device[]> {
    this.#devices ??= this.#capability.getDevices();

    return this.#devices;
  }

  async getDevice(): Promise<Device> {
    return onlyDevice(await this.getDevices(), this.#capability);
  }
}

export class BooleanEvent extends CapabilityEvent<boolean> {
  public value: boolean;

  constructor(e: Event, capability: BaseCapabilityInstance) {
    super(e, capability);
    this.value = !!e.value;
  }

  hasEnded() {
    return !!this.event.end;
  }
}

export class NumericEvent extends CapabilityEvent<number> {
  public value: number;

  constructor(e: Event, capability: BaseCapabilityInstance) {
    super(e, capability);
    this.value = e.value;
  }
}

export class StringEvent extends CapabilityEvent<string> {
  public value: string;

  constructor(e: Event, capability: BaseCapabilityInstance) {
    super(e, capability);
    this.value = e.stringValue ?? '';
  }
}
