import { validatePack } from './pack-validator.mjs';

self.addEventListener('message', async ({ data }) => {
  self.postMessage(await validatePack(data));
});
