import './cinemaStyles.css';
import { MOOD_ORDER, PASSAGE_MOODS, type PassageMoodId } from './moods';
import type { CinemaShotId } from './camera';

export interface CinemaHudCallbacks {
  onMoodChange: (mood: PassageMoodId) => void;
  onShotChange: (shot: CinemaShotId) => void;
  onTogglePause: () => boolean;
  onBloomChange: (val: number) => void;
  onMistChange: (val: number) => void;
  onWavesChange: (val: number) => void;
  onFovChange: (val: number) => void;
  onSpeedChange: (val: number) => void;
  onToggleAudio: () => boolean;
}

export class CinemaPassageHud {
  private readonly root: HTMLDivElement;
  private readonly statusBtn: HTMLButtonElement;
  private readonly statusLabel: HTMLSpanElement;
  private readonly subtitleEl: HTMLDivElement;
  private readonly telemetryEl: HTMLSpanElement;
  private readonly audioBtn: HTMLButtonElement;
  private readonly moodBtns = new Map<PassageMoodId, HTMLButtonElement>();
  private readonly shotBtns = new Map<CinemaShotId, HTMLButtonElement>();
  private readonly bloomSlider: HTMLInputElement;
  private readonly mistSlider: HTMLInputElement;
  private readonly wavesSlider: HTMLInputElement;
  private readonly fovSlider: HTMLInputElement;
  private hidden = false;
  private readonly onKeyDown: (e: KeyboardEvent) => void;

