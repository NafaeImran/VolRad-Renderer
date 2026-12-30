export interface ChoiceOption<T extends string> {
    value: T;
    label: string;
    title?: string;
}

/**
 * A row of buttons where one is pressed (segmented control or chips). Uses the root's existing
 * [data-value] buttons, or builds plain ones from `options`.
 */
export class Choice<T extends string = string> {
    private readonly root: HTMLElement;
    private readonly listeners: Array<(value: T) => void> = [];
    private current: T | null = null;

    constructor(root: HTMLElement, options?: ChoiceOption<T>[], initial: T | null = null) {
        this.root = root;
        if (options) {
            root.replaceChildren(
                ...options.map((o) => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.dataset.value = o.value;
                    btn.textContent = o.label;
                    if (o.title) btn.title = o.title;
                    return btn;
                })
            );
        }
        root.addEventListener('click', (e) => {
            const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-value]');
            if (!btn) return;
            const next = btn.dataset.value as T;
            if (next === this.current) return;
            this.value = next;
            for (const cb of this.listeners) cb(next);
        });
        this.value = initial;
    }

    /** null = nothing pressed (e.g. a custom range that matches no chip). Setting it doesn't notify. */
    get value(): T | null {
        return this.current;
    }

    set value(next: T | null) {
        this.current = next;
        for (const btn of this.buttons()) btn.setAttribute('aria-pressed', String(btn.dataset.value === next));
    }

    /** Press a button from code, as if the user had. */
    choose(next: T): void {
        if (next === this.current || !this.buttons().some((b) => b.dataset.value === next)) return;
        this.value = next;
        for (const cb of this.listeners) cb(next);
    }

    onChange(cb: (value: T) => void): void {
        this.listeners.push(cb);
    }

    focus(): void {
        this.buttons().find((b) => b.dataset.value === this.current)?.focus();
    }

    private buttons(): HTMLButtonElement[] {
        return Array.from(this.root.querySelectorAll<HTMLButtonElement>('button[data-value]'));
    }
}

/** A range slider with a number box beside it, so exact values can be typed. */
export class SliderField {
    private readonly slider: HTMLInputElement;
    private readonly box: HTMLInputElement;
    private readonly unitEl: HTMLElement;
    private readonly labelText: string;
    private readonly listeners: Array<(value: number) => void> = [];
    private current: number;

    constructor(slider: HTMLInputElement, unit = slider.dataset.unit ?? '') {
        this.slider = slider;
        this.current = Number(slider.value);
        this.labelText = slider.labels?.[0]?.textContent?.trim() ?? slider.getAttribute('aria-label') ?? '';

        const row = document.createElement('div');
        row.className = 'slider-row';
        slider.before(row);

        const numbox = document.createElement('span');
        numbox.className = 'numbox';
        this.box = document.createElement('input');
        this.box.type = 'number';
        this.box.className = 'input';
        this.unitEl = document.createElement('span');
        this.unitEl.className = 'numbox__unit';
        this.unitEl.setAttribute('aria-hidden', 'true');
        numbox.append(this.box, this.unitEl);
        row.append(slider, numbox);

        this.setUnit(unit);
        this.setRange(Number(slider.min), Number(slider.max), Number(slider.step) || 1);

        slider.addEventListener('input', () => {
            this.current = Number(slider.value);
            this.syncBox();
            this.notify();
        });
        this.box.addEventListener('change', () => {
            const typed = this.box.valueAsNumber;
            if (Number.isFinite(typed) && typed !== this.current) {
                this.value = typed;
                this.notify();
            }
            this.syncBox();
        });
    }

    get value(): number {
        return this.current;
    }

    /** Clamped to the slider's range. Setting it doesn't notify. */
    set value(next: number) {
        this.current = Math.min(Number(this.slider.max), Math.max(Number(this.slider.min), next));
        this.slider.value = String(this.current);
        this.syncBox();
    }

    /** Set the value and notify, as if the user had moved the slider. */
    change(next: number): void {
        this.value = next;
        this.notify();
    }

    set disabled(disabled: boolean) {
        this.slider.disabled = disabled;
        this.box.disabled = disabled;
    }

    get disabled(): boolean {
        return this.slider.disabled;
    }

    setRange(min: number, max: number, step: number): void {
        for (const el of [this.slider, this.box]) {
            el.min = String(min);
            el.max = String(max);
        }
        this.slider.step = String(step);
        this.box.step = String(step);
        this.value = this.current;
    }

    setUnit(unit: string): void {
        this.unitEl.textContent = unit;
        this.box.setAttribute('aria-label', unit ? `${this.labelText} (${unit})` : this.labelText);
    }

    onInput(cb: (value: number) => void): void {
        this.listeners.push(cb);
    }

    private syncBox(): void {
        this.box.value = String(Number(this.current.toFixed(3)));
    }

    private notify(): void {
        for (const cb of this.listeners) cb(this.current);
    }
}

/** "0", "2.5", "12.35": a number without padding zeros. */
export const trimNumber = (v: number, digits = 2): string => String(Number(v.toFixed(digits)));

/** An icon from the sprite in index.html. */
export function icon(name: string): SVGSVGElement {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(NS, 'use');
    use.setAttribute('href', `#i-${name}`);
    svg.append(use);
    return svg;
}
