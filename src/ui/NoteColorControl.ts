import type { App } from '../app/App';
import type { SlotRule } from '../presentation/FallingNotes';
import { DEFAULT_SLOTS, normHex, slotsDefault, tooSimilar } from '../presentation/noteColors';
import { el } from './dom';

const HAND_LABEL = { L: 'Left hand note colour', R: 'Right hand note colour' } as const;
export const SIMILAR_HINT = 'Similar colours may be hard to tell apart';
/** the bar shows at most this many track swatches, then a "+N" chip that opens Settings → Notes */
export const BAR_SWATCHES = 3;
/** the hint flips above the swatches when the bar is this close to the viewport bottom (px) */
const HINT_FLIP = 28;

interface Swatch {
  slot: number;
  caption: string;
  title: string;
  aria: string;
}

/** the swatches one layout shows, in order (split: L then R; track mode: by slot) */
export function swatchesFor(rule: SlotRule, where: 'bar' | 'drawer'): { list: Swatch[]; more: number; rows: boolean } {
  if (rule.mode === 'split')
    return {
      list: [
        { slot: 1, caption: 'L', title: HAND_LABEL.L, aria: HAND_LABEL.L },
        { slot: 0, caption: 'R', title: HAND_LABEL.R, aria: HAND_LABEL.R },
      ],
      more: 0,
      rows: false,
    };
  const all = rule.labels.map((l) => ({
    slot: l.slot,
    caption: rule.count === 2 ? (l.slot === 0 ? 'R' : 'L') : l.name.slice(0, 6),
    title: l.name,
    aria: `Note colour: ${l.name}`,
  }));
  if (rule.count <= 2) return { list: all, more: 0, rows: false };
  if (where === 'drawer') return { list: all, more: 0, rows: true };
  const shown = all.slice(0, BAR_SWATCHES);
  return { list: shown, more: all.length - shown.length, rows: false };
}

/**
 * The falling notes' colours: a round swatch per colour slot over a visually
 * hidden native <input type=color> (so the platform picker opens, phones
 * included). Split mode: L and R. Track mode: one per track (the bar shows 3
 * and a "+N" chip; Settings → Notes lists every slot as a row). A Reset whose
 * place is always kept, shown when any slot differs from the palette, and a
 * hint (absolutely placed, so the bar never grows) when two slots in use are
 * too close in lightness. Locked during a video export. Visual only: nothing
 * here touches the performance or its state hash.
 */
export class NoteColorControl {
  readonly root: HTMLDivElement;
  private row: HTMLDivElement;
  private inputs: { slot: number; input: HTMLInputElement; dot: HTMLSpanElement; hex: HTMLSpanElement | null }[] = [];
  private more: HTMLButtonElement | null = null;
  private reset: HTMLButtonElement;
  private hint: HTMLDivElement;
  private copy: HTMLParagraphElement | null = null;
  private layout = '';
  private shown = '';

  constructor(
    private app: App,
    private where: 'bar' | 'drawer',
    private opts: { openNotes?: () => void } = {},
  ) {
    this.root = el('div', `note-colors nc-${where}`);
    this.root.setAttribute('role', 'group');
    this.root.setAttribute('aria-label', 'Falling note colours');
    this.root.addEventListener('click', (e) => e.stopPropagation());
    this.row = el('div', 'nc-row');
    this.reset = el('button', 'nc-reset', 'Reset');
    this.reset.type = 'button';
    this.reset.title = `Every note colour back to the defaults (${DEFAULT_SLOTS.slice(0, 2)
      .map((c) => c.toUpperCase())
      .join(', ')} …)`;
    this.reset.onclick = () => this.app.resetNoteColors();
    this.hint = el('div', 'nc-hint', SIMILAR_HINT);
    this.hint.setAttribute('role', 'status');
    this.root.append(this.row, this.hint);
    if (where === 'drawer') {
      this.copy = el('p', 'note nc-copy');
      this.root.appendChild(this.copy);
    }
    if (where === 'bar' && typeof window !== 'undefined') window.addEventListener('resize', () => this.place());
    this.update();
  }

