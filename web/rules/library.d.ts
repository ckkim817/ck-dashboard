// TypeScript's own library says `any` in these places, and no rule sees an `any[]` that goes into a `readonly T[]`. Here it says `unknown`.
// What does not fit here falls back to the library. So the rest is @deprecated, and no-deprecated reports every use of it, in any spelling.
// tsconfig.base.json reads this file in every project, and TypeScript tries these lines before its own. `static.mjs loo` takes out every line once.
export {};
declare global {
  interface ArrayConstructor {
    isArray(value: unknown): value is readonly unknown[];
    new (length?: number): unknown[];
    (length?: number): unknown[];
    from<T>(values: Iterable<T> | ArrayLike<T>): NoInfer<T>[];
    from<T, U>(values: Iterable<T> | ArrayLike<T>, by: (value: NoInfer<T>, at: number) => U): U[];
    /** @deprecated Nobody checks what the function expects. */
    from(values: {}, by: (...all: never[]) => unknown, ...more: readonly unknown[]): unknown[];
    fromAsync<T>(values: AsyncIterable<T> | Iterable<T | PromiseLike<T>> | ArrayLike<T | PromiseLike<T>>): Promise<NoInfer<T>[]>;
    fromAsync<T, U>(values: AsyncIterable<T> | Iterable<T> | ArrayLike<T>, by: (value: NoInfer<Awaited<T>>, at: number) => U): Promise<Awaited<U>[]>;
    /** @deprecated Nobody checks what the function expects. */
    fromAsync(values: {}, by: (...all: never[]) => unknown, ...more: readonly unknown[]): Promise<unknown[]>;
    [Symbol.hasInstance](value: unknown): value is unknown[];
  }
  interface JSON {
    parse(text: string, reviver?: undefined): unknown;
    /** @deprecated Nobody checks what the function expects. Check what comes back. */
    parse(text: string, ...more: readonly unknown[]): unknown;
    stringify(value: unknown, keys?: readonly (string | number)[] | null, space?: string | number): string;
    /** @deprecated Nobody checks what the function expects. Change the value before. */
    stringify(value: unknown, ...more: readonly unknown[]): string;
  }
  interface String {
    replace(what: string | RegExp, by: (all: string, ...groups: (string | undefined)[]) => string): string;
    replace(what: string | RegExp, by: (all: string, ...groups: string[]) => string): string;
    replace(what: string | RegExp, by: (all: string, at: number, whole: string) => string): string;
    /** @deprecated Nobody checks what the function expects. It gets texts. For the place or a named group, use matchAll(). */
    replace(what: string | object, by: (...all: never[]) => string): string;
    replaceAll(what: string | RegExp, by: (all: string, ...groups: (string | undefined)[]) => string): string;
    replaceAll(what: string | RegExp, by: (all: string, ...groups: string[]) => string): string;
    replaceAll(what: string | RegExp, by: (all: string, at: number, whole: string) => string): string;
    /** @deprecated Nobody checks what the function expects. It gets texts. For the place or a named group, use matchAll(). */
    replaceAll(what: string | object, by: (...all: never[]) => string): string;
  }
  interface RegExp {
    /** @deprecated Write text.replace(...). */
    [Symbol.replace](text: string, by: (...all: never[]) => string): string;
  }
  interface Function {
    /** @deprecated Nobody knows what it takes. Give the value the type of the function. */
    call(this: Function, ...all: readonly unknown[]): unknown;
    /** @deprecated Nobody knows what it takes. Give the value the type of the function. */
    apply(this: Function, ...all: readonly unknown[]): unknown;
    /** @deprecated Nobody knows what it takes. Give the value the type of the function. */
    bind(this: Function, ...all: readonly unknown[]): unknown;
  }
  interface CallableFunction {
    call<A extends readonly unknown[], R>(this: (...all: A) => R, self: null | undefined, ...all: A): R;
    /** @deprecated It runs on another object, and no type says so. Write (x) => object.name(x). */
    call<R>(this: (...all: never[]) => R, self: unknown, ...all: readonly unknown[]): R;
    apply<A extends readonly unknown[], R>(this: (...all: A) => R, self: null | undefined, all: A): R;
    /** @deprecated It runs on another object, and no type says so. Write (x) => object.name(x). */
    apply<R>(this: (...all: never[]) => R, self: unknown, all?: unknown): R;
    bind<A extends readonly unknown[], B extends readonly unknown[], R>(this: (...all: [...A, ...B]) => R, self: null | undefined, ...all: A): (...all: B) => R;
    /** @deprecated It runs on another object, and no type says so. Write (x) => object.name(x). */
    bind<R>(this: (...all: never[]) => R, self: unknown, ...all: readonly unknown[]): (...all: never[]) => R;
  }
  interface ObjectConstructor {
    create(from: object | null, properties?: PropertyDescriptorMap): unknown;
    getPrototypeOf(value: unknown): unknown;
    fromEntries<T>(entries: Iterable<readonly [PropertyKey, T]>): { [name: string]: NoInfer<T> };
    fromEntries(entries: Iterable<readonly unknown[]>): { [name: string]: unknown };
    values<T>(from: { readonly [name: string]: T } | ArrayLike<T>): NoInfer<T>[];
    values(from: {}): unknown[];
    entries<T>(from: { readonly [name: string]: T } | ArrayLike<T>): [string, NoInfer<T>][];
    entries(from: {}): [string, unknown][];
  }
  interface MapConstructor {
    new <K = unknown, V = unknown>(pairs?: Iterable<readonly [K, V]> | null): Map<K, V>;
    [Symbol.hasInstance](value: unknown): value is Map<unknown, unknown>;
  }
  interface SetConstructor {
    [Symbol.hasInstance](value: unknown): value is Set<unknown>;
  }
  interface WeakMapConstructor {
    new <K extends WeakKey = WeakKey, V = unknown>(pairs?: Iterable<readonly [K, V]> | null): WeakMap<K, V>;
  }
  interface PromiseConstructor {
    [Symbol.hasInstance](value: unknown): value is Promise<unknown>;
  }
  interface IteratorConstructor {
    [Symbol.hasInstance](value: unknown): value is IteratorObject<unknown>;
  }
  interface Body {
    json(): Promise<unknown>;
  }
  interface Window {}
  interface UIEvent {
    /** @deprecated The window under another name. */
    readonly view: Window | null;
  }
  interface HTMLMetaElement {
    /** @deprecated It leaves the page by itself. */
    httpEquiv: string;
  }
}
