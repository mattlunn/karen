import { ProviderDevice } from '../../models';
import config from '../../config';
import logger from '../../logger';
import type { CapabilityType } from '../../models/capabilities';

const items = config.bins?.items ?? [];

ProviderDevice.registerProvider('bins', {
  getCapabilityTypes(): CapabilityType[] {
    return ['BIN_COLLECTION'];
  },

  async synchronize() {
    for (const bin of items) {
      try {
        const providerDevice = await ProviderDevice.findByProviderId('bins', bin.id) ?? ProviderDevice.build({
          provider: 'bins',
          providerId: bin.id,
        });

        providerDevice.manufacturer = 'Local Council';
        providerDevice.model = 'Bin Collection';
        await providerDevice.saveWithDevice(bin.name);
      } catch (e) {
        logger.error(e, `Failed to synchronize bin device ${bin.id}`);
      }
    }
  },
});
