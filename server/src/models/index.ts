import { Sequelize } from 'sequelize';
import config from '../config';
import userFactory, { User } from './user';
import stayFactory, { Stay } from './stay';
import roomFactory, { Room } from './room';
import alarmActivationFactory, { AlarmActivation } from './alarm_activation';
import armingFactory, { Arming } from './arming';
import tokenFactory from './token';
import eventFactory, { Event } from './event';
import recordingFactory, { Recording } from './recording';
import deviceFactory, { Device } from './device';
import providerDeviceFactory, { ProviderDevice } from './provider-device';
import capabilityInstanceFactory, { CapabilityInstance, CapabilityInstancePlacement } from './capability-instance';
import logFactory, { Log } from './log';
import logger from '../logger';

const instance = new Sequelize(config.database.name, config.database.user, config.database.password, {
  host: config.database.host,
  dialect: 'mysql',
  dialectOptions: {
    allowPublicKeyRetrieval: true
  },
  logging(query) {
    if (process.env.SEQUELIZE_LOGGING === 'true') {
      logger.debug(query);
    }
  },
  pool: {
    max: 20 // default 5 - increase to avoid "ConnectionAcquireTimeoutError"'s on startup due to multiple slow queries on startup (background jobs/ backfills/ uncached queries)
  }
});

export const Token = tokenFactory(instance);

export { Device } from './device';
export { ProviderDevice } from './provider-device';
export type { ProviderInstance, ProviderHandler } from './provider-device';
export { CapabilityInstance, CapabilityInstancePlacement } from './capability-instance';
export { Event, BooleanEvent, NumericEvent, StringEvent } from './event';
export { Recording } from './recording';
export { User } from './user';
export { Stay } from './stay';
export { Room } from './room';
export { AlarmActivation } from './alarm_activation';
export { Arming } from './arming';
export { Log } from './log';

deviceFactory(instance);
providerDeviceFactory(instance);
capabilityInstanceFactory(instance);
eventFactory(instance);
recordingFactory(instance);
userFactory(instance);
stayFactory(instance);
roomFactory(instance);
alarmActivationFactory(instance);
armingFactory(instance);
logFactory(instance);

Recording.belongsTo(Event);
Stay.belongsTo(User);
ProviderDevice.hasMany(CapabilityInstance, { as: 'capabilityInstances', foreignKey: 'providerDeviceId' });
CapabilityInstance.belongsTo(ProviderDevice, { as: 'providerDevice', foreignKey: 'providerDeviceId' });
Device.belongsToMany(CapabilityInstance, { through: CapabilityInstancePlacement, as: 'capabilityInstances', foreignKey: 'deviceId', otherKey: 'capabilityInstanceId' });
CapabilityInstance.belongsToMany(Device, { through: CapabilityInstancePlacement, as: 'devices', foreignKey: 'capabilityInstanceId', otherKey: 'deviceId' });
CapabilityInstancePlacement.belongsTo(CapabilityInstance, { foreignKey: 'capabilityInstanceId' });
CapabilityInstance.hasMany(Event, { foreignKey: 'capabilityInstanceId' });
Event.belongsTo(CapabilityInstance, { foreignKey: 'capabilityInstanceId' });
Room.hasMany(Device);
AlarmActivation.belongsTo(Arming);
Arming.hasMany(AlarmActivation, {
  as: 'AlarmActivations'
});
AlarmActivation.belongsTo(Device, {
  foreignKey: 'triggeringDeviceId',
  as: 'triggeringDevice'
});
Log.belongsTo(User);
Log.belongsToMany(Device, { through: 'log_devices', foreignKey: 'logId', otherKey: 'deviceId', timestamps: false });
Device.belongsToMany(Log, { through: 'log_devices', foreignKey: 'deviceId', otherKey: 'logId', timestamps: false });

// Every Device query loads its capability instances and their provider devices, so the capability instance accessors can be synchronous.
Device.addScope('defaultScope', {
  include: [{
    model: CapabilityInstance,
    as: 'capabilityInstances',
    through: { attributes: [] },
    include: [{ model: ProviderDevice, as: 'providerDevice', required: false }]
  }]
}, { override: true });

export { Op } from 'sequelize';
