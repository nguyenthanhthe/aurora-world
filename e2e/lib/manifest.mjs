import {
  CORE_MODEL_KEYS,
  REQUIRED_TEXTURE_GROUPS,
  REQUIRED_TEXTURE_MAPS,
} from './vistas.mjs';

export function isValidRelativeAssetPath(value) {
  if (typeof value !== 'string') return false;
  if (value.length === 0 || value !== value.trim()) return false;
  if (value.startsWith('/')) return false;
  if (value.includes('\\')) return false;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value)) return false;
  if (value.split(/[\\/]/).includes('..')) return false;
  return true;
}

export function collectAssetEntries(obj, prefix = '', out = []) {
  if (obj === null || obj === undefined) return out;
  if (typeof obj === 'string') {
    out.push({ key: prefix, path: obj });
    return out;
  }
  if (Array.isArray(obj)) {
    obj.forEach((item, idx) => collectAssetEntries(item, `${prefix}[${idx}]`, out));
    return out;
  }
  if (typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      collectAssetEntries(v, prefix ? `${prefix}.${k}` : k, out);
    }
  }
  return out;
}

export function hasNonEmptyAssets(node) {
  return collectAssetEntries(node).some((entry) => entry.path.trim().length > 0);
}

export function hasGltfMagic(buf) {
  return (
    buf.byteLength >= 12 &&
    buf[0] === 0x67 &&
    buf[1] === 0x6c &&
    buf[2] === 0x54 &&
    buf[3] === 0x46
  );
}

export async function fetchAsset(baseUrl, relPath) {
  const url = new URL(relPath, baseUrl).toString();
  const res = await fetch(url);
  const buf = new Uint8Array(await res.arrayBuffer());
  const contentLengthHeader = res.headers.get('content-length');
  const contentLength =
    contentLengthHeader !== null ? Number(contentLengthHeader) : buf.byteLength;
  return { url, status: res.status, ok: res.ok, contentLength, buf };
}

