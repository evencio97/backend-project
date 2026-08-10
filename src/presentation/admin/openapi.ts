import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { OpenAPIObject } from '@nestjs/swagger';

export function buildAdminOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Vehicle Data Service — operational API')
    .setDescription(
      'Ingestion control, bulk export and health probes. The /internal routes are guarded ' +
        'by the `x-admin-key` header and answer 404 without a valid key, so the surface is ' +
        'never advertised. Health probes are unguarded. None of this is the public API — ' +
        'the public data surface is the single GraphQL endpoint at /graphql.',
    )
    .setVersion('1.0')
    .addApiKey({ type: 'apiKey', name: 'x-admin-key', in: 'header' }, 'admin-key')
    .addTag('internal', 'Ingestion control and data export')
    .addTag('health', 'Liveness and readiness probes')
    .build();

  return SwaggerModule.createDocument(app, config, {
    include: [],
    deepScanRoutes: true,
  });
}
