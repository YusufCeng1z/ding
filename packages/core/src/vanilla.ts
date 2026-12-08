import { toast, type Toaster } from './store';
import { injectStyles } from './styles';
import { bindToast } from './bind';
import { ICONS } from './icons';
import type { HeldMode, Position, Theme, ToastItem, ToastLabels } from './types';

// Escape belongs to what the user is working in: a dialog, menu or text field closes or clears itself first.
const BUSY = 'dialog,[role=dialog],[aria-modal=true],[role=menu],[role=listbox],input,textarea,select,[contenteditable]';
let keyboardMounts = 0;
const viewportStores = new Map<HTMLElement, Toaster>();

/** Shared keyboard handling for every adapter: Escape dismisses, Alt+T moves focus into the toast (which also pauses its timer). */
export function onToastKey(e: KeyboardEvent): void {
  if (e.defaultPrevented) return;
  if (e.key === 'Escape') {
    const active = document.activeElement;
    if (active?.closest(BUSY)) return;
    const slot = active?.closest<HTMLElement>('.tst-viewport .tst-slot');
    const viewport = slot?.closest<HTMLElement>('.tst-viewport');
    const store = (viewport && viewportStores.get(viewport)) ?? toast;
    const slots = viewport?.querySelectorAll<HTMLElement>('.tst-slot');
    const focused = slot && slots && store.getState().toasts[[...slots].indexOf(slot)];
    const id = focused && (focused.phase === 'enter' || focused.phase === 'open') ? focused.id : undefined;
    if (slot && !id) return;
    const activeStores = [...new Set([toast, ...viewportStores.values()])].filter((t) => t.getState().toasts.length);
    if (!activeStores.length) return;
    e.preventDefault();
    if (id) store.close(id);
    else activeStores.forEach((t) => t.dismiss());
  } else if (e.altKey && (e.code === 'KeyT' || e.key.toLowerCase() === 't')) {
    // a button if the toast has one, otherwise the newest toast itself
    const slots = document.querySelectorAll<HTMLElement>('.tst-viewport .tst-slot');
    const newest = slots[slots.length - 1];
    const target = newest?.querySelector<HTMLElement>('button:not([tabindex="-1"])') ?? newest;
    if (target) {
      e.preventDefault();
      const slot = target.closest<HTMLElement>('.tst-slot');
      if (slot && !slot.hasAttribute('data-shortcut-focus')) {
        slot.setAttribute('data-shortcut-focus', '');
        const clear = (event: FocusEvent) => {
          if (slot.contains(event.relatedTarget as Node | null)) return;
          slot.removeAttribute('data-shortcut-focus');
          slot.removeEventListener('focusout', clear);
        };
        slot.addEventListener('focusout', clear);
      }
      target.focus();
      const viewport = target.closest<HTMLElement>('.tst-viewport');
      const store = (viewport && viewportStores.get(viewport)) ?? toast;
      store.pause();
    }
  }
}

/**
 * Keep the shared document keydown listener alive while at least one Toaster is mounted.
 * Duplicate listeners with the same callback are collapsed by the browser, so adapters must
 * share one registration instead of adding and removing their own. Returns an idempotent release.
 */
export function retainToastKeys(): () => void {
  if (typeof document === 'undefined') return () => {};
  if (keyboardMounts++ === 0) document.addEventListener('keydown', onToastKey);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--keyboardMounts === 0) document.removeEventListener('keydown', onToastKey);
  };
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent?: Element) => {
  const n = document.createElement(tag);
  n.className = cls;
  parent?.append(n);
  return n;
};
// width and height are a fallback for when the stylesheet is blocked (a wrong CSP nonce): without them an SVG fills its container
const svg = (cls: string, paths: readonly string[], size: number) => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('width', String(size));
  s.setAttribute('height', String(size));
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('class', cls);
  for (const d of paths) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    p.setAttribute('pathLength', '1');
    s.append(p);
  }
  return s;
};

