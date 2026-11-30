import type { LandmarkId, MovementMode, QualityPreset } from '../types/world';
import { LANDMARKS, getLandmarkById } from '../world/landmarks';

export interface HudCallbacks {
  readonly onWarpVista: (id: LandmarkId) => void;
  readonly onSkyPhaseChange: (phase: number) => void;
  readonly onAutoCycleToggle: (enabled: boolean) => void;
  readonly onQualityChange: (preset: QualityPreset) => void;
  readonly onVolumeChange: (vol: number) => void;
  readonly onPhotoCapture: () => void;
  readonly onToggleFlight: () => void;
  readonly onResumePointer: () => void;
}

const VISTA_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-'];

export class AuroraHud {
  private readonly root: HTMLDivElement;
  private readonly compassTrack: HTMLDivElement;
  private readonly toastEl: HTMLDivElement;
  private readonly toastCodeEl: HTMLDivElement;
  private readonly toastNameEl: HTMLDivElement;
  private readonly toastSubEl: HTMLDivElement;
  private readonly statusPill: HTMLDivElement;
  private readonly boundaryEl: HTMLDivElement;
  private readonly resumeHintEl: HTMLDivElement;
  private readonly drawerEl: HTMLDivElement;
  private readonly skySlider: HTMLInputElement;
  private readonly skyLabel: HTMLSpanElement;
  private readonly presetBtns: HTMLButtonElement[];

  private drawerOpen = false;
  private cinemaHidden = false;
  private lastToastLandmark: LandmarkId | null = null;
  private toastTimeoutId: number | null = null;
  private lastCompassKey = '';
  private lastStatusHtml = '';

