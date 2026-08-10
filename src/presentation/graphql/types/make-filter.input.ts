import { Field, ID, InputType } from '@nestjs/graphql';

@InputType({ description: 'Filters applied before pagination.' })
export class MakeFilterInput {
  @Field(() => String, {
    nullable: true,
    description: 'Case-insensitive substring match on the make name.',
  })
  nameContains?: string;

  @Field(() => [ID], {
    nullable: true,
    description: 'Only makes associated with EVERY listed type id (intersection, not union).',
  })
  vehicleTypeIds?: string[];
}
