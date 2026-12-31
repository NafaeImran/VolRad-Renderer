/** One row of the Measure card's list. */
export interface MeasureItem {
    id: number;
    /** e.g. "Distance 1 · Axial" */
    name: string;
    /** e.g. "32.0 mm" */
    value: string;
    visible: boolean;
}

export interface MeasureToolEvents {
    /** What to do next; only sent while the tool is active. */
    onHint(text: string): void;
    /** A measurement was added, edited or removed. */
    onChange(): void;
    /** The user placed or grabbed a measurement in a view. */
    onSelect(id: number): void;
}

/** What the Measure card needs from Distance, Angle, VOI and Profile. */
export interface MeasureTool {
    setActive(active: boolean): void;
    /** Drop a half-placed measurement; false if there was none. */
    cancelDraft(): boolean;
    getItems(): MeasureItem[];
    /** Highlight one measurement in the views (null = none). */
    select(id: number | null): void;
    setVisible(id: number, visible: boolean): void;
    remove(id: number): void;
    clear(): void;
}