  /** (re)build the swatches for a layout */
  private build(rule: SlotRule) {
    const { list, more, rows } = swatchesFor(rule, this.where);
    this.row.replaceChildren();
    this.row.classList.toggle('nc-rows', rows);
    this.inputs = [];
    for (const s of list) {
      const sw = el(rows ? 'label' : 'label', rows ? 'nc-line' : 'nc-swatch');
      sw.title = s.title;
      const input = el('input', 'nc-input') as HTMLInputElement;
      input.type = 'color';
      input.setAttribute('aria-label', s.aria);
      input.dataset.slot = String(s.slot);
      input.addEventListener('input', () => {
        const v = normHex(input.value);
        if (v) this.app.setNoteSlot(s.slot, v);
      });
      const dot = el('span', 'nc-dot');
      const cap = el('span', rows ? 'nc-name' : 'nc-cap');
      cap.textContent = rows ? s.title : s.caption;
      let hex: HTMLSpanElement | null = null;
      if (rows) {
        sw.append(input, dot, cap);
        hex = el('span', 'nc-hex');
        sw.appendChild(hex);
      } else sw.append(input, dot, cap);
      this.row.appendChild(sw);
      this.inputs.push({ slot: s.slot, input, dot, hex });
    }
    this.more = null;
    if (more > 0) {
      const chip = el('button', 'nc-more');
      chip.type = 'button';
      chip.textContent = `+${more}`;
      chip.title = `${more} more track colour${more > 1 ? 's' : ''} in Settings → Notes`;
      chip.setAttribute('aria-label', chip.title);
      chip.onclick = () => this.opts.openNotes?.();
      this.row.appendChild(chip);
      this.more = chip;
    }
    this.row.appendChild(this.reset);
    if (this.copy) this.copy.textContent = rule.mode === 'split' ? 'Coloured by pitch: C4 and up = right, below = left. Black keys get a darker shade of the same colour.' : `Coloured by MIDI track (${rule.count} tracks). Black keys get a darker shade of the same colour.`;
  }

  /** cheap when nothing changed (called from the bar's sync) */
  update() {
    const a = this.app;
    const rule = a.noteRule;
    const layout = `${rule.mode}|${rule.labels.map((l) => l.name).join('\u0001')}`;
    if (layout !== this.layout) {
      this.layout = layout;
      this.shown = '';
      this.build(rule);
    }
    const slots = a.noteSlots;
    const locked = a.exporting;
    const key = `${slots.join('')}|${locked}`;
    if (key === this.shown) return;
    this.shown = key;
    for (const { slot, input, dot, hex } of this.inputs) {
      const c = slots[slot];
      if (input.value !== c) input.value = c;
      dot.style.background = c;
      if (hex) hex.textContent = c.toUpperCase();
      input.disabled = locked;
    }
    // FN2-BUG-004: no colour changes while a video is being exported
    for (const b of [this.reset, this.more]) if (b) b.disabled = locked;
    this.root.classList.toggle('nc-locked', locked);
    this.root.setAttribute('aria-disabled', String(locked));
    // Reset keeps its place (visibility), shown when any slot (hidden ones too) differs from the palette
    const dflt = slotsDefault(slots);
    this.reset.classList.toggle('is-reserved', dflt);
    this.reset.tabIndex = dflt ? -1 : 0;
    this.reset.setAttribute('aria-hidden', String(dflt));
    this.hint.hidden = !tooSimilar(slots.slice(0, rule.count));
    this.place();
  }

  /** the hint goes above the swatches when the row is near the bottom of the viewport */
  private place() {
    if (this.where !== 'bar' || this.hint.hidden || typeof window === 'undefined') return;
    const r = this.root.getBoundingClientRect();
    this.root.classList.toggle('hint-above', r.bottom > window.innerHeight - HINT_FLIP);
  }
}
