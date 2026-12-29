import { icon } from './controls';
import { attachPopover } from './popover';

/**
 * A column of collapsible, reorderable cards. Each card is written in index.html as
 *
 *   <section class="card" data-card="view" data-title="View"><div class="card__body">…</div></section>
 *
 * and gets its header here: grip, collapse button (title + live value + chevron), the card's
 * [data-card-switch] checkbox if it has one, ⋯ menu, and × with data-closable. Order and
 * collapsed state are kept in localStorage; [data-reset-layout] in the panel restores the default.
 */
export interface CardPanel {
    /** The small grey text beside the title. */
    setValue(id: string, text: string): void;
    setOpen(id: string, open: boolean): void;
    isOpen(id: string): boolean;
    setVisible(id: string, visible: boolean): void;
    /** Show the card, expand it and scroll it into view. */
    reveal(id: string): void;
    onClose(cb: (id: string) => void): void;
}

export interface CardPanelOptions {
    storageKey: string;
    /** Whether cards start expanded. */
    defaultOpen: boolean;
    /** Hide the whole panel while none of its cards are visible. */
    autoHide?: boolean;
}

interface Card {
    id: string;
    el: HTMLElement;
    toggle: HTMLButtonElement;
    value: HTMLElement;
    hasSwitch: boolean;
    open: boolean;
}

interface SavedLayout {
    order: string[];
    open: Record<string, boolean>;
}

function loadLayout(key: string): SavedLayout | null {
    try {
        const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
        return Array.isArray(saved?.order) && saved.open && typeof saved.open === 'object' ? saved : null;
    } catch {
        return null; // storage blocked or not our data: use the default layout
    }
}