  constructor(container: HTMLElement, initialMood: PassageMoodId, cb: CinemaHudCallbacks) {
    this.root = document.createElement('div');
    this.root.className = 'passage-root';

    // Top-left whisper-subtle cinema title
    const brand = document.createElement('div');
    brand.className = 'passage-brand';
    const title = document.createElement('div');
    title.className = 'passage-brand-title';
    title.textContent = 'AURORA PASSAGE';
    this.subtitleEl = document.createElement('div');
    this.subtitleEl.className = 'passage-brand-sub';
    this.subtitleEl.textContent = PASSAGE_MOODS[initialMood].subtitle;
    brand.append(title, this.subtitleEl);

    // Top-right micro-links (Hide UI + Full 11-Vista World Atlas switcher)
    const topRight = document.createElement('div');
    topRight.className = 'passage-top-right';

    this.telemetryEl = document.createElement('span');
    this.telemetryEl.className = 'passage-telemetry';
    this.telemetryEl.textContent = 'WEBGPU · 60 FPS';

    const hideBtn = document.createElement('button');
    hideBtn.className = 'passage-micro-btn';
    hideBtn.textContent = 'Hide (H)';
    hideBtn.addEventListener('click', () => this.toggleHidden());

    const atlasLink = document.createElement('a');
    atlasLink.className = 'passage-micro-btn';
    atlasLink.href = '?mode=atlas&autoenter=1';
    atlasLink.textContent = '11-Vista Atlas';

    topRight.append(this.telemetryEl, hideBtn, atlasLink);

    // Bottom minimalist cinema strip (exact Thunder Passage aesthetic)
    const footer = document.createElement('div');
    footer.className = 'passage-footer';

    this.statusBtn = document.createElement('button');
    this.statusBtn.className = 'passage-status';
    const dot = document.createElement('span');
    dot.className = 'passage-status-dot';
    this.statusLabel = document.createElement('span');
    this.statusLabel.textContent = 'GLIDING · DRAG TO LOOK';
    this.statusBtn.append(dot, this.statusLabel);
    this.statusBtn.addEventListener('click', () => {
      const paused = cb.onTogglePause();
      this.setPaused(paused);
    });

    const controls = document.createElement('div');
    controls.className = 'passage-controls';

    // Light/Mood preset chips
    const moodGroup = document.createElement('div');
    moodGroup.className = 'passage-group';
    const moodLabel = document.createElement('span');
    moodLabel.className = 'passage-label';
    moodLabel.textContent = 'Light';
    moodGroup.appendChild(moodLabel);
    for (const id of MOOD_ORDER) {
      const btn = document.createElement('button');
      btn.className = 'passage-chip' + (id === initialMood ? ' is-active' : '');
      btn.textContent = PASSAGE_MOODS[id].label.split(' ')[0];
      btn.title = PASSAGE_MOODS[id].label;
      btn.addEventListener('click', () => {
        this.setActiveMood(id);
        cb.onMoodChange(id);
      });
      this.moodBtns.set(id, btn);
      moodGroup.appendChild(btn);
    }

    const div1 = document.createElement('div');
    div1.className = 'passage-divider';

    // Camera shot chips
    const shotGroup = document.createElement('div');
    shotGroup.className = 'passage-group';
    const shotLabel = document.createElement('span');
    shotLabel.className = 'passage-label';
    shotLabel.textContent = 'Cam';
    shotGroup.appendChild(shotLabel);
    const shots: Array<{ id: CinemaShotId; label: string }> = [
      { id: 'chase', label: 'Chase' },
      { id: 'quarter', label: 'Quarter' },
      { id: 'deck', label: 'Deck' },
      { id: 'wide', label: 'Wide' },
    ];
    for (const s of shots) {
      const btn = document.createElement('button');
      btn.className = 'passage-chip' + (s.id === 'chase' ? ' is-active' : '');
      btn.textContent = s.label;
      btn.addEventListener('click', () => {
        this.setActiveShot(s.id);
        cb.onShotChange(s.id);
      });
      this.shotBtns.set(s.id, btn);
      shotGroup.appendChild(btn);
    }

    const div2 = document.createElement('div');
    div2.className = 'passage-divider';

    const makeSlider = (
      label: string,
      min: number,
      max: number,
      step: number,
      val: number,
      onInput: (v: number) => void
    ): [HTMLDivElement, HTMLInputElement] => {
      const wrap = document.createElement('div');
      wrap.className = 'passage-slider-wrap';
      const lbl = document.createElement('span');
      lbl.className = 'passage-label';
      lbl.textContent = label;
      const input = document.createElement('input');
      input.type = 'range';
      input.className = 'passage-slider';
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      input.value = String(val);
      input.addEventListener('input', () => onInput(Number(input.value)));
      wrap.append(lbl, input);
      return [wrap, input];
    };

    const preset = PASSAGE_MOODS[initialMood];
    const [bloomWrap, bloomSlider] = makeSlider('Bloom', 0, 1.0, 0.02, preset.bloomStrength, cb.onBloomChange);
    const [mistWrap, mistSlider] = makeSlider('Mist', 0.1, 1.6, 0.04, 1.0, cb.onMistChange);
    const [wavesWrap, wavesSlider] = makeSlider('Waves', 0.2, 2.0, 0.05, preset.waveAmp, cb.onWavesChange);
    const [fovWrap, fovSlider] = makeSlider('FOV', 32, 72, 1, 48, cb.onFovChange);
    const [speedWrap] = makeSlider('Speed', 0.0, 2.5, 0.1, 1.0, cb.onSpeedChange);
    this.bloomSlider = bloomSlider;
    this.mistSlider = mistSlider;
    this.wavesSlider = wavesSlider;
    this.fovSlider = fovSlider;

    controls.append(
      moodGroup,
      div1,
      shotGroup,
      div2,
      bloomWrap,
      mistWrap,
      wavesWrap,
      fovWrap,
      speedWrap
    );

    this.audioBtn = document.createElement('button');
    this.audioBtn.className = 'passage-audio-btn';
    this.audioBtn.title = 'Toggle Maritime Soundscape';
    this.audioBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>`;
    this.audioBtn.addEventListener('click', () => {
      const on = cb.onToggleAudio();
      this.setAudioEnabled(on);
    });

    footer.append(this.statusBtn, controls, this.audioBtn);
    this.root.append(brand, topRight, footer);
    container.appendChild(this.root);

    this.onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.code === 'Space') {
        e.preventDefault();
        const paused = cb.onTogglePause();
        this.setPaused(paused);
      } else if (e.key === 'h' || e.key === 'H') {
        this.toggleHidden();
      } else if (e.key === '1') {
        this.setActiveShot('chase');
        cb.onShotChange('chase');
      } else if (e.key === '2') {
        this.setActiveShot('quarter');
        cb.onShotChange('quarter');
      } else if (e.key === '3') {
        this.setActiveShot('deck');
        cb.onShotChange('deck');
      } else if (e.key === '4') {
        this.setActiveShot('wide');
        cb.onShotChange('wide');
      }
    };
    window.addEventListener('keydown', this.onKeyDown);
  }

  public setActiveMood(mood: PassageMoodId): void {
    const preset = PASSAGE_MOODS[mood];
    this.subtitleEl.textContent = preset.subtitle;
    for (const [id, btn] of this.moodBtns.entries()) {
      btn.classList.toggle('is-active', id === mood);
    }
    this.bloomSlider.value = String(preset.bloomStrength);
    this.wavesSlider.value = String(preset.waveAmp);
    this.mistSlider.value = '1.0';
  }

  public setActiveShot(shot: CinemaShotId): void {
    for (const [id, btn] of this.shotBtns.entries()) {
      btn.classList.toggle('is-active', id === shot);
    }
    if (shot === 'chase') this.fovSlider.value = '48';
    else if (shot === 'quarter') this.fovSlider.value = '44';
    else if (shot === 'deck') this.fovSlider.value = '54';
    else this.fovSlider.value = '50';
  }

  public setPaused(paused: boolean): void {
    this.statusBtn.classList.toggle('is-paused', paused);
    this.statusLabel.textContent = paused ? 'PAUSED · DRAG TO LOOK' : 'GLIDING · DRAG TO LOOK';
  }

  public setAudioEnabled(on: boolean): void {
    this.audioBtn.classList.toggle('is-on', on);
    this.audioBtn.innerHTML = on
      ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>`
      : `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>`;
  }

  public setHidden(hide: boolean): void {
    this.hidden = hide;
    this.root.classList.toggle('is-hidden', hide);
  }

  public toggleHidden(): void {
    this.setHidden(!this.hidden);
  }

  public setTelemetry(backend: string, fps: number): void {
    this.telemetryEl.textContent = `${backend.toUpperCase()} · ${Math.round(fps)} FPS`;
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    this.root.remove();
  }
}
