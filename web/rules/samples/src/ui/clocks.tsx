// Every other clock of the DOM. The types mark them, because the names are everyday words: a page may have a field startTime of its own.
import { Profiler } from 'react'; // expect: no-restricted-syntax
export const all = [Profiler];
export const legal = (job: { readonly startTime: string; readonly time: string }): string => job.startTime + job.time;
export const legal2 = (draw: () => void): readonly number[] => [requestAnimationFrame(() => draw()), requestAnimationFrame(function () { draw(); })];
export const legal3: { frame: ReturnType<typeof requestAnimationFrame> | null } = { frame: null };
export const legal4 = (input: HTMLInputElement): Promise<void> => navigator.clipboard.writeText(input.value);
// The browser hands the time to the function. One that takes it, may take it or comes from elsewhere fits as well as one that does not.
export const f1 = (done: (time: unknown) => void) => [requestAnimationFrame((time) => done(time)), requestAnimationFrame((time?: number) => done(time)), requestAnimationFrame((...all: readonly unknown[]) => done(all))]; // expect: no-restricted-syntax, no-restricted-syntax, no-restricted-syntax
export const f2 = (draw: () => void): number => requestAnimationFrame(draw); // expect: no-restricted-syntax
export const f3 = (done: (time: unknown) => void): number => requestAnimationFrame(function () { done(arguments.valueOf()); }); // expect: no-restricted-syntax
export const f4 = [requestAnimationFrame]; // expect: no-restricted-syntax
export const f5 = (window: AnimationFrameProvider): number => window.requestAnimationFrame(() => {}); // expect: no-restricted-syntax
export const k1 = (): number => performance.now(); // expect: @typescript-eslint/no-deprecated
export const k2 = (): unknown => performance.toJSON(); // expect: @typescript-eslint/no-deprecated
export const k3 = (): unknown => performance.getEntries(); // expect: @typescript-eslint/no-deprecated
export const k4 = (): unknown => performance.getEntriesByName('a'); // expect: @typescript-eslint/no-deprecated
export const k5 = (): unknown => performance.getEntriesByType('mark'); // expect: @typescript-eslint/no-deprecated
export const k6 = (): number => performance.mark('a').startTime; // expect: no-restricted-syntax, @typescript-eslint/no-deprecated
export const k7 = (): number => performance.measure('a').duration; // expect: no-restricted-syntax, @typescript-eslint/no-deprecated
export const k8 = (): unknown => performance.mark('a').toJSON(); // expect: no-restricted-syntax, @typescript-eslint/no-deprecated
export const k9 = (): unknown => document.timeline.currentTime; // expect: @typescript-eslint/no-deprecated
export const k10 = ({ currentTime }: Animation): unknown => currentTime; // expect: @typescript-eslint/no-deprecated
export const k11 = (one: Animation): unknown => one.startTime; // expect: @typescript-eslint/no-deprecated
export const k12 = (one: Animation): unknown => one.overallProgress; // expect: @typescript-eslint/no-deprecated
export const k13 = (event: AnimationPlaybackEvent): unknown => event.currentTime; // expect: @typescript-eslint/no-deprecated
export const k14 = (event: AnimationPlaybackEvent): unknown => event.timelineTime; // expect: @typescript-eslint/no-deprecated
export const k15 = (one: AnimationEffect): unknown => one.getComputedTiming(); // expect: @typescript-eslint/no-deprecated
export const k16 = (svg: SVGSVGElement): number => svg.getCurrentTime(); // expect: @typescript-eslint/no-deprecated
export const k17 = (one: SVGAnimateElement): number => one.getCurrentTime(); // expect: @typescript-eslint/no-deprecated
export const k26 = (one: SVGAnimateElement): number => one.getStartTime(); // expect: @typescript-eslint/no-deprecated
export const k18 = (entry: IntersectionObserverEntry): number => entry.time; // expect: @typescript-eslint/no-deprecated
export const k19 = (video: HTMLVideoElement): number => video.requestVideoFrameCallback(() => {}); // expect: @typescript-eslint/no-deprecated
export const k20 = (video: HTMLVideoElement): unknown => video.getVideoPlaybackQuality(); // expect: @typescript-eslint/no-deprecated
export const k21 = (pad: Gamepad): number => pad.timestamp; // expect: @typescript-eslint/no-deprecated
export const k22 = (place: GeolocationPosition): number => place.timestamp; // expect: @typescript-eslint/no-deprecated
export const k27 = (): void => navigator.geolocation.getCurrentPosition(() => {}); // expect: @typescript-eslint/no-deprecated
export const k28 = (): number => navigator.geolocation.watchPosition(() => {}); // expect: @typescript-eslint/no-deprecated
export const k25 = (input: HTMLInputElement): unknown => input.valueAsDate; // expect: @typescript-eslint/no-deprecated
export const k29 = (window: Window): string => JSON.stringify(window.performance); // expect: @typescript-eslint/no-deprecated
