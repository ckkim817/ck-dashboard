// The time and its zone come from main.tsx alone. In ui/ every member of the DOM that has the time is @deprecated here, and every format that takes the time or the zone of the machine.
// Only tsconfig.ui.json reads this file. bunfig.toml has what no type shows: Date, Intl and performance as a value, a Date or a mark that turns into text by itself, and a function that gets the clock.
export {};
type Zoned = Intl.DateTimeFormatOptions & { readonly timeZone: string };
declare global {
  interface Date {
    toLocaleString(language: string, options: Zoned): string;
    /** @deprecated Write the zone. Without one it is that of the machine. */
    toLocaleString(...all: readonly unknown[]): string;
    toLocaleDateString(language: string, options: Zoned): string;
    /** @deprecated Write the zone. Without one it is that of the machine. */
    toLocaleDateString(...all: readonly unknown[]): string;
    toLocaleTimeString(language: string, options: Zoned): string;
    /** @deprecated Write the zone. Without one it is that of the machine. */
    toLocaleTimeString(...all: readonly unknown[]): string;
  }
  namespace Intl {
    interface DateTimeFormatConstructor {
      new (language: string, options: Zoned): DateTimeFormat;
      /** @deprecated Write the zone. Without one it is that of the machine. */
      new (...all: readonly unknown[]): DateTimeFormat;
      (language: string, options: Zoned): DateTimeFormat;
      /** @deprecated Write the zone. Without one it is that of the machine. */
      (...all: readonly unknown[]): DateTimeFormat;
    }
    interface DateTimeFormat {
      format(time: Date | number): string;
      /** @deprecated Without a time it reads the clock. Write (time) => format.format(time). */
      format(time?: Date | number): string;
      formatToParts(time: Date | number): DateTimeFormatPart[];
      /** @deprecated Without a time it reads the clock. Write (time) => format.formatToParts(time). */
      formatToParts(time?: Date | number): DateTimeFormatPart[];
    }
  }
  interface HTMLInputElement {
    /** @deprecated A Date. Take .value. */
    valueAsDate: Date | null;
  }
  interface WindowOrWorkerGlobalScope {
    /** @deprecated A clock. */
    readonly performance: Performance;
  }
  interface Performance {
    /** @deprecated A clock. */
    now(): number;
    /** @deprecated A clock. */
    toJSON(): unknown;
    /** @deprecated A clock. */
    getEntries(): PerformanceEntryList;
    /** @deprecated A clock. */
    getEntriesByName(name: string, type?: string): PerformanceEntryList;
    /** @deprecated A clock. */
    getEntriesByType(type: string): PerformanceEntryList;
  }
  interface PerformanceEntry {
    /** @deprecated A clock. */
    readonly startTime: number;
    /** @deprecated A clock. */
    readonly duration: number;
    /** @deprecated A clock. */
    toJSON(): unknown;
  }
  interface AnimationTimeline {
    /** @deprecated A clock. */
    readonly currentTime: CSSNumberish | null;
  }
  interface Animation {
    /** @deprecated A clock. */
    currentTime: CSSNumberish | null;
    /** @deprecated A clock. */
    startTime: CSSNumberish | null;
    /** @deprecated A clock. */
    readonly overallProgress: number | null;
  }
  interface AnimationPlaybackEvent {
    /** @deprecated A clock. */
    readonly currentTime: CSSNumberish | null;
    /** @deprecated A clock. */
    readonly timelineTime: CSSNumberish | null;
  }
  interface AnimationEffect {
    /** @deprecated A clock. */
    getComputedTiming(): ComputedEffectTiming;
  }
  interface SVGSVGElement {
    /** @deprecated A clock. */
    getCurrentTime(): number;
  }
  interface SVGAnimationElement {
    /** @deprecated A clock. */
    getCurrentTime(): number;
    /** @deprecated A clock. */
    getStartTime(): number;
  }
  interface IntersectionObserverEntry {
    /** @deprecated A clock. */
    readonly time: number;
  }
  interface HTMLVideoElement {
    /** @deprecated A clock. */
    requestVideoFrameCallback(run: VideoFrameRequestCallback): number;
    /** @deprecated A clock. */
    getVideoPlaybackQuality(): VideoPlaybackQuality;
  }
  interface Gamepad {
    /** @deprecated A clock. */
    readonly timestamp: number;
  }
  interface GeolocationPosition {
    /** @deprecated A clock. */
    readonly timestamp: number;
  }
  interface Geolocation {
    /** @deprecated The function gets a clock. */
    getCurrentPosition(run: PositionCallback, failed?: PositionErrorCallback | null, options?: PositionOptions): void;
    /** @deprecated The function gets a clock. */
    watchPosition(run: PositionCallback, failed?: PositionErrorCallback | null, options?: PositionOptions): number;
  }
}
