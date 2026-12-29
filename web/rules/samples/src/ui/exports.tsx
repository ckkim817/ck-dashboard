// An export has one name of its own, and no file has a default one.
export default function Panel() { return <b>x</b>; } // expect: import/no-default-export
export const { length } = 'abc'; // expect: no-restricted-syntax
export const [first] = ['a', 'b']; // expect: no-restricted-syntax
export const legal = 'abc'.length, legalToo = ['a', 'b'].at(0);
