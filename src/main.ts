import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import { SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { buildAdminOpenApiDocument } from './presentation/admin/openapi';
import { CONFIG, type AppConfig } from './config/configuration';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });

  const logger = app.get(Logger);
  app.useLogger(logger);

  const config = app.get<AppConfig>(CONFIG);

  app.disable('x-powered-by');

  if (!config.isProduction) {
    SwaggerModule.setup('internal/docs', app, buildAdminOpenApiDocument(app));
  }

  app.enableShutdownHooks();

  await app.listen(config.port);

  logger.log({
    msg: 'service started',
    event: 'startup',
    env: config.env,
    port: config.port,
    logLevel: config.logLevel,
    lazyTypes: config.sync.lazyTypes,
    sweepOnStartup: config.sync.sweepOnStartup,
    adminEnabled: config.admin.enabled,
  });
}

bootstrap().catch((error: unknown) => {
  console.error('fatal: failed to start', error);
  process.exit(1);
});
