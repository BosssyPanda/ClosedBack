import { MAPS, type MapInfo } from '../map';

/**
 * The map choice on the start screen: one button per map. Picking one redraws the map behind the
 * start card, so the player sees it before the match starts.
 */
export function mountMapPicker(el: HTMLElement, selected: string, onPick: (id: string) => void): { setBusy(busy: boolean): void } {
  el.innerHTML = '';
  const label = document.createElement('div');
  label.className = 'mappick-label';
  label.textContent = 'Choose a map';
  el.append(label);
  const grid = document.createElement('div');
  grid.className = 'mappick-grid';
  el.append(grid);
  const buttons = new Map<string, HTMLButtonElement>();
  const select = (id: string) => {
    for (const [k, b] of buttons) b.classList.toggle('on', k === id);
  };
  for (const m of MAPS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mappick-item';
    b.dataset.map = m.id;
    b.innerHTML = `<b>${esc(m.name)}</b><span>${esc(m.blurb)}</span><i>${esc(countryLine(m))}</i>`;
    b.onclick = () => {
      if (b.classList.contains('on') || el.classList.contains('busy')) return;
      select(m.id);
      onPick(m.id);
    };
    buttons.set(m.id, b);
    grid.append(b);
  }
  select(selected);
  return {
    setBusy(busy: boolean) {
      el.classList.toggle('busy', busy);
      for (const b of buttons.values()) b.disabled = busy && !b.classList.contains('on');
    },
  };
}

function countryLine(m: MapInfo): string {
  return `${m.countries.length} countries`;
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