export function createCardPanel(root: HTMLElement, options: CardPanelOptions): CardPanel {
    const { storageKey, defaultOpen, autoHide = false } = options;
    const cards = new Map<string, Card>();
    const closeListeners: Array<(id: string) => void> = [];
    const live = document.createElement('div');
    live.className = 'visually-hidden';
    live.setAttribute('aria-live', 'polite');
    root.append(live);

    const get = (id: string): Card => {
        const card = cards.get(id);
        if (!card) throw new Error(`No card "${id}" in this panel`);
        return card;
    };
    const cardEls = () => Array.from(root.querySelectorAll<HTMLElement>(':scope > [data-card]'));
    const visibleEls = () => cardEls().filter((el) => !el.hidden);

    const save = () => {
        const layout: SavedLayout = {
            order: cardEls().map((el) => el.dataset.card!),
            open: Object.fromEntries([...cards.values()].map((c) => [c.id, c.open])),
        };
        try {
            localStorage.setItem(storageKey, JSON.stringify(layout));
        } catch {
            // storage blocked: the layout just isn't remembered
        }
    };

    const applyOpen = (card: Card, open: boolean) => {
        card.open = open;
        card.toggle.setAttribute('aria-expanded', String(open));
        card.el.classList.toggle('card--open', open);
        card.el.querySelector<HTMLElement>('.card__body')!.hidden = !open;
    };

    const applyOrder = (order: string[]) => {
        const anchor = cardEls().at(-1)!.nextSibling;
        for (const id of order) {
            const card = cards.get(id);
            if (card) root.insertBefore(card.el, anchor);
        }
    };

    const move = (card: Card, step: -1 | 1) => {
        const shown = visibleEls();
        const neighbour = shown[shown.indexOf(card.el) + step];
        if (!neighbour) return;
        if (step < 0) neighbour.before(card.el);
        else neighbour.after(card.el);
        card.el.scrollIntoView({ block: 'nearest' });
        const now = visibleEls();
        live.textContent = `${card.el.dataset.title} moved to position ${now.indexOf(card.el) + 1} of ${now.length}`;
        save();
    };

    const buildMenu = (card: Card, menuBtn: HTMLButtonElement): HTMLElement => {
        const menu = document.createElement('div');
        menu.className = 'menu';
        const items = ([['Move up', -1], ['Move down', 1]] as const).map(([label, step]) => {
            const item = document.createElement('button');
            item.type = 'button';
            item.className = 'menu__item';
            item.textContent = label;
            item.addEventListener('click', () => {
                menu.hidePopover();
                move(card, step);
                menuBtn.focus();
            });
            return item;
        });
        menu.append(...items);
        attachPopover(menuBtn, menu);
        menu.addEventListener('beforetoggle', () => {
            const shown = visibleEls();
            items[0].disabled = shown[0] === card.el;
            items[1].disabled = shown.at(-1) === card.el;
        });
        return menu;
    };

    /** Drag by the grip: a line marks where the card will land; it moves on release. */
    const enableDrag = (card: Card, grip: HTMLElement) => {
        let target: { el: HTMLElement; after: boolean } | null = null;
        let pointerId: number | null = null;

        const clearMark = () => {
            for (const el of cardEls()) el.classList.remove('card--drop-before', 'card--drop-after');
        };
        const finish = (drop: boolean) => {
            if (pointerId === null) return;
            if (grip.hasPointerCapture(pointerId)) grip.releasePointerCapture(pointerId);
            pointerId = null;
            clearMark();
            card.el.classList.remove('card--dragging');
            if (drop && target) {
                if (target.after) target.el.after(card.el);
                else target.el.before(card.el);
                save();
            }
            target = null;
        };

        grip.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            pointerId = e.pointerId;
            grip.setPointerCapture(e.pointerId);
            card.el.classList.add('card--dragging');
        });
        grip.addEventListener('pointermove', (e) => {
            if (pointerId !== e.pointerId) return;
            const box = root.getBoundingClientRect();
            if (e.clientY < box.top + 32) root.scrollTop -= 12;
            else if (e.clientY > box.bottom - 32) root.scrollTop += 12;

            const shown = visibleEls();
            const next = shown.find((el) => {
                const r = el.getBoundingClientRect();
                return e.clientY < r.top + r.height / 2;
            });
            target = next ? { el: next, after: false } : { el: shown.at(-1)!, after: true };
            clearMark();
            // Dropping next to itself changes nothing, so show no line there.
            const at = next ? shown.indexOf(next) : shown.length;
            const from = shown.indexOf(card.el);
            if (at === from || at === from + 1) target = null;
            else target.el.classList.add(target.after ? 'card--drop-after' : 'card--drop-before');
        });
        grip.addEventListener('pointerup', () => finish(true));
        grip.addEventListener('pointercancel', () => finish(false));
    };

    for (const el of cardEls()) {
        const id = el.dataset.card!;
        const title = el.dataset.title!;
        const body = el.querySelector<HTMLElement>('.card__body')!;
        body.id ||= `card-${id}-body`;

        const head = document.createElement('div');
        head.className = 'card__head';

        const grip = document.createElement('span');
        grip.className = 'card__grip';
        grip.title = 'Drag to reorder';
        grip.append(icon('grip'));

        const heading = document.createElement('h2');
        heading.className = 'card__title';
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'card__toggle';
        toggle.setAttribute('aria-controls', body.id);
        const name = document.createElement('span');
        name.className = 'card__name';
        name.textContent = title;
        const value = document.createElement('span');
        value.className = 'card__sub';
        toggle.append(name, ' ', value, icon('chevron'));
        heading.append(toggle);

        const menuBtn = document.createElement('button');
        menuBtn.type = 'button';
        menuBtn.className = 'icon-btn';
        menuBtn.setAttribute('aria-label', `${title} card options`);
        menuBtn.append(icon('more'));

        const switchEl = el.querySelector<HTMLInputElement>('[data-card-switch]');
        head.append(grip, heading, ...(switchEl ? [switchEl] : []), menuBtn);

        const card: Card = { id, el, toggle, value, hasSwitch: !!switchEl, open: defaultOpen };
        cards.set(id, card);
        head.append(buildMenu(card, menuBtn));

        if (el.dataset.closable !== undefined) {
            const close = document.createElement('button');
            close.type = 'button';
            close.className = 'icon-btn';
            close.setAttribute('aria-label', `Close ${title}`);
            close.append(icon('close'));
            close.addEventListener('click', () => closeListeners.forEach((cb) => cb(id)));
            head.append(close);
        }
        el.prepend(head);

        toggle.addEventListener('click', () => {
            applyOpen(card, !card.open);
            save();
        });
        toggle.addEventListener('keydown', (e) => {
            if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
            e.preventDefault();
            move(card, e.key === 'ArrowUp' ? -1 : 1);
            toggle.focus(); // moving the element in the page drops focus
        });
        enableDrag(card, grip);
    }

    const defaultOrder = [...cards.keys()];
    const saved = loadLayout(storageKey);
    // Cards added since the layout was saved go at the end of the saved ones, in default order.
    if (saved) applyOrder([...saved.order, ...defaultOrder.filter((id) => !saved.order.includes(id))]);
    // A card with a header switch starts folded: its switch is off again after a reload.
    for (const card of cards.values()) applyOpen(card, card.hasSwitch ? false : saved?.open[card.id] ?? defaultOpen);

    root.querySelector('[data-reset-layout]')?.addEventListener('click', () => {
        applyOrder(defaultOrder);
        for (const card of cards.values()) applyOpen(card, defaultOpen);
        try {
            localStorage.removeItem(storageKey);
        } catch {
            // storage blocked: nothing was saved
        }
        root.scrollTop = 0;
    });

    const syncHidden = () => {
        if (autoHide) root.hidden = visibleEls().length === 0;
    };
    syncHidden();

    return {
        setValue(id, text) {
            const { value } = get(id);
            if (value.textContent === text) return;
            value.textContent = text;
            value.title = text;
        },
        setOpen(id, open) {
            applyOpen(get(id), open);
            save();
        },
        isOpen: (id) => get(id).open,
        setVisible(id, visible) {
            get(id).el.hidden = !visible;
            syncHidden();
        },
        reveal(id) {
            const card = get(id);
            card.el.hidden = false;
            syncHidden();
            applyOpen(card, true);
            save();
            card.el.scrollIntoView({ block: 'nearest' });
        },
        onClose: (cb) => void closeListeners.push(cb),
    };
}
