import { Module } from '@nestjs/common';
import { MAKES_SOURCE } from '../../domain/ports/makes-source.port';
import { VpicClient } from './vpic.client';

@Module({
  providers: [VpicClient, { provide: MAKES_SOURCE, useExisting: VpicClient }],
  exports: [MAKES_SOURCE, VpicClient],
})
export class VpicModule {}