  constructor(parent: HTMLElement, initialPreset: QualityPreset, callbacks: HudCallbacks) {
    this.root = document.createElement('div');
    this.root.className = 'hud-root';

    this.root.innerHTML = `
      <div class="compass-bar">
        <div class="compass-center-caret"></div>
        <div class="compass-track" data-compass></div>
      </div>
      <div class="boundary-warn" data-boundary>Outer Basin Winds — Turning Back</div>
      <div class="resume-hint" data-resume>Click anywhere to explore · Tab for Atlas · F to Fly</div>
      <div class="landmark-toast" data-toast>
        <div class="landmark-toast-code" data-tcode>01 · LANDMARK</div>
        <div class="landmark-toast-name" data-tname>Genesis Ring Valley</div>
        <div class="landmark-toast-sub" data-tsub>Seven Concentric Arches</div>
      </div>
      <div class="status-pill" data-status></div>
      <aside class="atlas-drawer" data-drawer>
        <div class="drawer-header">
          <div class="drawer-title">Aurora Atlas</div>
          <button class="drawer-close" type="button" data-close>ESC / TAB</button>
        </div>

        <div class="control-group">
          <div class="control-row">
            <span>Sky · Daylight ↔ Aurora</span>
            <span data-sky-label>Noon Daylight</span>
          </div>
          <input class="control-slider" type="range" min="0" max="1" step="0.01" value="0" data-sky />
          <div class="control-row">
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
              <input type="checkbox" data-autocycle /> Slow Atmospheric Cycle
            </label>
            <button class="action-btn" type="button" data-photo>Photo (P)</button>
          </div>
        </div>

        <div class="control-group">
          <div class="control-row"><span>Graphics Quality</span></div>
          <div class="preset-row">
            <button class="preset-btn" type="button" data-preset="balanced">Balanced</button>
            <button class="preset-btn" type="button" data-preset="high">High</button>
            <button class="preset-btn" type="button" data-preset="ultra">Ultra</button>
          </div>
        </div>

        <div class="control-group">
          <div class="control-row">
            <span>Spatial Audio</span>
            <button class="action-btn" type="button" data-flight>Toggle Flight (F)</button>
          </div>
          <input class="control-slider" type="range" min="0" max="1" step="0.05" value="0.55" data-vol />
        </div>

        <div class="control-group" style="border-bottom:none;">
          <div class="control-row"><span>11 Iconic Vistas</span></div>
          <div class="vista-grid" data-vistas></div>
        </div>

        <div class="control-group" data-ue5-showcase>
          <div class="control-row"><span>UE 5.8 Studio Hero Renders</span></div>
          <div class="ue5-gallery">
            <a class="ue5-thumb" href="./assets/ue5/studio_hero_slide1_genesis_rings.webp" target="_blank" rel="noopener noreferrer">
              <img src="./assets/ue5/studio_hero_slide1_genesis_rings.webp" alt="UE 5.8 Slide 1 Genesis Ring Valley" loading="lazy" />
              <span>Slide 1 · 20K+ HISM Forest</span>
            </a>
            <a class="ue5-thumb" href="./assets/ue5/studio_hero_slide7_crown_spire.webp" target="_blank" rel="noopener noreferrer">
              <img src="./assets/ue5/studio_hero_slide7_crown_spire.webp" alt="UE 5.8 Slide 7 Crown Spire" loading="lazy" />
              <span>Slide 7 · Planar Water &amp; VDB Sky</span>
            </a>
          </div>
        </div>

        <div class="keybinds-note">
          WASD Move · Mouse Look · F Walk/Fly · Scroll Speed · 1–9/0/- Vistas · H Cinema Mode · P Snapshot
        </div>
        <div class="drawer-credit" data-credit>
          Concept inspiration: <a href="https://www.instagram.com/maxvoao/" target="_blank" rel="noopener noreferrer">@maxvoao</a> (Instagram) · Code: MIT License · PBR: Poly Haven (CC0)
        </div>
      </aside>
    `;

    this.compassTrack = this.root.querySelector('[data-compass]')!;
    this.toastEl = this.root.querySelector('[data-toast]')!;
    this.toastCodeEl = this.root.querySelector('[data-tcode]')!;
    this.toastNameEl = this.root.querySelector('[data-tname]')!;
    this.toastSubEl = this.root.querySelector('[data-tsub]')!;
    this.statusPill = this.root.querySelector('[data-status]')!;
    this.boundaryEl = this.root.querySelector('[data-boundary]')!;
    this.resumeHintEl = this.root.querySelector('[data-resume]')!;
    this.drawerEl = this.root.querySelector('[data-drawer]')!;
    this.skySlider = this.root.querySelector('[data-sky]')!;
    this.skyLabel = this.root.querySelector('[data-sky-label]')!;
    this.presetBtns = Array.from(this.root.querySelectorAll('[data-preset]'));

    const vistaGrid = this.root.querySelector('[data-vistas]')!;
    for (let i = 0; i < LANDMARKS.length; i++) {
      const l = LANDMARKS[i];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'vista-card';
      btn.innerHTML = `
        <div>
          <div class="vista-card-name">${String(l.id).padStart(2, '0')} · ${l.name}</div>
          <div class="vista-card-sub">${l.subtitle}</div>
        </div>
        <span class="vista-card-key">${VISTA_KEYS[i]}</span>
      `;
      btn.addEventListener('click', () => {
        callbacks.onWarpVista(l.id);
        this.setDrawerOpen(false);
        callbacks.onResumePointer();
      });
      vistaGrid.appendChild(btn);
    }

    this.root.querySelector('[data-close]')!.addEventListener('click', () => {
      this.setDrawerOpen(false);
      callbacks.onResumePointer();
    });

    this.skySlider.addEventListener('input', () => {
      const v = Number(this.skySlider.value);
      this.updateSkyLabel(v);
      callbacks.onSkyPhaseChange(v);
    });

    const autoCycleBox = this.root.querySelector<HTMLInputElement>('[data-autocycle]')!;
    autoCycleBox.addEventListener('change', () => callbacks.onAutoCycleToggle(autoCycleBox.checked));

    this.root.querySelector('[data-photo]')!.addEventListener('click', () => {
      callbacks.onPhotoCapture();
    });

    this.root.querySelector('[data-flight]')!.addEventListener('click', () => {
      callbacks.onToggleFlight();
    });

    const volSlider = this.root.querySelector<HTMLInputElement>('[data-vol]')!;
    volSlider.addEventListener('input', () => callbacks.onVolumeChange(Number(volSlider.value)));

    for (const btn of this.presetBtns) {
      const preset = btn.dataset.preset as QualityPreset;
      if (preset === initialPreset) btn.classList.add('active');
      btn.addEventListener('click', () => {
        this.setActivePreset(preset);
        callbacks.onQualityChange(preset);
      });
    }

    parent.appendChild(this.root);
  }

  private updateSkyLabel(phase: number): void {
    if (phase < 0.28) this.skyLabel.textContent = 'Noon Daylight';
    else if (phase < 0.58) this.skyLabel.textContent = 'Golden Hour';
    else if (phase < 0.8) this.skyLabel.textContent = 'Aurora Dusk';
    else this.skyLabel.textContent = 'Aurora Night';
  }

  syncSkyPhase(phase: number): void {
    const safePhase = Number.isNaN(phase) ? 0 : Math.min(Math.max(phase, 0), 1);
    this.skySlider.value = safePhase.toFixed(2);
    this.updateSkyLabel(safePhase);
  }

  setActivePreset(preset: QualityPreset): void {
    for (const btn of this.presetBtns) {
      btn.classList.toggle('active', btn.dataset.preset === preset);
    }
  }

