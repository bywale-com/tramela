import { createApp } from './app.js';
const app = createApp();
console.log(`Seeded workspace ${app.config.workspaceId} with ${app.services.assets.list(app.ctx('system')).length} fixture assets in ${app.config.dataDir}`);
await app.close();
