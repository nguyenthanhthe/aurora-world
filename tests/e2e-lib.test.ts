import { describe, expect, it } from 'vitest';

interface ManifestMod {
  isValidRelativeAssetPath: (value: unknown) => boolean;
}

interface ServerMod {
  startDistServer: (distDir: string) => Promise<{
    origin: string;
    baseUrl: string;
    close: () => Promise<void>;
  }>;
}

interface NodeFsMod {
  mkdtempSync: (prefix: string) => string;
  writeFileSync: (file: string, data: string, enc: string) => void;
  rmSync: (target: string, opts: { recursive: boolean; force: boolean }) => void;
}

interface NodeOsMod {
  tmpdir: () => string;
}

interface NodePathMod {
  join: (...parts: string[]) => string;
}

describe('E2E manifest validator and static dist server', () => {
  it('rejects leading/trailing whitespace, empty strings, schemes, leading slashes, and traversal in isValidRelativeAssetPath', async () => {
    const modPath = '../e2e/lib/manifest.mjs';
    const { isValidRelativeAssetPath } = (await import(/* @vite-ignore */ modPath)) as ManifestMod;

    expect(isValidRelativeAssetPath('assets/models/palace_classical.glb')).toBe(true);
    expect(isValidRelativeAssetPath('assets/textures/cloud_atlas_light.png')).toBe(true);

    expect(isValidRelativeAssetPath('')).toBe(false);
    expect(isValidRelativeAssetPath('   ')).toBe(false);
    expect(isValidRelativeAssetPath(' https://evil.com/x.glb')).toBe(false);
    expect(isValidRelativeAssetPath(' /evil.glb')).toBe(false);
    expect(isValidRelativeAssetPath('assets/models/x.glb ')).toBe(false);
    expect(isValidRelativeAssetPath('/assets/models/x.glb')).toBe(false);
    expect(isValidRelativeAssetPath('https://cdn.example.com/x.glb')).toBe(false);
    expect(isValidRelativeAssetPath('../secret.glb')).toBe(false);
    expect(isValidRelativeAssetPath('\\\\evil.com/x.glb')).toBe(false);
    expect(isValidRelativeAssetPath('\\evil.glb')).toBe(false);
    expect(isValidRelativeAssetPath('assets\\models\\x.glb')).toBe(false);
  });

  it('returns HTTP 400 Bad Request on malformed percent-encoded URI paths', async () => {
    const fsSpec = 'node:fs';
    const osSpec = 'node:os';
    const pathSpec = 'node:path';
    const srvSpec = '../e2e/lib/server.mjs';

    const fs = (await import(/* @vite-ignore */ fsSpec)) as NodeFsMod;
    const os = (await import(/* @vite-ignore */ osSpec)) as NodeOsMod;
    const path = (await import(/* @vite-ignore */ pathSpec)) as NodePathMod;
    const { startDistServer } = (await import(/* @vite-ignore */ srvSpec)) as ServerMod;

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurora-server-test-'));
    fs.writeFileSync(path.join(tmpDir, 'index.html'), '<!doctype html><html></html>', 'utf8');
    const server = await startDistServer(tmpDir);
    try {
      const res = await fetch(`${server.origin}/%ZZ`);
      expect(res.status).toBe(400);
      const okRes = await fetch(server.baseUrl);
      expect(okRes.status).toBe(200);
    } finally {
      await server.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
