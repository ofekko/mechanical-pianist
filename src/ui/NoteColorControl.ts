import type { App } from '../app/App';
import { DEFAULT_COLORS, isDefault, normHex, tooSimilar, type HandColors } from '../presentation/noteColors';
import { el } from './dom';

const LABEL = { L: 'Left hand note colour', R: 'Right hand note colour' } as const;
export const SIMILAR_HINT = 'Similar colours may be hard to tell apart';

/**
 * The falling notes' two hand colours: a round swatch per hand (L then R) over a
 * visually hidden native <input type=color> (so the platform picker opens, phones
 * included), a Reset shown only when a colour differs from the defaults, and a hint
 * when the two are too close in lightness. Visual only: nothing here touches the
 * performance or its state hash.
 */
export class NoteColorControl {
  readonly root: HTMLDivElement;
  private inputs: Record<'L' | 'R', HTMLInputElement>;
  private dots: Record<'L' | 'R', HTMLSpanElement>;
  private reset: HTMLButtonElement;
  private hint: HTMLDivElement;
  private shown = '';

  constructor(
    private app: App,
    where: 'bar' | 'drawer',
  ) {
    this.root = el('div', `note-colors nc-${where}`);
    this.root.setAttribute('role', 'group');
    this.root.setAttribute('aria-label', 'Falling note colours');
    this.root.addEventListener('click', (e) => e.stopPropagation());
    const row = el('div', 'nc-row');
    const make = (hand: 'L' | 'R') => {
      const sw = el('label', 'nc-swatch');
      sw.title = LABEL[hand];
      const input = el('input', 'nc-input') as HTMLInputElement;
      input.type = 'color';
      input.setAttribute('aria-label', LABEL[hand]);
      input.dataset.hand = hand;
      input.addEventListener('input', () => {
        const v = normHex(input.value);
        if (!v) return;
        const c = { ...this.app.noteColors };
        c[hand] = v;
        this.app.setNoteColors(c);
      });
      const dot = el('span', 'nc-dot');
      sw.append(input, dot, el('span', 'nc-cap', hand));
      row.appendChild(sw);
      return [input, dot] as const;
    };
    const [li, ld] = make('L');
    const [ri, rd] = make('R');
    this.inputs = { L: li, R: ri };
    this.dots = { L: ld, R: rd };
    this.reset = el('button', 'nc-reset', 'Reset');
    this.reset.type = 'button';
    this.reset.title = `Both note colours back to the defaults (L ${DEFAULT_COLORS.L.toUpperCase()}, R ${DEFAULT_COLORS.R.toUpperCase()})`;
    this.reset.onclick = () => this.app.resetNoteColors();
    row.appendChild(this.reset);
    this.hint = el('div', 'nc-hint', SIMILAR_HINT);
    this.hint.setAttribute('role', 'status');
    this.root.append(row, this.hint);
    this.update();
  }

  /** cheap when nothing changed (called from the bar's sync) */
  update() {
    const c: HandColors = this.app.noteColors;
    const key = c.L + c.R;
    if (key === this.shown) return;
    this.shown = key;
    for (const h of ['L', 'R'] as const) {
      if (this.inputs[h].value !== c[h]) this.inputs[h].value = c[h];
      this.dots[h].style.background = c[h];
    }
    this.reset.hidden = isDefault(c);
    this.hint.hidden = !tooSimilar(c);
  }
}
