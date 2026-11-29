import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuroraHud, type HudCallbacks } from '../src/ui/hud';
import { LANDMARKS } from '../src/world/landmarks';

class FakeClassList {
  private readonly classes = new Set<string>();

  add(...tokens: string[]): void {
    for (const t of tokens) this.classes.add(t);
  }

  remove(...tokens: string[]): void {
    for (const t of tokens) this.classes.delete(t);
  }

  toggle(token: string, force?: boolean): boolean {
    if (force === true) {
      this.classes.add(token);
      return true;
    }
    if (force === false) {
      this.classes.delete(token);
      return false;
    }
    if (this.classes.has(token)) {
      this.classes.delete(token);
      return false;
    }
    this.classes.add(token);
    return true;
  }

  contains(token: string): boolean {
    return this.classes.has(token);
  }
}

class FakeElement {
  readonly tagName: string;
  readonly classList = new FakeClassList();
  readonly dataset: Record<string, string> = {};
  readonly children: FakeElement[] = [];
  readonly attributes = new Map<string, string>();
  private readonly listeners = new Map<string, Array<() => void>>();

  className = '';
  type = '';
  value = '';
  checked = false;
  textContent = '';
  removed = false;
  private _innerHTML = '';
  private parsedElements: FakeElement[] = [];

  constructor(tagName: string) {
    this.tagName = tagName.toLowerCase();
  }

  get innerHTML(): string {
    return this._innerHTML;
  }

  set innerHTML(html: string) {
    this._innerHTML = html;
    this.parsedElements = [];
    const tagRe = /<([a-z0-9]+)([^>]*)>/gi;
    let match: RegExpExecArray | null;
    while ((match = tagRe.exec(html)) !== null) {
      const el = new FakeElement(match[1]);
      const attrStr = match[2];
      const attrRe = /([a-z0-9-]+)(?:="([^"]*)")?/gi;
      let am: RegExpExecArray | null;
      while ((am = attrRe.exec(attrStr)) !== null) {
        const attrName = am[1];
        const attrVal = am[2] ?? '';
        el.attributes.set(attrName, attrVal);
        if (attrName.startsWith('data-')) {
          const camel = attrName.slice(5).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
          el.dataset[camel] = attrVal;
        }
        if (attrName === 'value') el.value = attrVal;
      }
      this.parsedElements.push(el);
    }
  }

  appendChild(child: FakeElement): FakeElement {
    this.children.push(child);
    return child;
  }

  remove(): void {
    this.removed = true;
  }

  addEventListener(event: string, listener: () => void): void {
    const list = this.listeners.get(event) ?? [];
    list.push(listener);
    this.listeners.set(event, list);
  }

  trigger(event: string): void {
    for (const listener of this.listeners.get(event) ?? []) {
      listener();
    }
  }

  private matchesSelector(el: FakeElement, selector: string): boolean {
    const m = /^\[([^\]]+)\]$/.exec(selector.trim());
    if (!m) return false;
    return el.attributes.has(m[1]);
  }

  private collectDescendants(out: FakeElement[]): void {
    for (const p of this.parsedElements) {
      out.push(p);
    }
    for (const c of this.children) {
      out.push(c);
      c.collectDescendants(out);
    }
  }

  querySelector<T extends FakeElement = FakeElement>(selector: string): T | null {
    const all: FakeElement[] = [];
    this.collectDescendants(all);
    return (all.find((el) => this.matchesSelector(el, selector)) as T | undefined) ?? null;
  }

  querySelectorAll<T extends FakeElement = FakeElement>(selector: string): T[] {
    const all: FakeElement[] = [];
    this.collectDescendants(all);
    return all.filter((el) => this.matchesSelector(el, selector)) as T[];
  }
}

function makeCallbacks(): HudCallbacks {
  return {
    onWarpVista: vi.fn(),
    onSkyPhaseChange: vi.fn(),
    onAutoCycleToggle: vi.fn(),
    onQualityChange: vi.fn(),
    onVolumeChange: vi.fn(),
    onPhotoCapture: vi.fn(),
    onToggleFlight: vi.fn(),
    onResumePointer: vi.fn(),
  };
}

