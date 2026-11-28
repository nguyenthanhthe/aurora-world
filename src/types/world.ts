export type Vec3 = readonly [number, number, number];

export type LandmarkId = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11;

export type QualityPreset = 'balanced' | 'high' | 'ultra';

export type MovementMode = 'walk' | 'flight';

export interface LandmarkSpec {
  readonly id: LandmarkId;
  readonly name: string;
  readonly subtitle: string;
  readonly center: Vec3;
  readonly radius: number;
  readonly vistaPos: Vec3;
  readonly vistaTarget: Vec3;
  readonly vistaFov: number;
  readonly refImage: string;
  readonly hasWater: boolean;
}

export interface PbrChannelSet {
  readonly albedo?: string;
  readonly normal?: string;
  readonly roughness?: string;
}

export interface AssetManifest {
  readonly textures: {
    readonly rock?: PbrChannelSet;
    readonly grass?: PbrChannelSet;
    readonly snow?: PbrChannelSet;
    readonly waterNormal?: string;
  };
  readonly models: Record<string, string | null>;
}

export interface QualityConfig {
  readonly label: string;
  readonly pixelRatioCap: number;
  readonly shadowMapSize: number;
  readonly shadowCascades: number;
  readonly shadowMaxFar: number;
  readonly cloudSteps: number;
  readonly cloudResolutionScale: number;
  readonly grassCount: number;
  readonly bloomEnabled: boolean;
  readonly lensflareEnabled: boolean;
  readonly godRaysEnabled: boolean;
}

export interface TelemetrySnapshot {
  readonly backend: 'webgpu' | 'webgl2';
  readonly fps: number;
  readonly frameMs: number;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly activeLandmarkId: LandmarkId | null;
  readonly mode: MovementMode;
  readonly skyPhase: number;
  readonly quality: QualityPreset;
  readonly cameraPos: Vec3;
}
