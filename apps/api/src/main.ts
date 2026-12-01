import { createApp } from './app';
import { loadConfig } from './config';

async function bootstrap() {
  const config = loadConfig();
  const app = await createApp(config);
  await app.listen({ port: config.API_PORT, host: config.API_HOST });
  console.log(`BetProStar API listening on http://${config.API_HOST}:${config.API_PORT}/api`);
}

bootstrap().catch((err) => {
  console.error(err);
  process.exit(1);
});
