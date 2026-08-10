import { Global, Module } from '@nestjs/common';
import { ConfigModule as NestConfigModule } from '@nestjs/config';
import { buildConfig, CONFIG, type AppConfig } from './configuration';
import { validateEnv } from './env.schema';

const nodeEnv = process.env.NODE_ENV ?? 'development';

@Global()
@Module({
  imports: [
    NestConfigModule.forRoot({
      envFilePath: [`.env.${nodeEnv}`, '.env'],
      ignoreEnvFile: nodeEnv === 'production',
      cache: true,
    }),
  ],
  providers: [
    {
      provide: CONFIG,
      useFactory: (): AppConfig => buildConfig(validateEnv(process.env)),
    },
  ],
  exports: [CONFIG],
})
export class AppConfigModule {}
