/**
 * Open `menu` from `button` with the browser's own popover behaviour (Esc and outside clicks close
 * it, and it sits above scrolling panels), placed under the button and lined up with its right edge.
 */
export function attachPopover(button: HTMLButtonElement, menu: HTMLElement, align: 'left' | 'right' = 'right'): void {
    menu.popover = 'auto';
    menu.classList.add('popover');
    button.popoverTargetElement = menu;
    button.setAttribute('aria-expanded', 'false');

    menu.addEventListener('beforetoggle', (e) => {
        if ((e as ToggleEvent).newState !== 'open') return;
        const r = button.getBoundingClientRect();
        const below = window.innerHeight - r.bottom;
        const openUp = below < 160 && r.top > below;
        menu.style.top = openUp ? 'auto' : `${r.bottom + 4}px`;
        menu.style.bottom = openUp ? `${window.innerHeight - r.top + 4}px` : 'auto';
        menu.style.left = align === 'left' ? `${Math.max(8, r.left)}px` : 'auto';
        menu.style.right = align === 'right' ? `${Math.max(8, document.documentElement.clientWidth - r.right)}px` : 'auto';
    });
    menu.addEventListener('toggle', (e) => {
        button.setAttribute('aria-expanded', String((e as ToggleEvent).newState === 'open'));
    });
}

export const isPopoverOpen = (): boolean => document.querySelector(':popover-open') !== null;
