import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { VersioningType } from '@nestjs/common';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { AppModule } from './app.module';
import type { AppConfig } from './config';
import { CHAT_IMAGE_MAX_BYTES } from '@betpro/shared';

export async function createApp(config: AppConfig): Promise<NestFastifyApplication> {
  const adapter = new FastifyAdapter({
    // Only trust forwarding headers from private-network proxies (Nginx on the same host / Docker network).
    trustProxy: config.TRUST_PROXY ? 'loopback,linklocal,uniquelocal' : false,
    bodyLimit: 256 * 1024,
    logger: config.NODE_ENV === 'test' ? false : { level: config.NODE_ENV === 'production' ? 'info' : 'debug' },
  });

  const app = await NestFactory.create<NestFastifyApplication>(AppModule.forRoot(config), adapter, {
    logger: config.NODE_ENV === 'test' ? false : ['error', 'warn', 'log'],
    // Keep each request's original text too: Paynow's URL-encoded updates are verified on it (field order matters for the hash).
    rawBody: true,
  });

  // Chat pictures are uploaded as raw image bytes (larger limit than JSON bodies).
  app
    .getHttpAdapter()
    .getInstance()
    .addContentTypeParser(['image/jpeg', 'image/png', 'image/webp'], { parseAs: 'buffer', bodyLimit: CHAT_IMAGE_MAX_BYTES }, (_req, body, done) => done(null, body));
  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(rateLimit, { max: config.RATE_LIMIT_PER_MINUTE, timeWindow: '1 minute' });
  app.enableCors({ origin: config.CORS_ORIGINS, credentials: true });
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: undefined });
  app.enableShutdownHooks();

  return app;
}