export async function verifyManifestAndAssets({
  baseUrl,
  rec,
  tier,
  prefix,
  assetVerb = 'asset',
}) {
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  let manifest = null;

  try {
    const manifestUrl = new URL('assets/manifest.json', normalizedBase).toString();
    const res = await fetch(manifestUrl);
    rec.assert(
      tier,
      `${prefix}.manifest-http`,
      'manifest.json returns HTTP 200',
      res.status === 200,
      `${res.status} ${manifestUrl}`
    );
    manifest = await res.json();
    rec.assert(
      tier,
      `${prefix}.manifest-shape`,
      'manifest.json contains textures and models objects',
      Boolean(
        manifest &&
          typeof manifest.textures === 'object' &&
          manifest.textures !== null &&
          typeof manifest.models === 'object' &&
          manifest.models !== null
      ),
      'textures & models keys'
    );
  } catch (err) {
    rec.fail(tier, `${prefix}.manifest-load`, 'Fetch & parse manifest.json', String(err));
    return null;
  }

  if (
    !manifest ||
    typeof manifest.textures !== 'object' ||
    manifest.textures === null ||
    typeof manifest.models !== 'object' ||
    manifest.models === null
  ) {
    return manifest;
  }

  // Required core terrain texture groups + waterNormal
  for (const group of REQUIRED_TEXTURE_GROUPS) {
    for (const mapName of REQUIRED_TEXTURE_MAPS) {
      const rel = manifest.textures?.[group]?.[mapName];
      rec.assert(
        tier,
        `${prefix}.tex-rel.${group}.${mapName}`,
        `Texture path textures.${group}.${mapName} is present and relative`,
        isValidRelativeAssetPath(rel),
        String(rel)
      );
    }
  }
  rec.assert(
    tier,
    `${prefix}.tex-rel.waterNormal`,
    'Texture path textures.waterNormal is present and relative',
    isValidRelativeAssetPath(manifest.textures?.waterNormal),
    String(manifest.textures?.waterNormal)
  );

  // All texture entries
  const allTextureEntries = collectAssetEntries(manifest.textures, 'textures');
  for (const entry of allTextureEntries) {
    const validRel = isValidRelativeAssetPath(entry.path);
    rec.assert(
      tier,
      `${prefix}.rel.${entry.key}`,
      `Manifest ${entry.key} uses relative path`,
      validRel,
      entry.path
    );
    if (!validRel) continue;
    try {
      const asset = await fetchAsset(normalizedBase, entry.path);
      rec.assert(
        tier,
        `${prefix}.${assetVerb}.${entry.key}`,
        `Asset ${entry.path} returns HTTP 200 & non-empty payload`,
        asset.status === 200 && asset.contentLength > 0 && asset.buf.byteLength > 0,
        `status=${asset.status} bytes=${asset.buf.byteLength}`
      );
    } catch (err) {
      rec.fail(tier, `${prefix}.${assetVerb}.${entry.key}`, `Fetch ${entry.path}`, String(err));
    }
  }

  // All non-null model entries (+ glTF binary magic check for .glb)
  const nonNullModels = collectAssetEntries(manifest.models, 'models');
  for (const entry of nonNullModels) {
    const validRel = isValidRelativeAssetPath(entry.path);
    rec.assert(
      tier,
      `${prefix}.rel.${entry.key}`,
      `Model ${entry.key} uses relative path`,
      validRel,
      entry.path
    );
    if (!validRel) continue;
    try {
      const asset = await fetchAsset(normalizedBase, entry.path);
      const isGlb = entry.path.toLowerCase().endsWith('.glb');
      const gltfOk = !isGlb || hasGltfMagic(asset.buf);
      rec.assert(
        tier,
        `${prefix}.${assetVerb}.${entry.key}`,
        `Model ${entry.path} HTTP 200, non-empty & valid glTF header`,
        asset.status === 200 && asset.buf.byteLength > 0 && gltfOk,
        `status=${asset.status} bytes=${asset.buf.byteLength} gltfMagic=${gltfOk}`
      );
    } catch (err) {
      rec.fail(tier, `${prefix}.${assetVerb}.${entry.key}`, `Fetch model ${entry.path}`, String(err));
    }
  }

  // V2 Model, Cloud Atlas, Boulder & Cliff-Ring Readiness Gates
  for (const key of CORE_MODEL_KEYS) {
    const val = manifest.models?.[key];
    rec.gateV2(
      tier,
      `${prefix}.v2-model.${key}`,
      `V2 manifest populates models.${key}`,
      typeof val === 'string' && val.trim().length > 0,
      `value=${String(val)}`
    );
  }

  const hasCloudAtlas = hasNonEmptyAssets(manifest.textures?.cloudAtlas);
  rec.gateV2(
    tier,
    `${prefix}.v2-cloudAtlas`,
    'V2 manifest populates textures.cloudAtlas',
    hasCloudAtlas,
    `cloudAtlas=${JSON.stringify(manifest.textures?.cloudAtlas ?? null)}`
  );

  const modelKeys = Object.keys(manifest.models || {});
  const hasBoulders =
    hasNonEmptyAssets(manifest.models?.boulders) ||
    modelKeys.some((k) => /boulder|rock/i.test(k) && hasNonEmptyAssets(manifest.models[k]));
  const hasCliffRings =
    hasNonEmptyAssets(manifest.models?.cliff_rings) ||
    modelKeys.some(
      (k) => k !== 'citadel_ring' && /cliff|arch/i.test(k) && hasNonEmptyAssets(manifest.models[k])
    );

  rec.gateV2(
    tier,
    `${prefix}.v2-boulders`,
    'V2 manifest populates boulder assets',
    hasBoulders,
    `hasBoulders=${hasBoulders}`
  );
  rec.gateV2(
    tier,
    `${prefix}.v2-cliffs`,
    'V2 manifest populates cliff ring assets (excluding citadel_ring)',
    hasCliffRings,
    `hasCliffRings=${hasCliffRings}`
  );

  return manifest;
}