describe('AuroraHud', () => {
  const originalDocument = globalThis.document;
  const originalWindow = globalThis.window;

  beforeEach(() => {
    (globalThis as unknown as { document: unknown }).document = {
      createElement: (tag: string) => new FakeElement(tag),
    };
    (globalThis as unknown as { window: unknown }).window = {
      setTimeout: (cb: () => void, ms: number) => globalThis.setTimeout(cb, ms) as unknown as number,
      clearTimeout: (id: number) => globalThis.clearTimeout(id),
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    (globalThis as unknown as { document: unknown }).document = originalDocument;
    (globalThis as unknown as { window: unknown }).window = originalWindow;
  });

  it('renders telemetry cleanly and guards NaN/Infinity inputs in update()', () => {
    const parent = new FakeElement('div');
    const callbacks = makeCallbacks();
    const hud = new AuroraHud(parent as unknown as HTMLElement, 'high', callbacks);
    const root = parent.children[0];
    const statusPill = root.querySelector('[data-status]')!;
    const compassTrack = root.querySelector('[data-compass]')!;
    const boundaryEl = root.querySelector('[data-boundary]')!;

    hud.update({
      bearingDeg: 0,
      cameraX: 0,
      cameraZ: 2650,
      activeLandmarkId: null,
      mode: 'walk',
      flightSpeed: 65,
      nearBoundary: false,
      fps: 59.6,
      backend: 'webgpu',
    });

    expect(statusPill.innerHTML).toContain('WALK 1.75m');
    expect(statusPill.innerHTML).toContain('60 FPS');
    expect(statusPill.innerHTML).toContain('WEBGPU');
    expect(compassTrack.innerHTML).toContain('>N<');
    expect(compassTrack.innerHTML).toContain('compass-pip');
    expect(boundaryEl.classList.contains('visible')).toBe(false);

    hud.update({
      bearingDeg: NaN,
      cameraX: NaN,
      cameraZ: Infinity,
      activeLandmarkId: null,
      mode: 'flight',
      flightSpeed: Infinity,
      nearBoundary: true,
      fps: NaN,
      backend: 'webgl2',
    });

    expect(statusPill.innerHTML).not.toContain('NaN');
    expect(statusPill.innerHTML).not.toContain('Infinity');
    expect(statusPill.innerHTML).toContain('FLIGHT 0 m/s');
    expect(statusPill.innerHTML).toContain('0 FPS');
    expect(statusPill.innerHTML).toContain('WEBGL2');
    expect(compassTrack.innerHTML).not.toContain('NaN');
    expect(boundaryEl.classList.contains('visible')).toBe(true);

    hud.dispose();
  });

  it('handles syncSkyPhase(NaN), cinema mode, drawer toggling, vista buttons, and presets', () => {
    const parent = new FakeElement('div');
    const callbacks = makeCallbacks();
    const hud = new AuroraHud(parent as unknown as HTMLElement, 'balanced', callbacks);
    const root = parent.children[0];
    const skyLabel = root.querySelector('[data-sky-label]')!;
    const skySlider = root.querySelector('[data-sky]')!;
    const drawerEl = root.querySelector('[data-drawer]')!;
    const resumeEl = root.querySelector('[data-resume]')!;

    hud.syncSkyPhase(NaN);
    expect(skySlider.value).toBe('0.00');
    expect(skyLabel.textContent).toBe('Noon Daylight');

    hud.syncSkyPhase(0.92);
    expect(skySlider.value).toBe('0.92');
    expect(skyLabel.textContent).toBe('Aurora Night');

    expect(hud.isDrawerOpen()).toBe(false);
    hud.setResumeHintVisible(true);
    expect(resumeEl.classList.contains('visible')).toBe(true);

    expect(hud.toggleDrawer()).toBe(true);
    expect(hud.isDrawerOpen()).toBe(true);
    expect(drawerEl.classList.contains('open')).toBe(true);
    expect(resumeEl.classList.contains('visible')).toBe(false);

    expect(hud.toggleCinemaMode()).toBe(true);
    expect(root.classList.contains('cinema-hidden')).toBe(true);
    expect(hud.toggleCinemaMode()).toBe(false);
    expect(root.classList.contains('cinema-hidden')).toBe(false);

    const vistaContainer = root.querySelector('[data-vistas]')!;
    expect(vistaContainer.children).toHaveLength(LANDMARKS.length);
    vistaContainer.children[2].trigger('click');
    expect(callbacks.onWarpVista).toHaveBeenCalledWith(LANDMARKS[2].id);
    expect(hud.isDrawerOpen()).toBe(false);
    expect(callbacks.onResumePointer).toHaveBeenCalled();

    const presetBtns = root.querySelectorAll('[data-preset]');
    expect(presetBtns[0].classList.contains('active')).toBe(true);
    presetBtns[2].trigger('click');
    expect(presetBtns[2].classList.contains('active')).toBe(true);
    expect(presetBtns[0].classList.contains('active')).toBe(false);
    expect(callbacks.onQualityChange).toHaveBeenCalledWith('ultra');

    skySlider.value = '0.65';
    skySlider.trigger('input');
    expect(callbacks.onSkyPhaseChange).toHaveBeenCalledWith(0.65);

    const autoBox = root.querySelector('[data-autocycle]')!;
    autoBox.checked = true;
    autoBox.trigger('change');
    expect(callbacks.onAutoCycleToggle).toHaveBeenCalledWith(true);

    root.querySelector('[data-photo]')!.trigger('click');
    expect(callbacks.onPhotoCapture).toHaveBeenCalledTimes(1);

    root.querySelector('[data-flight]')!.trigger('click');
    expect(callbacks.onToggleFlight).toHaveBeenCalledTimes(1);

    const volSlider = root.querySelector('[data-vol]')!;
    volSlider.value = '0.35';
    volSlider.trigger('input');
    expect(callbacks.onVolumeChange).toHaveBeenCalledWith(0.35);

    hud.dispose();
    expect(root.removed).toBe(true);
  });

  it('shows landmark toast and clears active toast timer on dispose()', () => {
    vi.useFakeTimers();
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
    const parent = new FakeElement('div');
    const hud = new AuroraHud(parent as unknown as HTMLElement, 'high', makeCallbacks());
    const root = parent.children[0];
    const toastEl = root.querySelector('[data-toast]')!;
    const toastNameEl = root.querySelector('[data-tname]')!;

    hud.showLandmarkToast(1);
    expect(toastEl.classList.contains('visible')).toBe(true);
    expect(toastNameEl.textContent).toBe(LANDMARKS[0].name);

    vi.advanceTimersByTime(3200);
    expect(toastEl.classList.contains('visible')).toBe(false);

    hud.showLandmarkToast(8);
    expect(toastEl.classList.contains('visible')).toBe(true);
    hud.dispose();
    expect(clearSpy).toHaveBeenCalled();
    expect(root.removed).toBe(true);
  });

  it('renders Instagram author attribution and MIT license notice in drawer credit', () => {
    const parent = new FakeElement('div');
    const hud = new AuroraHud(parent as unknown as HTMLElement, 'high', makeCallbacks());
    const root = parent.children[0];
    const drawerEl = root.querySelector('[data-drawer]')!;
    const creditEl = root.querySelector('[data-credit]')!;

    expect(drawerEl).not.toBeNull();
    expect(creditEl).not.toBeNull();
    expect(root.innerHTML).toContain('https://www.instagram.com/maxvoao/');
    expect(root.innerHTML).toContain('@maxvoao');
    expect(root.innerHTML).toContain('MIT License');

    hud.dispose();
  });
});