  isDrawerOpen(): boolean {
    return this.drawerOpen;
  }

  setDrawerOpen(open: boolean): void {
    this.drawerOpen = open;
    this.drawerEl.classList.toggle('open', open);
    if (open) {
      this.resumeHintEl.classList.remove('visible');
    }
  }

  toggleDrawer(): boolean {
    this.setDrawerOpen(!this.drawerOpen);
    return this.drawerOpen;
  }

  toggleCinemaMode(): boolean {
    this.cinemaHidden = !this.cinemaHidden;
    this.root.classList.toggle('cinema-hidden', this.cinemaHidden);
    return this.cinemaHidden;
  }

  setResumeHintVisible(visible: boolean): void {
    this.resumeHintEl.classList.toggle('visible', visible && !this.drawerOpen && !this.cinemaHidden);
  }

  showLandmarkToast(id: LandmarkId): void {
    const landmark = getLandmarkById(id);
    this.lastToastLandmark = id;
    this.toastCodeEl.textContent = `${String(landmark.id).padStart(2, '0')} · AURORA WORLD`;
    this.toastNameEl.textContent = landmark.name;
    this.toastSubEl.textContent = landmark.subtitle;
    this.toastEl.classList.add('visible');

    if (this.toastTimeoutId !== null) window.clearTimeout(this.toastTimeoutId);
    this.toastTimeoutId = window.setTimeout(() => {
      this.toastEl.classList.remove('visible');
    }, 3200);
  }

  update(params: {
    bearingDeg: number;
    cameraX: number;
    cameraZ: number;
    activeLandmarkId: LandmarkId | null;
    mode: MovementMode;
    flightSpeed: number;
    nearBoundary: boolean;
    fps: number;
    backend: 'webgpu' | 'webgl2';
  }): void {
    if (params.activeLandmarkId !== null && params.activeLandmarkId !== this.lastToastLandmark) {
      this.showLandmarkToast(params.activeLandmarkId);
    }

    this.boundaryEl.classList.toggle('visible', params.nearBoundary);

    const safeBearing = Number.isFinite(params.bearingDeg) ? params.bearingDeg : 0;
    const safeCamX = Number.isFinite(params.cameraX) ? params.cameraX : 0;
    const safeCamZ = Number.isFinite(params.cameraZ) ? params.cameraZ : 0;
    const safeFlightSpeed = Number.isFinite(params.flightSpeed) ? params.flightSpeed : 0;
    const safeFps = Number.isFinite(params.fps) ? params.fps : 0;

    const compassKey = `${Math.round(safeBearing * 2)}:${Math.round(safeCamX / 20)}:${Math.round(safeCamZ / 20)}`;
    if (compassKey !== this.lastCompassKey) {
      this.lastCompassKey = compassKey;
      // Render crisp compass cardinals + 11 landmark bearing pips
      const cardinals: [number, string][] = [
        [0, 'N'],
        [45, 'NE'],
        [90, 'E'],
        [135, 'SE'],
        [180, 'S'],
        [225, 'SW'],
        [270, 'W'],
        [315, 'NW'],
      ];
      let html = '';
      for (const [deg, label] of cardinals) {
        let diff = ((deg - safeBearing + 540) % 360) - 180;
        if (Math.abs(diff) <= 85) {
          const pct = 50 + (diff / 170) * 100;
          html += `<span class="compass-tick" style="left:${pct.toFixed(1)}%">${label}</span>`;
        }
      }
      for (const l of LANDMARKS) {
        const dx = l.center[0] - safeCamX;
        const dz = l.center[2] - safeCamZ;
        const deg = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;
        const diff = ((deg - safeBearing + 540) % 360) - 180;
        if (Math.abs(diff) <= 82) {
          const pct = 50 + (diff / 170) * 100;
          html += `<span class="compass-pip" style="left:${pct.toFixed(1)}%"></span>`;
        }
      }
      this.compassTrack.innerHTML = html;
    }

    const modeTag =
      params.mode === 'flight' ? `FLIGHT ${safeFlightSpeed} m/s` : 'WALK 1.75m';
    const nextStatusHtml = `
      <strong>${modeTag}</strong>
      <span>${Math.round(safeFps)} FPS</span>
      <span>${params.backend.toUpperCase()}</span>
      <span>TAB · ATLAS</span>
    `;
    if (nextStatusHtml !== this.lastStatusHtml) {
      this.lastStatusHtml = nextStatusHtml;
      this.statusPill.innerHTML = nextStatusHtml;
    }
  }

  dispose(): void {
    if (this.toastTimeoutId !== null) {
      window.clearTimeout(this.toastTimeoutId);
      this.toastTimeoutId = null;
    }
    this.root.remove();
  }
}
