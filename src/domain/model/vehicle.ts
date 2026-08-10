export interface VehicleType {
  readonly typeId: number;
  readonly typeName: string;
}

export interface Make {
  readonly makeId: number;
  readonly makeName: string;
}

export interface MakeWithTypes extends Make {
  readonly vehicleTypes: readonly VehicleType[];
}

export interface UnifiedVehicleType {
  typeId: string;
  typeName: string;
}

export interface UnifiedMake {
  makeId: string;
  makeName: string;
  vehicleTypes: UnifiedVehicleType[];
}

export function toUnifiedMake(make: MakeWithTypes): UnifiedMake {
  return {
    makeId: String(make.makeId),
    makeName: make.makeName,
    vehicleTypes: make.vehicleTypes.map((type) => ({
      typeId: String(type.typeId),
      typeName: type.typeName,
    })),
  };
}

export function toUnifiedMakes(makes: readonly MakeWithTypes[]): UnifiedMake[] {
  return makes.map(toUnifiedMake);
}