/** Framework-free renderer. Returns an unmount function. */
export function mountToaster(
  opts: { position?: Position; theme?: Theme; labels?: Partial<ToastLabels>; nonce?: string; held?: HeldMode; store?: Toaster } = {},
): () => void {
  if (typeof document === 'undefined') return () => {}; // server render: nothing to mount
  const { nonce, store = toast, ...config } = opts;
  injectStyles(document, { nonce });
  store.configure(config);
  const vp = el('div', 'tst-viewport', document.body);
  viewportStores.set(vp, store);
  vp.setAttribute('role', 'region');
  const status = el('div', 'tst-sr', vp);
  status.setAttribute('role', 'status');
  const alert = el('div', 'tst-sr', vp);
  alert.setAttribute('role', 'alert');
  vp.onpointerenter = () => store.pause();
  vp.onpointerleave = () => {
    if (!vp.contains(document.activeElement)) store.resume();
  };
  vp.addEventListener('focusin', (e) => (e.target as Element).matches(':focus-visible') && store.pause());
  vp.addEventListener('focusout', (e) => {
    if (!vp.contains(e.relatedTarget as Node | null) && !vp.matches(':hover')) store.resume();
  });
  const releaseKeys = retainToastKeys();

  type Slot = { slot: HTMLElement; off?: () => void; type?: string; item?: ToastItem; bar?: HTMLElement };
  const nodes = new Map<string, Slot>();
  let previous: ReturnType<typeof store.getState> | undefined;

  function build(): Slot {
    const slot = el('div', 'tst-slot', vp);
    slot.tabIndex = -1; // reachable with Alt+T so a toast without buttons can still be paused
    el('div', 'tst', slot);
    return { slot };
  }

  function render() {
    const s = store.getState();
    const prev = previous;
    previous = s;
    if (s.position !== prev?.position) vp.dataset.position = s.position;
    if (s.theme !== prev?.theme) vp.dataset.tstTheme = s.theme;
    if (s.labels.region !== prev?.labels.region) vp.setAttribute('aria-label', s.labels.region);
    if (s.status !== prev?.status) status.textContent = s.status;
    if (s.alert !== prev?.alert) alert.textContent = s.alert;
    const labelsChanged = s.labels.dismiss !== prev?.labels.dismiss;
    if (s.toasts === prev?.toasts && !labelsChanged) return;
    const live = new Set(s.toasts.map((t) => t.id));
    for (const [id, n] of nodes) if (!live.has(id)) (n.off?.(), n.slot.remove(), nodes.delete(id));
    s.toasts.forEach((t, idx) => {
      let n = nodes.get(t.id);
      if (!n) nodes.set(t.id, (n = build()));
      const i = s.toasts.length - 1 - idx;
      if (s.toasts.length !== prev?.toasts.length || !n.item) n.slot.style.setProperty('--tst-i', String(i));
      const old = n.item;
      if (old === t && !labelsChanged) return;
      n.item = t;
      const card = n.slot.firstElementChild as HTMLElement;
      if (old?.progress !== t.progress) {
        if (t.progress === undefined) {
          n.bar?.remove();
          n.bar = undefined;
        } else {
          n.bar ??= card.insertBefore(el('div', 'tst-progress'), card.firstChild);
          n.bar.style.setProperty('--pg', String(t.progress));
        }
      }
      if (old && !labelsChanged && (Object.keys(t) as (keyof ToastItem)[]).every(key => key === 'progress' || t[key] === old[key])) return;
      card.className = t.className ? `tst ${t.className}` : 'tst';
      card.dataset.phase = t.phase;
      card.dataset.type = t.type;
      // icon: rebuilt only when the type or image changes, so its draw-in replays exactly then
      const iconKey = t.image ?? t.type;
      if (n.type !== iconKey) {
        card.querySelector('.tst-icon')?.remove();
        const icon = el('div', 'tst-icon');
        if (t.image) Object.assign(el('img', 'tst-media', icon), { src: t.image, alt: '', width: 28, height: 28 });
        else el('div', 'tst-badge', icon).append(svg('tst-svg', ICONS[t.type], 22));
        card.prepend(icon);
        n.type = iconKey;
      }
      const timed = (t.action || t.secondary) && t.duration > 0;
      const timer = card.querySelector<HTMLElement>('.tst-timer');
      if (!timed) timer?.remove();
      else if (!timer) el('div', 'tst-timer', card);
      let body = card.querySelector<HTMLElement>('.tst-body');
      if (!body) {
        body = el('div', 'tst-body', card);
        const copy = el('div', 'tst-copy', body);
        el('div', 'tst-title', copy);
      }
      const copy = body.querySelector('.tst-copy')!;
      const title = copy.querySelector<HTMLElement>('.tst-title')!;
      const label = `${t.title}|${t.count}|${t.meta ?? ''}`;
      if (title.dataset.k !== label) {
        title.textContent = t.title;
        if (t.count > 1) el('span', 'tst-count', title).textContent = `×${t.count}`;
        if (t.meta) el('span', 'tst-meta', title).textContent = t.meta;
        title.dataset.k = label;
      }
      let desc = copy.querySelector('.tst-desc');
      if (!t.description) desc?.remove();
      else if (t.description !== old?.description) (desc ??= el('div', 'tst-desc', copy)).textContent = t.description;
      let sec = body.querySelector<HTMLButtonElement>('.tst-secondary');
      if (!t.secondary) sec?.remove();
      else {
        if (!sec) {
          sec = el('button', 'tst-action tst-secondary');
          sec.type = 'button';
          sec.onclick = () => store.act(t.id, 'secondary');
          body.insertBefore(sec, body.querySelector('.tst-action, .tst-close'));
        }
        sec.textContent = t.secondary.label;
        sec.tabIndex = t.phase === 'open' ? 0 : -1;
      }
      let act = body.querySelector<HTMLButtonElement>('.tst-action:not(.tst-secondary)');
      if (!t.action) act?.remove();
      else {
        if (!act) {
          act = el('button', 'tst-action');
          act.type = 'button';
          body.insertBefore(act, body.querySelector('.tst-close')); // a close button left from a sticky toast stays last
          act.onclick = () => store.act(t.id);
        }
        act.textContent = t.action.label;
        act.tabIndex = t.phase === 'open' ? 0 : -1;
      }
      const sticky = t.duration === 0 && t.type !== 'loading' && !t.secondary;
      let close = body.querySelector<HTMLButtonElement>('.tst-close');
      if (!sticky) close?.remove();
      else {
        if (!close) {
          close = el('button', 'tst-close', body);
          close.type = 'button';
          close.append(svg('', ['M6 6l12 12M18 6L6 18'], 12));
          close.onclick = () => store.close(t.id);
        }
        close.setAttribute('aria-label', s.labels.dismiss);
        close.tabIndex = t.phase === 'open' ? 0 : -1;
      }
      // bind only once the markup exists: the motion code measures the body on its first frame
      n.off ??= bindToast(n.slot, t.id, store);
    });
  }

  const off = store.subscribe(render);
  render();
  let mounted = true;
  return () => {
    if (!mounted) return;
    mounted = false;
    off();
    releaseKeys();
    nodes.forEach((n) => n.off?.());
    viewportStores.delete(vp);
    vp.remove();
  };
}
