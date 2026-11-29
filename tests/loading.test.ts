import { describe, expect, it, vi } from 'vitest';
import { LoadingOverlay } from '../src/ui/loading';

interface MockElement {
  tagName: string;
  className: string;
  textContent: string;
  style: Record<string, string>;
  children: MockElement[];
  listeners: Map<string, Array<{ fn: () => void; once: boolean }>>;
  classList: {
    add: (...tokens: string[]) => void;
    remove: (...tokens: string[]) => void;
    contains: (token: string) => boolean;
  };
  set innerHTML(html: string);
  appendChild: (child: MockElement) => MockElement;
  querySelector: (selector: string) => MockElement | null;
  addEventListener: (type: string, fn: () => void, opts?: { once?: boolean }) => void;
  click: () => void;
}

function createMockElement(tagName: string): MockElement {
  const classes = new Set<string>();
  const children: MockElement[] = [];
  const listeners = new Map<string, Array<{ fn: () => void; once: boolean }>>();
  let stageEl: MockElement | null = null;
  let barEl: MockElement | null = null;
  let enterBtn: MockElement | null = null;

  const el: MockElement = {
    tagName,
    get className() {
      return [...classes].join(' ');
    },
    set className(val: string) {
      classes.clear();
      for (const part of val.split(/\s+/).filter(Boolean)) classes.add(part);
    },
    textContent: '',
    style: {},
    children,
    listeners,
    classList: {
      add: (...tokens: string[]) => {
        for (const t of tokens) classes.add(t);
      },
      remove: (...tokens: string[]) => {
        for (const t of tokens) classes.delete(t);
      },
      contains: (token: string) => classes.has(token),
    },
    set innerHTML(_html: string) {
      stageEl = createMockElement('div');
      barEl = createMockElement('div');
      enterBtn = createMockElement('button');
    },
    appendChild(child: MockElement) {
      children.push(child);
      return child;
    },
    querySelector(selector: string) {
      if (selector === '[data-stage]') return stageEl;
      if (selector === '[data-bar]') return barEl;
      if (selector === '[data-enter]') return enterBtn;
      return null;
    },
    addEventListener(type: string, fn: () => void, opts?: { once?: boolean }) {
      const list = listeners.get(type) ?? [];
      list.push({ fn, once: Boolean(opts?.once) });
      listeners.set(type, list);
    },
    click() {
      const list = listeners.get('click') ?? [];
      const remaining: Array<{ fn: () => void; once: boolean }> = [];
      for (const entry of list) {
        entry.fn();
        if (!entry.once) remaining.push(entry);
      }
      listeners.set('click', remaining);
    },
  };
  return el;
}

describe('Aurora World LoadingOverlay UI', () => {
  it('clamps progress bar percentages, triggers enter callback once, and fades out', () => {
    const g = globalThis as unknown as { document?: unknown };
    const hadDoc = 'document' in g;
    const prevDoc = g.document;
    g.document = {
      createElement: (tag: string) => createMockElement(tag),
    };

    try {
      const parent = createMockElement('div');
      const overlay = new LoadingOverlay(parent as unknown as HTMLElement);
      const root = parent.children[0];
      expect(root.classList.contains('aurora-loading')).toBe(true);

      const stageEl = root.querySelector('[data-stage]')!;
      const barEl = root.querySelector('[data-bar]')!;
      const enterBtn = root.querySelector('[data-enter]')!;

      overlay.setStage('Neg', -0.5);
      expect(stageEl.textContent).toBe('Neg');
      expect(barEl.style.width).toBe('0%');

      overlay.setStage('Mid', 0.5);
      expect(barEl.style.width).toBe('50%');

      overlay.setStage('Over', 1.5);
      expect(barEl.style.width).toBe('100%');

      overlay.setStage('NaN', NaN);
      expect(barEl.style.width).toBe('0%');

      const onEnter = vi.fn();
      overlay.showEnterButton(onEnter);
      expect(barEl.style.width).toBe('100%');
      expect(enterBtn.classList.contains('ready')).toBe(true);

      enterBtn.click();
      enterBtn.click();
      expect(onEnter).toHaveBeenCalledTimes(1);

      overlay.fadeOut();
      expect(root.classList.contains('hidden')).toBe(true);
    } finally {
      if (hadDoc) g.document = prevDoc;
      else delete g.document;
    }
  });
});
