// The tag itself under the name of a component.
const Form = 'form' as const;
export const tag = ({ act }: { readonly act: () => void }) => <Form action={act} />; // expect: no-restricted-syntax
