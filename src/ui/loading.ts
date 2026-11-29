export class LoadingOverlay {
  private readonly root: HTMLDivElement;
  private readonly stageEl: HTMLDivElement;
  private readonly barEl: HTMLDivElement;
  private readonly enterBtn: HTMLButtonElement;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'aurora-loading';
    this.root.innerHTML = `
      <div class="loading-ring-wrap">
        <div class="loading-ring"></div>
        <div class="loading-ring inner"></div>
      </div>
      <div class="loading-title">AURORA WORLD</div>
      <div class="loading-sub" data-stage>Initializing WebGPU Engine</div>
      <div class="loading-bar-track"><div class="loading-bar-fill" data-bar></div></div>
      <button class="enter-world-btn" type="button" data-enter>ENTER WORLD</button>
      <div class="loading-credit">Concept inspired by <a href="https://www.instagram.com/maxvoao/" target="_blank" rel="noopener noreferrer">@maxvoao</a> · MIT License</div>
    `;

    this.stageEl = this.root.querySelector('[data-stage]')!;
    this.barEl = this.root.querySelector('[data-bar]')!;
    this.enterBtn = this.root.querySelector('[data-enter]')!;
    parent.appendChild(this.root);
  }

  setStage(label: string, progress01: number): void {
    this.stageEl.textContent = label;
    const safeProgress = Number.isNaN(progress01) ? 0 : Math.min(Math.max(progress01, 0), 1);
    const pct = Math.round(safeProgress * 100);
    this.barEl.style.width = `${pct}%`;
  }

  showEnterButton(onEnter: () => void): void {
    this.setStage('Ready · First-Person WebGPU Exploration', 1);
    this.enterBtn.classList.add('ready');
    this.enterBtn.addEventListener('click', onEnter, { once: true });
  }

  fadeOut(): void {
    this.root.classList.add('hidden');
  }
}
